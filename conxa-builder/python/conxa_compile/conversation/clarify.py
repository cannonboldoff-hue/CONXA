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
import re
from typing import Any, Callable

from conxa_compile.compiler.step_key import step_keys
from conxa_compile.conversation.completion_checks import (
    _done_when_choices, _ends_in_download, _unproven_end, irreversible_without_proof,
)
from conxa_compile.conversation.step_naming import (
    _FILE_INPUT, _LABELLED_VERBS, _PLAIN_ACTIONS, _action_name, _doubted, _humanize, _question, _quoted,
    _recorded_files, _steps, is_dismiss_click, is_own_panel, page_name, step_name,
)
from conxa_core.models.prose_binding import readable as _readable
from conxa_core.models.step_identity import child_step_lists


MAX_QUESTIONS = 5
MAX_KNOWN_POPUP_QUESTIONS = 2
# popup sits before confirm: whether a box shows up at all comes before who approves closing it (PG-24).
# done_when sits before confirm_row: locking an irreversible step to a row is refused until the step has an outcome check.
_PRIORITY = {
    "human_check": -3, "not_variable": -2.5, "prefilled": 1.9, "unsupported": -2, "coverage": -1, "repeat_rows": -0.5, "upload": 0, "fork": 1, "fork_then": 1.2, "known_popup": 1.5, "confirm": 2, "confirm_row": 2.2, "pick_match": 2.3, "chosen_values": 2.5,
    "dropped_value": 2.6, "position_capture": 2.4, "test_followup": 2.7, "values": 3, "relative_date": 3.1, "skip_when_empty": 3.2, "missing_item": 3.3, "repeat_typed": 3.4, "output": 3.5, "popup": 1.95, "done_when": 2.1,
}
# Ledger passes whose dropped events live on inside a merged step (their value is kept), so a
# value on one of them is not "lost" and is never asked about. "not_from_user" is the page's own
# script (recorder `origin`), which the person never typed or chose, so it is never asked about either.
# "typed_over" is text the person replaced in the same box (compiler/build_prepare.py::_mark_typed_over): the final value stands.
_MERGE_PASSES = frozenset({"choice_collapsed", "date_collapsed", "not_from_user", "login_page", "typed_over", "search_hop", "before_task"})
SourceLookup = Callable[[dict[str, Any]], "dict[str, Any] | None"]


# ── naming ──────────────────────────────────────────────────────────────────────────────────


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


def unsupported_sentence(dropped: list[dict[str, Any]] | None) -> str:
    """The plain line for drawing and dragging the recording could not keep ('' when there was none). Code-written, so a
    summary can never claim they are in the workflow (WF-8 8.12, BUILD-110 (7))."""
    n = sum(1 for d in dropped or [] if isinstance(d, dict) and d.get("pass") == "unsupported")
    if not n:
        return ""
    return (f"Dragging, and drawing, clicking or pressing keys in a drawing area, can’t be recorded yet, so "
            f"{'this action was' if n == 1 else f'these {n} actions were'} left out. The workflow won’t do them.")


# Ledger passes for actions the build lost: one no compile pass kept a record of (compiler/build_prepare.py::_record_unaccounted)
# or a step the package cannot carry (build_prepare.py::record_unbuildable). Never silent: named to the person, who must answer.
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
        "",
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
    recorded = next((str(o.get("label") or o["id"]) for o in options if o.get("recorded")), "")
    names = ", ".join(f"“{o.get('label') or o['id']}”" for o in others[:3])
    return _question(
        "fork_then", f"fork_then:{key}:{state['id']}",
        f"If someone picks {names} instead{f' of “{recorded}”' if recorded else ''}, do the next steps still make sense?",
        "",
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
        f"Buttons: {', '.join(labels)}.",
        [
            {"id": "add", "label": "Yes, be ready for it", "detail": "If it shows up, a person gets asked what to do. If not, it carries on. This adds a short pause at this step."},
            {"id": "skip", "label": "No, skip it", "detail": "If it ever shows up, it will stop and ask a person for help."},
        ],
        step_keys_=[key], popup=popup,
    )


def _coverage_question(note: str) -> dict[str, Any]:
    return _question(
        "coverage", "coverage", "Does this cover everything you wanted?",
        note,
        [
            {"id": "complete", "label": "Yes, that’s everything", "detail": ""},
            {"id": "incomplete", "label": "No, a part is missing", "detail": ""},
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
        f"I couldn’t make it change, so every run would use “{item}”.",
        [*first_row_choice(first_row),
         {"id": "fixed", "label": "Always use the one I recorded", "detail": ""}],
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
    body = ""
    if limits:
        body = "A clicked item can\u2019t change yet, so these stay as recorded: " + ", ".join(f"“{l}”" for l in limits[:3]) + "."
    kinds = {"url": "Web address", "row": "Item in a list", "click": "Something you clicked"}
    return _question(
        "chosen_values", "chosen_values", "Which ones change each time?", body,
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
        f"You tried “{tested[:60]}”. You recorded “{recorded[:60]}”.",
        [
            {"id": "varies", "label": "Yes, it is different every time", "detail": ""},
            {"id": "fixed", "label": f"No, always “{recorded[:40]}”", "detail": ""},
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
        " ".join(sentences),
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


# Kinds whose body quotes raw typed values, and choice labels that are page text or value names:
# their wording is part of what the question is about.
_NO_REWORD_KINDS = {"dropped_value", "not_variable", "test_followup", "input_check", "prefilled"}
_QUOTED = re.compile(r"“[^”]+”")


def situation_sig(q: dict[str, Any]) -> str:
    """What a question is about, so a settled answer can tell whether it still fits after a rebuild: the kind,
    its choices and its steps, plus the wording for kinds that quote recorded values."""
    import hashlib
    import json

    parts: list[Any] = [q.get("kind"), [str(c.get("id")) for c in q.get("choices") or []], list(q.get("step_keys") or [])]
    if q.get("kind") in _NO_REWORD_KINDS:
        parts.append(q.get("body"))
    if q.get("kind") == "done_when":   # its choice ids are places in a list: another check can take the same id
        parts.append([str(c.get("label")) for c in q.get("choices") or []])
    if q.get("kind") == "prefilled":   # an old tick must never land on another dropdown after a re-record
        parts.append([(it.get("label"), it.get("value")) for it in q.get("items") or []])
    return hashlib.sha1(json.dumps(parts, default=str).encode("utf-8")).hexdigest()[:16]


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


def _ask_repeat_rows(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], typed: Callable[[dict[str, Any]], str | None]) -> set[str]:
    """The same entry made several times: offer a list. Returns the keys of the steps inside the repeat."""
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
            f"You did this {n} times with a different {cols}. Do it for a whole list?",
            "",
            [
                {"id": "list", "label": "Yes, for any list I give it",
                 "detail": f"Starts with your {n}."},
                {"id": "same", "label": f"No, only these {n}", "detail": ""},
            ],
            step_keys_=[repeat["start_key"]], suggestion=repeat,
        ))
    return repeat_keys


def _ask_human_check(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], dropped: list[dict[str, Any]] | None) -> None:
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
        out.append(_question(
            "human_check", "human_check", "A robot check can’t be done automatically",
            f"{human_check_sentence(dropped)} Without it, the site may refuse to go on.",
            [*([{"id": "handover", "label": "Add a hand-over step", "detail": "It waits while a person does the check."}]
               if anchor else []),
             {"id": "leave", "label": "Leave it out", "detail": ""}],
            step_keys_=[anchor] if anchor else [],
        ))


def _ask_dropped_value(out: list[dict[str, Any]], doc: dict[str, Any], steps: list[dict[str, Any]], look: SourceLookup, dropped: list[dict[str, Any]] | None) -> None:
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
            "dropped_value", "dropped_value", "Some things you typed are not in the workflow. Is that okay?",
            f"Not in it: {shown}.",
            [
                {"id": "ok", "label": "Okay", "detail": ""},
            ],
        ))


def _ask_position_capture(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str]) -> None:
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
                f"Is the {name} always in the same place on the page?",
                "",
                [
                    {"id": "keep", "label": "Yes, it is always there", "detail": ""},
                    {"id": "remove", "label": "No, leave it out", "detail": "Nothing is read back."},
                ],
                step_keys_=[keys[i]],
            ))


def _ask_upload(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], doc: dict[str, Any], look: SourceLookup) -> None:
    # 1 ─ file uploads: the recorded path lives on this computer and won't exist on a customer's.
    for i, s in enumerate(steps):
        if _action_name(s) in ("upload", "upload_intent") and s.get("input_binding") == "file_path":
            recorded, names = _recorded_files(look(s) or {}, str((doc.get("meta") or {}).get("source_session_id") or ""))
            label = (f"“{names[0]}”" + (f" and {len(names) - 1} more" if len(names) > 1 else "")) if names else "the file"
            choices = [{"id": "input", "label": "Let them pick the file each time", "detail": ""}]
            if recorded:
                choices.append({"id": "fixed", "label": f"Always send {label}",
                                "detail": "Only works on a computer that has this exact file."})
            out.append(_question(
                "upload", f"upload:{keys[i]}",
                f"Always send {label}, or let whoever uses this pick the file?" if recorded else "Whoever uses this picks the file each time. Is that right?",
                "" if recorded else f"To always send {label}, record this again.",
                # A reference, not the path: this question syncs to the cloud, a path on this computer stays here.
                choices, step_keys_=[keys[i]], recorded_file=recorded, file_names=names,
            ))


def _ask_confirm(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str]) -> None:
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
                "",
                [
                    {"id": "yes", "label": "Yes, ask for approval first", "detail": "It asks once, before the first row."},
                    {"id": "no", "label": "No, just do it", "detail": "Even when nobody is watching."},
                ],
                step_keys_=[keys[i]], step_name=name, cannot_undo=True, page=page_name(s),
                prompt=f"About to go through every row of the list, each ending with “{name}”, which can’t be undone. "
                       "Should it go ahead?",
            ))
            continue
        out.append(_question(
            "confirm", f"confirm:{keys[i]}", f"“{name}” can\u2019t be undone. Should someone approve it before it happens?",
            "",
            [
                {"id": "yes", "label": "Yes, ask for approval first", "detail": ""},
                {"id": "no", "label": "No, just do it", "detail": "Even when nobody is watching."},
            ],
            step_keys_=[keys[i]], step_name=name, cannot_undo=True, page=page_name(s),
        ))


def _ask_confirm_row(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], doc: dict[str, Any]) -> None:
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
                f"This step can’t be undone.{_twin_rows_sentence(eb, doc)}",
                [
                    {"id": "yes", "label": "Yes, only that row", "detail": "If none or several rows show it, it stops."},
                    {"id": "no", "label": "No, it should pick a different row", "detail": "Choose the right row in the editor before publishing."},
                ],
                step_keys_=[keys[i]], step_name=name,
            ))
            continue
        out.append(_question(
            "confirm_row", f"confirm_row:{keys[i]}", f"Is the row with “{_readable(ident)[:60]}” the one “{name}” should act on?",
            f"This step can’t be undone.{_twin_rows_sentence(eb, doc)}",
            [
                {"id": "yes", "label": "Yes, that’s the row", "detail": "If none or several rows show it, it stops."},
                {"id": "no", "label": "No, it should pick a different row", "detail": "Choose the right row in the editor before publishing."},
            ],
            step_keys_=[keys[i]], step_name=name,
        ))


def _ask_pick_suggestion(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], doc: dict[str, Any]) -> None:
    # 2c ─ a pick from a suggestion list whose item shows the words that were typed ("Amelia Brown" for "Amelia"): fixed
    #      text, or whichever suggestion shows what is typed next time? Only the person's yes changes it (the binding is
    #      inert until then, runtime/app/resolution/rows.js::isInertBinding), as for a fixed click label.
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
            "pick_match", f"pick_match:{keys[i]}", f"With a different {label}, pick the suggestion that shows it?",
            _twin_rows_sentence(eb, doc).strip(),
            [
                {"id": "yes", "label": "Yes, pick the one that shows it", "detail": "If none or several show it, it stops."},
                {"id": "no", "label": "No, always pick the same one", "detail": same},
            ],
            step_keys_=[keys[i]], step_name=name, picked_text=picked,
        ))


def _ask_nth_result(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str]) -> None:
    # 2d ─ a captured value whose words change every run sits in a list: always the Nth result? Same kind and answer as
    #      2c (yes confirms the binding; it is inert until then), worded by the recorded place (BUILD-101 (7)).
    for i, s in enumerate(steps):
        eb = s.get("entity_binding")
        place = int(eb.get("position") or 0) if isinstance(eb, dict) else 0
        if not (0 < place <= len(_ORDINALS) and eb.get("container_selector")) or eb.get("confirmed"):
            continue
        name, nth = step_name(s), _ORDINALS[place - 1]
        out.append(_question(
            "pick_match", f"pick_match:{keys[i]}", f"Should “{name}” always read the {nth} result?",
            "",
            [
                {"id": "yes", "label": f"Yes, always the {nth} one", "detail": "If there is no such result, it stops."},
                {"id": "no", "label": "No, find it the way it was recorded", "detail": ""},
            ],
            step_keys_=[keys[i]], step_name=name, position=place,
        ))


def _ask_read_row(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], doc: dict[str, Any]) -> None:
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
            "pick_match", f"pick_match:{keys[i]}", f"Should “{name}” always read the row with “{ident[:60]}”?",
            _twin_rows_sentence(eb, doc).strip(),
            [
                {"id": "yes", "label": "Yes, always that row", "detail": f"Reads its {column}."},
                {"id": "input", "label": "No, the row for a name I type each time", "detail": ""},
            ],
            step_keys_=[keys[j] for j in row_steps], step_name=name, read_row=True, row_text=ident, input_name=next(free),
        ))


def _ask_values(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], *, doc: dict[str, Any], look: SourceLookup, hinted: dict[str, bool], fixed_events: set[str],
                skipped_events: set[str], repeat_keys: set[str], understanding: dict[str, Any] | None) -> None:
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
            "values", "values", "Which ones change each time?",
            f"{', '.join(already)} already changes every time." if already else "",
            [{"id": c["binding"], "label": _humanize(c["binding"]), "detail": c["recorded"][:60] or "Text",
              "selected": ticked(c)} for c in uniq],
            multi=True, step_keys_=[c["step_key"] for c in uniq], recorded={c["binding"]: c["recorded"] for c in uniq},
        ))


def _ask_output(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], cut: Callable[[str], None]) -> None:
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
        hint = (s.get("signals") or {}).get("extract_hint") or {}
        what = "table or list" if hint.get("rows") else ""
        choices = [
            {"id": "keep", "label": "Yes, show it", "detail": ""},
            {"id": "remove", "label": "No, don\u2019t show it", "detail": ""},
        ]
        if hint.get("short"):
            choices.insert(1, {"id": "table", "label": "I meant the table or list under it",
                               "detail": "Every row below that heading."})
        if hint.get("list_item"):
            choices.insert(1, {"id": "list", "label": "I meant the whole list",
                               "detail": "Every item in it."})
        out.append(_question(
            "output", f"output:{keys[i]}", f"Show the {what} \u201c{_humanize(str(s['value']))}\u201d to the user when it finishes?" if what
            else f"Show \u201c{_humanize(str(s['value']))}\u201d to the user when it finishes?",
            "",
            choices,
            step_keys_=[keys[i]], output_name=str(s["value"]), **({"short": True} if hint.get("short") else {}),
        ))


def _ask_relative_date(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], *, look: SourceLookup, today: datetime.date | None, fixed_events: set[str], cut: Callable[[str], None]) -> None:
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
            when = ("The day it runs" if days == 0 else f"{abs(days)} day{'s' if abs(days) != 1 else ''} "
                    f"{'after' if days > 0 else 'before'} the day it runs")
            binding = str(s.get("input_binding") or "")
            recorded = str(picker.get("recorded_value") or "")[:10]
            # All three honest answers, whatever was answered before: questions are made together, so "which parts change"
            # may still turn the date into an input, or out of one, after this card was made (WF-2 E: "always this date"
            # was missing and "different every time" was the only other answer).
            out.append(_question(
                "relative_date", f"relative_date:{keys[i]}",
                f"You picked {picked.strftime('%d %b %Y')}{f' for “{_humanize(binding)}”' if binding else ''}. What date next time?",
                "",
                [
                    {"id": "relative", "label": when, "detail": ""},
                    {"id": "fixed_date", "label": f"Always {picked.strftime('%d %b %Y')}", "detail": ""},
                    {"id": "fixed_input", "label": "Ask each time", "detail": ""},
                ],
                step_keys_=[keys[i]], days=days, binding=binding, recorded_value=recorded,
            ))


def _ask_skip_when_empty(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], doc: dict[str, Any], look: SourceLookup, cut: Callable[[str], None]) -> None:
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
                "",
                [
                    {"id": "skip", "label": "Yes, skip it if blank", "detail": ""},
                    {"id": "run", "label": "No, always do it", "detail": ""},
                ],
                step_keys_=[keys[i]], binding=binding,
            ))


def _ask_repeat_typed(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str]) -> None:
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
            "",
            [
                {"id": "both", "label": "Keep both", "detail": "It types it twice, as recorded."},
                {"id": "one", "label": "Keep one", "detail": ""},
            ],
            step_keys_=[keys[i]],
        ))


def _ask_missing_item(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], doc: dict[str, Any], cut: Callable[[str], None]) -> None:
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
        name = step_name(s).replace("“", "‘").replace("”", "’")   # the title quotes the name: no quotes in quotes
        out.append(_question(
            "missing_item", f"missing_item:{keys[i]}", f"What should “{name}” do if the item can\u2019t be found on the page?",
            _twin_rows_sentence(s["entity_binding"], doc).strip(),
            [
                {"id": "skip", "label": "Skip it and keep going", "detail": "Only if the list shows and the item is not in it."},
                {"id": "ask", "label": "Stop and ask a person", "detail": ""},
                {"id": "fail", "label": "Stop and show an error", "detail": ""},
            ],
            step_keys_=[keys[j] for j in row_steps],
        ))


def _ask_prefilled(out: list[dict[str, Any]], steps: list[dict[str, Any]], look: SourceLookup) -> None:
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
            "",
            [c for it in items for c in (
                {"id": it["ref"], "label": f"{it['label']}: always {_quoted(it['value'])}",
                 "detail": "If it can\u2019t be set, the run stops."},
                {"id": f"ask:{it['ref']}", "label": f"{it['label']}: different each time",
                 "detail": ""})],
            multi=True, items=items, event_ids=sorted({a["event"] for it in items for a in it["at"]}),
        ))


def _ask_recorded_popups(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str], fork_copy: ForkCopy | None, known_popups: list[dict[str, Any]] | None) -> None:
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


def _ask_popup_frequency(out: list[dict[str, Any]], steps: list[dict[str, Any]], keys: list[str]) -> None:
    # 4 ─ pop-ups the recorder saw, and clicks the second opinion doubts belong in every run: only a person can say how often.
    for i, s in enumerate(steps):
        seen = isinstance(s.get("optional_hint"), dict) and s["optional_hint"]
        popup = bool(seen or is_dismiss_click(s))
        if (popup or _doubted(s)) and not is_own_panel(steps, i):
            name = step_name(s)
            out.append(_question(
                "popup", f"popup:{keys[i]}", f"How often should “{name}” happen?",
                "",
                [
                    {"id": "drop", "label": "Just once",
                     "detail": "It is left out."},
                    {"id": "dismiss", "label": "Sometimes", "detail": "Done only if it shows up."},
                    {"id": "every", "label": "Every time",
                     "detail": "It waits for it, then carries on."},
                ],
                step_keys_=[keys[i]], step_name=name, page=page_name(s), popup=popup,
            ))


def _ask_done_when(out: list[dict[str, Any]], doc: dict[str, Any], steps: list[dict[str, Any]], typed: Callable[[dict[str, Any]], str | None]) -> None:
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
            "",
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
            "",
            [], multi=True, step_keys_=[unproven_end], needs_proof=bool(irreversible_without_proof(doc)),
        ))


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

    repeat_keys = _ask_repeat_rows(out, steps, keys, typed)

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

    _ask_human_check(out, steps, keys, dropped)
    _ask_dropped_value(out, doc, steps, look, dropped)
    _ask_position_capture(out, steps, keys)
    _ask_upload(out, steps, keys, doc, look)
    _ask_confirm(out, steps, keys)
    _ask_confirm_row(out, steps, keys, doc)
    _ask_pick_suggestion(out, steps, keys, doc)
    _ask_nth_result(out, steps, keys)
    _ask_read_row(out, steps, keys, doc)
    _ask_values(out, steps, keys, doc=doc, look=look, hinted=hinted, fixed_events=fixed_events,
                skipped_events=skipped_events, repeat_keys=repeat_keys, understanding=understanding)
    _ask_output(out, steps, keys, cut)
    _ask_relative_date(out, steps, keys, look=look, today=today, fixed_events=fixed_events, cut=cut)
    _ask_skip_when_empty(out, steps, keys, doc, look, cut)
    _ask_repeat_typed(out, steps, keys)
    _ask_missing_item(out, steps, keys, doc, cut)
    _ask_prefilled(out, steps, look)
    _ask_recorded_popups(out, steps, keys, fork_copy, known_popups)
    _ask_popup_frequency(out, steps, keys)
    _ask_done_when(out, doc, steps, typed)

    if kinds is not None:
        out = [q for q in out if q["kind"] in kinds]
    out.sort(key=lambda q: _PRIORITY[q["kind"]])
    # ``limit=None`` returns everything: the compile flow asks the first MAX_QUESTIONS and keeps the
    # rest as ``queued`` rather than dropping them (see compile_flow._flow_after_compile).
    return out if limit is None else out[:limit]
