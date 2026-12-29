"""Structural edits to a persisted skill document (reorder/insert/delete/replace).

Split out of workflow_service.py: this half performs the workflow editor's
structural mutations. Calls into workflow_dto.py for revalidation
(_build_reference_for_audit, collect_suggestions) after each edit.
"""

from __future__ import annotations

import copy
import json
from typing import Any

from conxa_compile.editor.input_mutations import reconcile_inputs_with_step_values
from conxa_compile.editor.mutation_common import (
    _invalidate_compile_report, _last_known_page_url, _new_manual_step, _refuse_span_before_irreversible,
    _remap_intent_graph_indices,
)
from conxa_compile.policy.bundle import get_policy_bundle


def reorder_steps(document: dict[str, Any], new_order: list[int]) -> dict[str, Any]:
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    n = len(steps)
    if sorted(new_order) != list(range(n)):
        raise ValueError("invalid_reorder_permutation")
    new_steps = [dict(steps[i]) for i in new_order]
    _refuse_span_before_irreversible(new_steps)
    block["steps"] = new_steps
    skills[0] = block
    doc["skills"] = skills
    doc = _remap_intent_graph_indices(doc, {new_order[p]: p for p in range(n)})
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def delete_step_at(document: dict[str, Any], step_index: int) -> dict[str, Any]:
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    original_len = len(steps)
    del steps[step_index]
    _refuse_span_before_irreversible(steps)
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    doc = _remap_intent_graph_indices(
        doc,
        {i: (None if i == step_index else i if i < step_index else i - 1) for i in range(original_len)},
    )
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


# The step kind that owns each editable body: an if_present step's `branch.steps` and a for_each step's
# `for_each.steps` (a loop body runs through the full recovery cascade, a branch body does not).
_BODY_OWNER = {"branch": "if_present", "for_each": "for_each"}


def restore_archived_step(document: dict[str, Any], step_key: str) -> dict[str, Any]:
    """Put back an action the build left out (``compile_report["archived_steps"]``), where it was recorded. The
    step is the archived one, unchanged; raises ValueError when there is nothing to put back."""
    doc = dict(document)
    report = dict(doc.get("compile_report") or {})
    archived = list(report.get("archived_steps") or [])
    found = next((i for i, a in enumerate(archived) if str(a.get("step_key") or "") == step_key), None)
    if found is None:
        raise ValueError("nothing_to_restore")
    step = archived[found].get("step") or {}
    recorded_at = step.get("source_event")
    skills = list(doc.get("skills") or [])
    if not skills or not isinstance(recorded_at, int):
        raise ValueError("nothing_to_restore")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    at = next((i for i, s in enumerate(steps)
               if isinstance(s.get("source_event"), int) and s["source_event"] > recorded_at), len(steps))
    steps.insert(at, step)
    _refuse_span_before_irreversible(steps)
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    report["archived_steps"] = archived[:found] + archived[found + 1:]
    doc["compile_report"] = report
    doc = _remap_intent_graph_indices(doc, {i: i + (i >= at) for i in range(len(steps) - 1)})
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def _body_steps(document: dict[str, Any], step_index: int, container: str = "branch") -> tuple[dict[str, Any], list[Any]]:
    """Resolve `steps[step_index][container]["steps"]` — an if_present step's `branch` body or a for_each
    step's loop body (try_dismiss/wait_for_one_of have no editable nested body — see
    patch_gate.py::_validate_branch_patch). Returns (parent_step_dict, nested_steps_list)."""
    owner = _BODY_OWNER.get(container)
    if owner is None:
        raise ValueError("unknown_body_container")
    skills = list(document.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    parent = dict(steps[step_index])
    action = parent.get("action") if isinstance(parent.get("action"), dict) else {}
    kind = str(action.get("action") or "").strip().lower()
    if kind != owner:
        raise ValueError("branch_body_only_editable_for_if_present" if container == "branch" else "loop_body_only_editable_for_for_each")
    nested = list((parent.get(container) or {}).get("steps") or [])
    return parent, nested


def _save_body_steps(
    document: dict[str, Any], step_index: int, nested: list[Any], container: str = "branch"
) -> dict[str, Any]:
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    parent = dict(steps[step_index])
    body = dict(parent.get(container) or {})
    body["steps"] = nested
    parent[container] = body
    steps[step_index] = parent
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def insert_branch_step(
    document: dict[str, Any], step_index: int, action_kind: str, insert_after: int | None = None,
    container: str = "branch",
) -> dict[str, Any]:
    """Insert a new leaf step into an if_present step's body (`container="branch"`) or a for_each step's
    loop body (`"for_each"`) — mirrors insert_step_after but scoped to that body. Branch bodies are
    best-effort (never enter Tier 1-4 recovery); loop bodies run the full cascade. Either way the scaffold
    is an ordinary leaf step; what is meaningless for a branch body (its own recovery/validation) is
    enforced at patch time, not here."""
    _, nested = _body_steps(document, step_index, container)
    if insert_after is None:
        insert_at = len(nested)
        anchor_index = len(nested) - 1
    else:
        if insert_after < -1 or insert_after >= len(nested):
            raise ValueError("branch_step_index_out_of_range")
        insert_at = insert_after + 1
        anchor_index = insert_after
    nested.insert(insert_at, _new_manual_step(action_kind, _last_known_page_url(nested, anchor_index)))
    return _save_body_steps(document, step_index, nested, container)


def delete_branch_step(
    document: dict[str, Any], step_index: int, nested_index: int, container: str = "branch"
) -> dict[str, Any]:
    _, nested = _body_steps(document, step_index, container)
    if nested_index < 0 or nested_index >= len(nested):
        raise ValueError("branch_step_index_out_of_range")
    del nested[nested_index]
    return _save_body_steps(document, step_index, nested, container)


def reorder_branch_steps(
    document: dict[str, Any], step_index: int, new_order: list[int], container: str = "branch"
) -> dict[str, Any]:
    _, nested = _body_steps(document, step_index, container)
    n = len(nested)
    if sorted(new_order) != list(range(n)):
        raise ValueError("invalid_reorder_permutation")
    reordered = [dict(nested[i]) for i in new_order]
    return _save_body_steps(document, step_index, reordered, container)


def insert_step_after(
    document: dict[str, Any], action_kind: str, insert_after: int | None = None, *, confirm_only: bool = False,
) -> dict[str, Any]:
    """Insert a manual step. ``confirm_only`` (agent_span only) inserts the question-only "a person confirms"
    span Clarify offers: no actions, and an answer that must be a yes, so it may sit right before a step that
    cannot be undone."""
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if insert_after is None:
        insert_at = len(steps)
        anchor_index = len(steps) - 1
    else:
        if insert_after < -1 or insert_after >= len(steps):
            raise ValueError("step_index_out_of_range")
        insert_at = insert_after + 1
        anchor_index = insert_after
    original_len = len(steps)
    new_step = _new_manual_step(action_kind, _last_known_page_url(steps, anchor_index))
    if confirm_only:
        from conxa_compile.editor.patch_gate import CONFIRM_ONLY_SPAN_SCHEMA  # noqa: PLC0415

        if action_kind.strip().lower() != "agent_span":
            raise ValueError("confirm_only_needs_agent_span")
        new_step["agent_span_allowed"] = []
        new_step["agent_span_answer_schema"] = copy.deepcopy(CONFIRM_ONLY_SPAN_SCHEMA)
        new_step["agent_span_output_name"] = "confirmed_to_continue"
        new_step["agent_span_on_failure"] = "abort"
        new_step["agent_span_budget"] = {"actions": 1, "seconds": 600}
    steps.insert(insert_at, new_step)
    _refuse_span_before_irreversible(steps)
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    doc = _remap_intent_graph_indices(
        doc, {i: (i if i < insert_at else i + 1) for i in range(original_len)}
    )
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def add_shown_value_steps(document: dict[str, Any], at: list[dict[str, Any]]) -> dict[str, Any]:
    """Steps that make each dropdown show the value it showed when the form was sent (EZ-87). The one exception to "a
    step comes only from something the person did": they exist only because the person ticked them (owner, 2026-12-18).

    ``at`` is ``[{"event": <recorded send>, "pickers": [...]}]``; the send is found by its recorded event, at the top or
    inside a repeated list. The setting steps go before the first thing done in that dialog box since its last send, so a
    pick the person made afterwards is not reset by them. Right before the send, steps that only check (they never set)
    stop the run if any ticked dropdown shows something else. Addresses are built by the compiler's own code."""
    doc = copy.deepcopy(document)
    done = [_add_shown_at(doc, a.get("event"), a.get("pickers") or []) for a in at]
    if not any(done):     # a send that became part of a repeated list is gone; its one kept copy is enough
        raise ValueError("step_gone")
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def _sent_sequences(session_id: str) -> set[Any]:
    """Recorded actions after which the app answered a data-changing request (the compiler's own reading of the log)."""
    from conxa_compile.compiler.effects import click_routes  # noqa: PLC0415
    from conxa_core.config import settings  # noqa: PLC0415
    from conxa_core.storage.session_events import read_session_events  # noqa: PLC0415

    try:
        log = json.loads((settings.data_dir / "sessions" / session_id / "requests.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    events = [e for e in read_session_events(session_id) if e.get("origin") != "script"]
    return {(events[i].get("extras") or {}).get("sequence") for i in click_routes(events, log)}


def _add_shown_at(doc: dict[str, Any], event_seq: Any, pickers: list[dict[str, Any]]) -> bool:
    """``add_shown_value_steps`` for one send; changes ``doc`` in place. False when no step came from that event."""
    from conxa_compile.compiler.build_identity import _build_identity_bundle, _build_target, _load_step_snapshot  # noqa: PLC0415
    from conxa_compile.editor.source_event import find_source_event  # noqa: PLC0415
    from conxa_core.models.skill_spec import HandlerHints, SkillStep  # noqa: PLC0415
    from conxa_core.models.step_identity import child_step_lists  # noqa: PLC0415

    top = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    lists = [top, *(body for s in top for _, body in child_step_lists(s))]
    steps, send = next(((lst, i) for lst in lists for i, s in enumerate(lst)
                        if event_seq is not None and s.get("source_event") == event_seq), (None, -1))
    if steps is None or not pickers:
        return False
    submit = steps[send]
    event = find_source_event(submit, doc)
    if event is None:
        raise ValueError("recording_missing")
    dom_html, a11y_tree = _load_step_snapshot(event, str((doc.get("meta") or {}).get("source_session_id") or ""))
    built: list[dict[str, Any]] = []
    checks: list[dict[str, Any]] = []
    for p in pickers:
        # The dropdown's own description; only where it was (page, frame, tab, saved copy) comes from the submit press.
        element = p.get("element") or {}
        seen = {**{k: event[k] for k in ("page", "frame", "tab", "snapshot") if k in event}, **element,
                "action": {"action": "select_option"}, "extras": {"section_heading": element.get("section_heading")}}
        bundle = _build_identity_bundle(seen, dom_html=dom_html, a11y_tree=a11y_tree)
        if not bundle.signals:
            raise ValueError("no_address")
        name = p.get("input")
        if name and not any(isinstance(r, dict) and r.get("id") == name for r in doc.get("inputs") or []):
            doc["inputs"] = [*(doc.get("inputs") or []), {"id": name, "type": "text", "default": p["value"], "options": []}]
        step = SkillStep(
            action="select_option", intent="set_shown_value", consequence="reversible",
            value="{{%s}}" % name if name else p["value"], input_binding=name or None,
            semantic_description=f"Set {p['label']} to the one asked for" if name else f"Make sure {p['label']} is “{p['value']}”",
            frame=submit.get("frame") or {}, tab=submit.get("tab") or {}, identity_bundle=bundle,
            target=_build_target(seen, get_policy_bundle().data, identity_bundle=bundle, dom_html=dom_html),
            handler_hints=HandlerHints(control_kind="choice", choice={"kind": "shown", "group_label": p["label"],
                                                                     **({"button": True} if p.get("button") else {})}),
        ).model_dump(mode="json")
        built.append(step)
        check = copy.deepcopy(step)
        check["handler_hints"]["choice"]["check"] = True
        check["semantic_description"] = f"Check {p['label']} is still " + ("the one asked for" if name else f"“{p['value']}”")
        checks.append(check)

    def extras(ev: dict[str, Any] | None) -> dict[str, Any]:
        return (ev or {}).get("extras") or {}

    dialog = extras(event).get("dialog_ref")     # the same dialog box, however deep the element sits in it
    before = [extras(find_source_event(s, doc)) for s in steps[:send]]
    inside = [bool(dialog) and x.get("dialog_ref") == dialog for x in before]
    # Never back past an earlier send of the same box ("create another"): what was picked for it stays. A send is a press
    # that can't be undone, or a form's own button (only those carry ``dialog_pickers``) that the app was seen to take.
    # A plain "More fields" press is not one, nor is a field whose click only fetched something (W8: the label box).
    sent = _sent_sequences(str((doc.get("meta") or {}).get("source_session_id") or ""))
    since = max((j + 1 for j, x in enumerate(before)
                 if inside[j] and ((x.get("sequence") in sent and x.get("dialog_pickers"))
                                   or steps[j].get("consequence") == "irreversible")), default=0)
    # From the first thing done in the box: a pick's own list is often drawn outside it, so not "the unbroken run".
    at = next((j for j in range(since, send) if inside[j]), send)
    if at == send and len(built) == 1:
        checks = []          # nothing comes between setting it and the send
    old = len(steps)
    steps[at:send] = built + steps[at:send] + checks
    if steps is top:
        doc.update(_remap_intent_graph_indices(doc, {
            i: i + (len(built) if i >= at else 0) + (len(checks) if i >= send else 0) for i in range(old)}))
    return True


def replace_step_range(
    document: dict[str, Any], start: int, new_steps: list[dict[str, Any]], end: int | None = None
) -> dict[str, Any]:
    """Replace ``steps[start..end]`` (inclusive; ``end=None`` means "to the end") with ``new_steps``.

    The splice behind re-recording one part of a workflow: the steps before ``start`` and after ``end``
    are untouched (same objects, same step keys, so Clarify answers and edit history that refer to
    them stay true), the intent graph and every index-keyed derived field are remapped, and the compile
    report is invalidated. Raises ValueError for a range outside the step list.

    Nothing here compiles or validates ``new_steps``; the caller passes steps the compiler produced.
    """
    doc = copy.deepcopy(document)
    block = (doc.get("skills") or [{}])[0] or {}
    steps = list(block.get("steps") or [])
    n = len(steps)
    last = n - 1 if end is None else end
    if start < 0 or start > n or last < start - 1 or last >= n:
        raise ValueError("step_range_out_of_bounds")
    if not isinstance(new_steps, list) or not all(isinstance(s, dict) for s in new_steps):
        raise ValueError("new_steps_must_be_steps")
    delta = len(new_steps) - (last - start + 1)
    block["steps"] = steps[:start] + [copy.deepcopy(s) for s in new_steps] + steps[last + 1:]
    _refuse_span_before_irreversible(block["steps"])
    # Steps inside the replaced range are gone ("gone is honest, misattributed is not"); the ones after
    # it shift by however much the range grew or shrank.
    old_to_new: dict[int, int | None] = {}
    for i in range(n):
        old_to_new[i] = i if i < start else (None if i <= last else i + delta)
    doc = _remap_intent_graph_indices(doc, old_to_new)
    _invalidate_compile_report(doc)
    report = doc.get("compile_report")
    if isinstance(report, dict) and report.get("for_each_suggestions"):
        doc["compile_report"] = {**report, "for_each_suggestions": []}   # step keys may have shifted
    doc, _ = reconcile_inputs_with_step_values(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc
