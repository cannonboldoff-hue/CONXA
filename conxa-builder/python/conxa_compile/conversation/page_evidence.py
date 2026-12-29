"""What the recording saw on the page: when words first appeared and which step caused them."""

from __future__ import annotations

import json
import re
from typing import Any

from conxa_compile.compiler.step_key import step_keys
from conxa_compile.conversation.step_naming import _FILE_INPUT, _action_name, _steps
from conxa_compile.editor.step_path import body_address
from conxa_core.config import settings
from conxa_core.models.step_identity import child_step_lists


def _can_hold_checks(step: dict[str, Any]) -> bool:
    """Whether the patch gate lets this kind of step carry outcome checks (the gate's own per-kind key sets)."""
    from conxa_compile.compiler.action_semantics import action_name
    from conxa_compile.editor.action_registry import action_spec
    from conxa_compile.editor.capability_manifest import editable_fields

    kind = action_name(step).lower()
    return not action_spec(kind).marker and "validation.assertions" in editable_fields(kind)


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
