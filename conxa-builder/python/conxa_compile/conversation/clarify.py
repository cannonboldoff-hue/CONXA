"""Clarify: a few questions after compile, answered through existing mutations (BUILD-32).

The compiler decides, on its own, things only the person who recorded the task knows: is a typed
value fixed or an input, is a pop-up always dismissable or a one-off, may a file upload ship with a
path that exists only on this computer, should a person confirm before something that can't be
undone. This module finds those places in a *compiled* skill document and asks — at most
``MAX_QUESTIONS``, one at a time, never blocking: an unanswered question keeps the compiler's
default.

Two rules this module exists to keep:

- **Questions are not part of the skill.** They live in ``clarify.json`` beside it, so a compile
  nobody answers is byte-identical to one that never asked (the BUILD-25 rule).
- **An answer only ever becomes an existing mutation.** ``plan_answer`` returns a list of ops —
  ``patch`` (the gated ``cmd_patch_step``), ``insert_review``, ``confirm_optional``
  (``confirm_optional_interstitial`` → the shared ``build_try_dismiss_from_hint`` builder),
  ``drop_inputs`` — that the command handler runs through the commands a reviewer would use. The
  model never writes a selector, and no answer reaches ``target`` or ``identity_bundle``.

Everything here is pure (the recorded-event lookup is injected), so it is unit-testable.
"""

from __future__ import annotations

import datetime
import json
import os
import re
from typing import Any, Callable

from conxa_compile.compiler.input_binding import input_name
from conxa_compile.display_text import clean_name
from conxa_compile.compiler.action_semantics import MIN_JUDGEMENT_CONFIDENCE
from conxa_compile.compiler.step_key import step_keys
from conxa_compile.compiler.identity_bundle import _OPTION_CONTENT_TAGS
from conxa_compile.editor.step_path import body_address, split_body_address
from conxa_core.config import settings
from conxa_core.models.step_identity import child_step_lists
from conxa_core.models.prose_binding import readable as _readable
from conxa_core.models.prose_binding import say_text

MAX_QUESTIONS = 5
MAX_KNOWN_POPUP_QUESTIONS = 2
_ASSERTION_TYPES = {"text_present", "url_changed", "url_pattern", "state_changed"}
# popup sits before confirm: whether a box shows up at all comes before who approves closing it (PG-24).
# done_when sits before confirm_row: locking an irreversible step to a row is refused until the step has an outcome check.
_PRIORITY = {
    "human_check": -3, "not_variable": -2.5, "prefilled": 1.9, "unsupported": -2, "coverage": -1, "repeat_rows": -0.5, "upload": 0, "fork": 1, "fork_then": 1.2, "known_popup": 1.5, "confirm": 2, "confirm_row": 2.2, "pick_match": 2.3, "chosen_values": 2.5,
    "dropped_value": 2.6, "position_capture": 2.4, "test_followup": 2.7, "values": 3, "relative_date": 3.1, "skip_when_empty": 3.2, "missing_item": 3.3, "repeat_typed": 3.4, "output": 3.5, "popup": 1.95, "done_when": 2.1,
}
# Ledger passes whose dropped events live on inside a merged step (their value is kept), so a
# value on one of them is not "lost" and is never asked about. "not_from_user" is the page's own
# script (recorder `origin`), which the person never typed or chose, so it is never asked about either.
# "typed_over" is text the person replaced in the same box (compiler/build.py::_mark_typed_over): the final value stands.
_MERGE_PASSES = frozenset({"choice_collapsed", "date_collapsed", "not_from_user", "login_page", "typed_over", "search_hop", "before_task"})
SourceLookup = Callable[[dict[str, Any]], "dict[str, Any] | None"]


# ── naming ──────────────────────────────────────────────────────────────────────────────────


def _action_name(step: dict[str, Any]) -> str:
    a = step.get("action")
    return str(a if isinstance(a, str) else (a or {}).get("action") or "").lower()


_LABEL_FIELDS = ("inner_text", "aria_label", "title", "alt", "placeholder", "value_label", "label_text")
_LABELLED_VERBS = {
    "click": "Click", "dblclick": "Double-click", "right_click": "Right-click", "hover": "Hover over",
    "fill": "Type into", "type": "Type into", "select": "Choose in", "select_option": "Choose in",
    "set_checkbox": "Tick", "set_radio": "Choose", "extract": "Read",
}
_PLAIN_ACTIONS = {
    "scroll": "Scroll the page", "upload_intent": "Choose the file to upload", "upload": "Upload a file",
    "tab_switch": "Switch to another tab", "tab_open": "A new tab opens", "handover": "A person takes over",
    "dialog_accept": "Answer the pop-up message with OK", "dialog_dismiss": "Answer the pop-up message with Cancel",
}


def _action_title(step: dict[str, Any]) -> str:
    """This one action in words, built in code from what was recorded: the verb plus the label the
    item showed (``Click “New”``), or the page opened. Never a selector. "" when nothing fits."""
    act = _action_name(step)
    if act in _PLAIN_ACTIONS:
        return _PLAIN_ACTIONS[act]
    if act == "agent_span":
        from conxa_compile.editor.patch_gate import is_confirm_only_span

        # Only the confirm-only question asks a person; any other span is the agent working (WF-13).
        return "A person confirms before the next step" if is_confirm_only_span(step) else "The AI agent does a part on its own"
    if act in ("navigate", "goto"):
        url = re.sub(r"^\w+://(www\.)?", "", str(step.get("url") or "")).split("?")[0].rstrip("/")
        return f"Go to {url[:60]}" if url else ""
    if act in _LABELLED_VERBS:
        fp = (step.get("identity_bundle") or {}).get("fingerprint") or {}
        # A dropdown's inner text is its whole option list ("12345 12456 …"), not its name.
        fields = _LABEL_FIELDS[1:] if {str(fp.get("tag") or "").lower(), str(fp.get("role") or "").lower()} & _OPTION_CONTENT_TAGS \
            else _LABEL_FIELDS
        label = clean_name(next((fp.get(f) for f in fields if str(fp.get(f) or "").strip()), "")).rstrip(" :")
        return f"{_LABELLED_VERBS[act]} {_quoted(label)}" if label else ""
    return ""


# An input that is a file, not words: never asked about as a value.
_FILE_INPUT = re.compile(r"file_path|recorded_file(_\d+)?")


def _recorded_files(event: dict[str, Any], session_id: str) -> tuple[str, list[str]]:
    """What a recorded file pick can be sent again by, and the files' names. The page tells names only, so the first part
    is "" unless Studio's own picker noted on this computer where the files are. It is a reference to that note, never the
    path: the question and the workflow go to other computers (PG-20)."""
    from conxa_compile.compiler.upload_binding import is_recorded_file_metadata, recorded_file_values, upload_recorded_filenames

    value = str((event.get("action") or {}).get("value") or "")
    pick = (event.get("extras") or {}).get("file_pick")
    pick_id = str(pick.get("pick_id") or "") if isinstance(pick, dict) else ""
    ref = f"{session_id}/{pick_id}"
    here = bool(recorded_file_values([{"id": "file", "recorded_file": ref}], settings.data_dir))
    names = upload_recorded_filenames(value)
    if not names and value and not is_recorded_file_metadata(value) and value != "[]":
        names = [os.path.basename(value.replace("\\", "/"))]
    return (ref if here else ""), names


def step_name(step: dict[str, Any]) -> str:
    """What a person would call this step: never a number, never a selector. One action, one name:
    a step nothing described is named from its own action, not from the steps around it."""
    own = str(step.get("semantic_description") or "").strip()
    if not own or own == str(step.get("intent") or "").strip():     # the bare intent token is not a description
        own = _action_title(step)
    hints = step.get("handler_hints") if isinstance(step.get("handler_hints"), dict) else {}
    times = int(hints.get("repeat_count") or 1)
    suffix = f" ({times} times)" if times >= 3 else ""   # a click kept as "do this N times" says so
    for text in (own, str(step.get("intent") or "").strip()):
        if text:
            text = _readable(re.sub(r"^Step \d+:\s*", "", text))
            if "_" in text and " " not in text:
                text = text.replace("_", " ")
            if len(text) > 80:   # cut at a word, and say so, never mid-word with an open bracket (BUG-16)
                text = text[:80].rsplit(" ", 1)[0].rstrip(" ,(“\"") + "…"
            return text[:1].upper() + text[1:] + suffix
    return _action_name(step).replace("_", " ").capitalize() or "This step"


def _humanize(binding: str) -> str:
    words = [w for w in binding.split("_") if w]
    half = len(words) // 2
    if half and len(words) == half * 2 and words[:half] == words[half:]:
        words = words[:half]  # an item named by its owner and itself ("markdown_it_markdown_it") reads once
    return " ".join(words).capitalize()


def _address_from_pattern(pattern: str) -> str:
    """A compiled address pattern (generalize_url_pattern) the way a person reads an address:
    ``^https://shop\\.test/users/[^/?#]+`` -> ``shop.test/users/…``."""
    text = re.sub(r"\[\^[^\]]*\][+*]", "…", pattern.strip().lstrip("^").rstrip("$"))
    text = re.sub(r"^https?://", "", text.replace("\\", ""))
    return _readable(text).strip()


# Buttons whose only job is to close something that may not be there next time. Used only to decide whether to ASK
# (owner, 2026-12-10); the person's answer decides, nothing is made optional on these words alone.
_DISMISS_CLICK = re.compile(
    r"^((close|dismiss|hide)\b[\w ,'’-]{0,30}|not now|no,? thanks|maybe later|remind me later|got it|skip|later|x|×|✕"
    r"|(accept|allow|agree to|reject|decline)( all)?( optional)?( cookies?)?|(accept |allow )?only (necessary|essential)( cookies?)?"
    r"|(necessary|essential) only)[ .!]*$", re.IGNORECASE)   # a cookie or notice banner reads this way too (BUG-06)


def _judged_closes_notice(step: dict[str, Any]) -> bool:
    """The second opinion read this click as closing a tour, welcome notice or banner that may show only once, and a
    step that can be undone (owner, 2026-12-17). A suggestion to ask, nothing more: only the person's answer makes it
    optional, and a step that cannot be undone, or that a person called so, is never asked about."""
    semantic = (step.get("signals") or {}).get("semantic")
    judgement = semantic.get("effect_judgement") if isinstance(semantic, dict) else None
    if not isinstance(judgement, dict) or judgement.get("kind") != "closes_notice" or judgement.get("reversible") is not True:
        return False
    try:
        confident = float(judgement.get("confidence")) >= MIN_JUDGEMENT_CONFIDENCE
    except (TypeError, ValueError):
        confident = False
    return confident and judgement.get("person") != "irreversible" and not _is_irreversible(step)


def is_dismiss_click(step: dict[str, Any]) -> bool:
    """A plain click that closes something a later run may not see: its own label reads as "close this", or the second
    opinion judged it a one-time tour or notice (both only decide whether to ASK)."""
    if _action_name(step) not in ("click", "dblclick") or step.get("branch"):
        return False
    match = re.match(r"^Click “(.+)”$", _action_title(step))
    return bool(match and _DISMISS_CLICK.match(match.group(1).strip())) or _judged_closes_notice(step)


def _doubted(step: dict[str, Any]) -> bool:
    """The second opinion doubts this click belongs in every run (owner, 2026-12-26). Only ever a reason to ask."""
    semantic = (step.get("signals") or {}).get("semantic")
    return isinstance(semantic, dict) and semantic.get("maybe_not_every_time") is True and step.get("consequence") != "irreversible"


def page_name(step: dict[str, Any]) -> str:
    """Where a step (or a timeline row) happens, as a person reads an address: no scheme, no query."""
    # A built step keeps the page it was done on in its signals; only one that opens a page has an address of its own (PG-44).
    url = str(step.get("url") or ((step.get("signals") or {}).get("context") or {}).get("page_url") or "")
    return re.sub(r"^https?://(www\.)?", "", url.split("?")[0].split("#")[0]).rstrip("/")[:80] if url.startswith("http") else ""


_FINISHES_A_PANEL = re.compile(r"^(done|ok|apply|save|create|confirm|select|set)\b", re.I)


def is_own_panel(steps: list[dict[str, Any]], i: int) -> bool:
    """Step ``i`` finishes a panel the person's own earlier click opened (a date picker's Done, a form's Create): it is
    not a popup that may or may not show up (T-UX-29, T-UX-37). Only for buttons that finish something: a "No thanks"
    on a banner that happened to appear after a click is still asked about."""
    match = re.match(r"^Click “(.+)”", _action_title(steps[i]))
    if not (match and _FINISHES_A_PANEL.match(match.group(1).strip())):
        return False
    return any(str((s.get("signals") or {}).get("post_condition_effect") or "") == "dialog_opened"
               for s in steps[max(0, i - 8):i])


def _quoted(text: str) -> str:
    """``“text”`` for a person, without doubling the quotes when ``readable`` already added them
    (a target that is only a ``{{token}}`` comes back already quoted)."""
    shown = _readable(text)[:60].strip()
    return shown if shown.startswith("“") and shown.endswith("”") and shown.count("“") == 1 else f"“{shown}”"


def _steps(doc: dict[str, Any]) -> list[dict[str, Any]]:
    block = ((doc.get("skills") or [{}])[0]) or {}
    return [s for s in block.get("steps") or [] if isinstance(s, dict)]


def go_ahead_keys(workflow_id: str, doc: dict[str, Any] | None) -> set[str]:
    """Step keys of steps that can't be undone where the person answered "No, just go ahead" to "should someone say yes
    first". A test and every run honour it. Only a step still marked irreversible counts: an answer about a step that
    has since become something else settles nothing."""
    try:
        from conxa_compile.conversation import clarify_store

        steps = _steps(doc or {})
        live = {k for k, s in zip(step_keys(steps), steps) if s.get("consequence") == "irreversible"}
        return {k for q in (clarify_store.load(workflow_id) or {}).get("questions") or []
                if q.get("kind") == "confirm" and q.get("status") == "answered" and (q.get("answer") or {}).get("choice") == "no"
                for k in q.get("step_keys") or [] if k in live}
    except Exception:  # noqa: BLE001 -- without it the run simply asks, which is the safe side
        return set()


# ── generation ──────────────────────────────────────────────────────────────────────────────


# How a recorded place in a list is said ("Always the first result?"); entity_binding.py binds no place beyond these.
_ORDINALS = ("first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth")


def _question(kind: str, qid: str, title: str, body: str, choices: list[dict[str, Any]], *, multi: bool = False,
              step_keys_: list[str] | None = None, **extra: Any) -> dict[str, Any]:
    return {
        "id": qid, "kind": kind, "title": title, "body": body, "choices": choices, "multi": multi,
        "step_keys": step_keys_ or [], "status": "open", "answer": None, "receipt": "", **extra,
    }


def unsupported_sentence(dropped: list[dict[str, Any]] | None) -> str:
    """The plain line for drawing and dragging the recording could not keep ('' when there was none). Code-written, so a
    summary can never claim they are in the workflow (WF-8 8.12, BUILD-110 (7))."""
    n = sum(1 for d in dropped or [] if isinstance(d, dict) and d.get("pass") == "unsupported")
    if not n:
        return ""
    return (f"Dragging, and drawing, clicking or pressing keys in a drawing area, can’t be recorded yet, so "
            f"{'this action was' if n == 1 else f'these {n} actions were'} left out. The workflow won’t do them.")


# Ledger passes for actions the build lost: one no compile pass kept a record of (compiler/build.py::_record_unaccounted)
# or a step the package cannot carry (build.py::record_unbuildable). Never silent: named to the person, who must answer.
LOST_PASSES = frozenset({"unaccounted", "not_buildable"})


def lost_sentence(dropped: list[dict[str, Any]] | None) -> str:
    """The plain line naming each recorded action the workflow lost ('' when there was none), BUILD-23/24. Built in code
    from what was recorded (the action and the label the item showed), never a selector or a step number."""
    lost = [d for d in dropped or [] if isinstance(d, dict) and d.get("pass") in LOST_PASSES]
    if not lost:
        return ""
    names = []
    for d in lost[:5]:
        act, label = str(d.get("action") or ""), str(d.get("target") or "").strip()
        verb = _LABELLED_VERBS.get(act, "")
        name = f"{verb} {_quoted(label)}" if verb and label else _PLAIN_ACTIONS.get(act) or verb or "one more action"
        names.append(name[:1].lower() + name[1:])
    more = f", and {len(lost) - 5} more" if len(lost) > 5 else ""
    return (f"Something you did while recording could not be kept, so the workflow won’t do it: "
            f"{'; '.join(names)}{more}.")


def human_check_sentence(dropped: list[dict[str, Any]] | None) -> str:
    """The plain line for a robot check ("I'm not a robot") the recording could not keep ('' when there was none).
    Code-written, so no summary can say the workflow gets past it (WF-8 8.13)."""
    if not any(isinstance(d, dict) and d.get("pass") == "human_check" for d in dropped or []):
        return ""
    return "A robot check (like “I’m not a robot”) can’t be done automatically, so it was left out."


# Kinds where the same question about several steps is one card with a row per step (owner, 2026-12-26). The questions
# stay one per step behind it, so what reads an answer per step is unchanged. Value: (ticked, unticked) choice ids; None =
# each row offers its own choices.
_ONE_CARD: dict[str, tuple[str, str] | None] = {"confirm": ("yes", "no"), "confirm_before": ("confirm", "no_confirm"),
                                                "popup": None, "popup_dismiss": None}


def same_card(question: dict[str, Any], questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The unanswered questions that go on one card with this one, itself first; only itself when there is no other."""
    if question.get("kind") not in _ONE_CARD:
        return [question]
    return [question, *(q for q in questions if q is not question and q.get("kind") == question["kind"]
                        and q.get("status") in ("open", "queued"))]


def one_card(members: list[dict[str, Any]]) -> dict[str, Any]:
    """Title, body and rows of the card for ``members``. Doubtful steps start ticked, so not touching a row keeps it asking."""
    ticks = _ONE_CARD[members[0]["kind"]]
    seen: dict[tuple[str, str], int] = {}
    rows = []
    for q in members:
        name = str(q.get("step_name") or (q.get("target") and _quoted(q["target"])) or q["title"])
        where = str(q.get("page") or "")
        n = seen[name, where] = seen.get((name, where), 0) + 1
        rows.append((q, name, " · ".join(filter(None, (where, f"time {n}" if n > 1 else "")))))
    if ticks:
        return {"title": "Which of these steps can’t be undone?", "multi": True,
                "body": "A ticked step stops and asks for a yes before it happens. An unticked one goes ahead on its own.",
                "choices": [{"id": q["id"], "label": name, "detail": where, "selected": True} for q, name, where in rows]}
    return {"title": "How often should each of these happen?", "multi": True, "body": "Pick one answer for each step.",
            "choices": [{**c, "id": f"{q['id']}={c['id']}", "group": name, "group_detail": where, "row": q["id"]}
                        for q, name, where in rows for c in q["choices"]]}


def split_answer(members: list[dict[str, Any]], selected: list[str]) -> list[dict[str, Any]] | None:
    """One answer per member from what was ticked on the shared card; None when a row has no answer, or more than one."""
    ticks = _ONE_CARD[members[0]["kind"]]
    if ticks:
        return [{"choice": ticks[0] if q["id"] in selected else ticks[1]} for q in members]
    out = []
    for q in members:
        picked = [c["id"] for c in q["choices"] if f"{q['id']}={c['id']}" in selected]
        if len(picked) != 1:
            return None
        out.append({"choice": picked[0]})
    return out


def shared_receipt(members: list[dict[str, Any]], receipts: list[str]) -> str:
    """What was decided, step by step: "Someone approves it first: Send, Delete. ..."."""
    said: dict[str, list[str]] = {}
    for q, r in zip(members, receipts):
        said.setdefault(r, []).append(str(q.get("step_name") or q.get("target") or q["title"]))
    return ". ".join(f"{r}: {', '.join(names)}" for r, names in said.items())


# How often, in the person's own words. "Once" is "Just once": it must never be read as "Every time" (owner, 2026-12-26).
_OFTEN_WORDS = {"once": "drop", "one time": "drop", "this time": "drop", "sometimes": "dismiss", "every time": "every",
                "each time": "every", "always": "every"}


def often_from_words(question: dict[str, Any], text: str) -> str | None:
    """The choice id plain words name on a "how often" question, or None. A card asked before "every" had its own id
    keeps the old one ("once")."""
    ids = {str(c.get("id")) for c in question.get("choices") or [] if isinstance(c, dict)}
    if "drop" not in ids or "dismiss" not in ids:
        return None
    said = " ".join(w for w in _WORD_SPLIT.split(str(text).lower()) if w and w not in ("just", "only", "the"))
    pick = _OFTEN_WORDS.get(said)
    if pick == "every" and "every" not in ids:
        return next((i for i in ("once", "keep") if i in ids), None)
    return pick


def rows_from_words(members: list[dict[str, Any]], text: str) -> list[str] | None:
    """What typed words tick on the shared card, or None when they are not plain: never a guess about a step that can't
    be undone. "all", "none", "only Send", "all except Send"; for how often, one answer for every row ("all sometimes").
    A name alone ("Send") says nothing about the other rows, so it is not enough."""
    if words_unusable({"multi": True}, text):
        return None
    low = " ".join(str(text).lower().split())
    said = [w for w in _WORD_SPLIT.split(low) if w]
    words = set(said) - _FILLER_WORDS
    every, none = bool(words & _ALL_WORDS), bool(words & _NONE_WORDS)
    if not _ONE_CARD[members[0]["kind"]]:
        choice = often_from_words(members[0], " ".join(w for w in said if w not in _ALL_WORDS | {"of", "them", "these"})) if every else None
        return [f"{q['id']}={choice}" for q in members] if choice else None
    if every != none and not words - _ALL_WORDS - _NONE_WORDS:
        return [q["id"] for q in members] if every else []
    exceptions = re.split(r"\b(?:except|but not|apart from)\b", low)
    if none or len(exceptions) > 2 or (len(exceptions) == 1 and (words & _NO_WORDS or not {"only", "just"} & set(said))):
        return None
    names = {q["id"]: re.sub(r"(?i)^(?:click|double-click|press|choose|select|pick|type|enter|tick|open|upload) ", "", str(q.get("step_name") or q.get("target") or "")).strip(" “”\"").lower() for q in members}
    # Every word must be read, and one name must mean one row. Longest first: "Send invoice" is not also "Send".
    left, named = exceptions[-1], []
    for i, name in sorted(names.items(), key=lambda n: -len(n[1])):
        found = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", " ", left) if name else left
        if found != left or (name and name in [names[n] for n in named]):
            named.append(i)
            left = found
    unread = {w for w in _WORD_SPLIT.split(left) if w} - _FILLER_WORDS - _YES_WORDS - {"ask", "before", "for"}
    if not named or unread or len({names[i] for i in named}) != len(named):
        return None
    if len(exceptions) == 1:
        return [q["id"] for q in members if q["id"] in named]
    return [q["id"] for q in members if q["id"] not in named] if {w for w in _WORD_SPLIT.split(exceptions[0]) if w} & _ALL_WORDS else None


ForkCopy = Callable[[dict[str, Any]], "str | None"]


def _fork_question(key: str, state: dict[str, Any], fork_copy: ForkCopy | None, fork_states: list[Any] | None = None) -> dict[str, Any]:
    """The question about one popup state of an outcome fork. Every choice is a fixed fact from the
    compiled fork; ``fork_copy`` (a model, optional) may only reword the title line."""
    sig = state.get("signature") or {}
    popup = str(sig.get("title") or "a popup")
    options = [o for o in state.get("options") or [] if isinstance(o, dict)]
    choices: list[dict[str, Any]] = []
    for o in options:
        detail = []
        if o.get("recorded"):
            detail.append("This is what you clicked while recording.")
        if o.get("role") == "consequential":
            detail.append("Careful: this can change or delete things. If you pick it, it will happen on its own, without asking anyone.")
        # The button pressed while recording comes first: it is what the person showed (PG-23).
        choices.insert(0 if o.get("recorded") else len(choices),
                       {"id": f"option:{o['id']}", "label": str(o.get("label") or o["id"]), "detail": " ".join(detail)})
    recorded = next((o for o in options if o.get("recorded") and o.get("steps")), None)
    if recorded is not None and len([s for s in (fork_states or []) if isinstance(s, dict)]) == 1:
        label = str(recorded.get("label") or recorded["id"])
        choices.append({
            "id": "always", "label": f"It shows up every time: always click \u201c{label}\u201d",
            "detail": ("Careful: this can change or delete things. " if recorded.get("role") == "consequential" else "")
            + "It becomes an ordinary step. If the popup does not show up, the run stops there.",
        })
    choices += [
        {"id": "by_input", "label": "Let whoever uses it decide each time",
         "detail": "They get a question to answer before it starts, so it can go a different way each time."},
        {"id": "ask_human", "label": "Stop and ask a person each time", "detail": "It waits on the popup until someone tells it what to do."},
        {"id": "stop", "label": "Stop completely", "detail": "Treat this popup as a problem and end here."},
    ]
    # A box with no title of its own is named by its buttons: "a message box called “a popup”" read as nonsense (WF-4 A).
    title = (f"A message box called “{popup}” can pop up here. What should happen when it does?" if sig.get("title")
             else f"A message box{_with_buttons(sig.get('button_labels'))} can pop up here. What should happen when it does?")
    if fork_copy is not None:
        try:
            reworded = fork_copy({
                "popup_title": popup,
                "buttons": [str(b) for b in sig.get("button_labels") or []],
                "message_hint": " ".join(sig.get("message_tokens") or [])[:120],
                "fallback": title,
            })
        except Exception:  # noqa: BLE001 -- wording only, never fail a compile over it
            reworded = None
        if reworded and str(reworded).strip():
            title = str(reworded).strip()
    return _question(
        "fork", f"fork:{key}:{state['id']}", title,
        "You saw this message box while recording, but it might not always show up. Tell me what to do when it does. If it doesn\u2019t show up, I\u2019ll just carry on.",
        choices, step_keys_=[key], fork_state_id=state["id"],
        input_name="on_" + (re.sub(r"[^a-z0-9]+", "_", popup.lower()).strip("_") or "popup")[:40],
        # Context for the wording call only (the popup's own buttons); nothing reads it back as a choice.
        popup_buttons=[str(b) for b in sig.get("button_labels") or []][:6],
    )


def _fork_then_question(key: str, state: dict[str, Any]) -> dict[str, Any] | None:
    """Asked once a popup is left to the person running it (or to a person): what should happen if they
    pick something OTHER than what was recorded. The recorded choice rejoins the recorded steps by
    definition; any other choice may leave the page somewhere the rest of the steps do not fit. Choices
    are fixed facts; the answer becomes ``then`` on those options."""
    options = [o for o in state.get("options") or [] if isinstance(o, dict) and o.get("id")]
    others = [o for o in options if not o.get("recorded") and not o.get("then")]
    if not others:
        return None
    sig = state.get("signature") or {}
    popup = str(sig.get("title") or "a popup")
    recorded = next((str(o.get("label") or o["id"]) for o in options if o.get("recorded")), "")
    names = ", ".join(f"“{o.get('label') or o['id']}”" for o in others[:3])
    return _question(
        "fork_then", f"fork_then:{key}:{state['id']}",
        f"If someone picks {names} instead{f' of “{recorded}”' if recorded else ''}, do the next steps still make sense?",
        (f"The “{popup}” message box" if sig.get("title") else "This message box") + " can go different ways. You only recorded one of them, so I can\u2019t be sure the steps after it fit the others.",
        [
            {"id": "same", "label": "Yes, carry on with the same steps", "detail": "It continues exactly as recorded after any choice."},
            {"id": "stop", "label": "No, stop there", "detail": "If someone picks another choice, the choice is made and the run stops. Nothing after it runs."},
            {"id": "end", "label": "No, that finishes the job", "detail": "If someone picks another choice, the run ends there and counts as done."},
        ],
        step_keys_=[key], fork_state_id=state["id"], other_option_ids=[o["id"] for o in others],
    )


def _with_buttons(labels: Any) -> str:
    """ " with the buttons “Yes, Delete” and “No, Cancel”" for a box with no title, or "" when it has no buttons."""
    names = [f"“{str(l).strip()}”" for l in (labels or []) if str(l).strip() and str(l).strip() not in ("×", "x", "X")][:3]
    if not names:
        return ""
    return f" with the button{'s' if len(names) > 1 else ''} " + (" and ".join([", ".join(names[:-1]), names[-1]]) if len(names) > 1 else names[0])


def _known_popup_question(key: str, name: str, popup: dict[str, Any]) -> dict[str, Any]:
    """A popup the app map saw after this same step in other workflows. Fixed wording: the map holds
    no model-written text, and the only things offered are adding it (asks a person by default) or not."""
    title = str(popup.get("title") or "")
    labels = [str(l) for l in popup.get("button_labels") or []][:4]
    called = f" called “{title}”" if title else _with_buttons(labels)
    return _question(
        "known_popup", f"known_popup:{key}:{popup.get('id')}",
        f"Your other workflows sometimes see a message box{called} after “{name}”. Should this one be ready for it too?",
        f"It has these buttons: {', '.join(labels)}. It didn’t appear while you recorded this one, but it could show up when someone really uses it.",
        [
            {"id": "add", "label": "Yes, be ready for it", "detail": "If it shows up, a person gets asked what to do. If not, it carries on. This adds a short pause at this step."},
            {"id": "skip", "label": "No, skip it", "detail": "If it ever shows up, it will stop and ask a person for help."},
        ],
        step_keys_=[key], popup=popup,
    )


def _coverage_question(note: str) -> dict[str, Any]:
    return _question(
        "coverage", "coverage", "Does this cover everything you wanted?",
        f"{note} If a part is missing, add it now, before you try it out. That way the try-out checks the whole job.",
        [
            {"id": "complete", "label": "Yes, that’s everything", "detail": "The recording shows what I wanted."},
            {"id": "incomplete", "label": "No, a part is missing", "detail": "Tell me in the chat what\u2019s missing, or add or record it in the editor."},
        ],
    )


def _search_given_up(steps: list[dict[str, Any]], i: int) -> bool:
    """Text typed into a search list that was closed with Escape right after, so nothing was picked by it: a run gains
    nothing from asking for it, so it is not suggested as "different every time" (PG-26)."""
    typed_in = (steps[i].get("identity_bundle") or {}).get("fingerprint") or {}
    after = steps[i + 1] if i + 1 < len(steps) else {}
    key = after.get("value")
    return (_action_name(steps[i]) in ("type", "fill") and str(typed_in.get("role") or "").lower() in ("combobox", "searchbox")
            and _action_name(after) == "keyboard_shortcut" and "escape" in str(key or "").lower())


def _step_acts(doc: dict[str, Any]) -> dict[str, tuple[set[str], str]]:
    """What each step, nested ones too, acts by: the inputs it uses, and the text of what it types, opens, and finds its
    element or row by. Words that only describe the step do not count."""
    from urllib.parse import unquote

    from conxa_core.models.step_identity import step_id_of

    out: dict[str, tuple[set[str], str]] = {}

    def walk(steps: list[Any], keys: list[str]) -> None:
        for key, step in zip(keys, steps):
            acts = unquote(json.dumps([step.get(k) for k in ("value", "url", "identity_bundle", "entity_binding")],
                                      default=str, ensure_ascii=False))
            bound = {str(step["input_binding"])} if step.get("input_binding") else set()
            row = step.get("entity_binding") or {}
            by_place = {"#place"} if row.get("confirmed") and row.get("position") and not row.get("identifier") else set()
            out[key] = (bound | by_place | set(re.findall(r"\{\{\s*(\w+)", acts)), acts.casefold())
            for _, body in child_step_lists(step):
                body = [s for s in body if isinstance(s, dict)]
                walk(body, [step_id_of(s) or "" for s in body])

    top = _steps(doc)
    walk(top, step_keys(top))
    return out


def not_variable_settled(question: dict[str, Any], doc: dict[str, Any] | None) -> bool:
    """Whether the workflow itself now answers a ``not_variable`` question: every step it names is gone, or acts by an
    input it did not use when the question was asked and no longer names the recorded item. Anything else, an unrelated
    change included, settles nothing."""
    keys = question.get("step_keys") or []
    if not keys or doc is None or any("#" in k for k in keys):   # a derived key changes with the step: absence proves nothing
        return False
    now, before = _step_acts(doc), question.get("inputs_before") or {}
    item = json.dumps(str(question.get("recorded_item") or ""), ensure_ascii=False)[1:-1].casefold()
    return all(k not in now or (now[k][0] - set(before.get(k) or []) and not (item and item in now[k][1])) for k in keys)


def first_row_choice(first_row: dict[str, Any] | None) -> list[dict[str, Any]]:
    """The "Always the first row" option (owner, 2026-12-25), or none when the recorded page does not prove a list
    (compiler/first_row.py). Its words say what it rests on: the list's order, which is the site's or the person's."""
    return [{"id": "first_row", "label": "Always the first row", "detail": (
        "Whatever is on top of the list that day. It is the newest only if the list is sorted newest first. If the list is "
        "empty, it stops.")}] if first_row else []


def not_variable_question(value: dict[str, Any], step_keys_: list[str], doc: dict[str, Any] | None = None,
                          first_row: dict[str, Any] | None = None) -> dict[str, Any]:
    """The person said "different every time" and the build could not do it (PG-17). Left at a chat line, the workflow
    could be approved and then quietly repeat the recorded item, so it is a question: only the person may say the
    recorded one is right after all, or that it is always the row on top. Until one is taken, test and approve wait."""
    item = " ".join(str(value.get("literal") or "").split())[:80]
    acts = _step_acts(doc or {})
    return _question(
        "not_variable", f"not_variable:{value['ref']}", "One part can’t change each time yet",
        f"You said “{item}” is different every time. I couldn’t build that, so this workflow would use that same one on every "
        "run, even when there is a newer one. If that is wrong, don’t use it for this task: record it again another way, "
        "or tell me here what to change.",
        [*first_row_choice(first_row),
         {"id": "fixed", "label": "Always use the one I recorded", "detail": "Every run uses that same one, never another."}],
        step_keys_=step_keys_, **({"first_row": first_row} if first_row else {}), recorded_item=str(value.get("literal") or ""),
        inputs_before={k: sorted(acts[k][0]) for k in step_keys_ if k in acts},
    )


def _chosen_values_question(understanding: dict[str, Any]) -> dict[str, Any] | None:
    """Recorded values that aren't typed text (a page address, a record identifier) and that the
    person's own description suggests change each run. ``varies`` is pre-ticked, ``unsure`` is listed
    unticked, and anything judged ``fixed`` is not asked — infer what is clear, ask only what isn't."""
    cands = [c for c in understanding.get("candidates") or []
             if isinstance(c, dict) and c.get("supported") and c.get("verdict") in ("varies", "unsure") and c.get("name")]
    if not cands:
        return None
    limits = [str(c.get("recorded") or "") for c in understanding.get("candidates") or []
              if isinstance(c, dict) and c.get("kind") == "click" and not c.get("supported")
              and c.get("verdict") in ("varies", "unsure")]
    body = "Tick the ones that are different every time. Whoever uses this will type them in. Anything you leave unticked stays exactly as you recorded it."
    if limits:
        body += " I can\u2019t make a clicked item change yet, so these stay the same as you recorded: " + ", ".join(f"“{l}”" for l in limits[:3]) + "."
    kinds = {"url": "Web address", "row": "Item in a list", "click": "Something you clicked"}
    return _question(
        "chosen_values", "chosen_values", "Which of these are different every time?", body,
        [{"id": c["ref"], "label": _humanize(c["name"]),
          "detail": f"{kinds.get(c['kind'], 'Value')}: {str(c.get('literal') or c.get('recorded'))[:60]}",
          "selected": c["verdict"] == "varies"} for c in cands],
        multi=True, step_keys_=sorted({k for c in cands for k in c.get("step_keys") or []}),
        items=[{"ref": c["ref"], "name": c["name"], "literal": c["literal"], "recorded": c["recorded"],
                **({"kind": "click"} if c["kind"] == "click" else {})} for c in cands],
        recorded={c["name"]: c["literal"] for c in cands},
    )


def test_followup_question(doc: dict[str, Any], step_key: str, tested_inputs: dict[str, Any]) -> dict[str, Any] | None:
    """After a failed test: the failing step typed an input whose test value differs from the
    recorded one. Asks whether it really changes each run (keep it an input) or was only ever the
    recorded value (pin it back). None when the step is not that shape. Pure."""
    steps = _steps(doc)
    keyed = dict(zip(step_keys(steps), steps))
    step = keyed.get(step_key)
    binding = str((step or {}).get("input_binding") or "")
    if not step or not binding or binding == "file_path" or str(step.get("value") or "") != "{{" + binding + "}}":
        return None
    recorded = next((str(i.get("default") or "") for i in doc.get("inputs") or []
                     if isinstance(i, dict) and i.get("id") == binding), "")
    tested = str((tested_inputs or {}).get(binding) or "")
    if not recorded.strip() or recorded == "{{REDACTED}}" or not tested.strip() or tested == recorded:
        return None
    name = step_name(step)
    return _question(
        "test_followup", f"test_followup:{step_key}:{binding}",
        f"The try-out got stuck at “{name}”. Is the “{_humanize(binding).lower()}” really different every time?",
        f"In the try-out you typed “{tested[:60]}”, but while recording you typed “{recorded[:60]}”. If it is always “{recorded[:60]}”, I\u2019ll stop asking for it.",
        [
            {"id": "varies", "label": "Yes, it is different every time", "detail": "Whoever uses it will still type it in. The problem may be something else."},
            {"id": "fixed", "label": f"No, always “{recorded[:40]}”", "detail": "I\u2019ll always use what you recorded and stop asking."},
        ],
        step_keys_=[step_key], binding=binding, recorded_value=recorded,
    )


_INPUT_CHECK_WHY = {
    "differs_from_recorded": "In the try-out you typed “{tested}”, but while recording you typed “{recorded}”.",
    "not_an_option": "“{tested}” is not one of the choices allowed here.",
    "pattern_mismatch": "“{tested}” is not written the way it needs to be.",
    "empty": "It was left blank.",
}


def input_check_question(suspects: list[dict[str, Any]], input_defs: list[dict[str, Any]],
                         tested_inputs: dict[str, Any], run_id: str,
                         failure_kind: str | None = None, read_failed: bool = False) -> dict[str, Any] | None:
    """After a test that could not find an element: the value typed for an input the failing step
    reads looks wrong (``editor/input_suspects.py``). Asks before Auto-fix rewrites the steps. None
    when nothing is suspect. Pure; the values shown are never a sensitive input's (those are only
    ever suspect when empty)."""
    defs = {str(d["id"]): d for d in input_defs or [] if isinstance(d, dict) and d.get("id")}
    sentences, ids = [], []
    for s in suspects:
        defn = defs.get(s["id"]) or {}
        label = _humanize(s["id"])
        why = _INPUT_CHECK_WHY.get(s["reason"], "").format(
            tested=str((tested_inputs or {}).get(s["id"]) or "")[:40], recorded=str(defn.get("default") or "")[:40])
        sentences.append(f"{label}: {why}" if len(suspects) > 1 else why)
        ids.append(s["id"])
    if not ids:
        return None
    names = ", ".join(_humanize(i).lower() for i in ids)
    return _question(
        "input_check", f"input_check:{run_id}",
        (f"The try-out couldn\u2019t read the value it was sent for on the page. The step that reads it may have kept words from "
         f"the recording, so it may not fit the {names} you typed. Did you type the right thing?") if read_failed
        else (f"The try-out found more than one {names} on the page and couldn\u2019t tell which to use. "
         "Did you type the right thing?") if failure_kind == "ambiguous"
        else (f"The try-out couldn\u2019t pick out exactly one {names}: none or more than one matched. "
              "Did you type the right thing?") if failure_kind == "entity_not_found"
        else f"The try-out couldn\u2019t find the {names} on the page. Did you type the right thing?",
        " ".join(sentences) + (" If you are sure it is right, answer yes and I will look at the step that reads the page."
                               if read_failed else " The workflow itself may be fine."),
        [
            {"id": "wrong", "label": "No, I typed it wrong. Let me try again", "detail": "I\u2019ll reopen the try-out and point to the box to fix."},
            {"id": "right", "label": "Yes, it was right. Fix the workflow instead", "detail": "I\u2019ll look for the problem in the steps."},
            # BUILD-109 (2): a test with deliberately bad input. An answer that starts nothing, not a skip.
            {"id": "on_purpose", "label": "I typed it wrong on purpose, that\u2019s fine",
             "detail": "Nothing in the workflow changes, and an earlier passed test counts again."},
        ],
        input_ids=ids,
    )


def _twin_rows_sentence(eb: dict[str, Any], doc: dict[str, Any]) -> str:
    """The saved page showed the row's words on more than one row (``EntityBinding.recorded_matches``): those words
    cannot tell the rows apart, so say it before the person agrees to them (BUILD-109 (1)). '' otherwise."""
    if int(eb.get("recorded_matches") or 0) < 2:
        return ""
    recorded = {str(i.get("id")): str(i.get("default") or "") for i in doc.get("inputs") or [] if isinstance(i, dict)}
    shown = _readable(re.sub(r"\{\{(\w+)\}\}", lambda m: recorded.get(m.group(1)) or m.group(0),
                             str(eb.get("identifier") or "")))[:60]
    return f" On the page you recorded, more than one row shows “{shown}”, so a run looking for “{shown}” stops every time."


def _is_irreversible(step: dict[str, Any]) -> bool:
    bundle = step.get("identity_bundle") if isinstance(step.get("identity_bundle"), dict) else {}
    return step.get("consequence") == "irreversible" or bool(step.get("destructive")) or bool(bundle.get("destructive"))


def _must_be_proven(step: dict[str, Any]) -> bool:
    """Whether a step needs an agreed check before Approve. What a model judged or the person answered beats the flag the
    button's words set at build time: a click judged to only open a box (GitHub's "Delete this repository") is not asked
    to prove "was deleted" (EZ-67). The step's own `consequence` (which already reads the judgement) still counts."""
    from conxa_compile.compiler.action_semantics import judged_irreversible
    from conxa_compile.editor.step_view import skill_step_for_destructive_check

    judged = judged_irreversible(skill_step_for_destructive_check(step))
    if judged is False and _action_name(step) != "outcome_fork" and step.get("consequence") != "irreversible" and not step.get("destructive"):
        return False
    return _is_irreversible(step)


def irreversible_without_proof(doc: dict[str, Any]) -> list[str]:
    """Keys of the steps that cannot be undone and whose completion check nobody has agreed to or tested.
    The "How can we tell it worked?" question cannot be assumed or deferred while this list is not empty, and
    publishing is blocked until it is (workflows.py::_require_proof_for_irreversible). Only a pack that carries
    completion checks at all is held to this: an older compile has nothing to confirm."""
    from conxa_compile.compiler.effects import has_real_proof

    steps = _steps(doc)
    if not any(isinstance((s.get("validation") or {}).get("effect"), dict) for s in steps):
        return []
    return [k for k, s in _proof_steps(steps)
            if _must_be_proven(s) and not has_real_proof((s.get("validation") or {}).get("effect"), strict=True)]


def _proof_steps(steps: list[dict[str, Any]]) -> list[tuple[str, dict[str, Any]]]:
    """(key, step) for every top-level step and for each step of a popup option that will run: the approved one (a
    consequential option only once the author approved it). An option nobody will pick is not something to prove (EZ-70c)."""
    out: list[tuple[str, dict[str, Any]]] = []
    for key, step in zip(step_keys(steps), steps):
        out.append((key, step))
        fork = step.get("outcome_fork") if isinstance(step.get("outcome_fork"), dict) else {}
        for s, state in enumerate(fork.get("states") or []):
            policy = (state.get("policy") or {}) if isinstance(state, dict) else {}
            if policy.get("mode") != "auto":
                continue
            for o, opt in enumerate(state.get("options") or []):
                if not isinstance(opt, dict) or opt.get("id") != policy.get("option_id"):
                    continue
                if opt.get("role") == "consequential" and not policy.get("author_approved"):
                    continue
                for j, child in enumerate(opt.get("steps") or []):
                    if isinstance(child, dict):
                        out.append((body_address(key, f"outcome_fork.states[{s}].options[{o}].steps[{j}]"), child))
    return out


def proof_question(doc: dict[str, Any]) -> dict[str, Any] | None:
    """The "How can we tell it worked?" question for the first step that cannot be undone and has no agreed check, asked
    when Approve is refused for that reason (T-BUG-01: it was refused and the question was never asked)."""
    unproven = irreversible_without_proof(doc)
    if not unproven:
        return None
    name = step_name(dict(_proof_steps(_steps(doc)))[unproven[0]])
    return _question(
        "done_when", "done_when", "How can we tell it worked?",
        f"\u201c{name}\u201d can\u2019t be undone, and nothing yet shows that it worked. Type a few words you see on the "
        "screen once it has, like a heading or a message.",
        [], multi=True, step_keys_=[unproven[0]], needs_proof=True,
    )


def proof_still_missing(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any]) -> list[str]:
    """Whether an answer to a "How can we tell it worked?" question that must prove a step leaves a step that cannot be
    undone with no agreed check: nothing typed, and no ticked "this is how I know it worked" covering that step. A ticked
    web-address or "shows what you typed" option is only a test, never the agreed proof, so it is said at once instead of
    asking again at Approve (EZ-59)."""
    if not question.get("needs_proof") or answer.get("assume") or str(answer.get("custom_text") or "").strip():
        return []
    covered = {str(c)[len("effect:"):] for c in answer.get("selected") or [] if str(c).startswith("effect:")}
    return [k for k in irreversible_without_proof(doc) if k not in covered]


def proof_needed_sentence(question: dict[str, Any], missing: list[str], doc: dict[str, Any]) -> str:
    """Why the answer is not enough, naming each step that still has no agreed check and what gives it one. Said
    without names, a person who had ticked one step's option read it as that tick not counting (2026-12-19)."""
    steps = dict(_proof_steps(_steps(doc)))
    offered = {c.get("id") for c in question.get("choices") or []}
    names = ", ".join(f"\u201c{step_name(steps[k])[:60].rstrip(' .,;:')}\u201d" for k in missing if k in steps)
    tick = "tick its option, or " if all(f"effect:{k}" in offered for k in missing) else ""
    return (f"{names or 'One step'} can\u2019t be undone and nothing shows yet that it worked: {tick}type a few words you "
            "see on the screen once it has, like a heading or a message.")


def _entry_never_shown(doc: dict[str, Any], effect: dict[str, Any] | None, recorded: dict[str, Any] | None,
                       memo: dict[str, Any]) -> bool:
    """The step's "what you entered now shows up on the page" claim, when the recording itself shows the opposite: no
    saved page ever showed what was entered (a form that only says it was received), or it was already there before.
    Offered but never ticked for the person (EZ-27). False when there is no such claim or nothing to read."""
    if recorded is None:
        return False
    from conxa_compile.compiler.effects import _finish_checks

    claims = [c.get("probe") or {} for c in _finish_checks(effect) if (c.get("probe") or {}).get("type") == "row_with_identity"
              and (c.get("probe") or {}).get("delta", 1) > 0]
    if not claims:
        return False
    read = False
    for probe in claims:
        for key in probe.get("keys") or [probe.get("key")]:
            words = str(recorded.get(str(key or "").strip("{}")) or "")
            if not words:
                continue
            if step_where_words_appear(doc, words, memo=memo) not in ("", ALREADY_SHOWN):
                return False
            read = True
    return read


def _effect_choices(doc: dict[str, Any], recorded: dict[str, Any] | None = None,
                    memo: dict[str, Any] | None = None) -> tuple[list[dict[str, Any]], list[str]]:
    """One tickable "this is how I know it worked" per step that starts work, from the completion checks the
    compiler built out of the recording (Proof of Done). Ticking agrees to them; it never writes one."""
    from conxa_compile.compiler.effects import _finish_checks, person_sentence

    steps = _steps(doc)
    keys = step_keys(steps)
    choices: list[dict[str, Any]] = []
    used: list[str] = []
    for i, s in enumerate(steps):
        effect = (s.get("validation") or {}).get("effect")
        live = _finish_checks(effect)
        if not live or all(c.get("confirmed") for c in live):
            continue
        sentence = person_sentence(effect)
        if not sentence:
            continue
        unseen = _entry_never_shown(doc, effect, recorded, {} if memo is None else memo)
        choices.append({
            "id": f"effect:{keys[i]}",
            "label": f"After the step “{step_name(s)[:60].rstrip(' .,;:')}”, {sentence}",
            "detail": ("While you recorded, the screen never showed what you entered afterwards, so this may not be true here. "
                       "Tick it only if you saw it; otherwise type the words you do see below.") if unseen
            else "If this is not true afterwards, the run says it couldn\u2019t confirm it worked instead of saying it\u2019s done.",
            "selected": not unseen,
        })
        used.append(keys[i])
    return choices, used


def _ends_in_download(doc: dict[str, Any]) -> bool:
    """Whether the last step that acts and can hold checks is followed by the file it downloaded."""
    steps = _steps(doc)
    at = next((i for i in range(len(steps) - 1, -1, -1)
               if _action_name(steps[i]) != "navigate" and _can_hold_checks(steps[i])), None)
    # The tab the link opened to show or fetch the file may sit in between (PG-02).
    return at is not None and next((a for s in steps[at + 1:] if (a := _action_name(s)) not in ("tab_open", "popup")), "") == "download_observed"


def _unproven_end(doc: dict[str, Any]) -> str | None:
    """Key of the last step that acts and can hold checks, when nothing proves it (no required check, no completion
    checks) although the recording saw the screen change after it (video_context). Only decides WHETHER to ask: the
    check itself is the words the person types. None otherwise."""
    steps = _steps(doc)
    for key, s in reversed(list(zip(step_keys(steps), steps))):
        if _action_name(s) == "navigate" or not _can_hold_checks(s):
            continue
        validation = s.get("validation") or {}
        effect = validation.get("effect")
        # Only a check the runtime can count as "it finished" (words on the screen that were not there before,
        # proof.js::assertionRung) proves the end. "“Toggle Me” is on the page" is true before and after the click
        # alike, so a step carrying only that still ended "couldn't confirm" and the person was never asked (WF-2 J).
        proven = any(isinstance(a, dict) and a.get("required") and a.get("type") == "text_present"
                     for a in validation.get("assertions") or []) \
            or (isinstance(effect, dict) and effect.get("checks"))
        # A click that downloads a file is proven by the file: no words on screen are asked for.
        if _ends_in_download(doc):
            return None
        seen = s.get("video_context") if isinstance(s.get("video_context"), dict) else {}
        after = str(seen.get("screen_after") or "").strip()
        changed = bool(after) and after != str(seen.get("screen_before") or "").strip()
        return key if changed and not proven else None
    return None


def _before_typing(steps: list[dict[str, Any]], i: int, words: str) -> bool:
    """Whether step ``i`` runs before an input named in ``words`` is typed: the screen cannot show it yet (EZ-23)."""
    for iid in re.findall(r"\{\{(\w+)\}\}", words):
        at = next((n for n, s in enumerate(steps) if s.get("input_binding") == iid
                   or "{{" + iid + "}}" in str(s.get("value") or "")), None)
        if at is not None and i < at:
            return True
    return False


def _shown_after_step(doc: dict[str, Any], step: dict[str, Any], where: str, words: str, memo: dict[str, Any]) -> bool:
    """Whether ``words``, brought up by the step ``where``, are still on the saved page taken after ``step``. Words a box
    showed after an earlier press and that are gone once a later one closes it ("permanently remove" in GitHub's delete
    box) are not proof for that later step: the run would never see them (EZ-72, EZ-43). True when this step is the one
    that brought them up, or when there is no recording or saved page to read (the old offer stays)."""
    events, texts = memo.get("events"), memo.get("texts") or {}
    steps = _steps(doc)
    mine = next((k for k, s in zip(step_keys(steps), steps) if s is step), None)
    src = step.get("source_event")
    if not events or mine is None or mine == where or not isinstance(src, int):
        return True
    at = next((i for i, e in enumerate(events) if (e.get("extras") or {}).get("sequence") == src), None)
    page = next((h for e in events[at:] if (h := str((e.get("snapshot") or {}).get("dom_hash") or ""))), "") if at is not None else ""
    return not page or not texts.get(page) or _words_in(words) in texts[page]


def _offerable(doc: dict[str, Any], step: dict[str, Any], a: dict[str, Any], memo: dict[str, Any]) -> bool:
    """Whether a check the compiler wrote may be offered as "it worked". A web-address check on a step the recording saw
    stay on its address can only fail (BUILD-117 (1), the rule second_opinion.py now builds by; a workflow built before
    it still carries one). Fixed words are offered only when a saved page showed them after a step and not already
    before it (BUILD-117 (5): "delete", "remove", "permanently" were offered for a Delete step from a word list, never
    seen on the page). No recording to read keeps the offer."""
    if a.get("type") in ("url_changed", "url_pattern") and _action_name(step) != "navigate":
        before, after = (str(((step.get("state") or {}).get(k) or {}).get("url") or "").split("#", 1)[0] for k in ("before", "after"))
        if before and after and before == after:
            return False
        # The blank "new item" form's address: after a save the app is somewhere else (T-BUG-21).
        if re.search(r"/(new|create|add)/?(\?|$)", after):
            return False
    if a.get("type") == "text_present":
        words = str(a.get("target") or a.get("text") or a.get("value") or "")
        where = step_where_words_appear(doc, words, memo=memo) if words and "{{" not in words else None
        if where in ("", ALREADY_SHOWN):
            return False
        if where and not _shown_after_step(doc, step, where, words, memo):
            return False
        # Words the person typed earlier are their data: another run shows other words (T-BUG-21).
        typed = " ".join(str(s.get("value")) for s in _steps(doc)
                         if _action_name(s) in ("fill", "type") and "{{" not in str(s.get("value") or "{{")).lower()
        if words and "{{" not in words and re.search(rf"(?<!\w){re.escape(words.lower())}(?!\w)", typed):
            return False
    return True


def _done_when_choices(doc: dict[str, Any], recorded: dict[str, Any] | None = None) -> tuple[list[dict[str, Any]], list[str]]:
    """The tickable "it worked" checks for the doc as it stands now: assertions the compiler already
    wrote (not yet required) plus one "this input shows up" check per run input. Text comes from
    ``target`` first -- the field the runtime checks and a "changes each run" answer rewrites. ``recorded`` is what each
    input was when recorded: an input is offered only if its words were on a saved page at some step (an input whose
    words no page ever showed, or that were already there before, cannot prove anything)."""
    steps = _steps(doc)
    keys = step_keys(steps)
    checks: list[dict[str, Any]] = []
    memo: dict[str, Any] = {}  # the recording and its pages, read once for every check and input (BUILD-111 (7))
    for i in range(max(0, len(steps) - 3), len(steps)):
        if not _can_hold_checks(steps[i]):
            continue  # a scroll takes no check: offering one made every answer fail (EZ-22)
        assertions = (steps[i].get("validation") or {}).get("assertions") or []
        # A step that landed on another page (its landing is a url_pattern) was last seen on the page it left: words
        # from that moment are often a search box's suggestions, gone once it works. Offered, never ticked for the
        # person (WF-4 Leg C: ticked, they failed every run). An unticked check cannot fail a run.
        # A route change inside the same page is not a landing: those words are still on screen (BUILD-95 (4)).
        landed = (any(isinstance(a, dict) and a.get("type") == "url_pattern" for a in assertions)
                  and ((steps[i].get("state") or {}).get("after") or {}).get("document") != "same")
        for j, a in enumerate(assertions):
            if isinstance(a, dict) and a.get("type") in _ASSERTION_TYPES and not a.get("required") and _offerable(doc, steps[i], a, memo) \
                    and not _before_typing(steps, i, str(a.get("target") or "")):
                checks.append({"id": f"{keys[i]}#{j}", "step_key": keys[i], "assertion": a, "landed": landed})

    def describe(a: dict[str, Any]) -> str:
        t = a.get("type")
        if t == "text_present":
            words = str(a.get("target") or a.get("text") or a.get("value") or "")
            # The words are an input's name, not words a page shows: say what it checks (BUG-30).
            named = re.fullmatch(r"\s*\{\{(\w+)\}\}\s*", words)
            if named:
                return f"The screen shows what you typed for “{_humanize(named.group(1))}”"
            return f"You see the words {_quoted(words)} on the screen"
        if t == "url_changed":
            return "The web address at the top of the browser changes"
        if t == "url_pattern":
            # The compiled pattern lives in `target` (build.py); it used to be read from keys it never has: a blank label.
            shown = _address_from_pattern(str(a.get("target") or a.get("pattern") or a.get("value") or ""))
            return f"The web address looks like {shown[:60]}" if shown else "The web address at the top of the browser changes"
        return "The screen changes"

    def _one_run(a: dict[str, Any]) -> bool:
        words = str(a.get("target") or a.get("text") or a.get("value") or "")
        return not words or "{{" in words or words_in_one_run(doc, words, memo)

    choices = [{"id": c["id"], "label": describe(c["assertion"]), "detail": "",
                "selected": c["assertion"].get("type") == "text_present" and not c["landed"]
                            and c["assertion"].get("source") != "control" and _one_run(c["assertion"])} for c in checks]
    effect_choices, effect_keys = _effect_choices(doc, recorded, memo)
    # Offered only beside a real check, so an input-only workflow isn't pestered. A step's completion checks are one:
    # on an app that answers in the page alone (no request to watch), "what I typed shows up" is the proof left.
    if choices or effect_choices:
        referenced = " ".join(str(a.get("target") or "") for i, s in enumerate(steps)
                              for a in (s.get("validation") or {}).get("assertions") or []
                              if isinstance(a, dict) and not _before_typing(steps, i, str(a.get("target") or "")))
        for inp in doc.get("inputs") or []:
            iid = str(inp.get("id") or "") if isinstance(inp, dict) else ""
            if iid and not _FILE_INPUT.fullmatch(iid) and "{{" + iid + "}}" not in referenced and not any(
                    c["assertion"].get("type") == "text_present" and "{{" + iid + "}}" in str(c["assertion"].get("target") or "")
                    for c in checks):
                words = str((recorded or {}).get(iid) or "")
                if recorded is not None and not words:
                    continue  # words nobody saw typed cannot be proven on the screen; no recording given keeps the old offer
                where = step_where_words_appear(doc, words, memo=memo) if words else None
                if where == "" or where == ALREADY_SHOWN or typed_in_workflow(doc, words, skip=iid):
                    continue
                choices.append({"id": f"input:{iid}", "label": f"The screen shows what you typed for “{_humanize(iid)}”",
                                "detail": "Tick this only if the last screen shows it. A form that only says it was received will not.", "selected": False})
    return effect_choices + choices, sorted({c["step_key"] for c in checks} | set(effect_keys))


# Kinds whose body quotes raw typed values, and choice labels that are page text or value names:
# those are never sent to a model, never reworded. Everything else may have its wording rewritten.
_NO_REWORD_KINDS = {"dropped_value", "not_variable", "test_followup", "input_check", "prefilled"}
_QUOTED = re.compile(r"“[^”]+”")


def situation_sig(q: dict[str, Any]) -> str:
    """What a question is about, so a settled answer can tell whether it still fits after a rebuild: the kind,
    its choices and its steps, plus the wording for kinds that quote recorded values (those are never reworded)."""
    import hashlib
    import json

    parts: list[Any] = [q.get("kind"), [str(c.get("id")) for c in q.get("choices") or []], list(q.get("step_keys") or [])]
    if q.get("kind") in _NO_REWORD_KINDS:
        parts.append(q.get("body"))
    if q.get("kind") == "prefilled":   # an old tick must never land on another dropdown after a re-record
        parts.append([(it.get("label"), it.get("value")) for it in q.get("items") or []])
    return hashlib.sha1(json.dumps(parts, default=str).encode("utf-8")).hexdigest()[:16]


def reword_payload(questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """What a model may see to reword: title, body, and (single-choice only) each fixed choice.
    Multi-choice labels are value names and fork ``option:`` labels are the popup's own buttons, so
    they are left out and stay exactly as built."""
    out = []
    for q in questions:
        if q.get("kind") in _NO_REWORD_KINDS or q.get("status") not in ("open", "queued"):
            continue
        item: dict[str, Any] = {"id": q["id"], "title": q["title"], "body": q["body"]}
        if q.get("popup_buttons"):
            item["popup_buttons"] = list(q["popup_buttons"])
        if not q.get("multi"):
            item["choices"] = [{"id": c["id"], "label": c["label"], "detail": c.get("detail", "")}
                               for c in q["choices"] if not str(c["id"]).startswith("option:")]
        out.append(item)
    return out


def apply_reworded(questions: list[dict[str, Any]], reworded: Any, report: dict[str, Any] | None = None) -> None:
    """Fold a model's friendlier wording into ``questions`` (in place), field by field.

    Only title, body and the label/detail of existing single-choice options can change; ids, order,
    what each choice does and every key besides those are code's. A field is taken only when it is a
    non-empty string of sane length, has no ``{{`` placeholder and keeps every “quoted” item of the
    original (so a recorded name or value can't be dropped or invented); anything else keeps the
    template text. Never raises. ``report`` (llm/model_ledger) counts every field that kept its
    template: ``shape.malformed_reply``, ``reference.unknown_question``, ``override.reword_rejected``."""
    from conxa_compile.llm.model_ledger import log as _ledger_log  # noqa: PLC0415 -- clarify is imported very early

    if not isinstance(reworded, dict) or not isinstance(reworded.get("questions"), list):
        if reworded:
            _ledger_log(report, "shape", "malformed_reply")
        return
    by_id = {str(r.get("id")): r for r in reworded["questions"] if isinstance(r, dict)}
    allowed = {item["id"] for item in reword_payload(questions)}

    def ok(new: Any, old: str, limit: int, qid: str) -> bool:
        good = (isinstance(new, str) and 0 < len(new.strip()) <= limit and "{{" not in new
                and all(m in new for m in _QUOTED.findall(old)))
        if not good:
            _ledger_log(report, "override", "reword_rejected", qid)
        return good

    for q in questions:
        r = by_id.get(q["id"])
        if q["id"] in allowed and r is None:
            _ledger_log(report, "reference", "unknown_question", q["id"])
            continue
        if r is None or q["id"] not in allowed:
            continue
        if ok(r.get("title"), q["title"], 200, q["id"]):
            q["title"] = r["title"].strip()
        if ok(r.get("body"), q["body"], 500, q["id"]):
            q["body"] = r["body"].strip()
        if q.get("multi"):
            continue
        new_choices = {str(c.get("id")): c for c in r.get("choices") or [] if isinstance(c, dict)}
        for c in q["choices"]:
            n = new_choices.get(str(c["id"]))
            if n is None or str(c["id"]).startswith("option:"):
                continue
            if ok(n.get("label"), c["label"], 90, q["id"]):
                c["label"] = n["label"].strip()
            if (n.get("detail") == "" and not c.get("detail")) or ok(n.get("detail"), c.get("detail", ""), 220, q["id"]):
                c["detail"] = str(n.get("detail") or "").strip()


def refresh_question(question: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any]:
    """Rebuild a ``done_when`` question from the doc as it is now, so its labels reflect answers given
    after the compile (a value that became an input). Other kinds are returned as they were."""
    if question.get("kind") != "done_when":
        return question
    choices, keys = _done_when_choices(doc, question.get("recorded") if isinstance(question.get("recorded"), dict) else None)
    return {**question, "choices": choices, "step_keys": keys} if choices else question


def without_refused_choice(question: dict[str, Any], questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The choices of ``question`` that do not take back an answer already given. A date ticked under "Which of these are
    different every time?" is not offered "No, always 1 Dec" a moment later: taken by mistake, it froze both dates (PG-07)."""
    choices = question.get("choices") or []
    ticked = {str(b) for q in questions if q.get("kind") == "values" and q.get("status") == "answered"
              for b in (q.get("answer") or {}).get("selected") or []}
    if question.get("kind") != "relative_date" or question.get("binding") not in ticked:
        return choices
    return [c for c in choices if c.get("id") != "fixed_date"]


_BY_PLACE = re.compile(r"nth-(?:of-type|child)\(|>>\s*nth=|^(?:xpath=)?//?.*\[\d+\]")


def _found_by_position(step: dict[str, Any]) -> bool:
    """True when every way the step finds its element counts along the page (the 23rd row)."""
    if (step.get("extract") or {}).get("caption"):
        return False   # found by the words beside the value, not by these signals (MD-14)
    signals = [str(x.get("selector") or "") for x in ((step.get("identity_bundle") or {}).get("signals") or [])
               if isinstance(x, dict) and x.get("selector")]
    return bool(signals) and all(_BY_PLACE.search(sel) for sel in signals)


def generate_questions(
    doc: dict[str, Any],
    *,
    source_lookup: SourceLookup | None = None,
    answered_by_recording: dict[str, bool] | None = None,
    fork_copy: ForkCopy | None = None,
    known_popups: list[dict[str, Any]] | None = None,
    understanding: dict[str, Any] | None = None,
    dropped: list[dict[str, Any]] | None = None,
    today: datetime.date | None = None,
    limit: int | None = MAX_QUESTIONS,
    kinds: frozenset[str] | set[str] | None = None,
    typed_fixed_events: frozenset[Any] | set[Any] | None = None,
    limits: dict[str, int] | None = None,
    skip_events: frozenset[Any] | set[Any] | None = None,
) -> list[dict[str, Any]]:
    """Find the places worth asking about in a compiled skill document.

    ``source_lookup(step)`` returns the step's originally recorded event (or None): it supplies
    the recorded literal a "keep it fixed" answer would restore, and the recording's own sequence
    number so a value the person already marked "Changes each run?" while recording is not asked
    about again. ``answered_by_recording`` is that hint map (``{"<sequence>": bool}``).

    ``kinds`` keeps only those question kinds (the flow builds the ones an earlier answer must be
    replayed onto first, then the rest from the document replay left). ``typed_fixed_events`` are
    recorded event ids (sequence numbers) already settled as "stays as recorded" (typed text, or a picked date the person
    called "always this one"): their ``values`` choice is left unticked and a date is not asked about again as a relative one. ``limits`` (out-param) counts, per kind, the places found
    after that kind's cap was reached, so a cut is said out loud instead of silently under-asking.
    ``skip_events`` are recorded event ids already asked about before the build (a dropdown / radio / date
    the understanding put to the person): their ``values`` choice is not offered a second time.
    """
    steps = _steps(doc)
    keys = step_keys(steps)
    look = source_lookup or (lambda _s: None)
    hinted = answered_by_recording or {}
    fixed_events = {str(e) for e in typed_fixed_events or ()}
    skipped_events = {str(e) for e in skip_events or ()}
    out: list[dict[str, Any]] = []

    def cut(kind: str) -> None:
        if limits is not None:
            limits[kind] = limits.get(kind, 0) + 1

    # 0a ─ the same entry made several times with different details (five records added one after another): repeat
    #      it for a list given each run, or always these same ones? Code found the repeat; the person decides; code
    #      rewrites (wrap_repeated_entries). The values inside the repeat are this question's, not the "values" one's.
    def typed(s: dict[str, Any]) -> str | None:
        v = ((look(s) or {}).get("action") or {}).get("value")
        return None if v is None or v == "{{REDACTED}}" else str(v)

    from conxa_compile.compiler.loop_suggestion import detect_repeated_entries

    repeat = detect_repeated_entries(steps, typed)
    repeat_keys: set[str] = set()
    if repeat:
        first = keys.index(repeat["start_key"])
        repeat_keys = set(keys[first:first + repeat["block_len"] * repeat["count"]])
        n = repeat["count"]
        cols = ", ".join(_humanize(c["name"]).lower() for c in repeat["columns"])
        out.append(_question(
            "repeat_rows", f"repeat_rows:{repeat['start_key']}",
            f"You did the same thing {n} times, with a different {cols} each time. Should it work for a whole list?",
            "With a list, it does this once for each line you give it.",
            [
                {"id": "list", "label": "Yes, for any list I give it",
                 "detail": f"Your {n} are filled in to start. You can change them each time."},
                {"id": "same", "label": f"No, only these {n}", "detail": f"Every time, it does the same {n} again."},
            ],
            step_keys_=[repeat["start_key"]], suggestion=repeat,
        ))

    # 0 ─ understanding (conversation/understanding.py): the recording against what the person
    # said, and recorded values that aren't typed text. A fallback answer carries no coverage verdict.
    if understanding:
        cov = understanding.get("coverage") or {}
        if cov.get("ok") is False and cov.get("note"):
            out.append(_coverage_question(str(cov["note"])))
        chosen = _chosen_values_question(understanding)
        if chosen is not None:
            out.append(chosen)

    # 0a ─ drawing on a canvas, left out because nothing can repeat it: said plainly, and the person acknowledges it
    # before anything can be tested or approved (a workflow that "draws a rectangle" and draws nothing must not pass
    # as working). A safety-floor kind: never pre-answered, never dropped. An action the build lost (BUILD-23/24) is
    # named in the same question, so a failed or partial build is never published without the person knowing.
    cant, lost = unsupported_sentence(dropped), lost_sentence(dropped)
    if cant or lost:
        tail = ("If drawing was the point of the task, this workflow can’t do it yet." if cant
                else "If it matters, record that part again or add it in the editor.")
        out.append(_question(
            "unsupported", "unsupported", "Part of this can’t be repeated",
            " ".join(filter(None, (cant, lost, tail))),
            [{"id": "ok", "label": "I understand",
              "detail": "Keep the other steps, without the drawing." if cant else "Keep the other steps, without it."}],
            drawing=bool(cant),
        ))

    # 0a' ─ a robot check, left out because only a person may do it: a hand-over step lets someone do it on each run,
    # or it stays out (the site may then refuse the form). Code inserts the hand-over; a safety-floor kind, so test
    # and approve wait for the answer.
    walls = [d for d in dropped or [] if isinstance(d, dict) and d.get("pass") == "human_check"]
    if walls:
        # Where the check was: after the last step recorded before it (a typing step's synthetic focus shares its
        # event, so the last one, never the first: the hand-over once landed between the focus and the typing).
        at = walls[0].get("sequence")
        before = [k for k, st in zip(keys, steps) if isinstance(st.get("source_event"), int) and isinstance(at, int)
                  and st["source_event"] < at]
        anchor = before[-1] if before else (keys[0] if keys else None)
        can = "A person can do it each time this is used: I can add a hand-over step where it was. " if anchor else ""
        out.append(_question(
            "human_check", "human_check", "A robot check can’t be done automatically",
            f"{human_check_sentence(dropped)} {can}Without it, the site may refuse to go on.",
            [*([{"id": "handover", "label": "Add a hand-over step", "detail": "Each time, the workflow waits while a person does the robot check."}]
               if anchor else []),
             {"id": "leave", "label": "Leave it out", "detail": "The workflow skips the robot check."}],
            step_keys_=[anchor] if anchor else [],
        ))

    # 0b ─ steps the compile left out that carried a value the person entered: say so, so a
    # real omission is not silent. Advisory, so its one choice promises no change: code cannot rebuild a left-out step,
    # and a "No, they should be there" that changed nothing read as fixed (WF-8). Adding one back is the editor's job.
    # Text typed over in the same box is never asked ("typed_over" in _MERGE_PASSES).
    # A value the workflow still enters is not lost: typing the same words twice (a field re-reported on Enter) is
    # folded into one step that carries them, as an input's recorded value or as fixed text.
    still_used = {str(i.get("default")) for i in doc.get("inputs") or [] if isinstance(i, dict) and i.get("default") not in (None, "")}
    still_used |= {str(s.get("value")) for s in steps if s.get("value") and "{{" not in str(s.get("value"))}
    still_used |= {str(((look(s) or {}).get("action") or {}).get("value")) for s in steps
                   if ((look(s) or {}).get("action") or {}).get("value")}  # what each kept step was recorded typing
    lost = [d for d in dropped or []
            if isinstance(d, dict) and d.get("value") and d.get("pass") not in _MERGE_PASSES | LOST_PASSES
            and str(d.get("value")) not in still_used]
    if lost:
        shown = ", ".join(f"“{str(d['value'])[:40]}”" for d in lost[:3])
        out.append(_question(
            "dropped_value", "dropped_value", "A few things you typed are not in the workflow. Is that okay?",
            f"You typed these while recording, but they are not in the workflow: {shown}. "
            "If one of them should be there, add it in the editor or record that part again.",
            [
                {"id": "ok", "label": "Okay", "detail": "Nothing changes. The workflow stays as it is now."},
            ],
        ))

    # 0c ─ a value read back from a place on the page rather than from anything that names it: on another record the
    #      same place can hold another line (BUG-014). Keeping it is the person's call.
    for i, s in enumerate(steps):
        # A cell read from the row that shows a given name, under its column, is found by that name and column, never by
        # its place: the question would be a lie (BUG-27).
        by_row = bool((s.get("extract") or {}).get("column")) and bool((s.get("entity_binding") or {}).get("identifier"))
        if _action_name(s) == "extract" and _found_by_position(s) and not by_row:
            name = _humanize(str(s.get("value") or "value")).lower()
            out.append(_question(
                "position_capture", f"position_capture:{keys[i]}",
                f"I can only find the {name} by its place on the page. Is it always in the same place?",
                "On a different record that place could hold something else, and the workflow would read the wrong thing.",
                [
                    {"id": "keep", "label": "Yes, it is always there", "detail": "The value is read from the same place every time."},
                    {"id": "remove", "label": "No, leave it out", "detail": "Nothing is read back. Record that part again to add it."},
                ],
                step_keys_=[keys[i]],
            ))

    # 1 ─ file uploads: the recorded path lives on this computer and won't exist on a customer's.
    for i, s in enumerate(steps):
        if _action_name(s) in ("upload", "upload_intent") and s.get("input_binding") == "file_path":
            recorded, names = _recorded_files(look(s) or {}, str((doc.get("meta") or {}).get("source_session_id") or ""))
            label = (f"“{names[0]}”" + (f" and {len(names) - 1} more" if len(names) > 1 else "")) if names else "the file"
            choices = [{"id": "input", "label": "Let them pick the file each time", "detail": "Best choice. Whoever uses this picks their own file."}]
            if recorded:
                choices.append({"id": "fixed", "label": f"Always send {label}",
                                "detail": "Only works on a computer that has this exact file in the same place."})
            out.append(_question(
                "upload", f"upload:{keys[i]}",
                f"Always send {label}, or let whoever uses this pick the file?" if recorded else "Whoever uses this picks the file each time. Is that right?",
                f"You chose {label} from your computer while recording. Your customers won\u2019t have that file on their computers."
                if recorded else f"The recording kept the name of {label}, not where it is on this computer, so it can\u2019t always "
                "send that one by itself. To always send the same file, record this again.",
                # A reference, not the path: this question syncs to the cloud, a path on this computer stays here.
                choices, step_keys_=[keys[i]], recorded_file=recorded, file_names=names,
            ))

    # 2 ─ a step that can't be undone: should a person confirm first?
    for i, s in enumerate(steps):
        # Nobody can be asked inside a repeated step (the runtime refuses), so a repeated step that can't be undone is
        # approved once, before the repeat starts.
        body = (s.get("for_each") or {}).get("steps") if isinstance(s.get("for_each"), dict) else None
        inner = next((b for b in body or [] if isinstance(b, dict) and b.get("consequence") == "irreversible"), None)
        if (s.get("consequence") != "irreversible" and inner is None) or i == 0:
            continue
        prev = steps[i - 1]
        from conxa_compile.editor.patch_gate import is_confirm_only_span

        if _action_name(prev) == "agent_span" and is_confirm_only_span(prev):
            continue  # already guarded
        name = step_name(inner if inner is not None else s)
        if inner is not None:
            out.append(_question(
                "confirm", f"confirm:{keys[i]}",
                f"Each row of the list ends with “{name}”, which can’t be undone. Should someone approve before it starts?",
                "It will stop once before the first row, say what is about to happen, and wait for a yes or no. "
                "It can’t stop between rows.",
                [
                    {"id": "yes", "label": "Yes, ask for approval first", "detail": "One yes or no question before the list starts."},
                    {"id": "no", "label": "No, just do it", "detail": "It goes ahead on its own, whether or not someone is watching."},
                ],
                step_keys_=[keys[i]], step_name=name, cannot_undo=True, page=page_name(s),
                prompt=f"About to go through every row of the list, each ending with “{name}”, which can’t be undone. "
                       "Should it go ahead?",
            ))
            continue
        out.append(_question(
            "confirm", f"confirm:{keys[i]}", f"“{name}” can\u2019t be undone. Should someone approve it before it happens?",
            f"It will stop just before “{name}”, show what is about to happen, and wait for a yes or no from whoever is using it.",
            [
                {"id": "yes", "label": "Yes, ask for approval first", "detail": f"A yes or no question appears before “{name}”."},
                {"id": "no", "label": "No, just do it", "detail": "It goes ahead on its own, whether or not someone is watching."},
            ],
            step_keys_=[keys[i]], step_name=name, cannot_undo=True, page=page_name(s),
        ))

    # 2b ─ a step that can't be undone and acts on one row of a list: is it the right row? The publish gate and the
    #      editor both require this confirmation; without a question nothing in the chat ever asked for it.
    for i, s in enumerate(steps):
        eb = s.get("entity_binding")
        if (s.get("consequence") != "irreversible" or not isinstance(eb, dict) or not eb.get("container_selector")
                or eb.get("confirmed")):
            continue
        ident = str(eb.get("identifier") or "").strip()
        if not ident or ("{{" in ident and eb.get("match") == "contains"):
            continue  # a suggestion pick asks "pick_match" below; its yes confirms the row too
        name = step_name(s)
        named = re.search(r"\{\{(\w+)\}\}", ident)
        if named:
            # A run input names the row each time (search, then Delete): the publish gate still needs a yes, so ask in
            # plain words what the row is tied to (BUILD-108 (1): only Human Edit could release it).
            label = _humanize(named.group(1)).lower()
            out.append(_question(
                "confirm_row", f"confirm_row:{keys[i]}", f"Should “{name}” only act on the row that shows the {label} it is given?",
                f"This step can’t be undone. Each run it looks for the one row that shows the {label} it was given. If no row "
                f"shows it, or more than one does, it stops instead of guessing.{_twin_rows_sentence(eb, doc)}",
                [
                    {"id": "yes", "label": "Yes, only that row", "detail": f"Locks it to the row that shows the {label}."},
                    {"id": "no", "label": "No, it should pick a different row", "detail": "Nothing changes here. Choose the right row in the editor before this can be published."},
                ],
                step_keys_=[keys[i]], step_name=name,
            ))
            continue
        out.append(_question(
            "confirm_row", f"confirm_row:{keys[i]}", f"Is the row with “{_readable(ident)[:60]}” the one “{name}” should act on?",
            "This step can’t be undone, so it only ever acts on the row with that text. If the text matches no row, or more than one, it stops instead of guessing."
            + _twin_rows_sentence(eb, doc),
            [
                {"id": "yes", "label": "Yes, that’s the row", "detail": "Locks it to that row."},
                {"id": "no", "label": "No, it should pick a different row", "detail": "Nothing changes here. Choose the right row in the editor before this can be published."},
            ],
            step_keys_=[keys[i]], step_name=name,
        ))

    # 2c ─ a pick from a suggestion list whose item shows the words that were typed ("Amelia Brown" for "Amelia"): fixed
    #      text, or whichever suggestion shows what is typed next time? Only the person's yes changes it (the binding is
    #      inert until then, runtime/app/resolution.js::isInertBinding), as for a fixed click label.
    for i, s in enumerate(steps):
        eb = s.get("entity_binding")
        ident = str(eb.get("identifier") or "") if isinstance(eb, dict) else ""
        m = re.fullmatch(r"\{\{(\w+)\}\}", ident.strip())
        if not (isinstance(eb, dict) and eb.get("match") == "contains" and eb.get("container_selector") and m) or eb.get("confirmed"):
            continue
        name, label = step_name(s), _humanize(m.group(1)).lower()
        # A step that can't be undone cannot stay without a row guard, so "No" locks it to the suggestion recorded.
        fp = (s.get("identity_bundle") or {}).get("fingerprint") or {}
        picked = str(fp.get("inner_text") or "").strip() if s.get("consequence") == "irreversible" else ""
        same = (f"Only ever picks the suggestion that reads “{picked[:60]}”. If none or several do, it stops."
                if picked else f"Always picks “{name}”, whatever is typed.")
        out.append(_question(
            "pick_match", f"pick_match:{keys[i]}", f"When this runs with another {label}, should it pick the suggestion that shows it?",
            f"While recording, you typed a {label} and then picked “{name}” from the list that appeared. If you say yes, each "
            f"run picks the one suggestion that shows what it was given. If none shows it, or more than one does, it stops "
            f"instead of guessing.{_twin_rows_sentence(eb, doc)}",
            [
                {"id": "yes", "label": "Yes, pick the one that shows it", "detail": "Follows the value each run is given."},
                {"id": "no", "label": "No, always pick the same one", "detail": same},
            ],
            step_keys_=[keys[i]], step_name=name, picked_text=picked,
        ))

    # 2d ─ a captured value whose words change every run sits in a list: always the Nth result? Same kind and answer as
    #      2c (yes confirms the binding; it is inert until then), worded by the recorded place (BUILD-101 (7)).
    for i, s in enumerate(steps):
        eb = s.get("entity_binding")
        place = int(eb.get("position") or 0) if isinstance(eb, dict) else 0
        if not (0 < place <= len(_ORDINALS) and eb.get("container_selector")) or eb.get("confirmed"):
            continue
        name, nth = step_name(s), _ORDINALS[place - 1]
        out.append(_question(
            "pick_match", f"pick_match:{keys[i]}", f"Always the {nth} result?",
            f"While recording, “{name}” read a value from the {nth} result in the list. That value changes every run, so "
            f"it can’t be found by its words. If you say yes, each run reads it from the {nth} result, whatever it "
            f"shows. If there is no such list, or it has fewer results, it stops instead of guessing.",
            [
                {"id": "yes", "label": f"Yes, always the {nth} one", "detail": f"Reads it from the {nth} result each run."},
                {"id": "no", "label": "No, find it the way it was recorded", "detail": "Nothing changes here."},
            ],
            step_keys_=[keys[i]], step_name=name, position=place,
        ))

    # 2e ─ a cell read from a table, in the row picked by its words: always that row, or the row for a name given each
    #      run (BUG-20)? The row is bound by code and active; only the person's answer turns its text into an input.
    #      Asked once per row: two values read from one row are one choice, and the answer covers both (BUG-27).
    read_rows: dict[tuple[str, str], list[int]] = {}
    for i, s in enumerate(steps):
        eb = s.get("entity_binding")
        ex = s.get("extract") if isinstance(s.get("extract"), dict) else {}
        ident = str(eb.get("identifier") or "").strip() if isinstance(eb, dict) else ""
        if (_action_name(s) != "extract" or not ex.get("column") or not ident or "{{" in ident
                or not eb.get("container_selector") or eb.get("confirmed")):
            continue
        read_rows.setdefault((str(eb["container_selector"]), ident), []).append(i)
    taken = {str(v.get("id")) for v in doc.get("inputs") or [] if isinstance(v, dict)}
    free = (n for n in ("row_name", *(f"row_name_{k}" for k in range(2, 50))) if n not in taken)
    for (_, ident), row_steps in read_rows.items():
        i = row_steps[0]
        eb = steps[i]["entity_binding"]
        name = step_name(steps[i])
        column = " and the ".join(dict.fromkeys(str(steps[j]["extract"]["column"]) for j in row_steps))
        out.append(_question(
            "pick_match", f"pick_match:{keys[i]}", f"Should it always read the row with “{ident[:60]}”?",
            f"While recording, “{name}” read the {column} of the row that shows “{ident[:60]}”. If it should always be that "
            f"row, say yes. If it should read the row for a name that is given each time, choose the second answer: whoever "
            f"runs it types the name. If no row shows it, or more than one does, it stops instead of guessing.{_twin_rows_sentence(eb, doc)}",
            [
                {"id": "yes", "label": "Yes, always that row", "detail": f"Reads the {column} of the row with “{ident[:60]}”."},
                {"id": "input", "label": "No, the row for a name I type each time", "detail": f"Whoever runs it types the name; it reads the {column} of that row."},
            ],
            step_keys_=[keys[j] for j in row_steps], step_name=name, read_row=True, row_text=ident, input_name=next(free),
        ))

    # 3 ─ typed values: fixed, or an input the person running it fills in?
    candidates: list[dict[str, Any]] = []
    for i, s in enumerate(steps):
        binding = s.get("input_binding")
        hh = s.get("handler_hints") if isinstance(s.get("handler_hints"), dict) else {}
        if not binding or _FILE_INPUT.fullmatch(str(binding)) or str(s.get("value") or "") != "{{" + str(binding) + "}}":
            continue
        control = str(hh.get("control_kind") or "")
        ev = look(s) or {}
        seq = (ev.get("extras") or {}).get("sequence")
        if seq is not None and str(seq) in hinted:
            continue  # the person already said, while recording
        if seq is not None and str(seq) in skipped_events:
            continue  # asked before the build
        if control == "choice":
            # A single choice can be pinned to its recorded option (the runtime matches step.value
            # against the option labels). A multi-select has no single literal to restore.
            choice = hh.get("choice") if isinstance(hh.get("choice"), dict) else {}
            recorded = "" if choice.get("multi") else str(choice.get("recorded_label") or "")
            if not recorded:
                continue
        elif control == "date_picker":
            picker = hh.get("date_picker") if isinstance(hh.get("date_picker"), dict) else {}
            recorded = str(picker.get("recorded_value") or "")
            if not recorded:
                continue
        elif control or _action_name(s) not in ("type", "fill", "date_pick"):
            continue
        else:
            # A plain date box (or a typed date) is a date_pick with no calendar: unasked, it stayed an input (MD-07).
            picker = hh.get("date_picker") if isinstance(hh.get("date_picker"), dict) else {}
            recorded = str(picker.get("recorded_value") or (ev.get("action") or {}).get("value") or "")
            if recorded == "{{REDACTED}}":
                continue
        if keys[i] in repeat_keys:
            continue  # asked by the repeat question
        candidates.append({"binding": str(binding), "step_key": keys[i], "recorded": recorded,
                           "fixed_by_event": seq is not None and str(seq) in fixed_events,
                           "given_up": _search_given_up(steps, i)})
    # The person's own description said this exact value is the point of the task: leave it unticked.
    fixed_typed = {str(c.get("name")) for c in (understanding or {}).get("candidates") or []
                   if isinstance(c, dict) and c.get("kind") == "typed" and c.get("verdict") == "fixed"}
    seen: set[str] = set()
    uniq = [c for c in candidates if not (c["binding"] in seen or seen.add(c["binding"]))]

    def ticked(c: dict[str, Any]) -> bool:
        return c["binding"] not in fixed_typed and not c["fixed_by_event"] and not c["given_up"]

    if uniq:
        already = [_humanize(str(r["id"])) for r in doc.get("inputs") or [] if isinstance(r, dict) and r.get("id")
                   and not _FILE_INPUT.fullmatch(str(r["id"])) and str(r["id"]) not in {c["binding"] for c in candidates}]
        out.append(_question(
            "values", "values", "Which of these are different every time?",
            "Tick the ones that are different every time. Whoever uses this will type them in. Anything you leave unticked stays exactly as you recorded it."
            + (" The ones already ticked are my guess; untick any that should stay as you recorded it."
               if any(ticked(c) for c in uniq) else "")   # EZ-54: a click on a pre-ticked box unticks it
            + (f" ({', '.join(already)} already changes every time.)" if already else ""),
            [{"id": c["binding"], "label": _humanize(c["binding"]), "detail": c["recorded"][:60] or "Text",
              "selected": ticked(c)} for c in uniq],
            multi=True, step_keys_=[c["step_key"] for c in uniq], recorded={c["binding"]: c["recorded"] for c in uniq},
        ))

    # 3b ─ a value the person marked "read this" while recording: confirm it is meant to be reported back.
    #      Advisory (a wrong yes is harmless; a wrong no just removes one read step they can re-record).
    extract_seen = 0
    for i, s in enumerate(steps):
        if _action_name(s) != "extract" or not s.get("value"):
            continue
        extract_seen += 1
        if extract_seen > 2:
            cut("output")
            continue
        label = step_name(s)
        hint = (s.get("signals") or {}).get("extract_hint") or {}
        what = "table or list" if hint.get("rows") else ""
        why = (f"While recording you chose to read the table or list \u201c{label}\u201d. Whoever uses this workflow gets every row back when it is done."
               if what else
               f"While recording you chose to read \u201c{label}\u201d from the screen. Whoever uses this workflow can get that text back when it is done.")
        choices = [
            {"id": "keep", "label": "Yes, show it", "detail": "It is handed back with a name, and later steps can use it too."},
            {"id": "remove", "label": "No, don\u2019t show it", "detail": "I\u2019ll remove the step that reads it."},
        ]
        if hint.get("short"):
            why += " It only read a short heading or a word or two. If you meant the table or list under it, choose the table below."
            choices.insert(1, {"id": "table", "label": "I meant the table or list under it",
                               "detail": "It will read every row of the table or list just below that heading."})
        if hint.get("list_item"):
            why += " It read one item out of a list. If you meant every item of the list, choose the list below."
            choices.insert(1, {"id": "list", "label": "I meant the whole list",
                               "detail": "It will read every item of that list, whatever you search for."})
        out.append(_question(
            "output", f"output:{keys[i]}", f"Show the {what} \u201c{_humanize(str(s['value']))}\u201d to the user when it finishes?" if what
            else f"Show \u201c{_humanize(str(s['value']))}\u201d to the user when it finishes?",
            why,
            choices,
            step_keys_=[keys[i]], output_name=str(s["value"]), **({"short": True} if hint.get("short") else {}),
        ))

    # 3b2 ─ a picked date that may only ever have meant "N days from today". Needs today's date (passed in,
    #       so this stays pure); the label states the offset it infers so a wrong guess is easy to refuse.
    if today is not None:
        rel_seen = 0
        for i, s in enumerate(steps):
            hh = s.get("handler_hints") if isinstance(s.get("handler_hints"), dict) else {}
            picker = hh.get("date_picker") if isinstance(hh.get("date_picker"), dict) else {}
            try:
                picked = datetime.date.fromisoformat(str(picker.get("recorded_value") or "")[:10])
            except ValueError:
                continue
            days = (picked - today).days
            if _action_name(s) != "date_pick" or picker.get("date_offset_days") is not None or not -31 <= days <= 366:
                continue
            # "Always this one" was already answered for this recorded date (asked before the build): a date that is
            # always this one is not "N days from today", so it is not asked a second time (WF-2 E).
            date_seq = ((look(s) or {}).get("extras") or {}).get("sequence")
            if date_seq is not None and str(date_seq) in fixed_events:
                continue
            rel_seen += 1
            if rel_seen > 2:
                cut("relative_date")
                continue
            when = ("today" if days == 0 else f"{abs(days)} day{'s' if abs(days) != 1 else ''} "
                    f"{'after' if days > 0 else 'before'} today")
            name = step_name(s)
            binding = str(s.get("input_binding") or "")
            recorded = str(picker.get("recorded_value") or "")[:10]
            # All three honest answers, whatever was answered before: questions are made together, so "which parts change"
            # may still turn the date into an input, or out of one, after this card was made (WF-2 E: "always this date"
            # was missing and "different every time" was the only other answer).
            out.append(_question(
                "relative_date", f"relative_date:{keys[i]}", f"Is “{name}” always {when}?",
                f"You picked {picked.strftime('%d %b %Y')}, and today is {today.strftime('%d %b %Y')}. "
                "If it is always counted from the day someone uses it, nobody has to type a date.",
                [
                    {"id": "relative", "label": f"Yes, always {when}", "detail": "I’ll work out the date on the day. Nothing to type."},
                    {"id": "fixed_date", "label": f"No, always {picked.strftime('%d %b %Y')}", "detail": "It stays exactly as you recorded it."},
                    {"id": "fixed_input", "label": "No, it is different every time", "detail": "Whoever uses it will pick the date."},
                ],
                step_keys_=[keys[i]], days=days, binding=binding, recorded_value=recorded,
            ))

    # 3c ─ a typed field the person may leave empty: skip the step then, instead of typing nothing.
    #      Advisory; the answer is one gated patch (run_if reads the run's inputs, never the page).
    declared = {str(i.get("id")): i for i in doc.get("inputs") or [] if isinstance(i, dict)}
    skip_seen = 0
    for i, s in enumerate(steps):
        binding = str(s.get("input_binding") or "")
        row = declared.get(binding) or {}
        # "optional-looking": marked optional, or recorded empty (an empty default alone is not proof)
        ev = look(s)
        recorded_empty = bool(ev) and not str((ev.get("action") or {}).get("value") or "").strip()
        if (row and (row.get("optional") or (recorded_empty and not str(row.get("default") or "").strip()))
                and binding != "file_path" and _action_name(s) in ("type", "fill")
                and str(s.get("value") or "") == "{{" + binding + "}}" and not s.get("run_if")):
            skip_seen += 1
            if skip_seen > 2:
                cut("skip_when_empty")
                continue
            name = step_name(s)
            out.append(_question(
                "skip_when_empty", f"skip_when_empty:{keys[i]}", f"If the “{_humanize(binding).lower()}” is left blank, should we skip “{name}”?",
                "Sometimes whoever uses this may have nothing to put here. Skipping stops it from typing nothing into the box.",
                [
                    {"id": "skip", "label": "Yes, skip it if blank", "detail": f"“{name}” only happens when something is typed in."},
                    {"id": "run", "label": "No, always do it", "detail": "It happens even if the box is blank."},
                ],
                step_keys_=[keys[i]], binding=binding,
            ))

    # 3c' ─ EZ-64b: the same words typed into the same box twice, as two separate typings. Only the person decides whether
    #      the second one stays; a repeated typing is never dropped silently.
    seen_typing: dict[tuple[str, str], int] = {}
    typing_asked: set[tuple[str, str]] = set()
    for i, s in enumerate(steps):
        value = str(s.get("value") or "")
        if _action_name(s) not in ("type", "fill") or not value or "{{" in value or not s.get("target"):
            continue
        box = json.dumps(s.get("target"), sort_keys=True, default=str)
        if seen_typing.setdefault((box, value), i) == i or (box, value) in typing_asked:
            continue
        typing_asked.add((box, value))  # one question for this repeat, not one for each later typing
        out.append(_question(
            "repeat_typed", f"repeat_typed:{keys[i]}", f"You typed “{value}” into the same box twice. Keep both?",
            "The recording shows the same words typed twice into one box. Every run would type them twice, which can "
            "leave them doubled up in the box.",
            [
                {"id": "both", "label": "Keep both", "detail": "Type it twice on every run, as recorded."},
                {"id": "one", "label": "Keep one", "detail": "Type it once. This second typing is removed."},
            ],
            step_keys_=[keys[i]],
        ))

    # 3d ─ a step acting on a record the run names: what if that record is not on the page? Asked once per record: the
    #      steps on one row (Edit, type, Save) all meet the same missing row, so one answer covers them all.
    missing_seen = 0
    by_row: dict[tuple[str, str], list[int]] = {}
    for i, s in enumerate(steps):
        eb = s.get("entity_binding")
        if (isinstance(eb, dict) and eb.get("container_selector") and "{{" in str(eb.get("identifier") or "")
                and not s.get("on_missing")):
            by_row.setdefault((str(eb["container_selector"]), str(eb["identifier"])), []).append(i)
    for row_steps in by_row.values():
        i, s = row_steps[0], steps[row_steps[0]]
        missing_seen += 1
        if missing_seen > 2:
            cut("missing_item")
            continue
        name = step_name(s)
        out.append(_question(
            "missing_item", f"missing_item:{keys[i]}", f"What should “{name}” do if the item can\u2019t be found on the page?",
            "This step works on one particular item. It might be gone, for example if someone already dealt with it."
            + _twin_rows_sentence(s["entity_binding"], doc),
            [
                {"id": "skip", "label": "Skip it and keep going", "detail": "Only when the list is showing and the item is clearly not in it."},
                {"id": "ask", "label": "Stop and ask a person", "detail": "It waits with the browser open until someone sorts it out."},
                {"id": "fail", "label": "Stop and show an error", "detail": "Treat a missing item as a problem."},
            ],
            step_keys_=[keys[j] for j in row_steps],
        ))

    # 1a ─ dropdowns a dialog's form had already filled that the person never used (EZ-87): the page may fill in
    #      something else next time (a last-used space). One question; code adds a step only for what is ticked.
    #      Named by the recorded send, not by step key, so it still holds when that send is moved into a repeated list.
    found: dict[tuple[str, str], list[dict[str, Any]]] = {}
    everywhere = [x for s in steps for x in (s, *(b for _, body in child_step_lists(s) for b in body if isinstance(b, dict)))]
    have = {str((h.get("choice") or {}).get("group_label")) for s in everywhere
            if isinstance(h := s.get("handler_hints"), dict) and (h.get("choice") or {}).get("kind") == "shown"}
    for s in everywhere:
        event = s.get("source_event")
        seen = (look(s) or {}).get("extras") or {}
        # Without the box's name a step cannot be placed before the person's own picks, so it is not asked.
        for p in ((seen.get("dialog_pickers") or []) if seen.get("dialog_ref") else []):
            if not (isinstance(p, dict) and p.get("element") and not p.get("engaged") and event is not None):
                continue
            label = str(p.get("label") or "").strip(" *:\u2009\u00a0")
            value = str(p.get("value") or "")
            if label and value and label not in have:
                found.setdefault((label, value), []).append(
                    {"event": event, "picker": {"label": label, "value": value, "element": p["element"],
                                                **({"button": True} if p.get("kind") == "button" else {})}})
    if found:
        items = [{"ref": str(n), "label": label, "value": value, "at": at}
                 for n, ((label, value), at) in enumerate(found.items())]
        out.append(_question(
            "prefilled", "prefilled", "The page had already filled these in. Which must be set every time?",
            "You didn\u2019t pick them yourself, and next time the page may fill in something else, such as the one used last. "
            "Tick each one that must be what you see here. Leave them all unticked if none.",
            [c for it in items for c in (
                {"id": it["ref"], "label": f"{it['label']}: always {_quoted(it['value'])}",
                 "detail": "Checked and set before the form is sent. If it can\u2019t be set, the run stops."},
                {"id": f"ask:{it['ref']}", "label": f"{it['label']}: different each time",
                 "detail": "Whoever runs it says which one."})],
            multi=True, items=items, event_ids=sorted({a["event"] for it in items for a in it["at"]}),
        ))

    # 1b ─ popups that need a decision (outcome forks): never answered silently.
    for i, s in enumerate(steps):
        if _action_name(s) != "outcome_fork":
            continue
        for state in ((s.get("outcome_fork") or {}).get("states") or []):
            if isinstance(state, dict) and state.get("id") and not (state.get("policy") or {}).get("reviewed"):
                out.append(_fork_question(keys[i], state, fork_copy, (s.get("outcome_fork") or {}).get("states")))

    # 1b' ─ a popup left to a person: the recorded choice rejoins the steps, the others may not.
    for i, s in enumerate(steps):
        if _action_name(s) != "outcome_fork":
            continue
        for state in ((s.get("outcome_fork") or {}).get("states") or []):
            if not (isinstance(state, dict) and state.get("id")) or state.get("then_reviewed"):
                continue
            policy = state.get("policy") or {}
            if policy.get("reviewed") and policy.get("mode") in ("by_input", "ask_human"):
                q = _fork_then_question(keys[i], state)
                if q is not None:
                    out.append(q)

    # 1c ─ popups other workflows on this app met right after the same step (the app map).
    for kp in (known_popups or [])[:MAX_KNOWN_POPUP_QUESTIONS]:
        i = int(kp.get("step_index", -1))
        if 0 <= i < len(steps) and isinstance(kp.get("popup"), dict):
            out.append(_known_popup_question(keys[i], step_name(steps[i]), kp["popup"]))

    # 4 ─ pop-ups the recorder saw, and clicks the second opinion doubts belong in every run: only a person can say how often.
    for i, s in enumerate(steps):
        seen = isinstance(s.get("optional_hint"), dict) and s["optional_hint"]
        popup = bool(seen or is_dismiss_click(s))
        if (popup or _doubted(s)) and not is_own_panel(steps, i):
            name = step_name(s)
            out.append(_question(
                "popup", f"popup:{keys[i]}", f"How often should “{name}” happen?",
                "A pop-up, tour or banner often shows only the first time." if popup
                else "I’m not sure this belongs in every run.",
                [
                    {"id": "drop", "label": "Just once",
                     "detail": "Only for this recording. It is left out, and you are asked again if it shows up."},
                    {"id": "dismiss", "label": "Sometimes", "detail": "If it’s there it gets done. If not, it carries on."},
                    {"id": "every", "label": "Every time",
                     "detail": "It waits a few seconds for it. If it’s missing, it carries on when the next step is there."},
                ],
                step_keys_=[keys[i]], step_name=name, page=page_name(s), popup=popup,
            ))

    # 5 ─ how do we know it worked? Only checks the compiler already wrote, never new selectors.
    recorded_values = {str(st["input_binding"]): v for st in steps
                       if st.get("input_binding") and (v := typed(st)) is not None}
    done_choices, done_keys = _done_when_choices(doc, recorded_values)
    # A download is proven by the saved file: nothing to ask unless a step that cannot be undone still lacks proof.
    if _ends_in_download(doc) and not irreversible_without_proof(doc):
        done_choices = []
    unproven_end = None if done_choices else _unproven_end(doc)
    if done_choices:
        out.append(_question(
            "done_when", "done_when", "How can we tell it worked?",
            "At the end of your recording I noticed these. Tick the ones that should be true when it works. If a ticked one is not true, it counts as failed. "
            "What should be on the screen at the end is also checked again once the whole run has finished. "
            "You can also type your own words in the box under the options."
            + (" Anything that can\u2019t be undone needs its own \u201capp confirms\u201d tick, or words you type."
               if irreversible_without_proof(doc) else ""),
            done_choices, multi=True, step_keys_=done_keys, needs_proof=bool(irreversible_without_proof(doc)),
            # What each input was when recorded: if a later answer fixes it ("nothing changes"), a ticked
            # "you see it on the screen" checks those words, not an input that no longer exists.
            recorded=recorded_values,
        ))
    elif unproven_end:
        # Nothing to tick, and nothing proves the last step: its result is only on the screen (a tab's panel, a
        # message). Without asking, every test ends "couldn't confirm" and the person was never given the chance.
        out.append(_question(
            "done_when", "done_when", "How can we tell it worked?",
            "Type a few words you see on the screen once it has worked, like a heading or a message. "
            "Words still on the screen at the end are checked again once the whole run has finished. "
            "If you leave this empty, a test can only say it ran, not that it worked.",
            [], multi=True, step_keys_=[unproven_end], needs_proof=bool(irreversible_without_proof(doc)),
        ))

    if kinds is not None:
        out = [q for q in out if q["kind"] in kinds]
    out.sort(key=lambda q: _PRIORITY[q["kind"]])
    # ``limit=None`` returns everything: the compile flow asks the first MAX_QUESTIONS and keeps the
    # rest as ``queued`` rather than dropping them (see compile_flow._flow_after_compile).
    return out if limit is None else out[:limit]


# ── answering ───────────────────────────────────────────────────────────────────────────────


def _can_hold_checks(step: dict[str, Any]) -> bool:
    """Whether the patch gate lets this kind of step carry outcome checks (the gate's own per-kind key sets)."""
    from conxa_compile.compiler.action_semantics import action_name
    from conxa_compile.editor.action_registry import action_spec
    from conxa_compile.editor.capability_manifest import editable_fields

    kind = action_name(step).lower()
    return not action_spec(kind).marker and "validation.assertions" in editable_fields(kind)


def _replace_token(value: Any, token: str, literal: str) -> Any:
    if isinstance(value, str):
        return value.replace(token, literal)
    if isinstance(value, list):
        return [_replace_token(v, token, literal) for v in value]
    if isinstance(value, dict):
        return {k: _replace_token(v, token, literal) for k, v in value.items()}
    return value


def _restore_ops(doc: dict[str, Any], literals: dict[str, str]) -> list[dict[str, Any]]:
    """Put the recorded words back wherever a step names an input that stops being one: its value, every check on it
    (WF-3 A: a "the entry shows up" probe kept {{department_5}} alive) and its description (MD-07). One patch per step,
    each input's rewrite built on the one before: a check that names three inputs is one field, so three separate
    patches would each put back only their own (MD-07)."""
    steps = _steps(doc)
    ops: list[dict[str, Any]] = []
    for key, step in zip(step_keys(steps), steps):
        patch: dict[str, Any] = {}
        for binding, literal in literals.items():
            token = "{{" + binding + "}}"
            now = {**step, **patch}
            if step.get("input_binding") == binding and step.get("value") == token:
                patch["value"] = literal
            for field in ("validation", "semantic_description"):
                if token in str(now.get(field) or ""):
                    patch[field] = _replace_token(now[field], token, literal)
        if patch:
            ops.append({"op": "patch", "step_key": key, "patch": patch})
    return ops


def _words_in(text: str) -> str:
    return " ".join(text.split()).casefold()


ALREADY_SHOWN = "already-shown"  # never a step key (those are a hash and #n)


def typed_in_workflow(doc: dict[str, Any], words: str, skip: str | None = None) -> bool:
    """Whether ``words`` sit whole inside something the workflow types that is not their own source: another input's
    recorded value or a fixed typed text. A value that is exactly ``words`` is their own source (the search term "acme"
    shown as "Acme Corp" is real proof) and never counts. Seeing them after the step says nothing about whether it worked
    when another value holds them: the label "QA-EZ" is inside the ticket title "QA-EZ-F-W8b ...", so a ticket with no
    label still shows it (EZ-64). ``skip`` is the input being checked. A file path or a web address is never page text."""
    needle = _words_in(words)
    if not needle:
        return False
    typed = [str(i.get("default") or "") for i in doc.get("inputs") or []
             if isinstance(i, dict) and str(i.get("id")) != skip and not _FILE_INPUT.fullmatch(str(i.get("id"))) and not re.match(r"\s*https?://", str(i.get("default") or ""))]
    typed += [str(s.get("value") or "") for s in _steps(doc) if _action_name(s) in ("fill", "type") and "{{" not in str(s.get("value") or "{{")]
    return any(_words_in(t) != needle and re.search(rf"(?<!\w){re.escape(needle)}(?!\w)", _words_in(t)) for t in typed)


def _press_time_text(ev: dict[str, Any]) -> str:
    """What the recorder saw around the element as the press began, before the action could change anything."""
    extras = ev.get("extras") if isinstance(ev.get("extras"), dict) else {}
    ctx = ev.get("context") if isinstance(ev.get("context"), dict) else {}
    target = ev.get("target") if isinstance(ev.get("target"), dict) else {}
    parts = [str(extras.get("section_heading") or ""), str(ev.get("surrounding_text") or ""), str(target.get("inner_text") or "")]
    parts += [str(a.get("element") or "") for a in ev.get("anchors") or [] if isinstance(a, dict)]
    parts += [str(x).split(":", 1)[-1] for x in ctx.get("siblings") or []]
    dlg = ev.get("dialog_context") if isinstance(ev.get("dialog_context"), dict) else {}
    parts += [str(dlg.get("title") or ""), str(dlg.get("message") or "")]
    return " | ".join(parts)


def _press_ms(ev: dict[str, Any]) -> int | None:
    from datetime import datetime

    raw = str((ev.get("action") or {}).get("timestamp") or "")
    try:
        return int(datetime.fromisoformat(raw.replace("Z", "+00:00")).timestamp() * 1000)
    except ValueError:
        return None


def _cause_by_clock(events: list[dict[str, Any]], pressed: list[int], first: int, without: int) -> int | None:
    """The press that brought words up, by time; None when the recording carries no clock for it."""
    def looked_at(i: int) -> int | None:
        value = (events[i].get("snapshot") or {}).get("captured_ms")
        return value if isinstance(value, int) else None

    seen = looked_at(first)
    if seen is None:
        return None
    times = {i: _press_ms(events[i]) for i in pressed}
    if any(t is None for t in times.values()):
        return None
    before = [i for i in pressed if times[i] <= seen]
    if not before:
        return None
    clean = looked_at(without) if without >= 0 else None
    after_clean = [i for i in before if clean is None or times[i] > clean]
    return (after_clean or before)[-1]


def _shown_after(events: list[dict[str, Any]], i: int, needle: str) -> bool:
    """Whether the recorder's own record of the words the page showed after step ``i`` (bridge.js result signature, never
    a control's label) holds ``needle``: on the same page, or on the page the step led to once it settled (``next_page``).
    Words from a page the step left are that page's last moment, never its result. ``events`` carry
    ``state_validation.mark_document_changes``' stamps."""
    from conxa_compile.compiler.state_validation import _left_the_page

    rd = (events[i].get("state_change") or {}).get("result_diff") or {}
    if not any(needle in _words_in(str(w)) for w in rd.get("added") or []):
        return False
    return bool(rd.get("next_page")) or not _left_the_page(events[i])


def _visible_text(html: str, sep: str = " ") -> str:
    """The words on a saved page, as a person saw them. ``sep`` goes between one piece of text and the next: "" reads it as
    a page shows it (words beside each other in one run), " " as if every element boundary were a space."""
    from conxa_compile.compiler.selector_filters import _parse_soup

    soup = _parse_soup(html)
    # A dropdown's options are choices, not words on the screen (ParaBank's account type list read as "you see the
    # account type", BUILD-99 (5)); its chosen value is the person's own input, never a result.
    for tag in soup(["script", "style", "noscript", "template", "select", "datalist"]):
        tag.decompose()
    # A result panel kept hidden until the step shows it (ParaBank's "Transfer Complete!"): not on the screen yet.
    for tag in soup.find_all(lambda t: t.has_attr("hidden") or t.get("aria-hidden") == "true" or re.search(
            r"display\s*:\s*none|visibility\s*:\s*hidden", str(t.get("style") or ""), re.I)):
        if not tag.decomposed:
            tag.decompose()
    return _words_in(soup.get_text(sep))


def words_in_one_run(doc: dict[str, Any], words: str, memo: dict[str, Any]) -> bool:
    """Whether ``words`` sit together in one run of text on a saved page, with no element between them. The runtime reads
    the page as it shows it, so words only joined by reading across elements ("Today" and "High: 51" in two boxes) are
    never found there: a check on them is offered but not ticked for the person (BUG-30). True when there is no recording
    to read, which keeps the old offer."""
    from conxa_core.storage.snapshots import read_dom_snapshot

    session = str((doc.get("meta") or {}).get("source_session_id") or "")
    needle = _words_in(words)
    events = memo.get("events")
    if not session or not needle or not events:
        return True
    flat: dict[str, str] = memo.setdefault("flat", {})
    for e in events:
        h = str((e.get("snapshot") or {}).get("dom_hash") or "")
        if not h:
            continue
        if h not in flat:
            html = read_dom_snapshot(session, h) or ""
            flat[h] = _visible_text(html, "") if html else ""
        if needle in flat[h]:
            return True
    return False


def _final_page_text(session: str) -> str:
    """The words on the page as the person pressed Finish (recorder ``final_page.json``); "" for an older recording."""
    from conxa_core.config import settings
    from conxa_core.storage.snapshots import read_dom_snapshot

    try:
        h = json.loads((settings.data_dir / "sessions" / session / "final_page.json").read_text(encoding="utf-8"))["dom_hash"]
        return _visible_text(read_dom_snapshot(session, str(h)) or "")
    except (OSError, ValueError, KeyError, TypeError):
        return ""


def words_on_final_page(doc: dict[str, Any], words: str) -> bool:
    """Whether the last page the recording saved shows ``words``. False when there is nothing to read."""
    from conxa_core.storage.session_events import read_session_events
    from conxa_core.storage.snapshots import read_dom_snapshot

    session = str((doc.get("meta") or {}).get("source_session_id") or "")
    needle = _words_in(words)
    if not session or not needle:
        return False
    try:
        events = read_session_events(session)
    except Exception:  # noqa: BLE001 — no recording to read
        return False
    if needle in _final_page_text(session):
        return True
    last = next((h for e in reversed(events) if (h := str((e.get("snapshot") or {}).get("dom_hash") or ""))), "")
    return bool(last) and needle in _visible_text(read_dom_snapshot(session, last) or "")


# The kinds of check that can be read again on the final page. "The page changed" and "the address changed" need the page
# from before an action, which the end of a run does not have.
_GOAL_TYPES = frozenset({"text_present", "text_absent", "selector_present", "url_pattern"})


def step_where_words_appear(doc: dict[str, Any], words: str, memo: dict[str, Any] | None = None) -> str | None:
    """The step after which ``words`` were on the screen while recording (its step key); "" when the saved pages were
    read and none shows them, None when there is no recording to read or no step brought them up, ``ALREADY_SHOWN`` when they
    were on the screen before the step that would hold them. Typed as "how we
    know it worked", they belong on the step that brought them up, not on the last step: WF-4 Leg B's "Thank you for
    your order" was checked after logging out, where it is gone.

    A saved page is taken a moment after its step, often after the next step too (one copy is reused while nothing
    changes), so it is placed by the last step that shares it. When that page has another address than the first step
    sharing it, the words came with that address: their step is the last thing done before it first showed. Otherwise
    it is the last press (click, Enter) after the last copy without the words, up to the first copy with them; with none
    there, the first press after it that still shares that copy; with none at all, the first other action there.
    Placed by the clock when the recording has one (``_cause_by_clock``), by copy order otherwise (recordings made before
    the recorder stamped each page copy). When no saved page shows them (the recording ended on the step that brought
    them up), the step whose own recorded result holds them is the one (``_shown_after``).

    ``memo``: one dict shared by calls about the same doc, so the recording and its pages are read once."""
    from conxa_compile.compiler.navigation_effects import _INTERACTION_ACTIONS
    from conxa_compile.compiler.state_validation import mark_document_changes
    from conxa_core.storage.session_events import read_session_events
    from conxa_core.storage.snapshots import read_dom_snapshot

    session = str((doc.get("meta") or {}).get("source_session_id") or "")
    needle = _words_in(words)
    if not session or not needle:
        return None
    memo = {} if memo is None else memo
    if "events" not in memo:
        try:
            memo["events"] = mark_document_changes([dict(e) for e in read_session_events(session)])
        except Exception:  # noqa: BLE001 — no recording to read: the caller keeps its own placement
            memo["events"] = None
    events = memo["events"]
    if events is None:
        return None

    def action(i: int) -> str:
        return str((events[i].get("action") or {}).get("action") or "").lower()

    def tab(i: int) -> str:
        return str((events[i].get("tab") or {}).get("id") or "")

    # A step inside a frame records the frame's own address; the page on the screen is the tab's (WF-8 8.13: the robot
    # check's frame address read as a new page).
    page = [str(((e.get("tab") or {}) if (e.get("frame") or {}).get("chain") else (e.get("page") or {})).get("url") or "")
            .split("#", 1)[0] for e in events]
    hashes = [str((e.get("snapshot") or {}).get("dom_hash") or "") for e in events]
    texts: dict[str, str] = memo.setdefault("texts", {})
    shows: dict[str, bool] = {}
    for h in set(hashes) - {""}:
        if h not in texts:
            html = read_dom_snapshot(session, h) or ""
            texts[h] = _visible_text(html) if html else ""
        shows[h] = bool(texts[h]) and needle in texts[h]
    first = next((i for i, h in enumerate(hashes) if shows.get(h)), None)
    if first is None:
        # No saved page shows them: the recording may have ended on the step that brought them up (BUILD-111 (9): a
        # practice form recorded up to Submit, whose thank-you box no saved copy holds). That step recorded them itself.
        cause = next((i for i in range(len(events)) if _shown_after(events, i, needle)), None)
        if cause is None and needle in _final_page_text(session):
            # They came up after the last copy. Of the presses after the last thing entered, the last that sent the app a
            # change (a Close after Create sent nothing); the last press when none did or the recording saw no requests.
            from conxa_compile.editor.workflow_mutations import _sent_sequences  # noqa: PLC0415

            sent = _sent_sequences(session)
            entered = max((i for i in range(len(events)) if action(i) in ("type", "fill", "select", "select_option",
                                                                          "set_checkbox", "set_radio", "date_pick",
                                                                          "upload", "upload_intent")), default=-1)
            pressed = [i for i in range(len(events)) if action(i) in ("click", "dblclick", "keyboard_shortcut", "submit")]
            presses = [i for i in pressed if i > entered] or pressed
            sending = [i for i in presses if (events[i].get("extras") or {}).get("sequence") in sent]
            cause = (sending or presses or [None])[-1]
        if cause is None:
            return "" if shows else None
    else:
        last_sharing = max(i for i, h in enumerate(hashes) if h == hashes[first])
        seen_on = page[last_sharing]
        if page[first] != seen_on:
            arrived = next(i for i in range(first, len(events)) if page[i] == seen_on)
            cause = next((i for i in range(arrived - 1, -1, -1) if action(i) in _INTERACTION_ACTIONS), None)
        else:
            without = max((i for i in range(first) if hashes[i] and not shows.get(hashes[i])), default=-1)
            pressed = [i for i in range(without + 1, last_sharing + 1) if action(i) in ("click", "dblclick", "keyboard_shortcut", "submit")]
            acted = [i for i in range(without + 1, last_sharing + 1) if action(i) in _INTERACTION_ACTIONS]
            upto = [i for i in pressed if i <= first]
            # Late beats early: a check one step late still sees words that stay on the screen; one step early fails.
            cause = upto[-1] if upto else (pressed or acted or [None])[0]
            # With the clock (the recorder stamps when it looked at the page, and when each press happened) the cause is
            # the last press made before the first look that shows the words, and after the last look that did not.
            timed = _cause_by_clock(events, pressed, first, without)
            if timed is not None:
                cause = timed
    if cause is None:
        return None  # on screen before anything was done: no step brought them up
    # A press inside a frame is described by the frame's own text, so the page around it is read from the copy saved
    # just before it on the same tab: words that copy already shows were on the screen before the press (BUILD-110 (8)).
    if (events[cause].get("frame") or {}).get("chain"):
        prev = next((i for i in range(cause - 1, -1, -1) if hashes[i] and tab(i) == tab(cause)), None)
        looked = (events[prev].get("snapshot") or {}).get("captured_ms") if prev is not None else None
        pressed_at = _press_ms(events[cause])
        late = isinstance(looked, int) and pressed_at is not None and looked > pressed_at  # that copy was taken after the press
        if prev is not None and shows.get(hashes[prev]) and not late:
            return ALREADY_SHOWN
    # A press made inside a box that already showed the words did not bring them up; the press that opened that box
    # did (a thank-you box shown by Submit, then closed). Saved copies are taken a moment after each press, so the
    # first copy showing the words is the closing press's, not the opener's.
    dlg = events[cause].get("dialog_context") if isinstance(events[cause].get("dialog_context"), dict) else {}
    if needle in _words_in(str(dlg.get("message") or "")):
        opener = next((i for i in range(cause - 1, -1, -1)
                       if (events[i].get("post_condition") or {}).get("dialog_signal") == dlg.get("container_signal")), None)
        if opener is None:
            return ALREADY_SHOWN
        cause = opener
    # On the screen already when the person pressed (the recorder describes the press as the page was then: its section
    # heading, the text around it): seeing them afterwards says nothing about whether it worked. WF-5: a page heading
    # ("Five downloads") was accepted as the proof. Saved copies cannot tell: one copy may be taken after the press.
    if needle in _words_in(_press_time_text(events[cause])):
        return ALREADY_SHOWN
    # The name of an option, seen in the opened list before it was picked, says nothing about what the pick did (PG-23:
    # "Escalated" was read off the list of statuses, so it became the proof of an earlier, unrelated click).
    if any(action(i) in ("select", "select_option", "set_radio") and needle == _words_in(str(
            (events[i].get("target") or {}).get("inner_text") or (events[i].get("action") or {}).get("value") or ""))
           for i in range(cause + 1, len(events))):
        return ALREADY_SHOWN
    seq = (events[cause].get("extras") or {}).get("sequence")
    steps = _steps(doc)
    best = None
    for key, step in zip(step_keys(steps), steps):
        src = step.get("source_event")
        if isinstance(src, int) and isinstance(seq, int) and src <= seq:
            if src == seq and not _can_hold_checks(step):
                # Brought up by a step that holds no checks of its own. A popup's answer does: its recorded option's
                # steps run through the whole step loop, so the words are checked on the step that pressed the answer.
                # Anything else: "" (the caller says so).
                return _body_step_for_event(key, step, seq) or ""
            if _can_hold_checks(step):
                best = key
    return best


def _body_step_for_event(key: str, step: dict[str, Any], seq: int) -> str | None:
    """The address of the step inside this step's popup-option or loop body that was made from event ``seq`` and can hold
    checks. An if_present or try_dismiss body is best-effort and runs no checks, so it is not looked in."""
    for suffix, body in child_step_lists(step):
        if not suffix.startswith(("outcome_fork", "for_each")):
            continue
        for j, child in enumerate(body):
            if isinstance(child, dict) and child.get("source_event") == seq and _can_hold_checks(child):
                return body_address(key, f"{suffix}[{j}]")
    return None


# ── an answer typed in the person's own words ───────────────────────────────────────────────────────────────────────
# Code reads the words into one of the offered choices; nothing else answers a question. Words that name no single
# choice leave it open, so an irreversible step never falls back to "just do it" on an answer nobody could read.
# The yes/no/none/all lists read which offered option the person's own answer names; they never judge a page or a step.
# shortcut: a few languages only (BUILD-104 (5)); words in any other language leave the question open or go to the
# person's wish path (a change card they apply), never a guess. Add a language here only if testers ask for it.
OWN_WORDS_MAX = 500
_YES_WORDS = frozenset({"yes", "yeah", "yep", "yup", "sure", "ok", "okay", "haan", "han", "haa", "ji", "हाँ", "हां", "जी",
                        "si", "sí", "oui", "ja", "sim", "да", "はい", "是", "对", "نعم", "evet"})
_NO_WORDS = frozenset({"no", "nope", "nah", "never", "not", "don't", "don’t", "dont", "nahi", "nahin", "नहीं", "नही", "ना",
                       "non", "nein", "não", "nao", "нет", "いいえ", "不", "否", "لا", "hayır", "hayir"})
_NONE_WORDS = frozenset({"none", "nothing", "neither", "कोई नहीं", "कुछ नहीं", "koi nahi", "kuch nahi"})
_ALL_WORDS = frozenset({"all", "everything", "both", "सब", "सभी", "सारे"})
_FILLER_WORDS = frozenset({"and", "or", "the", "only", "just", "also", "plus", "of", "them", "these", "&", "और", "aur",
                           "ही", "sirf"})
_WORD_SPLIT = re.compile(r"[\s,.;:!?()\[\]\"“”।/]+")  # apostrophes stay: "don't" is one word


def _starts_with(label: str, words: frozenset[str]) -> bool:
    first = _WORD_SPLIT.split(label.lower().strip(), maxsplit=1)[0]
    return first in words


def words_unusable(question: dict[str, Any], text: str) -> str:
    """A plain reason when typed words cannot be an answer at all (blank, too long, no letters or digits, both
    yes and no); "" when they can. Checked before any option match or model call."""
    import unicodedata

    raw = unicodedata.normalize("NFKC", str(text or "")).strip()
    if not raw:
        return "Type an answer first, or pick one of the options."
    if len(raw) > OWN_WORDS_MAX:
        return "That answer is too long. Say what you want in a sentence or two, or pick one of the options."
    if not any(ch.isalnum() for ch in raw):
        return "I couldn’t read that as an answer, so this question is still open. Pick one of the options, or type what you want."
    words = {w for w in _WORD_SPLIT.split(raw.lower()) if w}
    if not question.get("multi") and words & _YES_WORDS and words & _NO_WORDS:
        return "Your answer says both yes and no, so this question is still open. Pick one of the options."
    return ""


def _label_words(c: dict[str, Any]) -> set[str]:
    return {w for w in _WORD_SPLIT.split(str(c.get("label") or "").lower()) if w} | {str(c["id"]).lower()}


def answer_from_words(question: dict[str, Any], text: str) -> tuple[dict[str, Any] | None, str]:
    """Read typed words into one of the question's choices: ``({"choice": id} | {"selected": [ids]}, "")``, or
    ``(None, why)`` when they name no single choice. Never guesses: anything it cannot place is left to the
    caller (the person's own wish, turned into a change by the model, or the question stays open)."""
    import unicodedata

    why = words_unusable(question, text)
    if why:
        return None, why
    low = unicodedata.normalize("NFKC", str(text)).strip().lower()
    words = {w for w in _WORD_SPLIT.split(low) if w}
    multi = bool(question.get("multi"))
    unclear = "That isn’t one of the options."
    choices = [c for c in question.get("choices") or [] if isinstance(c, dict) and c.get("id")]
    if not choices:
        return None, unclear
    often = often_from_words(question, low)
    if often:
        return {"choice": often}, ""

    def unique_partial(word_set: set[str], among: list[dict[str, Any]]) -> dict[str, Any] | None:
        # "email" → "User email", "made-up" → "Made-up sample details": every word sits in exactly one option.
        fits = [c for c in among if word_set and word_set <= _label_words(c)]
        return fits[0] if len(fits) == 1 else None

    if multi:
        # Every word must be read: a word that names no option is never dropped silently.
        rest, hits = low, []
        for c in sorted(choices, key=lambda c: -len(str(c.get("label") or ""))):
            label = str(c.get("label") or "").lower().strip()
            for name in (label, str(c["id"]).lower(), str(c["id"]).lower().replace("_", " ")):
                if len(name) >= 3 and name in rest:
                    hits.append(c["id"])
                    rest = rest.replace(name, " ")
                    break
        none = any(n in rest for n in _NONE_WORDS)
        for n in _NONE_WORDS:
            rest = rest.replace(n, " ")
        left = {w for w in _WORD_SPLIT.split(rest) if w and any(ch.isalnum() for ch in w)} - _FILLER_WORDS
        every = bool(left & _ALL_WORDS)
        for w in sorted(left - _ALL_WORDS):
            c = unique_partial({w}, [c for c in choices if c["id"] not in hits])
            if c is None:
                return None, unclear
            hits.append(c["id"])
        if sum((bool(hits), none, every)) != 1:
            return None, "Your answer says more than one thing, so this question is still open. Tick what applies."
        return {"selected": [c["id"] for c in choices if c["id"] in hits] if hits
                else [c["id"] for c in choices] if every else []}, ""

    m = re.fullmatch(r"\(?(\d{1,2})[).]?", low)
    if m and 1 <= int(m.group(1)) <= len(choices):
        return {"choice": choices[int(m.group(1)) - 1]["id"]}, ""
    bare = " ".join(w for w in _WORD_SPLIT.split(low) if w)
    exact = [c for c in choices if bare in (str(c["id"]).lower(), " ".join(_WORD_SPLIT.split(str(c.get("label") or "").lower())).strip())]
    if len(exact) == 1:
        return {"choice": exact[0]["id"]}, ""
    yes, no = bool(words & _YES_WORDS), bool(words & _NO_WORDS)
    if yes != no and not (words - (_YES_WORDS if yes else _NO_WORDS) - _FILLER_WORDS):
        # A bare yes or no ("no", "नहीं"): the one option that starts with it.
        side = _YES_WORDS if yes else _NO_WORDS
        fits = [c for c in choices if str(c["id"]).lower() in side or _starts_with(str(c.get("label") or ""), side)]
        if len(fits) == 1:
            return {"choice": fits[0]["id"]}, ""
    if is_safety_question(question):
        # A step that can't be undone: only an exact pick, its number or a bare yes/no chooses. Anything more is the
        # person's own wish and goes to a change they apply, so "wait ten seconds, then continue" never reads as "no".
        return None, unclear
    # Whole words only, no word left over: "made-up" → "Made-up sample details", "no, stop" → "No, stop there".
    c = unique_partial(words - _FILLER_WORDS, choices)
    if c is not None:
        return {"choice": c["id"]}, ""
    return None, unclear


_CHECK_WISH = re.compile(
    r"\b(check|checks|verify|make sure|ensure|confirm|see if|look for|should|must|shows?|appears?|displays?"
    r"|contains?|title|url|address bar|heading|is visible|is shown)\b", re.I)


def describes_a_check(text: str) -> bool:
    """Typed under "How can we tell it worked?", is this a description of a check ("check the output shows the email
    I typed") rather than the words to look for on the screen? Then it is the person's wish, not screen text."""
    return bool(_CHECK_WISH.search(str(text or "")))


_SAFETY_KINDS = frozenset({"confirm", "confirm_before", "fork", "not_variable"})  # confirm_before: the same question asked before the build


def is_safety_question(question: dict[str, Any]) -> bool:
    """A question whose options decide whether something that can't be undone happens unasked."""
    return question.get("kind") in _SAFETY_KINDS


def adds_nothing(text: str, choice: dict[str, Any]) -> bool:
    """True when every word of a typed answer is already in the option (its label or detail), so taking the option
    drops nothing the person said. A model's mapping onto an option is accepted only then."""
    words = {w for w in _WORD_SPLIT.split(str(text or "").lower()) if w} - _FILLER_WORDS - _YES_WORDS - _NO_WORDS
    said = {w for w in _WORD_SPLIT.split(f"{choice.get('label') or ''} {choice.get('detail') or ''}".lower()) if w}
    return words <= said


def plan_answer(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any]) -> tuple[list[dict[str, Any]], str]:
    """Turn an answer into ops for existing commands, plus the receipt line shown once applied.

    ``answer`` is ``{"choice": id}`` for a single-choice question or ``{"selected": [ids]}`` for a
    multi-choice one. Ops (run in order by the handler):

    ``{"op": "patch", "step_key", "patch"}``        — ``cmd_patch_step`` (the gated mutation)
    ``{"op": "insert_review", "before_step_key", "prompt", "title"}`` — insert + configure a confirm-only (question-only) agent span
    ``{"op": "effect_person", "step_key"}``         — the person's "this can't be undone", stored on the step
    ``{"op": "confirm_optional", "step_key", "keep_as_step"}``
    ``{"op": "drop_inputs", "ids"}``                — remove inputs nothing references any more
    ``{"op": "delete_step", "step_key"}``           — ``cmd_delete_step`` (an extract the person decided not to report)
    ``{"op": "parameterize", "literal", "name", "default"}`` — ``cmd_parameterize_literal``: a recorded
        page address / record identifier becomes a run input
    """
    kind = question["kind"]
    ops: list[dict[str, Any]] = []
    keys = question.get("step_keys") or []

    if answer.get("choice") == "first_row" and question.get("first_row") and keys:
        ops.append({"op": "bind_first_row", "step_key": keys[0], "binding": question["first_row"]})
        return ops, "Always the first row of the list"

    if kind == "upload":
        if answer.get("choice") == "fixed":
            # With no reference the op fails, so the question stays open instead of quietly meaning something else.
            ops.append({"op": "send_recorded_file", "step_key": keys[0], "recorded_file": question.get("recorded_file") or "",
                        "label": "File to send" + "".join(f" ({n})" for n in (question.get("file_names") or [])[:1])})
            ops.append({"op": "drop_inputs", "ids": ["file_path"]})
            return ops, "Always sends the file you recorded"
        return ops, "Whoever uses it picks the file"

    if kind == "repeat_rows":
        suggestion = question.get("suggestion") or {}
        if answer.get("choice") == "list":
            ops.append({"op": "wrap_rows_loop", "suggestion": suggestion})
            return ops, f"Enters each row of a list it is given (starts with your {suggestion.get('count')})"
        # Keep every recorded value in the repeated steps (they are this question's, never asked as "values"), and in
        # any check elsewhere that names one (a last step's "first name appears"), or the input stays alive.
        steps = _steps(doc)
        keyed = list(zip(step_keys(steps), steps))
        start = next((i for i, (k, _) in enumerate(keyed) if k == suggestion.get("start_key")), None)
        literal_of: dict[str, str] = {}
        if start is not None:
            block_len = int(suggestion.get("block_len") or 0)
            for r, row in enumerate(suggestion.get("rows") or []):
                at = {int(c["offset"]): row.get(c["name"]) for c in suggestion.get("columns") or []}
                at.update({int(f["offset"]): f["value"] for f in suggestion.get("fixed") or []})
                for off, literal in at.items():
                    i = start + r * block_len + off
                    step = keyed[i][1] if i < len(keyed) else {}
                    binding = str(step.get("input_binding") or "")
                    if literal is not None and binding and step.get("value") == "{{" + binding + "}}":
                        literal_of[binding] = str(literal)
        ops.extend(_restore_ops(doc, literal_of))
        if literal_of:
            ops.append({"op": "drop_inputs", "ids": sorted(literal_of)})
        return ops, f"Always enters these same {suggestion.get('count')}"

    if kind == "coverage":
        if answer.get("choice") == "incomplete":
            return ops, "A part is missing — tell me in the chat what it is, or add it in the editor"
        return ops, "Covers everything you wanted"

    if kind == "relative_date":
        if answer.get("choice") == "relative":
            ops.append({"op": "set_date_offset", "step_key": keys[0], "days": int(question["days"])})
            if question.get("binding"):
                ops.append({"op": "drop_inputs", "ids": [question["binding"]]})
            return ops, "Worked out from the day it is used"
        if answer.get("choice") == "fixed_date":
            if question.get("binding") and question.get("recorded_value"):
                ops.extend(_restore_ops(doc, {question["binding"]: question["recorded_value"]}))
            elif question.get("recorded_value"):
                ops.append({"op": "patch", "step_key": keys[0], "patch": {"value": question["recorded_value"]}})
            if question.get("binding"):
                ops.append({"op": "drop_inputs", "ids": [question["binding"]]})
            return ops, "Always the date you picked"
        # "Which of these change?" is asked first and may have fixed this date already: make it an input again.
        if question.get("binding"):
            token = "{{%s}}" % question["binding"]
            steps = _steps(doc)
            if any(key == keys[0] and str(steps[i].get("value") or "") != token for i, key in enumerate(step_keys(steps))):
                ops.append({"op": "patch", "step_key": keys[0], "patch": {"value": token}})
        return ops, "Whoever uses it still fills it in"

    if kind == "repeat_typed":
        # EZ-64b: the second typing (and the click just before it, when there is one) goes only on the person's "Keep one".
        if answer.get("choice") == "one":
            order = step_keys(_steps(doc))
            if keys[0] in order:
                i = order.index(keys[0])
                # Only the typing: the click before it may have done something else, and a spare click is harmless.
                ops.append({"op": "delete_step", "step_key": keys[0]})
            return ops, "Types it once, the first time"
        return ops, "Types it every time, as recorded"

    if kind == "skip_when_empty":
        if answer.get("choice") == "skip":
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"run_if": {"input": question["binding"], "op": "not_empty"}}})
            return ops, "Skipped if left blank"
        return ops, "Always happens"

    if kind == "missing_item":
        if answer.get("choice") in ("skip", "ask"):
            # Every step on that row: a skip that covered only the first would fail on the next one.
            ops.extend({"op": "patch", "step_key": key, "patch": {"on_missing": answer["choice"]}} for key in keys)
            return ops, ("Skipped if the item isn’t there" if answer["choice"] == "skip"
                         else "Asks a person if the item isn’t there")
        return ops, "Stops and shows an error"

    if kind == "test_followup":
        if answer.get("choice") == "fixed":
            ops.extend(_restore_ops(doc, {question["binding"]: question["recorded_value"]}))
            ops.append({"op": "drop_inputs", "ids": [question["binding"]]})
            return ops, "Always what you recorded"
        return ops, "Whoever uses it still fills it in"

    if kind == "input_check":
        # No edit to the workflow either way; the handler acts on the choice (re-test, Auto-fix, or nothing).
        return ops, {"wrong": "Trying again with a corrected value",
                     "on_purpose": "Fine: the wrong value was on purpose, nothing changes"}.get(
                         answer.get("choice"), "Keeping the value — looking at the steps")

    if kind == "dropped_value":
        return ops, "Left out"

    if kind == "position_capture":
        if answer.get("choice") == "remove" and keys:
            ops.append({"op": "delete_step", "step_key": keys[0]})
            return ops, "Left out: nothing is read back there"
        return ops, "Reads it from the same place"

    if kind == "not_variable":
        return ops, "Always the one you recorded"

    if kind == "unsupported":
        return ops, "Kept without the drawing" if question.get("drawing", True) else "Kept without it"

    if kind == "human_check":
        if answer.get("choice") == "handover" and keys:
            ops.append({"op": "insert_handover", "after_step_key": keys[0],
                        "message": "Please do the robot check (for example tick “I’m not a robot”), then continue."})
            return ops, "A person does the robot check each time"
        return ops, "Left out: the workflow skips the robot check"

    if kind == "prefilled":
        selected = set(answer.get("selected") or [])
        # A name another input already has would silently share its value: each ticked dropdown gets a free one.
        taken = {str(r.get("id") or "").lower() for r in doc.get("inputs") or [] if isinstance(r, dict)}
        taken |= {m.lower() for m in re.findall(r"\{\{(\w+)\}\}", json.dumps(_steps(doc), default=str))}
        at: dict[Any, list[dict[str, Any]]] = {}
        said = []
        for it in question.get("items") or []:
            each_run = f"ask:{it['ref']}" in selected      # beats "always" when both are ticked
            if not (each_run or it["ref"] in selected):
                continue
            said.append(f"Asks for {it['label']} each time" if each_run
                        else f"Always sets {it['label']} to {_quoted(it['value'])}")
            extra: dict[str, Any] = {}
            if each_run:
                base = name = input_name(it["label"]) or "choice"
                n = 2
                while name in taken:
                    name, n = f"{base}_{n}", n + 1
                taken.add(name)
                extra = {"input": name}
            for a in it["at"]:
                at.setdefault(a["event"], []).append({**a["picker"], **extra})
        if at:
            ops.append({"op": "add_shown_values", "at": [{"event": e, "pickers": p} for e, p in at.items()]})
        return ops, "; ".join(said) or "Left to the page"

    if kind == "chosen_values":
        selected = set(answer.get("selected") or [])
        names: list[str] = []
        for item in question.get("items") or []:
            if item.get("ref") in selected:
                ops.append({"op": "parameterize", "literal": item["literal"], "name": item["name"], "default": item["literal"],
                            **({"kind": "click"} if item.get("kind") == "click" else {})})
                names.append(_humanize(item["name"]))
        return ops, (", ".join(names) if names else "Nothing changes — everything stays as you recorded")

    if kind == "output":
        if answer.get("choice") == "remove":
            ops.append({"op": "delete_step", "step_key": keys[0]})
            return ops, "Not shown to the user"
        if answer.get("choice") == "table":
            ops.append({"op": "widen_read_to_rows", "step_key": keys[0]})
            return ops, f"Reads the table or list under \u201c{_humanize(str(question.get('output_name') or '')) or 'the heading'}\u201d"
        if answer.get("choice") == "list":
            ops.append({"op": "widen_read_to_rows", "step_key": keys[0], "whole_list": True})
            return ops, "Reads the whole list, not one item of it"
        if question.get("short"):
            # The person kept a short heading as the value: a page with only that heading is a real answer (BUG-31).
            ops.append({"op": "keep_heading_read", "step_key": keys[0]})
        return ops, f"Shown to the user as \u201c{_humanize(str(question.get('output_name') or '')) or 'the result'}\u201d"

    if kind == "confirm":
        if answer.get("choice") == "yes":
            name = question.get("step_name") or "this step"
            # The person's "ask first" is kept on the step, so a rebuild's model cannot talk it away (BUILD-111 (3)).
            # "No, just do it" writes nothing: not wanting to be asked does not mean it can be undone.
            # Not for "check first" asked before the build on a step nothing judged irreversible (replay.py).
            if question.get("cannot_undo"):
                ops.append({"op": "effect_person", "step_key": keys[0]})
            ops.append({"op": "insert_review", "before_step_key": keys[0], "title": f"Confirm before “{name}”",
                        "prompt": question.get("prompt") or f"About to run “{name}”, which can’t be undone. Should it go ahead?"})
            return ops, "Someone approves it first"
        return ops, "Goes ahead without asking"

    if kind == "confirm_row":
        if answer.get("choice") == "yes":
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"entity_binding": {"confirmed": True}}})
            return ops, "Only acts on that row"
        return ops, "Needs the right row chosen in the editor"

    if kind == "pick_match":
        if question.get("read_row"):
            if answer.get("choice") == "input":
                ops.append({"op": "parameterize", "literal": question["row_text"],
                            "name": question.get("input_name") or "row_name", "default": question["row_text"]})
                return ops, "Reads the row for the name it is given each time"
            ops.extend({"op": "patch", "step_key": k, "patch": {"entity_binding": {"confirmed": True}}} for k in keys)
            return ops, f"Always reads the row with \u201c{str(question.get('row_text') or '')[:60]}\u201d"
        nth = _ORDINALS[question["position"] - 1] if question.get("position") else ""
        if answer.get("choice") == "yes":
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"entity_binding": {"confirmed": True}}})
            return ops, f"Always reads the {nth} result" if nth else "Picks the suggestion that shows what it is given"
        if not nth and question.get("picked_text"):
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"entity_binding": {
                "identifier": question["picked_text"], "match": "whole", "confirmed": True, "recorded_matches": 0}}})
        return ops, "Finds it the way it was recorded" if nth else "Always picks the same suggestion"

    if kind == "fork_then":
        how = {"same": "rejoin", "stop": "stop", "end": "end"}.get(str(answer.get("choice") or ""))
        if how is None:
            return ops, "Nothing changed \u2014 that is not one of the choices"
        ops.append({"op": "set_fork_policy", "step_key": keys[0], "state_id": question.get("fork_state_id"),
                    "policy": {"then": {oid: how for oid in question.get("other_option_ids") or []}}})
        return ops, {"rejoin": "Carries on with the same steps", "stop": "Stops there", "end": "Ends there, counted as done"}[how]

    if kind == "fork":
        choice = str(answer.get("choice") or "")
        if choice not in {c["id"] for c in question.get("choices") or []}:
            return ops, "Nothing changed \u2014 that is not one of the choices"
        label = next((c["label"] for c in question.get("choices") or [] if c["id"] == choice), "")
        if choice == "always":
            ops.append({"op": "flatten_fork", "step_key": keys[0], "state_id": question.get("fork_state_id")})
            return ops, "A normal step: " + label.split(": ", 1)[-1]
        if choice.startswith("option:"):
            policy = {"mode": "auto", "option_id": choice[len("option:"):]}
            receipt = f"Always: {label}"
        elif choice == "by_input":
            policy = {"mode": "by_input", "input": question.get("input_name") or "on_popup"}
            receipt = "Whoever uses it decides each time"
        elif choice == "ask_human":
            policy = {"mode": "ask_human"}
            receipt = "Stops and asks a person"
        else:
            policy = {"mode": "stop"}
            receipt = "Stops completely"
        ops.append({"op": "set_fork_policy", "step_key": keys[0], "state_id": question.get("fork_state_id"), "policy": policy})
        return ops, receipt

    if kind == "known_popup":
        if answer.get("choice") == "add":
            title = str((question.get("popup") or {}).get("title") or "the popup")
            ops.append({"op": "add_known_popup_fork", "step_key": keys[0], "popup": question["popup"]})
            return ops, f"Added: a person decides what to do when “{title}” appears"
        return ops, "Left out"

    if kind == "popup":
        choice = answer.get("choice")
        if choice == "drop":
            ops.append({"op": "delete_step", "step_key": keys[0]})
            return ops, "Just once: left out"
        if choice in ("every", "once"):   # "once": the id older cards carry for "Every time"
            # A popup may be gone next time. An ordinary click that is missing stops the run or asks, as any step does.
            ops.append({"op": "confirm_optional", "step_key": keys[0], "keep_as_step": True, "may_be_missing": question.get("popup") is not False})
            return ops, "Every time"
        if question.get("popup") is False:
            ops.append({"op": "confirm_optional", "step_key": keys[0], "keep_as_step": True, "may_be_missing": True})
        else:
            ops.append({"op": "confirm_optional", "step_key": keys[0], "keep_as_step": False})
        return ops, "Sometimes: done if it shows up"

    if kind == "values":
        selected = set(answer.get("selected") or [])
        recorded: dict[str, str] = question.get("recorded") or {}
        fixed: list[str] = []
        steps = _steps(doc)
        for choice in question.get("choices") or []:
            binding = choice["id"]
            if binding in selected:
                continue
            if not recorded.get(binding):
                continue  # nothing to restore: leave it an input rather than guess a value
            fixed.append(binding)
        # A check written from the input ("the box holds {{tags}}") keeps the input alive: drop_inputs refuses an id
        # still referenced, so the answer "nothing changes" was silently not applied (WF-2 F).
        ops.extend(_restore_ops(doc, {b: recorded[b] for b in fixed}))
        if fixed:
            drop: dict[str, Any] = {"op": "drop_inputs", "ids": fixed}
            # A row named by the input (compiler/entity_binding.py) is named by the recorded value again.
            rows = {b: recorded[b] for b in fixed if any(isinstance(st.get("entity_binding"), dict)
                                                         and "{{" + b + "}}" in str(st["entity_binding"].get("identifier") or "")
                                                         for st in steps)}
            if rows:
                drop["literals"] = rows
            ops.append(drop)
        kept = [c["label"] for c in question.get("choices") or [] if c["id"] in selected]
        return ops, (", ".join(kept) if kept else "Nothing changes — everything stays as you recorded")

    if kind == "done_when":
        selected = set(answer.get("selected") or [])
        custom = str(answer.get("custom_text") or "").strip()[:120]
        by_step: dict[str, dict[int, bool]] = {}
        # New text checks for ticked inputs: (step key the words appeared after, or None to put it at the end, check).
        pending: list[tuple[str | None, dict[str, Any]]] = []
        not_proof: list[str] = []  # ticked inputs whose words the workflow types elsewhere too (EZ-64)
        for cid in sorted(selected):
            if cid.startswith("effect:"):
                # Agreeing to the completion checks the compiler built from the recording (Proof of Done).
                ops.append({"op": "confirm_effect", "step_key": cid[len("effect:"):]})
                continue
            if cid.startswith("input:"):
                iid = cid[len("input:"):]
                declared = {str(i.get("id")) for i in doc.get("inputs") or [] if isinstance(i, dict)}
                # Fixed by a later answer: check the recorded words. An input that no longer exists would be required
                # by the built workflow while the person is told it has none (WF-3 A: {{search_term_2}}).
                target = "{{" + iid + "}}" if iid in declared else str((question.get("recorded") or {}).get(iid) or "")
                if target and typed_in_workflow(doc, str((question.get("recorded") or {}).get(iid) or ""), skip=iid):
                    not_proof.append(iid)
                    target = ""
                if target:
                    # The words belong on the step that brought them up (a modal's values are gone by the last
                    # click that closes it); the end only when there is no recording to read.
                    where = step_where_words_appear(doc, str((question.get("recorded") or {}).get(iid) or ""))                         if (question.get("recorded") or {}).get(iid) else None
                    # Never before the input is typed: then it is checked at the end (EZ-23).
                    if where in (order := step_keys(_steps(doc))) and _before_typing(_steps(doc), order.index(where), "{{" + iid + "}}"):
                        where = None
                    if where not in ("", ALREADY_SHOWN):
                        pending.append((where, {"type": "text_present", "target": target, "required": True}))
                continue
            key, _, idx = cid.rpartition("#")  # step keys may contain "#" themselves
            by_step.setdefault(key, {})[int(idx)] = True
        # A completion check the person unticked is retired, as an unticked assertion is below (BUILD-103 (2)): it no
        # longer counts toward proving the step, nor is it listed as one. Only the person's own untick does this; a
        # default the harness assumed retires nothing.
        if not answer.get("assume"):
            ops.extend({"op": "retire_effect", "step_key": str(c["id"])[len("effect:"):]}
                       for c in question.get("choices") or [] if str(c.get("id") or "").startswith("effect:")
                       and c["id"] not in selected)
        steps = _steps(doc)
        keyed = dict(zip(step_keys(steps), steps))
        top_keys = list(keyed)
        # A step inside a popup option or loop body is named by its body address (the parent's key and its path), so a
        # check can be placed on it; only a top-level step can be "the end".
        for parent_key in top_keys:
            for suffix, body in child_step_lists(keyed[parent_key]):
                for j, child in enumerate(body):
                    if isinstance(child, dict):
                        keyed[body_address(parent_key, f"{suffix}[{j}]")] = child
        # "What you see at the end" belongs on the last step that can hold a check: a trailing scroll, a
        # download/tab marker or a decision step cannot, and the patch gate would refuse it.
        end_key = next((k for k in reversed(top_keys) if _can_hold_checks(keyed[k])), None)
        # Typed words go on the step that brought them up on screen while recording; only words no saved page shows
        # are checked at the end, and the receipt says so.
        custom_key = (step_where_words_appear(doc, custom) if custom else None)
        already = custom_key == ALREADY_SHOWN or (bool(custom) and typed_in_workflow(doc, custom))
        custom_key = None if already else custom_key
        custom_unseen = custom_key == ""
        custom_key = custom_key or end_key
        # Words that show only after a popup's answer cannot be checked: a decision step holds no checks, and the step
        # before it runs before the answer (WF-4 Leg A: "Successfully Deleted" after "Yes, Delete").
        order = top_keys
        after_fork = bool(custom) and custom_unseen and custom_key in order and any(
            _action_name(keyed[k]) == "outcome_fork" for k in order[order.index(custom_key) + 1:])
        if after_fork:
            custom_key = None
        extra_by_step: dict[str, list[dict[str, Any]]] = {}
        for where, check in pending:
            key = where or end_key
            if key:
                extra_by_step.setdefault(key, []).append(check)
                by_step.setdefault(key, {})
        if already:
            custom_key = None
        if custom and custom_key:
            by_step.setdefault(custom_key, {})
        # A check that was offered and left unticked is retired: it is gone from the step, not kept as an advisory
        # check the run still evaluates (BUILD-91 (2)). A check can be added back in Human Edit.
        offered: dict[str, set[int]] = {}
        for c in question.get("choices") or []:
            cid = str(c.get("id") or "")
            if answer.get("assume") or cid.startswith(("effect:", "input:")) or "#" not in cid:
                continue
            key, _, idx = cid.rpartition("#")
            if idx.isdigit() and cid not in selected:
                offered.setdefault(key, set()).add(int(idx))
        for key in offered:
            by_step.setdefault(key, {})
        for key, idxs in by_step.items():
            step = keyed.get(key)
            if step is None or not _can_hold_checks(step):
                continue  # a question asked before EZ-22 may still carry a scroll's check
            assertions = [dict(a) for a in (step.get("validation") or {}).get("assertions") or []]
            for j in idxs:
                if j < len(assertions):
                    assertions[j]["required"] = True
            ticked = [assertions[j] for j in idxs if j < len(assertions)]  # before retiring shifts the positions
            # Where the step landed is kept, still unticked (it can never fail a run): the runtime reads it to tell a
            # recorded "Log out" from a sign-in that expired (run.js::landedAsRecorded, BUILD-117 (10)).
            retired = {j for j in offered.get(key, set()) if j < len(assertions) and not assertions[j].get("required")
                       and assertions[j].get("type") != "url_pattern"}
            assertions = [a for j, a in enumerate(assertions) if j not in retired]
            added = []
            for check in [*extra_by_step.get(key, []), *([{"type": "text_present", "target": custom, "required": True}]
                                                         if custom and key == custom_key else [])]:
                same = next((a for a in assertions + added
                             if (a.get("type"), a.get("target")) == (check["type"], check["target"])), None)
                if same is None:
                    added.append(check)
                else:   # the step already has this check: it now counts, never twice (MD-38)
                    same["required"] = True
                    ticked.append(same)
            assertions += added
            # What was ticked or typed is also the workflow's goal when it belongs at the end: it sits on the last step,
            # or its words were still on the last page of the recording (a closed panel's words are not).
            for a in ticked + added:
                if a.get("type") not in _GOAL_TYPES or key not in top_keys:  # the run reads top-level steps
                    continue
                words = re.sub(r"\{\{(\w+)\}\}", lambda m: str((question.get("recorded") or {}).get(m[1]) or m[0]),
                               str(a.get("target") or ""))
                if key == end_key or (a.get("type") == "text_present" and words_on_final_page(doc, words)):
                    a["goal"] = True
            ops.append({"op": "patch", "step_key": key, "patch": {"validation": {"assertions": assertions}}})
        if custom and not already and not after_fork:
            # Typed words are how the person knows a step that cannot be undone worked: that is its proof (owner, 2026-12-11).
            words = re.findall(r"[^\W_]+", re.sub(r"\{\{\w+\}\}", " ", custom).lower())
            if words:
                # Only the last step that cannot be undone, up to where the words showed: the words are what the screen says once
                # everything has worked, so an earlier opener (a box that asks "are you sure?") can never show them (EZ-67).
                unproven = irreversible_without_proof(doc)
                shown = order.index(custom_key) if custom_key in order else len(order)
                # A body address (EZ-70c) sits where its parent top-level step sits in the order.
                pos = {k: order.index(split_body_address(k)[0]) for k in unproven if split_body_address(k)[0] in order}
                before = [k for k in unproven if k in pos and pos[k] <= shown]
                # EZ-84: a ticked recorded check already counts as agreed proof, so nothing is "unproven"; the typed words must
                # still become a check, or the Create step is judged only by the recording's own (longer) toast words.
                agreed = [k for k in order[:shown + 1] if k in keyed and _must_be_proven(keyed[k])]
                # A rebuild may judge that step undoable: the step whose recorded check the person ticked still takes the words.
                ticked_steps = [k for k in order if f"effect:{k}" in selected]
                target = (before or unproven or agreed or ticked_steps or [None])[-1]
                if target:
                    ops.append({"op": "add_typed_proof", "step_key": target, "words": words})
        labels = [c["label"] for c in question.get("choices") or [] if c["id"] in selected and c["id"][len("input:"):] not in not_proof]
        labels.extend(f"I didn’t add a check for {_humanize(i)}: its words are also inside something else you typed, so seeing "
                      "them can’t tell whether it worked. Tell me words that only show once it’s done" for i in not_proof)
        if already:
            labels.append(f"I didn’t add “{custom}” as a check: it was already on the screen before that part ran or is part of what you typed, so "
                          "seeing it can’t tell whether it worked. Tell me words that only show once it’s done")
        elif after_fork:
            labels.append(f"I can’t check “{custom}” yet: it shows after the answer to the popup at the end, and a "
                          "check can’t go there. A test will show whether it appears")
        elif custom and custom_unseen:
            labels.append(f"Added: you see “{custom}” on the screen at the very end. I couldn’t find these words on the pages "
                          "saved while you recorded, so the first test will tell. If they show up earlier, tell me after which step")
        elif custom:
            where = step_name(keyed[custom_key]) if custom_key and custom_key != end_key else ""
            labels.append(f"You see “{custom}” on the screen" + (f" after “{where}”" if where else ""))
        return ops, "; ".join(labels) if labels else "No checks needed"

    return ops, ""


# ── summary ─────────────────────────────────────────────────────────────────────────────────


# Steps that are something an earlier action CAUSED, not something the person did: the file that
# download produced, the tab or browser dialog it raised.
_EFFECT_ACTIONS = frozenset({"download_observed", "tab_open", "dialog_appeared", "dialog_accept", "dialog_dismiss"})


def effect_parents(steps: list[dict[str, Any]]) -> list[int | None]:
    """For each step, the index of the action that caused it, or None. Display only: the steps stay
    separate everywhere they run and are edited; a screen may indent an effect under its cause.
    An effect belongs to the nearest earlier step that is not itself an effect, and only when it
    follows that step directly (or through other effects of it). With navigation folding off,
    nothing is nested: every step shows flat."""
    if not settings.compile_pass("fold_navigations"):
        return [None] * len(steps)
    out: list[int | None] = []
    cause: int | None = None
    for i, s in enumerate(steps):
        user_opened_tab = _action_name(s) == "tab_open" and (s.get("tab") or {}).get("opened_by") == "user"
        if _action_name(s) in _EFFECT_ACTIONS and cause is not None and not user_opened_tab:
            out.append(cause)
        else:
            out.append(None)
            cause = i
    return out


def _assertion_words(step: dict[str, Any]) -> list[str]:
    """A step's required checks in everyday words (selector-type checks are left out)."""
    out: list[str] = []
    for a in (step.get("validation") or {}).get("assertions") or []:
        if isinstance(a, dict) and a.get("required") and a.get("type") in _ASSERTION_TYPES:
            if a.get("type") == "text_present":
                out.append(f"{say_text(a.get('target') or a.get('text') or a.get('value'))} appears")
            elif a.get("type") == "url_changed":
                out.append("the page address changes")
            elif a.get("type") == "state_changed":
                out.append("the file is uploaded" if _action_name(step) in ("upload", "upload_intent") else "the page changes")
    return out


def step_checks(step: dict[str, Any]) -> list[str]:
    """What the step is checked against, in plain words, for the summary card's sub-steps: the
    proof-of-done checks (not vetoes, not ones a test run showed dead) plus required assertions."""
    out: list[str] = []
    effect = (step.get("validation") or {}).get("effect") or {}
    for c in effect.get("checks") or []:
        if c.get("role") == "veto" or (c.get("calibrated") is False and c.get("calibration_basis")):
            continue
        if c.get("plain") and c["plain"] != "the file was chosen":
            out.append(str(c["plain"]))
    out += _assertion_words(step)
    for inner in (step.get("for_each") or {}).get("steps") or []:   # a loop's checks are on its inner steps
        out += _assertion_words(inner)
    return list(dict.fromkeys(out))[:3]


def build_summary(doc: dict[str, Any], *, recorded_actions: int, added_steps: int, name: str, uncertain: int) -> dict[str, Any]:
    """The workflow summary card's data. The counts add up across screens: actions recorded →
    steps compiled → steps now (after answers added some)."""
    steps = _steps(doc)
    names = [step_name(s) for s in steps]
    # The workflow is done when its LAST action did what it should; a check on an earlier step
    # (every page load checks its address changed) says nothing about the goal.
    last = next((s for s in reversed(steps) if _action_name(s) not in _EFFECT_ACTIONS), None)
    required_checks = _assertion_words(last or {})
    inputs = [i for i in doc.get("inputs") or [] if isinstance(i, dict)]
    return {
        "name": name,
        "version": int((doc.get("meta") or {}).get("version") or 1),
        "recorded_actions": recorded_actions,
        "steps": len(steps),
        "added_steps": added_steps,
        "inputs": len(inputs),
        "uncertain": uncertain,
        "step_names": names,
        "step_kinds": [_action_name(s) for s in steps],   # display only: lets the card fold a run of scrolls into one line
        "step_parents": effect_parents(steps),
        "step_checks": [step_checks(s) for s in steps],
        "done_when": required_checks[:3],
    }
