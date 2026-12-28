"""Understand a recording before it is compiled (Q1 of the understanding-first pipeline).

One text call reads the merged timeline (browser events lined up with what Pegasus saw) and
writes the understanding: a goal, a line per step, which recorded values change each run, the points it
settled itself, the questions worth asking, gaps and a short summary. Code does the rest:

- **Meaning only.** The model never sees or writes a selector. Every field of its answer is
  held to what code can act on (unknown refs, rows and kinds are dropped, a name is snake-cased
  and made unique, a ``literal`` must sit inside the recorded value).
- **A best guess is a suggestion.** It is pre-selected on a card and counts only when the
  person presses Confirm. It is stripped, in code, from any question where a wrong guess would
  approve something that cannot be undone, and never offered for a decision popup.
- **Never blocks.** Any failure or empty answer degrades to a summary built from the timeline
  and the likely candidates, unticked.

``call`` is the model seam; the default goes through ``conxa_compile.llm.client.call_llm``.
"""

from __future__ import annotations

import json
import re
import sys
import threading
from pathlib import Path
from typing import Any, Callable
from urllib.parse import unquote, urlsplit

from conxa_compile.compiler.action_semantics import file_version
from conxa_compile.compiler.destructive_semantics import label_has_destructive_word
from conxa_compile.compiler.entity_binding import CONTROL_ROLES
from conxa_compile.compiler.selector_filters import scrub_email
from conxa_compile.conversation.step_naming import _question, page_name
from conxa_compile.display_text import display_label, has_machine_words, person_text

TASK = "timeline_understanding"
MAX_ROWS = 1000
# Rows that say least about what a recording means: dropped first when it is longer than MAX_ROWS.
_LOW_VALUE_ACTIONS = ("scroll", "hover")
_LOW_VALUE_OBSERVATIONS = ("idle_wait", "unmatched_segment")
VALUE_CHARS = 160                 # how much of a typed value a row carries
MAX_QUESTIONS = 5                 # shown at once; the rest are queued under "More questions"
MAX_CLICK_CANDIDATES = 6
MAX_TYPED_CANDIDATES = 6
MAX_CONTROL_CANDIDATES = 6
# A dropdown, radio or date the person set. The compiler already makes each an input, so "different every time" is
# its default; the question is whether the exact option is the point of the task.
CONTROL_ACTIONS = ("select", "select_option", "set_radio", "date_pick")
MAX_URL_CANDIDATES = 8
MAX_DECIDED = 8
# An answer is graded ``ok`` / ``weak`` / ``unusable`` by code. ``weak`` is asked for once more (the one retry).
WEAK_REF_DROPS = 3                # this many invented refs or rows in one answer: the model was not looking at the rows
WEAK_UNJUDGED_SHARE = 0.5         # more than this share of the candidates left without a verdict
WEAK_MIN_CANDIDATES = 2           # fewer candidates than this: coverage says nothing
# A clicked target that was one of at least this many like items (a file in a list, a record in a
# table) is a value picked from a set, not a control. Two like buttons in a dialog footer are not.
IN_SET_MIN_PEERS = 3
_NAME_OK = re.compile(r"^[a-z][a-z0-9_]{0,39}$")
_VERDICTS = ("fixed", "varies", "unsure")
_FALLBACK_NAME = {"url": "page_address", "click": "item", "typed": "value", "control": "choice"}

# One row per question effect: what a question's answer can do. The ids are code's (an answer maps to an
# edit by id); the model writes the sentence and the labels. ``note`` changes nothing: its answer rides
# into the compile as text, with 2-3 choices the model labels (``choices`` is None).
#   choices       (id, stock label, detail): the ids the model may use, and the words used if its label is unusable
#   guesses       the best_guess ids it may carry; none = never pre-filled (a popup is never answered for anyone)
#   unsafe        a guess that would approve a step that cannot be undone: never pre-filled
#   page_decides  the recorded page, not the model, says whether this is a decision popup (a fork) or a plain one
RULES: dict[str, dict[str, Any]] = {
    "value": {
        "choices": [("varies", "Different every time", "Whoever uses it types or picks it."),
                    ("fixed", "Always this one", "It stays exactly as you recorded it.")],
        "guesses": {"varies", "fixed"}, "unsafe": set(), "page_decides": False},
    "upload": {
        "choices": [("each_run", "No, whoever uses it picks the file", "They are asked for the file before it starts."),
                    ("fixed_path", "Yes, always use this file", "It uses the file you picked while recording.")],
        "guesses": {"each_run", "fixed_path"}, "unsafe": set(), "page_decides": False},
    "confirm_before": {
        "choices": [("confirm", "Yes, ask first", "A person approves this step each time before it happens."),
                    ("no_confirm", "No, just do it", "It runs on its own.")],
        "guesses": {"confirm", "no_confirm"}, "unsafe": {"no_confirm"}, "page_decides": False},
    "popup_dismiss": {
        "choices": [("drop", "Just once", "Only for this recording. It is left out."),
                    ("dismiss", "Sometimes", "If it shows up, it is done. If not, it carries on."),
                    ("keep", "Every time", "It waits a few seconds for it, then carries on.")],
        "guesses": {"dismiss", "keep"}, "unsafe": set(), "page_decides": True},
    "fork": {
        "choices": [("by_input", "Let whoever uses it decide each time", "They get a question to answer before it starts."),
                    ("ask_human", "Stop and ask a person each time", "It waits on the popup until someone decides."),
                    ("stop", "Stop completely", "Treat this popup as a problem and end here.")],
        "guesses": set(), "unsafe": set(), "page_decides": True},
    "note": {"choices": None, "guesses": set(), "unsafe": set(), "page_decides": False},
}
# A first-read `note` may name what it settles with a `facet`: one of the second read's AUDIT_FACETS, or "repeat" (the
# same entry made several times: always these, or a list given each time?). A "repeat" note also tags each option with
# `means` from REPEAT_MEANS, so code, not words, maps the answer onto the build's own repeat question
# (handlers/compile_flow.py::_flow_settle_repeat). A facet or tag outside the lists is dropped and counted.
REPEAT_MEANS = ("same", "list")


def _note_facet(q: dict[str, Any], choices: list[dict[str, Any]], report: dict[str, Any]) -> str:
    """The checked facet of a first-read note, or ''. A "repeat" note counts only when exactly one option means "same"
    and exactly one means "list": anything else could map an answer onto the wrong rewrite, so it stays a plain note."""
    facet = str(q.get("facet") or "")
    if not facet:
        return ""
    if facet not in AUDIT_FACETS | {"repeat"}:
        _log(report, "shape", "unknown_facet", facet)
        return ""
    if facet == "repeat" and sorted(str(c.get("means") or "") for c in choices if c.get("means")) != sorted(REPEAT_MEANS):
        _log(report, "shape", "repeat_without_means", str(q.get("row")))
        return ""
    return facet


_FALLBACK_PROMPT = {
    "upload": "Is the file the same every time?",
    "confirm_before": "Should it check with someone before this step?",
    "popup_dismiss": "A message box appeared here. How often should it be dealt with?",
    "fork": "A message box asked for a decision. What should happen when it does?",
}
_UPLOAD_ACTIONS = ("upload", "upload_intent")
# What the video model says when a file is picked or dragged in from outside the browser.
_FILE_PICK_RE = re.compile(
    r"\b(file (explorer|picker|dialog|chooser|browser|manager)|windows explorer|finder window|"
    r"open(ing)? (a |the )?(file )?dialog|(choos|select|pick|brows)(e|es|ed|ing|s)? (for )?(a |the )?files?|"
    r"(drag|drop)(s|ped|ging|ged)? (a |the )?files?)\b")
# An upload the browser did record this close to the picker means the pick was captured.
FILE_PICK_WINDOW_MS = 20_000
_FILE_PICK_CHOICES = (
    {"id": "c1", "label": "I’ll record this part again", "detail": ""},
    {"id": "c2", "label": "No file was needed here", "detail": ""},
)

Caller = Callable[[str, dict[str, Any], int], "dict[str, Any] | None"]


def _snake(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", str(text or "").lower()).strip("_")[:40].strip("_")


def _unique_name(base: str, taken: set[str], fallback: str) -> str:
    name = base if _NAME_OK.match(base) else (_snake(base).lstrip("0123456789_") or fallback)
    if not _NAME_OK.match(name):
        name = fallback
    cand, n = name, 2
    while cand.lower() in taken:
        cand = f"{name}_{n}"
        n += 1
    taken.add(cand.lower())
    return cand


def _url_literal(url: str) -> tuple[str, str] | None:
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        return None
    path = unquote(parts.path or "").strip("/")
    query = unquote(parts.query or "")
    literal = path + (("?" + query) if query else "")
    return (unquote(url), literal) if literal else None


def _nav_url(row: dict[str, Any]) -> str:
    raw = row.get("value")
    if isinstance(raw, str) and raw.strip().startswith("{"):
        try:
            return str(json.loads(raw).get("to_url") or "")
        except ValueError:
            pass
    return str(raw or row.get("url") or "")


def _caused_by_action(row: dict[str, Any]) -> bool:
    """A page load the recorder saw a click cause; the compile folds it away (unless every action is kept)."""
    from conxa_core.config import settings

    if not settings.compile_pass("fold_navigations"):
        return False
    raw = row.get("value")
    data = _json_value(raw) if isinstance(raw, str) and raw.strip().startswith("{") else None
    return isinstance(data, dict) and data.get("cause") == "action"


def _control_label(row: dict[str, Any]) -> str:
    """What the person set a dropdown / radio / date to, as they would read it (the option's label, not its value)."""
    shown = str((row.get("control") or {}).get("recorded") or row.get("value") or "").strip()
    return "" if shown in ("", "{{REDACTED}}") or shown.startswith("[") else shown[:200]


def _short_label(cand: dict[str, Any]) -> str:
    """What a question names the value by: a page address by its last part (the file or record),
    anything else cut at a word, never mid-word."""
    text = str(cand.get("label") or cand["recorded"])
    if cand.get("kind") == "url":
        text = cand["literal"].split("?")[0].rstrip("/").rsplit("/", 1)[-1] or text
    return display_label(text)


def _events(merged: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [r for r in merged if r.get("kind") == "event"]


_PICK_ROLES = frozenset({"option", "menuitemradio", "treeitem"})


def recorded_picks(merged: list[dict[str, Any]]) -> list[dict[str, str]]:
    """``{row, text}`` for each thing the person picked out of a list, in the page's own words. Code reads it off the
    recording, so a summary that names a pick nobody made stands next to what was really picked (owner, 2026-12-25, PG-26)."""
    out: list[dict[str, str]] = []
    for row in _events(merged):
        action = row.get("action")
        picked = action in ("click", "dblclick") and (
            str(row.get("role") or "").lower() in _PICK_ROLES or int(row.get("peers") or 0) >= IN_SET_MIN_PEERS)
        words = _control_label(row) if action in CONTROL_ACTIONS else str(row.get("target") or "") if picked else ""
        text = "" if words == "{{REDACTED}}" else display_label(words, 60)
        if text and text not in [p["text"] for p in out]:
            out.append({"row": row["row_ref"], "text": text})
    return out


# What was typed or chosen in a control is asked about once the workflow is built ("Which of these are different every time?"),
# so leaving it out here does not mean it stays as recorded (PG-26).
ASKED_AFTER_BUILD = frozenset({"typed", "control"})


def candidates_from_timeline(merged: list[dict[str, Any]], cuts: dict[str, int] | None = None,
                             cut_labels: list[str] | None = None) -> list[dict[str, Any]]:
    """Recorded values that may be specific to this recording: page addresses, clicked items known
    only by their label, and text typed into a field. ``{ref, kind, event_ids, row_refs, recorded, literal}``.
    ``cuts`` (out-param) counts, per bucket, the distinct values left out because the bucket was full."""
    groups: dict[tuple[str, str], dict[str, Any]] = {}
    counts = {"url": 0, "click": 0, "typed": 0, "click_set": 0, "control": 0}
    caps = {"url": MAX_URL_CANDIDATES, "click": MAX_CLICK_CANDIDATES, "typed": MAX_TYPED_CANDIDATES,
            "click_set": MAX_CLICK_CANDIDATES, "control": MAX_CONTROL_CANDIDATES}
    for row in _events(merged):
        action = row.get("action")
        if action in ("navigate", "manual_navigate"):
            if _caused_by_action(row):
                continue      # a click's page load is folded into that click: nothing to ask, the click is asked
            found = _url_literal(_nav_url(row))
            kind, recorded, literal = ("url", found[0], found[1]) if found else (None, "", "")
        elif action in ("click", "dblclick", "right_click") and len(row.get("target") or "") >= 2 and not row.get("date_cell"):
            kind, recorded, literal = "click", row["target"], row["target"]
        elif action in ("type", "fill") and str(row.get("value") or "").strip() not in ("", "{{REDACTED}}"):
            kind, recorded, literal = "typed", str(row["value"]), str(row["value"]).strip()
        elif action in CONTROL_ACTIONS and (shown := _control_label(row)):
            kind, recorded, literal = "control", shown, shown
        else:
            kind = None
        if kind is None:
            continue
        in_set = kind == "click" and int(row.get("peers") or 0) >= IN_SET_MIN_PEERS
        key = (kind, literal.lower())
        if key not in groups:
            # Picked-from-a-list clicks have their own allowance: a handful of earlier control clicks
            # must not crowd out the one click that chose the item.
            bucket = "click_set" if in_set else kind
            if counts[bucket] >= caps[bucket]:
                if cuts is not None:
                    cuts[bucket] = cuts.get(bucket, 0) + 1
                if cut_labels is not None and bucket not in ASKED_AFTER_BUILD:  # named, so "2 more values were left out" can say which
                    cut_labels.append(display_label(recorded if kind == "control" else (row.get("target") or recorded), 60))
                continue
            counts[bucket] += 1
            # ``recorded`` / ``literal`` stay raw (matching and replay use them); ``label`` is what a person reads.
            groups[key] = {"ref": f"{kind}:{row.get('event_id')}", "kind": kind, "event_ids": [], "row_refs": [],
                           "recorded": recorded[:200], "literal": literal[:200],
                           # Last-resort name only (the model writes the words a person reads): the page's own name, tidied.
                           "label": display_label(recorded if kind == "control" else (row.get("target") or ""), 200),
                           "in_set": False,
                           "app_button": kind == "click"}
        if in_set:
            groups[key]["in_set"] = True
        # The app's own button / menu item / tab (not a list pick): fixed unless the task says otherwise.
        # Every row of the group must be one, so a label that is sometimes a list item is still asked about.
        if str(row.get("role") or "").lower() not in CONTROL_ROLES or in_set:
            groups[key]["app_button"] = False
        groups[key]["event_ids"].append(row.get("event_id"))
        groups[key]["row_refs"].append(row["row_ref"])
    return list(groups.values())


def _seen(segment: dict[str, Any] | None, prev_after: str = "") -> dict[str, Any] | None:
    """What the video model saw, in fewer words: ``purpose`` is folded into ``intent``, and
    ``screen_before`` is left out while the row before already said how its screen ended."""
    if not segment:
        return None
    out = {k: segment[k] for k in ("visible_target", "screen_after") if segment.get(k)}
    intent, purpose = str(segment.get("intent") or "").strip(), str(segment.get("purpose") or "").strip()
    if purpose and purpose.lower() not in intent.lower():
        intent = f"{intent} — {purpose}" if intent else purpose
    if intent:
        out["intent"] = intent
    if segment.get("screen_before") and not prev_after:
        out["screen_before"] = segment["screen_before"]
    return out or None


def _opened_it(row: dict[str, Any] | None) -> bool:
    """A click outside any popup whose own label names no destructive word. One that does is already
    asked about at compile time (clarify.py, "can't be undone")."""
    return bool(row) and row.get("action") in ("click", "dblclick", "right_click") and not row.get("dialog")         and not label_has_destructive_word(str(row.get("target") or ""))


def must_ask(merged: list[dict[str, Any]]) -> list[dict[str, str]]:
    """Moments that always need a person, found in the browser's own signals: a popup asking for a
    decision, and a file going in. The model words these; it cannot drop them (validate puts them back).

    A file going in that the workflow downloaded itself earlier is not asked about: it is whatever
    that download produced, so there is nothing for the person to pick here. The question that
    matters (was the item that got downloaded a fixed one?) belongs to the click that chose it."""
    out = []
    downloaded: set[str] = set()
    prev: dict[str, Any] | None = None
    for r in _events(merged):
        if r.get("dialog") == "decision" and _opened_it(prev):
            # The page asked "are you sure?" right after this click. No word list: the dialog is the evidence.
            out.append({"row": prev["row_ref"], "effect": "confirm_before"})
        prev = r
        if r.get("action") == "download_observed":
            data = _json_value(r.get("value"))
            name = str(data.get("suggested_filename") or "").strip() if isinstance(data, dict) else ""
            if name:
                downloaded.add(name)
            # Files taken out of a downloaded zip are the workflow's own too: the build hands them to the upload.
            members = data.get("zip_members") if isinstance(data, dict) else None
            downloaded.update(str(m).strip() for m in members or [] if str(m).strip())
        elif r.get("dialog") == "decision":
            out.append({"row": r["row_ref"], "effect": "fork"})
        elif r.get("action") in _UPLOAD_ACTIONS:
            data = _json_value(r.get("value"))
            names = [str(i.get("name") or "").strip() for i in data if isinstance(i, dict)] if isinstance(data, list) else []
            if names and all(n in downloaded for n in names):
                continue
            out.append({"row": r["row_ref"], "effect": "upload"})
    return out


def missed_file_picks(merged: list[dict[str, Any]]) -> list[tuple[str, str]]:
    """``(row_ref, prompt)`` for each moment the video shows a file picked or dragged in from outside
    the browser with no upload the browser recorded near it. The replay cannot repeat such a pick.
    Only video-only rows count: a row matched to a browser event was captured."""
    uploads = [r.get("t_ms") or 0 for r in _events(merged) if r.get("action") in _UPLOAD_ACTIONS]
    out = []
    for r in merged:
        seg = r.get("segment") or {}
        if r.get("kind") != "observation" or not seg:
            continue
        said = " ".join(str(seg.get(k) or "") for k in ("visible_target", "intent", "purpose", "screen_before", "screen_after"))
        if not _FILE_PICK_RE.search(said.lower()):
            continue
        t = r.get("t_ms") or 0
        if any(abs(u - t) <= FILE_PICK_WINDOW_MS for u in uploads):
            continue
        what = _text(seg.get("intent") or seg.get("visible_target"), 90).strip().rstrip(".")
        out.append((r["row_ref"], "Here a file was picked in a window outside the browser"
                    + (f" ({what})" if what else "")
                    + ", and the recording couldn’t see which file. The workflow can’t repeat this step."))
    return out


def _json_value(value: Any) -> Any:
    try:
        return json.loads(value) if isinstance(value, str) else value
    except ValueError:
        return None


def told_from_hints(candidates: list[dict[str, Any]], varies: dict[str, Any] | None) -> dict[str, bool]:
    """``{candidate ref: True (changes each run) | False (stays as recorded)}`` for typed values the
    person already answered while recording (``hints.json``, keyed by the event's sequence = ``event_id``)."""
    told: dict[str, bool] = {}
    for c in candidates:
        if c["kind"] != "typed":
            continue
        for eid in c["event_ids"]:
            answer = (varies or {}).get(str(eid))
            if isinstance(answer, bool):
                told[c["ref"]] = answer
                break
    return told


def _words(words: Any) -> str:
    """Value-free words the page said (the recorder keeps them as a list), as one short line."""
    return (" ".join(map(str, words)) if isinstance(words, list) else str(words))[:120]


def _select_rows(merged: list[dict[str, Any]], candidates: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The rows to send. All of them up to MAX_ROWS; beyond that the ones that say least go first
    (scrolls, hovers, idle waits, video-only moments) and never a row a candidate, a must-ask point
    or a popup rests on. Still too long: the rest of the recording is cut off at the end."""
    if len(merged) <= MAX_ROWS:
        return merged
    needed = {ref for c in candidates for ref in c["row_refs"]}
    needed |= {m["row"] for m in must_ask(merged)}
    needed |= {ref for ref, _ in missed_file_picks(merged)}
    needed |= {r["row_ref"] for r in merged if r.get("dialog")}

    def low_value(r: dict[str, Any]) -> bool:
        if r["row_ref"] in needed:
            return False
        return r.get("action") in _LOW_VALUE_ACTIONS if r.get("kind") == "event" else r.get("type") in _LOW_VALUE_OBSERVATIONS

    spare = len(merged) - MAX_ROWS
    kept: list[dict[str, Any]] = []
    for r in merged:
        if spare > 0 and low_value(r):
            spare -= 1
            continue
        kept.append(r)
    return kept[:MAX_ROWS]


def build_input(merged: list[dict[str, Any]], task: str, chat: str, candidates: list[dict[str, Any]], *,
                told: dict[str, bool] | None = None, existing_inputs: set[str] | None = None) -> dict[str, Any]:
    # Compact on purpose (the prompt in conxa_core/llm/client.py says how to read it): no empty keys,
    # no `kind` on an event, `url` and `title` only when they change, and `seen` without what the row before said.
    # A candidate none of whose rows are sent is marked ``unsent`` and left out: the model cannot judge what it cannot see.
    rows: list[dict[str, Any]] = []
    prev_url, prev_title, prev_after, prev_tab = None, None, "", None
    sent = _select_rows(merged, candidates)
    sent_refs = {r["row_ref"] for r in sent}
    # Which tab each action happened in (1 = the first one), only when there is more than one and only when it changes.
    # Without it, a click back in the first tab read as made "from" the new tab (BUILD-92: the-internet /windows).
    tab_no: dict[str, int] = {}
    for r in merged:
        if r.get("kind") == "event" and r.get("tab"):
            tab_no.setdefault(str(r["tab"]), len(tab_no) + 1)
    if len(tab_no) < 2:
        tab_no = {}
    for r in sent:
        seen = _seen(r.get("segment"), prev_after)
        if r.get("kind") == "event":
            value = r.get("value")
            if r.get("action") == "download_observed":
                # The file's name only: its address is random each time ("blob:..."), and a path is this computer's.
                data = _json_value(value)
                value = data.get("suggested_filename") if isinstance(data, dict) else None
            row = {
                "ref": r["row_ref"], "action": r.get("action"),
                "target": scrub_email(r["target"]) if r.get("target") else None,
                "hint": scrub_email(r["hint"]) if r.get("hint") else None,
                "role": r.get("role") or None,
                "value": "(hidden)" if value == "{{REDACTED}}" else (str(value)[:VALUE_CHARS] if value else None),
                "url": r.get("url") if r.get("url") != prev_url else None,
                "title": scrub_email(r["title"]) if r.get("title") and r.get("title") != prev_title else None,
                "tab": tab_no.get(str(r.get("tab"))) if tab_no.get(str(r.get("tab"))) != prev_tab else None,
                "seen": seen, "dialog": r.get("dialog") or None, "peers": r.get("peers") or None,
                "control": (r.get("control") or {}).get("kind") or None,
                "buttons": r.get("dialog_buttons") or None,
                "said": [f"{i.get('kind')}: {_words(i.get('words'))}" for i in (r.get("said") or [])[:3]
                         if isinstance(i, dict) and i.get("words")] or None,
                "video": "confirmed" if "value_seen_in_both" in (r.get("flags") or []) else None,
            }
            prev_url = r.get("url") or prev_url
            prev_title = r.get("title") or prev_title
            prev_tab = tab_no.get(str(r.get("tab"))) or prev_tab
        else:
            row = {"ref": r["row_ref"], "kind": "observation", "type": r.get("type"),
                   "seconds": r.get("seconds"), "seen": seen}
        rows.append({k: v for k, v in row.items() if v not in (None, "")})
        prev_after = (r.get("segment") or {}).get("screen_after") or ""
    for c in candidates:
        c["unsent"] = not any(ref in sent_refs for ref in c["row_refs"])
    return {
        "task": (task or "").strip()[:300], "chat": (chat or "").strip()[:600], "rows": rows,
        **({"rows_omitted": len(merged) - len(rows)} if len(merged) > len(rows) else {}),
        "candidates": [{"ref": c["ref"], "kind": c["kind"],
                        "recorded": c["recorded"], "rows": c["row_refs"],
                        **({"in_set": True} if c.get("in_set") else {}),
                        **({"app_button": True} if c.get("app_button") else {})}
                       for c in candidates if not c["unsent"]],
        "must_ask": must_ask(merged),
        **({"told": {ref: "varies" if v else "fixed" for ref, v in told.items()}} if told else {}),
        **({"existing_inputs": sorted(existing_inputs)} if existing_inputs else {}),
    }


def _text(value: Any, limit: int) -> str:
    """Model text a person will read: one line, no email address (an account label carries one)."""
    return person_text(value, limit)


# The five things the check does to a model answer, in the order it does them. ``validation_report`` in
# understanding.json counts every use of a rule, so a bad prompt shows up as a number instead of a silence.
# The counter itself lives in llm/model_ledger.py so every other guard counts the same way (Engine v2, C1);
# the names stay here because the golden tests and eval script import them from this module.
from conxa_compile.llm.model_ledger import STAGES, count as _count, log as _log  # noqa: E402,F401


def _fork_choices(row: dict[str, Any], offered: Any) -> list[dict[str, Any]]:
    """The choices for a popup that asks for a decision: one per button the popup showed (``btn:<label>``,
    fixed by code from the recording; the model never writes them), then the three generic ones. Picking a
    button is the author's approval to press it every time, exactly as it is after the compile; a button
    that changes or deletes things says so. Never pre-filled (``GUESSES`` has no fork entry)."""
    from conxa_compile.compiler.outcome_fork import option_role

    buttons = [str(b)[:60] for b in row.get("dialog_buttons") or [] if str(b).strip()]
    pressed = _norm(row.get("target"))
    buttons.sort(key=lambda b: _norm(b) != pressed)   # the one pressed while recording comes first (PG-23)
    per_button = []
    for label in buttons:
        careful = option_role(label) == "consequential"
        per_button.append({
            "id": f"btn:{label}", "label": f"Always click \u201c{label}\u201d",
            "detail": ("Careful: this can change or delete things. If you pick it, it will happen on its own, without asking anyone."
                       if careful else "It presses this button on its own whenever the popup shows up."),
        })
    return per_button + _choices_for("fork", offered)


def _choices_for(effect: str, offered: Any) -> list[dict[str, Any]]:
    """Code's ids, the model's labels. A label that is missing or unusable falls back to the stock one."""
    if effect == "note":
        picked = [c for c in offered or [] if isinstance(c, dict) and _text(c.get("label"), 90)][:3]
        if len(picked) < 2:
            return []
        # `means`: what an option of a "repeat" note says, from a closed list (checked in _checked_questions).
        return [{"id": f"c{i}", "label": _text(c["label"], 90), "detail": "",
                 **({"means": str(c["means"])} if str(c.get("means") or "") in REPEAT_MEANS else {})}
                for i, c in enumerate(picked, 1)]
    given = {str(c.get("id")): c for c in offered or [] if isinstance(c, dict)}
    out = []
    for cid, label, detail in RULES[effect]["choices"]:
        mine = given.get(cid) or {}
        # How often a popup is dealt with is code's three answers, in code's words (owner, 2026-12-26).
        out.append({"id": cid, "label": (effect != "popup_dismiss" and _text(mine.get("label"), 90)) or label, "detail": detail})
    return out


def _fallback_question(effect: str, row_ref: str, row: dict[str, Any]) -> dict[str, Any]:
    return {"kind": effect, "row": row_ref, "event_id": row.get("event_id"), "prompt": _FALLBACK_PROMPT[effect], "why": "",
            "choices": _fork_choices(row, None) if effect == "fork" else _choices_for(effect, None), "best_guess": "", "cost_rank": 1}


# LAST RESORT: what a value question says when the model wrote none (a question code adds back, or a model
# sentence that quoted a name not in the recording). The model's own sentence is always preferred.
_VALUE_PROMPT = {
    "url": "You opened the “{label}” page. Next time, is it always this page, or a different one each time?",
    "control": "You chose “{label}”. Next time, is it always this, or a different choice each time?",
    "click": "You picked “{label}”. Next time, is it always this one, or a different one each time?",
    "typed": "You typed “{label}”. Next time, is it always this, or something different each time?",
}


_VERSION_LABEL = re.compile(r"^v?\d+(?:\.\d+){1,3}$", re.IGNORECASE)
_VERSIONED_FILE = re.compile(r"\d+(?:\.\d+)+.*\.[A-Za-z][A-Za-z0-9]{1,4}$")   # "tool-16.0.0-x64.zip"


def _value_question(cand: dict[str, Any], row: dict[str, Any], guess: str) -> dict[str, Any]:
    label = _short_label(cand)
    prompt = _VALUE_PROMPT.get(cand["kind"], _VALUE_PROMPT["click"]).format(label=label)
    choices = _choices_for("value", None)
    if cand["kind"] == "url" and _VERSION_LABEL.match(label):  # "always this page" can mean this version or the newest
        prompt = f"You opened the page for version {label}. Next time, always that exact version, or the newest one each time?"
        choices, guess = _version_choices(), ""
    return {"kind": "value", "row": row["row_ref"], "event_id": row.get("event_id"), "ref": cand["ref"],
            "prompt": prompt, "why": "",
            "choices": choices, "best_guess": guess, "cost_rank": 3}


def _versioned_file_choices() -> list[dict[str, Any]]:
    """Code words these: only "newest" follows the file's shape, so no other option may promise it (EZ-19)."""
    return [{"id": "newest", "label": "The newest version of this file", "detail": "It finds it by itself. Nothing to type."},
            {"id": "varies", "label": "A different file each time", "detail": "Whoever uses it types or picks it."},
            {"id": "fixed", "label": "That exact file", "detail": "It stays exactly as you recorded it."}]


def _version_choices() -> list[dict[str, Any]]:
    """The newest one needs nothing typed: code finds it by the shape of the recorded name (owner, 2026-12-13)."""
    return [{"id": "newest", "label": "The newest one each time", "detail": "It finds the newest one by itself. Nothing to type."},
            {"id": "fixed", "label": "That exact version", "detail": "It stays exactly as you recorded it."}]


_QUOTED = re.compile(r"“([^”]{2,80})”|\"([^\"]{2,80})\"")


def _norm(text: object) -> str:
    return " ".join(str(text or "").replace("“", '"').replace("”", '"').split()).casefold()


def _recording_text(merged: list[dict[str, Any]], candidates: list[dict[str, Any]], video: bool = True) -> str:
    """Everything the recording says, as one casefolded string: the haystack a quoted name must come from.
    ``video=False`` leaves out what the video model said it saw, keeping only what the browser recorded."""
    parts: list[str] = []
    for r in merged:
        parts += [str(r.get(k) or "") for k in ("target", "value", "url", "title")]
        if video:
            parts += [str(v) for v in (r.get("segment") or {}).values() if isinstance(v, (str, int, float))]
        parts += [str(b) for b in r.get("dialog_buttons") or []]
        parts.append(str((r.get("control") or {}).get("recorded") or ""))
    for c in candidates:
        parts += [c.get("recorded") or "", c.get("label") or "", c.get("literal") or ""]
    return _norm(" ".join(parts))


def ungrounded_names(text: object, haystack: str) -> list[str]:
    """The names in “quotes” that the recording never shows. A tidied name passes ("New folder" is inside the page's
    "New folder Alt+C then F"); an invented one does not. The model words the sentence; this only checks it."""
    if not haystack:
        return []
    return [n for m in _QUOTED.finditer(str(text or "")) if (n := _norm(m.group(1) or m.group(2))) and n not in haystack]


_POSITION = re.compile(r"\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|(?:[1-9]|10)(?:st|nd|rd|th))\b", re.I)


def unrecorded_positions(text: object, recorded: str) -> list[str]:
    """Which-one words ("the third one") the browser's own record never shows. The video model can misread which of
    several alike items was picked (WF-2 H: it said "third", the recording says user2), and a choice worded on that
    ("Always the third one — as you recorded it") would pin the wrong item for a person who trusts it."""
    if not recorded:
        return []
    return [m.group(1) for m in _POSITION.finditer(str(text or "")) if m.group(1).casefold() not in recorded]


def _checked_questions(raw_questions: Any, rows: dict[str, Any], by_ref: dict[str, Any],
                       values: dict[str, dict[str, Any]], taken: set[str],
                       no_upload_question: frozenset[str] = frozenset(),
                       report: dict[str, Any] | None = None, haystack: str = "",
                       recorded: str = "") -> list[dict[str, Any]]:
    report = {} if report is None else report
    out: list[dict[str, Any]] = []
    for q in raw_questions or []:
        if not isinstance(q, dict):
            _log(report, "shape", "malformed_item", "question")
            continue
        effect = q.get("effect") or q.get("kind")
        row_ref = q.get("row")
        row = rows.get(row_ref) if isinstance(row_ref, str) else None
        prompt = _text(q.get("prompt"), 240)
        if not isinstance(effect, str) or effect not in RULES:
            _log(report, "shape", "unknown_effect", effect)
            continue
        if row is None:
            _log(report, "reference", "unknown_row", row_ref)
            continue
        if not prompt:
            _log(report, "shape", "empty_text", row_ref)
            continue
        if effect == "upload" and row["row_ref"] in no_upload_question:
            _log(report, "override", "upload_on_own_download", row_ref)
            continue
        ref = ""
        if effect == "value":
            ref = str(q.get("ref") or "")
            cand = by_ref.get(ref)
            if cand is None:
                _log(report, "reference", "unknown_ref", ref)
                continue
            if cand["kind"] == "typed":      # typed text is already an input once compiled
                _log(report, "override", "typed_value_question", ref)
                continue
            if cand.get("app_button") and ref in values and values[ref]["verdict"] == "fixed":
                _log(report, "override", "fixed_app_button_not_asked", ref)    # the app's own button, called fixed: not asked
                continue
            if ref not in values or (values[ref]["verdict"] == "fixed" and cand["kind"] != "control"):
                if ref in values:
                    _log(report, "override", "fixed_but_asked", ref)      # the model asked about what it called fixed
                values[ref] = {"verdict": "unsure", "literal": cand["literal"],
                               "name": _unique_name("", taken, _FALLBACK_NAME[cand["kind"]])}
        elif RULES[effect]["page_decides"]:
            # The page decides which, not the model: a decision popup is a fork, anything else is not.
            if row.get("dialog") == "decision":
                if effect != "fork":
                    _log(report, "override", "popup_became_fork", row_ref)
                effect = "fork"
            elif effect == "fork":
                _log(report, "override", "fork_without_decision_popup", row_ref)
                continue
        choices = _fork_choices(row, q.get("choices")) if effect == "fork" else _choices_for(effect, q.get("choices"))
        why = _text(q.get("why"), 200)
        # The model words the question; code only checks it. A web address or code word, or a quoted name the
        # recording never shows, is counted (the retry tells the model) and, as the last resort, replaced here.
        words = [prompt, why, *(c["label"] for c in choices)]
        machine = any(has_machine_words(w) for w in words)
        invented = [n for w in words for n in ungrounded_names(w, haystack)]
        if effect == "value":                    # which item was picked is the browser's to say, not the video's
            invented += [p for w in words for p in unrecorded_positions(w, recorded)]
        if machine:
            _log(report, "override", "machine_words", f"{effect}:prompt")
        if invented:
            _log(report, "override", "ungrounded_name", invented[0])
        if machine or invented:
            why = ""
            if effect == "value":
                made = _value_question(by_ref[ref], row, "")
                prompt, choices = made["prompt"], made["choices"]
            elif effect in _FALLBACK_PROMPT:
                prompt = _FALLBACK_PROMPT[effect]
                choices = _fork_choices(row, None) if effect == "fork" else _choices_for(effect, None)
            else:                                    # a free-form note has no stock sentence to fall back on
                continue
        if not choices:
            _log(report, "shape", "no_choices", row_ref)
            continue
        guess = str(q.get("best_guess") or "")
        if guess and guess not in RULES[effect]["guesses"]:
            _log(report, "safety", "invalid_guess", f"{effect}:{guess}")
            guess = ""
        elif guess in RULES[effect]["unsafe"]:
            _log(report, "safety", "unsafe_guess", f"{effect}:{guess}")
            guess = ""
        elif effect == "value" and guess and values[ref]["verdict"] == "varies" and guess != "varies":
            _log(report, "override", "guess_contradicts_verdict", ref)      # the model's own two answers disagree
            guess = "varies"
        rank = q.get("cost_rank")
        facet = _note_facet(q, choices, report) if effect == "note" else ""
        if facet != "repeat":
            choices = [{k: v for k, v in c.items() if k != "means"} for c in choices]
        out.append({"kind": effect, "row": row["row_ref"], "event_id": row.get("event_id"), "prompt": prompt,
                    "why": why, "choices": choices, "best_guess": guess,
                    "cost_rank": rank if isinstance(rank, int) and not isinstance(rank, bool) else 99,
                    **({"ref": ref} if ref else {}), **({"facet": facet} if facet else {})})
    return out


def _dedupe(questions: list[dict[str, Any]], rows: dict[str, Any], report: dict[str, Any]) -> list[dict[str, Any]]:
    """One question per recorded value and per (row, effect). A value question yields to a decision
    popup on its row; any other question on a row yields to that row's value question."""
    questions = sorted(questions, key=lambda q: q["cost_rank"])
    value_rows = {q["row"] for q in questions if q["kind"] == "value" and rows[q["row"]].get("dialog") != "decision"}
    seen: set[Any] = set()
    out = []
    for q in questions:
        key = ("ref", q["ref"]) if q["kind"] == "value" else (q["row"], q["kind"])
        if (q["kind"] == "value" and rows[q["row"]].get("dialog") == "decision") \
                or (q["kind"] not in ("value", "fork") and q["row"] in value_rows) or key in seen:
            _log(report, "override", "duplicate_question", f"{q['kind']}@{q['row']}")
            continue
        seen.add(key)
        out.append(q)
    return out


def _row_items(items: Any, rows: dict[str, Any], field: str, limit: int, report: dict[str, Any],
               reason_limit: int = 0) -> list[dict[str, Any]]:
    """``[{"row", field}]`` (plus ``reason`` when asked for) from a model list: unknown rows and empty text
    are dropped and counted. A point the model settled itself is shown as "settled, because ...", so
    one with no reason is dropped too."""
    out = []
    for d in items if isinstance(items, list) else []:
        if not isinstance(d, dict):
            _log(report, "shape", "malformed_item", field)
            continue
        row = d.get("row")
        if not isinstance(row, str) or row not in rows:
            _log(report, "reference", "unknown_row", row)
            continue
        text = _text(d.get(field), limit)
        if not text:
            _log(report, "shape", "empty_text", row)
            continue
        item = {"row": row, field: text}
        if reason_limit:
            item["reason"] = _text(d.get("reason"), reason_limit)
            if not item["reason"]:
                _log(report, "shape", "no_reason", row)
                continue
        out.append(item)
    return out


def validate(raw: Any, merged: list[dict[str, Any]], candidates: list[dict[str, Any]],
             existing_inputs: set[str] | None = None, report: dict[str, Any] | None = None,
             told: Any = ()) -> dict[str, Any]:
    """The model's answer held to what code can act on, in five stages (see ``STAGES``): shape (types, lengths,
    enums), reference (a ref or row that exists), override (a fact the recording knows beats the model's
    word), backfill (a point that always needs a person, put back) and safety (no guess that approves
    something that cannot be undone). Everything dropped, changed or added is counted in ``validation_report``.
    ``told``: candidate refs the person already answered; the model owes no verdict for them."""
    report = {} if report is None else report
    raw = raw if isinstance(raw, dict) else {}
    rows = {r["row_ref"]: r for r in merged}
    order = {ref: i for i, ref in enumerate(rows)}
    by_ref = {c["ref"]: c for c in candidates}
    taken = {n.lower() for n in existing_inputs or set()}

    values: dict[str, dict[str, Any]] = {}
    for item in raw.get("values") or []:
        if not isinstance(item, dict):
            _log(report, "shape", "malformed_item", "value")
            continue
        ref = item.get("ref")
        if not isinstance(ref, str) or ref not in by_ref:
            _log(report, "reference", "unknown_ref", ref)
            continue
        if ref in values:
            _log(report, "reference", "duplicate_ref", ref)
            continue
        verdict = str(item.get("verdict") or "").lower()
        if verdict not in _VERDICTS:
            _log(report, "shape", "bad_verdict", ref)
            continue
        cand = by_ref[ref]
        literal = cand["literal"]
        proposed = _text(item.get("literal"), 200)
        if cand["kind"] == "url" and proposed:
            if proposed.lower() in cand["recorded"].lower():
                literal = proposed
            else:
                _log(report, "reference", "literal_outside_recorded", ref)
        name = ""
        if verdict != "fixed":
            name = _unique_name(_snake(str(item.get("name") or "")), taken, _FALLBACK_NAME[cand["kind"]])
        values[ref] = {"verdict": verdict, "name": name, "literal": literal}
    if any(k in raw for k in _ANSWER_KEYS):       # a candidate the model gave no verdict for is treated as fixed: counted, because that is a silent default
        for c in candidates:
            if c["ref"] not in values and c["ref"] not in told and not c.get("unsent"):
                _log(report, "shape", "no_verdict", c["ref"])

    gaps = _row_items(raw.get("gaps"), rows, "note", 200, report)
    detailed = _row_items(raw.get("detailed_summary"), rows, "text", 240, report)
    decided = _row_items(raw.get("decided"), rows, "text", 160, report, reason_limit=160)
    haystack = _recording_text(merged, candidates)

    def readable(text: str, where: str) -> bool:
        """Text the person reads: no web address or code word, and no quoted name the recording never shows. The
        model words it; a failure is counted (the retry tells the model) and the text is dropped only as a last resort."""
        machine, invented = has_machine_words(text), ungrounded_names(text, haystack)
        if machine:
            _log(report, "override", "machine_words", where)
        if invented:
            _log(report, "override", "ungrounded_name", invented[0])
        return not (machine or invented)

    decided = [d for d in decided if readable(d["text"], f"decided:{d['row']}")]
    for d in decided[MAX_DECIDED:]:
        _log(report, "shape", "decided_over_cap", d["row"])
    decided = decided[:MAX_DECIDED]

    must = must_ask(merged)
    # An upload of a file the workflow downloaded itself has no question (see must_ask), whoever asks.
    no_upload = frozenset(r["row_ref"] for r in _events(merged) if r.get("action") in _UPLOAD_ACTIONS) \
        - {m["row"] for m in must if m["effect"] == "upload"}
    questions = _checked_questions(raw.get("questions"), rows, by_ref, values, taken, no_upload, report, haystack,
                                   recorded=_recording_text(merged, candidates, video=False))
    # The prompt tells the model never to ask about a gap; code enforces it. A free-form note on a
    # row the model itself called a gap is that same question. Only notes: a value, fork or upload
    # question on such a row is about the action, not about the gap.
    gap_rows = {g["row"] for g in gaps}
    for q in questions:
        if q["kind"] == "note" and q["row"] in gap_rows:
            _log(report, "override", "note_on_gap", q["row"])
    questions = [q for q in questions if not (q["kind"] == "note" and q["row"] in gap_rows)]
    for m in must:
        if not any(q["row"] == m["row"] and q["kind"] == m["effect"] for q in questions):
            _log(report, "backfill", "must_ask", f"{m['effect']}@{m['row']}")
            questions.append(_fallback_question(m["effect"], m["row"], rows[m["row"]]))
    # Gaps (idle time, video and browser log out of step) are kept for the log only, never asked:
    # the recording is replayed as captured, and a person cannot answer a timing note.
    # The one gap that does break a replay is a file picked outside the browser: that is asked.
    for row_ref, prompt in missed_file_picks(merged):
        _log(report, "backfill", "missed_file_pick", row_ref)
        questions.append({"kind": "note", "row": row_ref, "event_id": None, "prompt": prompt, "why": "",
                          "choices": list(_FILE_PICK_CHOICES), "best_guess": "", "cost_rank": 1})
    have = {q.get("ref") for q in questions}
    for ref, v in values.items():
        cand = by_ref[ref]
        if cand["kind"] == "typed" or ref in have:
            continue
        # A control is already an input, so "varies" needs no question; "fixed" would pin it, which only the person decides.
        if (v["verdict"] == "varies") if cand["kind"] == "control" else (v["verdict"] == "fixed"):
            continue
        _log(report, "backfill", "value_question_added", ref)
        if not v.get("name"):                  # a "fixed" control is asked, and a question is keyed by the input's name
            v["name"] = _unique_name("", taken, _FALLBACK_NAME[cand["kind"]])
        questions.append(_value_question(cand, rows[cand["row_refs"][0]], v["verdict"] if v["verdict"] in ("varies", "fixed") else ""))
    for q in questions:  # a model-written question about a version page offers the same two answers
        cand = by_ref.get(q.get("ref"))
        if q.get("kind") == "value" and cand and cand["kind"] == "url" and _VERSION_LABEL.match(_short_label(cand)):
            q["choices"], q["best_guess"] = _version_choices(), ""
        elif q.get("kind") == "value" and cand and cand["kind"] == "click" and _VERSIONED_FILE.search(str(cand["literal"])) and file_version(str(cand["literal"])):
            q["choices"], q["best_guess"] = _versioned_file_choices(), ""
    questions = _dedupe(questions, rows, report)
    questions.sort(key=lambda q: (q["cost_rank"], order[q["row"]]))

    goal, summary = _text(raw.get("goal"), 200), _text(raw.get("short_summary"), 300)
    summary = summary if readable(summary, "short_summary") else ""
    goal = goal if readable(goal, "goal") else ""
    start = str(raw.get("task_starts_at") or "").strip()
    if start and start not in rows:
        _log(report, "reference", "unknown_row", start)
        start = ""
    return {
        "goal": goal, "values": values, "gaps": gaps, "task_starts_at": start,
        "short_summary": summary, "detailed_summary": detailed,
        "decided": decided, "questions": questions, "validation_report": report,
    }


# What the router said about the last default call, per thread (two workflows can be understood at once).
# The `call` seam stays (task, payload, timeout_ms) -> dict | None, so the detail rides here, not in its signature.
_router = threading.local()


def _default_call(task_name: str, payload: dict[str, Any], timeout_ms: int) -> dict[str, Any] | None:
    from conxa_compile.llm.client import call_llm  # noqa: PLC0415 -- Studio-only, imported lazily

    from conxa_core.llm.client import TRUNCATED_MARKER  # noqa: PLC0415

    _router.detail = []
    out = call_llm(task_name, {"input": payload}, timeout_ms, error_detail=_router.detail)
    if isinstance(out, dict) and out.pop("_truncated", False):
        _router.detail.append(TRUNCATED_MARKER)      # a recording too long for one reply: say so on the retry
    return out


_ANSWER_KEYS = ("goal", "short_summary", "values", "questions")


def _unwrapped(raw: Any) -> Any:
    """An answer nested one level down (``{"understanding": {...}}``) is the same answer. Only when the
    top level holds none of the expected keys and exactly one value does; nothing else is guessed."""
    if not isinstance(raw, dict) or any(k in raw for k in _ANSWER_KEYS):
        return raw
    inner = [v for v in raw.values() if isinstance(v, dict) and any(k in v for k in _ANSWER_KEYS)]
    return inner[0] if len(inner) == 1 else raw


def _describe_unusable(raw: Any, detail: list[str]) -> str:
    """Why an answer that arrived could not be used, for ``fallback_reason``: its top-level keys and the
    start of any text it carried (a reply that was cut off or not JSON comes back as ``text``), plus what
    the router said. Never the prompt, and never more than a few hundred characters."""
    if not isinstance(raw, dict):
        return "the answer had no goal, summary or values after checking"
    text = raw.get("text") or raw.get("output")
    parts = [f"answer keys: {sorted(str(k) for k in raw)[:8]}"]
    if isinstance(text, str) and text.strip():
        parts.append(f"text ({len(text)} chars) starts: {' '.join(text.split())[:300]!r}")
    if detail:
        parts.append(f"router: {'; '.join(str(d) for d in detail)[:200]}")
    return "the answer had no goal, summary or values after checking; " + "; ".join(parts)


def _ask_about_unmentioned_selections(result: dict[str, Any], candidates: list[dict[str, Any]],
                                      merged: list[dict[str, Any]], existing_inputs: set[str] | None,
                                      ask_urls: bool = False) -> None:
    """An item picked out of a list that the model said nothing about is asked, not assumed fixed.
    So is a page address, when there is a description to compare it against (``ask_urls``).

    "Fixed" must be a decision somebody made: the model (it may well say the task names this exact
    item) or the person. A silent default is wrong in the common case, because choosing from a list
    is nearly always choosing *this time's* item. Holds whether the model answered or the call
    failed, since the structural signal needs neither."""
    taken = {n.lower() for n in existing_inputs or set()} | {v["name"].lower() for v in result["values"].values() if v.get("name")}
    rows = {r["row_ref"]: r for r in merged}
    order = {ref: i for i, ref in enumerate(rows)}
    added = False
    for c in candidates:
        if not (c.get("in_set") or (ask_urls and c["kind"] == "url")) or c["ref"] in result["values"]:
            continue
        result["values"][c["ref"]] = {"verdict": "unsure", "literal": c["literal"],
                                      "name": _unique_name("", taken, _FALLBACK_NAME[c["kind"]])}
        result["questions"].append(_value_question(c, rows[c["row_refs"][0]], ""))      # asked, nothing pre-ticked
        _log(result["validation_report"], "backfill", "unmentioned_selection", c["ref"])
        added = True
    if added:
        result["questions"].sort(key=lambda q: (q["cost_rank"], order[q["row"]]))


_RETRY_NOTE = ("Your last reply could not be read. Return ONLY the JSON object described, nothing before "
               "or after it, and keep `decided` and `questions` short.")
_RETRY_CUT_OFF = ("Your last reply was cut off at the length limit. Return the whole JSON object again, shorter: "
                  "one short line per row in `detailed_summary`, and keep `decided` and `questions` short.")
_RETRY_WEAK = ("Your last reply could be read but was not good enough: {reasons}. Return the whole JSON object again "
               "and fix exactly that. Use only refs and rows that are in the input.")
_GRADE_RANK = {"unusable": 0, "weak": 1, "ok": 2}


def _grade(out: dict[str, Any], candidates: list[dict[str, Any]], told: Any) -> tuple[str, list[str]]:
    """``(grade, reasons)`` for a checked answer, from code alone. ``unusable``: nothing to build on.
    ``weak``: readable and safe, but it did not do the job (see the ``WEAK_*`` constants); one retry
    with the reasons. Otherwise ``ok``. Run before the person's recording-time answers are laid over it."""
    if not (out["goal"] or out["short_summary"] or out["values"]):
        return "unusable", ["no goal, summary or values after checking"]
    report, reasons = out["validation_report"], []
    if not out["goal"]:
        reasons.append("no goal")
    owed = sum(1 for c in candidates if c["ref"] not in told and not c.get("unsent"))
    missing = _count(report, "shape", "no_verdict")
    if owed >= WEAK_MIN_CANDIDATES and missing > WEAK_UNJUDGED_SHARE * owed:
        reasons.append(f"no verdict for {missing} of the {owed} candidates")
    else:
        # A page address or an item picked from a list left unjudged is never safe to leave as "fixed",
        # however few candidates there are, so one of them missing is asked for again too.
        unjudged = [c["ref"] for c in candidates if c["ref"] not in told and not c.get("unsent")
                    and (c["kind"] == "url" or c.get("in_set")) and c["ref"] not in out["values"]]
        if unjudged:
            reasons.append(f"no verdict for {', '.join(unjudged[:4])}, which each need one")
    invented = _count(report, "reference", "unknown_ref", "unknown_row", "duplicate_ref")
    if invented >= WEAK_REF_DROPS:
        reasons.append(f"{invented} refs or rows that are not in the recording")
    if _count(report, "shape", "no_reason"):
        reasons.append("points in `decided` with no reason")
    # The model is told what it got wrong and writes it again once; code wording is only the backstop after that.
    if _count(report, "override", "machine_words"):
        reasons.append("you wrote a web address or a code word in text meant for the person; say it in plain words")
    if _count(report, "override", "ungrounded_name"):
        reasons.append("you put a name in quotes that the recording never shows; quote only names that appear in it")
    return ("weak" if reasons else "ok"), reasons


def _attempt(caller: Caller, payload: dict[str, Any], timeout_ms: int) -> tuple[Any, list[Any], str]:
    """One model call: ``(answer or None, what the router said, why there is no answer)``. Never raises."""
    _router.detail = []
    try:
        raw = _unwrapped(caller(TASK, payload, timeout_ms))
        detail = list(getattr(_router, "detail", None) or [])
        reason = ("the model returned no answer" + (f" ({'; '.join(map(str, detail))[:200]})" if detail else ""))             if raw is None else ""
        return raw, detail, reason
    except Exception as exc:  # noqa: BLE001 -- advisory: a failed model call must never block the flow
        return None, [], f"{type(exc).__name__}: {exc}"[:300]


def _checked(raw: Any, merged: list[dict[str, Any]], candidates: list[dict[str, Any]],
             existing_inputs: set[str] | None, told: dict[str, bool]) -> tuple[dict[str, Any], str, list[str]]:
    """``(checked answer, grade, why)``: see ``_grade``. The person's recording-time answers win over the
    model's verdict and nothing is asked about a value they settled; they never make an empty reply
    look usable."""
    out = validate(raw, merged, candidates, existing_inputs, told=told)
    grade, why = _grade(out, candidates, told)
    by_ref = {c["ref"]: c for c in candidates}
    taken = {n.lower() for n in existing_inputs or set()} | {v["name"].lower() for v in out["values"].values() if v.get("name")}
    for ref, varies in told.items():
        cand, v = by_ref[ref], out["values"].get(ref)
        if v and v["verdict"] != ("varies" if varies else "fixed"):
            _log(out["validation_report"], "override", "person_hint", ref)      # the person's word beat the model's
        if varies:
            name = (v or {}).get("name") or _unique_name("", taken, _FALLBACK_NAME[cand["kind"]])
            taken.add(name.lower())
            out["values"][ref] = {"verdict": "varies", "name": name, "literal": cand["literal"]}
        else:
            out["values"][ref] = {"verdict": "fixed", "name": "", "literal": cand["literal"]}
        out["questions"] = [q for q in out["questions"] if q.get("ref") != ref]
    return out, grade, why


def understand_timeline(
    merged: list[dict[str, Any]],
    task: str = "",
    chat: str = "",
    *,
    existing_inputs: set[str] | None = None,
    hints: dict[str, Any] | None = None,
    call: Caller | None = None,
    timeout_ms: int = 120_000,
) -> dict[str, Any]:
    """The checked understanding plus ``candidates`` (each with verdict/name/literal) and
    ``source``: ``model`` (usable answer), ``fallback`` (call failed or empty), ``none`` (nothing to
    look at). ``hints`` is the recorder's ``varies`` map (what the person said while recording). A reply
    that arrives but is not ``ok`` (see ``_grade``) is asked for once more, and the better of the two is
    kept. Also saved: ``grade``, ``grade_reasons``, ``validation_report`` (what the check dropped, changed
    or added, by stage) and ``prompt_version``. Never raises."""
    from conxa_core.llm.client import TIMELINE_UNDERSTANDING_PROMPT_VERSION  # noqa: PLC0415 -- pulls in settings

    cuts: dict[str, int] = {}
    cut_labels: list[str] = []
    candidates = candidates_from_timeline(merged, cuts, cut_labels)
    result: dict[str, Any] = {"source": "none", "candidates": candidates, "goal": "", "values": {},
                              "gaps": [], "short_summary": "", "detailed_summary": [], "decided": [], "questions": [],
                              "task_starts_at": ""}
    if not _events(merged):
        return result
    result["prompt_version"] = TIMELINE_UNDERSTANDING_PROMPT_VERSION
    told = told_from_hints(candidates, hints)
    payload = build_input(merged, task, chat, candidates, told=told, existing_inputs=existing_inputs)
    if payload.get("rows_omitted"):
        result["rows_omitted"] = payload["rows_omitted"]
        print(f"[timeline_understanding] {payload['rows_omitted']} of {len(merged)} rows not sent", file=sys.stderr)
    # What the caps hid, counted so it can be said out loud instead of silently under-asking.
    limits = {**({"rows": {"total": len(merged), "omitted": payload["rows_omitted"]}} if payload.get("rows_omitted") else {}),
              **({"candidates": cuts, "left_out": [x for x in cut_labels if x][:5]} if cuts else {})}
    if limits:
        result["limits"] = limits
    caller = call or _default_call
    raw, detail, reason = _attempt(caller, payload, timeout_ms)
    checked, grade, why = _checked(raw, merged, candidates, existing_inputs, told)
    if raw is not None and grade != "ok":
        cut_off = any("truncated_output" in str(d) for d in detail)
        note = (_RETRY_CUT_OFF if cut_off else _RETRY_NOTE) if grade == "unusable" else _RETRY_WEAK.format(reasons="; ".join(why))
        result["retried_because"] = why
        raw2, detail2, reason2 = _attempt(caller, {**payload, "retry": note}, timeout_ms)
        checked2, grade2, why2 = _checked(raw2, merged, candidates, existing_inputs, told)
        if _GRADE_RANK[grade2] > _GRADE_RANK[grade]:
            raw, detail, reason, checked, grade, why = raw2, detail2, reason2, checked2, grade2, why2
            result["retried"] = True
    result.update(checked)
    result["grade"], result["grade_reasons"] = grade, why
    usable = grade != "unusable"
    result["source"] = "model" if usable else "fallback"
    if not usable:
        # Kept in understanding.json: a silent fallback cannot be diagnosed afterwards.
        result["fallback_reason"] = reason or _describe_unusable(raw, detail)
        print(f"[timeline_understanding] fell back: {result['fallback_reason']}", file=sys.stderr)
        taken = {n.lower() for n in existing_inputs or set()}
        if task.strip():
            for c in candidates:
                if c["kind"] == "url":
                    result["values"][c["ref"]] = {"verdict": "unsure", "literal": c["literal"],
                                                  "name": _unique_name("", taken, _FALLBACK_NAME["url"])}
                    row = next(r for r in merged if r["row_ref"] == c["row_refs"][0])
                    result["questions"].append(_value_question(c, row, ""))      # asked, nothing pre-ticked
                    _log(result["validation_report"], "backfill", "fallback_url_question", c["ref"])
        result["short_summary"] = f"{len(_events(merged))} recorded actions."
    _ask_about_unmentioned_selections(result, candidates, merged, existing_inputs, ask_urls=bool(task.strip()))
    for c in candidates:
        c.update(result["values"].get(c["ref"]) or {"verdict": "fixed", "name": "", "literal": c["literal"]})
    _run_audit(result, merged, task, call)
    return result


# --- the second read ------------------------------------------------------------------------

AUDIT_TASK = "clarify_audit"
MAX_AUDIT_QUESTIONS = 2
AUDIT_COST_RANK = 4                  # after the questions only the first read could see; before nothing it asks is urgent
# What the second read may name (the slots the first read's six effects do not reach). Anything else is dropped.
AUDIT_FACETS = frozenset({"input_domain", "provenance", "precondition", "postcondition", "alternatives",
                          "failure_policy", "environment", "scope", "timing"})
_SELECTOR_LIKE = re.compile(r"https?://|xpath|//\*|\[@|:nth-", re.I)


def audit_mode() -> str:
    from conxa_core.config import settings  # noqa: PLC0415 -- pulls in settings

    value = str(getattr(settings, "clarify_audit", "off") or "off").lower()
    return value if value in ("off", "shadow", "on") else "off"


def audit_timeline(merged: list[dict[str, Any]], und: dict[str, Any], *, task: str = "", call: Caller | None = None,
                   timeout_ms: int = 60_000) -> dict[str, Any]:
    """The second, adversarial read: "what would make this wrong on another day?". Returns
    ``{"questions": [...], "validation_report": {...}}``; the questions are ``note`` questions that name their
    ``facet``, checked by the same ``_checked_questions`` as the first read's (a row that exists, a prompt, two or
    three labelled choices, no guess) plus: the facet must be one of ``AUDIT_FACETS``, a row the first read already
    asked about is skipped, and anything that looks like a page address or selector is dropped. At most
    ``MAX_AUDIT_QUESTIONS``. Never raises."""
    report: dict[str, Any] = {}
    rows = {r["row_ref"]: r for r in merged}
    asked = {q["row"] for q in und.get("questions") or []}
    payload = {"goal": und.get("goal") or "", "rows": build_input(merged, task, "", [])["rows"],
               "asked": [{"row": q["row"], "kind": q["kind"]} for q in und.get("questions") or []],
               "decided": [{"row": d["row"], "text": d["text"]} for d in und.get("decided") or []]}
    try:
        raw = (call or _default_call)(AUDIT_TASK, payload, timeout_ms)
    except Exception as exc:  # noqa: BLE001 -- a second opinion is optional: a failed call changes nothing
        _log(report, "shape", "audit_call_failed", type(exc).__name__)
        return {"questions": [], "validation_report": report}
    items = raw.get("questions") if isinstance(raw, dict) else None
    facet_of_row: dict[str, str] = {}
    keep: list[dict[str, Any]] = []
    for item in items if isinstance(items, list) else []:
        if not isinstance(item, dict):
            _log(report, "shape", "malformed_item", "audit")
            continue
        facet, row = str(item.get("facet") or ""), item.get("row")
        if facet not in AUDIT_FACETS:
            _log(report, "shape", "unknown_facet", facet)
        elif row in asked:
            _log(report, "override", "audit_row_already_asked", row)
        elif _SELECTOR_LIKE.search(str(item.get("prompt") or "") + " " + json.dumps(item.get("choices") or [])):
            _log(report, "override", "audit_selector_like", row)
        else:
            facet_of_row[str(row)] = facet
            keep.append({"effect": "note", "row": row, "prompt": item.get("prompt"), "why": item.get("why"),
                         "choices": item.get("choices"), "best_guess": "", "cost_rank": AUDIT_COST_RANK})
    questions = _checked_questions(keep, rows, {}, {}, set(), report=report)[:MAX_AUDIT_QUESTIONS]
    for q in questions:
        q["facet"] = facet_of_row.get(q["row"], "")
    return {"questions": questions, "validation_report": report}


def _run_audit(result: dict[str, Any], merged: list[dict[str, Any]], task: str, call: Caller | None) -> None:
    """``shadow``: save what the second read would ask in ``result["audit"]`` and ask nothing extra. ``on``: ask it
    too. Only after a usable first read; ``off`` (the default) makes no call."""
    mode = audit_mode()
    if mode == "off" or result.get("source") != "model":
        return
    audit = audit_timeline(merged, result, task=task, call=call)
    result["audit"] = {"mode": mode, **audit}
    if mode == "on" and audit["questions"]:
        rows = {r["row_ref"]: r for r in merged}
        order = {ref: i for i, ref in enumerate(rows)}
        result["questions"] = sorted(_dedupe([*result["questions"], *audit["questions"]], rows, result["validation_report"]),
                                     key=lambda q: (q["cost_rank"], order[q["row"]]))


def review_context(session_dir: Path) -> dict[str, Any] | None:
    """What the compile's review call is told about the recording: the understanding written before
    the build, in words. ``summary_by_event`` is the line for each recorded action (by event id),
    ``settled`` the values somebody decided (the model's verdict, over-ruled by the person's answer in
    ``decisions.json``), ``decided`` the points it settled itself. ``None`` for a recording that never
    went through the understanding (the review then runs exactly as before). Never raises."""
    from conxa_compile.compiler.video_context import MERGED_FILE  # noqa: PLC0415
    from conxa_compile.conversation import decisions  # noqa: PLC0415

    root = Path(session_dir)
    try:
        und = json.loads((root / "understanding.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(und, dict):
        return None
    try:
        merged = json.loads((root / MERGED_FILE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        merged = []
    event_of_row = {r.get("row_ref"): r.get("event_id") for r in merged if isinstance(r, dict) and r.get("event_id") is not None}
    summary = {str(event_of_row[d["row"]]): str(d["text"]) for d in und.get("detailed_summary") or []
               if isinstance(d, dict) and d.get("text") and d.get("row") in event_of_row}
    answered: dict[Any, str] = {}
    for d in decisions.load(root):
        if d.get("kind") == "value" and d.get("choice") in ("varies", "fixed", "first_row"):
            # The row on top needs no input, so the build's model is not told it changes.
            answered.update({eid: "varies" if d["choice"] == "varies" else "fixed" for eid in d.get("event_ids") or []})
    settled = []
    for c in und.get("candidates") or []:
        if not isinstance(c, dict):
            continue
        verdict = next((answered[e] for e in c.get("event_ids") or [] if e in answered), c.get("verdict"))
        literal = str(c.get("literal") or "").strip()[:120]
        if literal and verdict in ("fixed", "varies"):
            settled.append({"literal": literal, "verdict": verdict})
    return {
        "goal": str(und.get("goal") or ""), "summary_by_event": summary, "settled": settled[:40],
        "decided": [str(d["text"]) for d in und.get("decided") or [] if isinstance(d, dict) and d.get("text")][:MAX_DECIDED],
    }


# --- questions ------------------------------------------------------------------------------

def questions_from_understanding(und: dict[str, Any], merged: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Clarify-shaped questions (``phase: "pre_compile"``), most important first, exactly the ones
    ``validate`` kept: nothing is added here. The first MAX_QUESTIONS are ``open``; the rest
    ``queued``. A card pre-selects ``best_guess`` but it only counts when the person presses Confirm.
    Answers become decisions (decisions.py), not edits."""
    rows = {r["row_ref"]: r for r in merged}
    cands = {c["ref"]: c for c in und.get("candidates") or []}
    out: list[dict[str, Any]] = []
    for q in und.get("questions") or []:
        extra: dict[str, Any] = {**({"facet": q["facet"]} if q.get("facet") else {})}      # the second read names its slot
        qid = f"{q['kind']}:{q['row']}"
        if q["kind"] == "value":
            c = cands.get(q["ref"])
            if c is None or not c.get("name"):
                continue
            qid = f"value:{q['ref']}"
            extra["items"] = [{"ref": c["ref"], "name": c["name"], "literal": c["literal"], "recorded": c["recorded"],
                               "kind": c["kind"], "event_ids": c.get("event_ids") or []}]
        out.append(_question(
            q["kind"], qid, q["prompt"], "", [dict(c) for c in q["choices"]],
            phase="pre_compile", best_guess=q["best_guess"], row_ref=q["row"],
            event_ids=[q["event_id"]] if q.get("event_id") is not None else [],
            target=rows.get(q["row"], {}).get("target") or "", page=page_name(rows.get(q["row"], {})), **extra))
    for n, q in enumerate(out):
        q["status"] = "open" if n < MAX_QUESTIONS else "queued"
    return out
