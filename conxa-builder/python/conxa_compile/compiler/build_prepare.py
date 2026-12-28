"""Recorded events before they become steps: what is dropped, merged or marked, and why."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from conxa_compile.compiler.build_common import _TYPED_ACTIONS
from conxa_compile.compiler.navigation_effects import (
    decided_by as nav_decided_by, _timestamp, fold_action_caused_navigations,
)
from conxa_compile.compiler.selector_filters import drop_personal_target_text, scrub_email
from conxa_compile.compiler.start_and_tabs import _insert_tab_markers
from conxa_compile.compiler.state_validation import mark_document_changes
from conxa_compile.compiler.step_anchors import clean_steps, fix_step_order
from conxa_core.config import settings
from conxa_core.models.skill_spec import SkillStep


def _studio_file_pick(e: dict[str, Any]) -> bool:
    """Studio's own picker fills the file input (Playwright set_files), so the browser reports the
    change as untrusted — but the person chose the file. ``file_pick`` is attached only then."""
    extras = e.get("extras") if isinstance(e.get("extras"), dict) else {}
    return isinstance(extras.get("file_pick"), dict)


def _is_failed_navigation(ev: dict[str, Any]) -> bool:
    """A typed-address navigation whose page is the browser's own error page (chrome-error://...)."""
    action = ev.get("action") if isinstance(ev.get("action"), dict) else {}
    page = ev.get("page") if isinstance(ev.get("page"), dict) else {}
    return str(action.get("action") or "") == "manual_navigate" and str(page.get("url") or "").startswith("chrome-error://")


def _mark_typed_over(entries: list[dict[str, Any]], before: list[dict[str, Any]], kept: list[dict[str, Any]]) -> None:
    """A dropped value whose box was given a later value that the workflow keeps was typed over, not lost: the box's
    final value is the one that stands (WF-8 8.3). Named ``typed_over`` so it is never asked about as left out."""
    from conxa_compile.compiler.step_anchors import _VALUE_SET_ACTIONS, _target_key  # noqa: PLC0415

    by_seq = {(e.get("extras") or {}).get("sequence"): e for e in before}
    later = [((e.get("extras") or {}).get("sequence"), _target_key(e)) for e in kept
             if str((e.get("action") or {}).get("action") or "") in _VALUE_SET_ACTIONS]
    for entry in entries:
        ev, seq = by_seq.get(entry.get("sequence")), entry.get("sequence")
        if entry.get("value") and ev is not None and isinstance(seq, int) \
                and any(isinstance(s, int) and s > seq and k == _target_key(ev) for s, k in later):
            entry["pass"] = "typed_over"


def _drop_empty_typing(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """BUILD-117 (7): typing that left a box empty is a step only when the box held text just before: the recorder saw
    it emptied (``extras.cleared``, recorder/bridge.js), or an earlier typing event on the same box on the same page
    (``extras.element_ref``) put text in it. Otherwise it is the recorder reporting an empty box it saw for the first
    time (a key released on the next page): never something the person did, so never "Clear the text" in the workflow."""
    held: set[str] = set()
    out: list[dict[str, Any]] = []
    for e in events:
        action = e.get("action") if isinstance(e.get("action"), dict) else {}
        extras = e.get("extras") if isinstance(e.get("extras"), dict) else {}
        ref = str(extras.get("element_ref") or "")
        if str(action.get("action") or "") in _TYPED_ACTIONS:
            if action.get("value") == "" and not extras.get("cleared") and ref not in held:
                continue
            # EZ-31: a box that goes empty within a moment of the person's Enter in it was reset by the page as it took
            # the pick (a labels list): not "Empty the text", which at run time takes the picked label off again.
            if action.get("value") == "" and ref in held and _reset_after_enter(out[-1] if out else None, e, ref):
                continue
            if action.get("value") and ref:
                held.add(ref)
        out.append(e)
    return out


_RESET_AFTER_ENTER_S = 1.5


def _reset_after_enter(prev: dict[str, Any] | None, e: dict[str, Any], ref: str) -> bool:
    """``e`` (an empty typing) follows, at once, an Enter press the person made in the same box."""
    if not prev or str((prev.get("action") or {}).get("action") or "") != "keyboard_shortcut":
        return False
    try:
        key = json.loads(str((prev.get("action") or {}).get("value") or ""))
    except ValueError:
        return False
    mods = key.get("modifiers") if isinstance(key, dict) and isinstance(key.get("modifiers"), dict) else {}
    if not isinstance(key, dict) or key.get("key") != "Enter" or any(mods.get(m) for m in ("ctrl", "alt", "meta", "shift")):
        return False
    t0, t1 = _timestamp(prev), _timestamp(e)
    return (str((prev.get("extras") or {}).get("element_ref") or "") == ref
            and t0 is not None and t1 is not None and 0 <= t1 - t0 <= _RESET_AFTER_ENTER_S)


def prepare_compile_events(
    events: list[dict[str, Any]],
    pol: dict[str, Any],
    drop_ledger: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """B2: the compiler's event clean-up (noise, order, folded navigations, tab markers), shared
    with the understanding-first merge so both see the same event list. ``drop_ledger`` collects
    what was removed when the compiler wants the record."""
    ledger = drop_ledger if drop_ledger is not None else []
    # No secret-looking value in a web address reaches a compiled step (an older recording saved them unscrubbed:
    # "done.html?pw=…" after a form sent by GET). The recorder already does this, with the typed secrets too.
    from conxa_core.redact import scrub_urls  # noqa: PLC0415

    events = [scrub_urls(e) for e in events]
    # Provenance gate, independent of keep-every-action: that setting keeps every action the
    # PERSON took; an event the page's own script fired (recorder `origin == "script"`, e.g. a
    # widget clicking its own account button) is not one, and replay re-runs the page's script by
    # itself. Ledgered, never silently lost.
    human = [e for e in events if e.get("origin") != "script" or _studio_file_pick(e)]
    _record_drops(ledger, events, human, "not_from_user")
    # An address the person typed that never loaded (a misspelt host: the browser's own error page) is not something
    # the workflow can repeat; they corrected it, and the correction is the step. Ledgered like the other drops.
    reachable = [e for e in human if not _is_failed_navigation(e)]
    _record_drops(ledger, human, reachable, "failed_navigation")
    human = reachable
    # Drawing on a canvas has no element a replay could find again, so it is never a step. Ledgered as "unsupported":
    # the person is told plainly and must acknowledge it (conversation/clarify.py, "unsupported"), never silently lost.
    replayable = [e for e in human if str((e.get("action") or {}).get("action") or "") != "unsupported_gesture"]
    _record_drops(ledger, human, replayable, "unsupported")
    human = replayable
    # A robot check (reCAPTCHA, hCaptcha, Turnstile) is a wall no workflow may get past by itself: what the person did
    # inside it is never a step. Ledgered as "human_check": the person is asked whether someone should do it on each
    # run (a hand-over step) or it stays out (conversation/clarify.py, "human_check").
    from conxa_compile.compiler.human_check import in_human_check  # noqa: PLC0415

    outside = [e for e in human if not in_human_check(e)]
    _record_drops(ledger, human, outside, "human_check")
    human = outside
    # The Google search that only led to the site is not a step; the click's landing address is the first one.
    from conxa_compile.search_hop import drop_search_hop  # noqa: PLC0415

    hopped = drop_search_hop(human)
    _record_drops(ledger, human, hopped, "search_hop")
    human = hopped
    typed = _drop_empty_typing(human)
    _record_drops(ledger, human, typed, "empty_typing")
    human = typed
    # The signed-in person's own name/email shown on an account chip must not become a selector or fingerprint in a
    # package other people run. Taken out here, once, so nothing built later can carry it.
    events = drop_personal_target_text(human)
    cleaned_events = list(events)
    if settings.compile_pass("cleanup"):
        cleaned_events = fix_step_order(clean_steps(events, pol), pol)
        first_new = len(ledger)
        _record_drops(ledger, events, cleaned_events, "cleanup")
        # A click folded into a repeat count was not left out: the step runs it that many times.
        counted = {s for e in cleaned_events if int((e.get("extras") or {}).get("repeat_count") or 1) >= 3
                   for s in ((e.get("extras") or {}).get("repeat_sequences") or [])}
        if counted:
            ledger[first_new:] = [r for r in ledger[first_new:] if r.get("sequence") not in counted]
        _mark_typed_over(ledger[first_new:], events, cleaned_events)
    # A navigation an action caused (click Submit -> redirect to /orders/847291) is that action's
    # effect, not a step: drop it and keep only a generalized post-condition on the action.
    # Before _insert_tab_markers so the deliberate navigate it adds for a user-opened tab (and
    # _insert_start_navigate_step's start URL) are never candidates.
    if settings.compile_pass("fold_navigations"):
        before_fold = cleaned_events
        cleaned_events = fold_action_caused_navigations(cleaned_events)
        first_new = len(ledger)
        _record_drops(ledger, before_fold, cleaned_events, "navigation_folded")
        by_sequence = {(e.get("extras") or {}).get("sequence"): e for e in before_fold}
        for entry in ledger[first_new:]:
            if (ev := by_sequence.get(entry.get("sequence"))) is not None:
                entry["decided_by"] = nav_decided_by(ev)
    # The tab a link opened to show or fetch the file sits between the click and its download (PG-02).
    pressed = [e for e in cleaned_events if str((e.get("action") or {}).get("action")) != "popup"]
    for click, nxt in zip(pressed, pressed[1:]):
        if str((click.get("action") or {}).get("action")) == "click" and str((nxt.get("action") or {}).get("action")) == "download_observed":
            extras = click.get("extras") or {}
            seen = _opened_file(nxt)
            if seen.get("posted"):
                click["extras"] = {**extras, "form_method": "post"}  # sent by a script, so the button itself did not say so
            elif not seen or extras.get("link_get") is True or extras.get("form_method") == "get":
                click["extras"] = {**extras, "caused_download": True}
    typed: list[str] = []
    for ev in cleaned_events:
        if str((ev.get("action") or {}).get("action")) in {"fill", "type"}:
            typed.append(str((ev.get("action") or {}).get("value") or "")[:200])
        elif typed:
            ev["extras"] = {**(ev.get("extras") or {}), "typed_words": " ".join(typed)}
    # Insert tab_open/tab_switch markers at tab-boundary crossings — after clean_steps/
    # fix_step_order so the synthetic marker events never have to satisfy those functions'
    # assumptions about real recorded event shape.
    cleaned_events = mark_document_changes(cleaned_events)
    return _insert_tab_markers(cleaned_events)


def link_upload_picks(steps: list[SkillStep]) -> None:
    """A press that sends files an earlier step chose looks for THAT step's file name when the page is opened again
    (BUILD-103 (4)): its fresh_look check carries the pick's event number (effects._mine_checks); here it becomes the
    pick's step id, which the runtime echoes as the step's source_step_key. A pick that is no longer a step leaves the
    check unlinked, and the runtime then says "can't tell" rather than looking for nothing."""
    by_event = {s.source_event: s.step_id for s in steps if s.source_event is not None and s.step_id}
    for step in steps:
        effect = step.validation.effect
        for check in (effect.checks if effect is not None else []):
            probe = check.probe
            if probe.get("type") == "fresh_look" and "file_from_event" in probe:
                pick_id = by_event.get(probe.pop("file_from_event"))
                if pick_id:
                    probe["file_from"] = pick_id


def _opened_file(download: dict[str, Any]) -> dict[str, Any]:
    """What a download step recorded about a file that opened in a tab, {} for an ordinary download. Such a file is all
    the click did only for a plain link or a GET form: a press that posted something may show its receipt in a tab, and
    the model judges that one (PG-02)."""
    try:
        seen = json.loads(str((download.get("action") or {}).get("value") or "{}"))
    except ValueError:
        return {}
    return seen if isinstance(seen, dict) and seen.get("opened_in_tab") else {}


def _mark_choose_file_presses(events: list[dict[str, Any]], session_root: Path) -> None:
    """Mark each file pick that sent nothing and the later press that sent its files (effects.choose_file_presses), so
    the pick is built as "choose the files" and the press carries the upload's checklist. Reads the recorder's request
    log; a recording without one is left as it is."""
    from conxa_compile.compiler.effects import choose_file_presses

    try:
        log = json.loads((session_root / "requests.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    from conxa_compile.compiler.effects import request_evidence

    sent_in = request_evidence(events, log)
    if sent_in is not None:
        for i, ev in enumerate(events):
            seen = sent_in(i)
            if seen is not None:
                ev["extras"] = {**(ev.get("extras") or {}), "sent_mutating_request": seen}
    from conxa_compile.compiler.effects import click_routes

    for i, routes in click_routes(events, log).items():
        events[i]["extras"] = {**(events[i].get("extras") or {}), "sent_routes": routes}
    pairs = choose_file_presses(events, log)
    for ev in events:
        seq = (ev.get("extras") or {}).get("sequence")
        if seq in pairs:
            ev["extras"] = {**(ev.get("extras") or {}), "choose_files": True}
        elif seq in pairs.values():
            ev["extras"] = {**(ev.get("extras") or {}), "completes_upload": next(u for u, p in pairs.items() if p == seq)}


# The actions whose `value` is something a person typed or picked. Anything else (a page change, a download, an upload,
# an action added later) can carry a data blob in `value` that nobody typed, so it is never asked about.
_TYPED_VALUE_ACTIONS = frozenset({"type", "fill", "select", "select_option", "date_pick", "set_checkbox", "set_radio"})


def _record_drops(ledger: list[dict[str, Any]], before: list[dict[str, Any]], after: list[dict[str, Any]], label: str) -> None:
    """Append one entry per recorded event (by its recorder sequence number) that is in ``before``
    and no longer in ``after``. Events without a sequence number can't be tracked and are skipped."""
    kept = {(e.get("extras") or {}).get("sequence") for e in after if isinstance(e, dict)}
    last_kept: Any = None
    for i, e in enumerate(before):
        seq = (e.get("extras") or {}).get("sequence") if isinstance(e, dict) else None
        if seq is not None and seq in kept:
            last_kept = seq
        if seq is None or seq in kept:
            continue
        act = e.get("action")
        entry = {"sequence": seq, "pass": label,
                 "action": str(act.get("action") if isinstance(act, dict) else act or "")}
        # What it was folded next to, so "2 actions were folded away" can say which ones and where:
        # the kept action just before it, and the one just after.
        next_kept = next(
            ((x.get("extras") or {}).get("sequence") for x in before[i + 1:]
             if isinstance(x, dict) and (x.get("extras") or {}).get("sequence") in kept), None)
        if last_kept is not None:
            entry["after_sequence"] = last_kept
        if next_kept is not None:
            entry["before_sequence"] = next_kept
        # A merge pass (choice / date-picker collapse) names the step that now carries this action.
        if e.get("merged_into") is not None:
            entry["merged_into"] = e["merged_into"]
        tgt = e.get("target") if isinstance(e.get("target"), dict) else {}
        label_text = next((str(tgt[k]).strip() for k in ("aria_label", "label_text", "inner_text", "name", "title") if tgt.get(k)), "")
        label_text = scrub_email(label_text)
        if label_text:
            entry["target"] = label_text[:60]
        # A dropped step that carried a typed/selected value is something the person may have
        # meant; Clarify asks about it (clarify.py, "dropped_value").
        # Only what a person typed or picked. A page change, a download or an upload carries a data blob in `value`
        # ({"from_url": ...}) that nobody typed, and asking about it makes no sense.
        val = act.get("value") if isinstance(act, dict) else None
        name = str(act.get("action") if isinstance(act, dict) else act or "")
        if val not in (None, "") and name in _TYPED_VALUE_ACTIONS:
            entry["value"] = str(val)[:200]
        ledger.append(entry)


def _record_unaccounted(
    ledger: list[dict[str, Any]], events: list[dict[str, Any]], cleaned_events: list[dict[str, Any]],
    steps: list[SkillStep], archived: list[dict[str, Any]],
) -> None:
    """BUILD-23: every recorded action must end up somewhere the report can show. It is a step's own event, inside a
    step (a popup decision's option, a click repeat count), archived by the second opinion, or on the ledger with the
    pass that took it out. One that is none of these was lost by a pass that kept no record: it goes on the ledger as
    ``unaccounted``, so a silent drop is named instead of vanishing (and the person is told, conversation/clarify.py)."""
    seen: set[Any] = {r.get("sequence") for r in ledger}

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            seen.add(node.get("source_event"))
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    for e in cleaned_events:
        seen.update((e.get("extras") or {}).get("repeat_sequences") or [])
    for s in steps:
        seen.add(s.source_event)
        walk(s.outcome_fork)
    walk([a.get("step") for a in archived])
    _record_drops(ledger, events, [e for e in events if (e.get("extras") or {}).get("sequence") in seen], "unaccounted")


def record_unbuildable(doc: dict[str, Any]) -> None:
    """BUILD-24: name in the compile report what the build would leave out of this freshly compiled document, by the
    build's own rules (skill_package_builder_saved_skill.unbuildable_parts): each step it cannot carry goes on the
    ``dropped`` ledger as ``not_buildable``, and each input only those steps used goes in ``dropped_inputs``. Every
    input the document keeps then has a step in execution.json that uses it, or is named here."""
    from conxa_compile.packaging.skill_package_builder_saved_skill import _step_action_name as action_of  # noqa: PLC0415
    from conxa_compile.packaging.skill_package_builder_saved_skill import unbuildable_parts  # noqa: PLC0415

    lost, inputs = unbuildable_parts(doc)
    if not lost and not inputs:
        return
    report = doc["compile_report"] = doc.get("compile_report") or {}
    ledger = report["dropped"] = report.get("dropped") or []
    for step in lost:
        fp = (step.get("identity_bundle") or {}).get("fingerprint") or {}
        label = scrub_email(next((str(fp[k]).strip() for k in ("aria_label", "label_text", "inner_text", "name", "title")
                                  if str(fp.get(k) or "").strip()), ""))
        ledger.append({"sequence": step.get("source_event"), "pass": "not_buildable", "action": action_of(step),
                       **({"target": label[:60]} if label else {})})
    if inputs:
        report["dropped_inputs"] = inputs
