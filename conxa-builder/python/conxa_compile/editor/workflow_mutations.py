"""Structural edits to a persisted skill document (reorder/insert/delete/replace).

Split out of workflow_service.py: this half performs the workflow editor's
structural mutations. Calls into workflow_dto.py for revalidation
(_build_reference_for_audit, collect_suggestions) after each edit.
"""

from __future__ import annotations

import copy
import json
import re
from typing import Any
from urllib.parse import unquote, urlsplit, urlunsplit

from conxa_compile.compiler.action_policy import no_recovery_block
from conxa_compile.compiler.action_semantics import action_name, judged_irreversible
from conxa_compile.compiler.entity_binding import template_identifier
from conxa_compile.compiler.second_opinion import build_try_dismiss_from_hint
from conxa_compile.compiler.patch import revalidate_step
from conxa_compile.compiler.loop_suggestion import replace_url_literal, url_contains_literal
from conxa_compile.compiler.step_key import step_keys
from conxa_compile.compiler.upload_binding import (
    _RUNTIME_ONLY_PLACEHOLDER_RE,
    for_each_loop_variable_names,
    is_recorded_file_metadata,
)
from conxa_compile.confidence.uncertainty import audit_reference
from conxa_compile.editor.action_registry import action_spec, default_action_value, is_supported_action
from conxa_compile.editor.dto import SkillInputVariable
from conxa_compile.editor.placeholder_grammar import FULL_PLACEHOLDER_RE, PLACEHOLDER_RE
from conxa_compile.editor.step_path import (
    StepPathError, get_nested_step, parse_nested_step_path, steps_of, walk_steps, with_nested_step,
)
from conxa_compile.editor.workflow_dto import _build_reference_for_audit, collect_suggestions
from conxa_compile.policy.bundle import get_policy_bundle
from conxa_core.popup_answers import with_answer
from pydantic import ValidationError as PydanticValidationError


def _invalidate_compile_report(doc: dict[str, Any]) -> None:
    """Mark `compile_report` stale in place after a mutation changes the top-level step list's
    length, order, or per-step action/intent.

    compile_report (compiler/build.py::_build_compile_report) is built once at compile time and
    is indexed by top-level step position. A reorder/insert/delete shifts every later index out
    from under it; workflow_dto.py::_compile_health then surfaces confidence/warnings against
    steps that no longer exist at those positions — Human Edit's compile-health banner pointed an
    approver at the wrong step. Clearing `steps` (rather than trying to patch indices) is the
    only way to stop misleading step-index buttons; only a real recompile can produce
    trustworthy per-step confidence again.

    Deliberately leaves `compile_report["second_opinion"]` (BUILD-25) in place: unlike `steps`,
    it is keyed on step_key (compiler/step_key.py), not position, so a reorder/insert/delete
    does not invalidate it — this is the whole reason that pass keys on identity instead of
    index. It is an audit record of what the pass already wrote, not a pending action, so it
    stays true regardless of what happens to the step list afterwards."""
    report = doc.get("compile_report")
    if not isinstance(report, dict) or not report:
        return
    report = dict(report)
    report["status"] = "stale"
    report["steps"] = []
    doc["compile_report"] = report


def validate_skill_document(document: dict[str, Any]) -> dict[str, Any]:
    policy = get_policy_bundle().data
    steps_raw = (document.get("skills") or [{}])[0].get("steps") or []
    if not isinstance(steps_raw, list):
        steps_raw = []
    per_step: list[dict[str, Any]] = []
    for idx, s in enumerate(steps_raw):
        step = dict(s)
        ref = _build_reference_for_audit(step)
        per_step.append(
            {
                "step_index": idx,
                "audit_issues": audit_reference(ref),
                "revalidation": revalidate_step(step),
            }
        )
    return {"steps": per_step, "suggestions": [m.model_dump() for m in collect_suggestions([dict(s) for s in steps_raw], policy)]}


def _refuse_span_before_irreversible(steps: list[Any]) -> None:
    """The shared order rule (patch_gate.check_step_order) for every structural change below."""
    from conxa_compile.editor.patch_gate import check_step_order  # noqa: PLC0415 -- patch_gate imports this module's neighbours

    check_step_order(steps, get_policy_bundle().data)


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


def confirm_effect(document: dict[str, Any], step_index: int) -> dict[str, Any]:
    """The author said, in plain words, that the step's completion checks are how they know it worked
    (Proof of Done). Marks the support checks that prove the work finished as ``confirmed``. Code only: chat
    never writes a check, it only agrees to the ones the compiler built from the recording."""
    from conxa_compile.compiler.effects import _finish_checks

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    validation = dict(step.get("validation") or {})
    effect = validation.get("effect")
    if not isinstance(effect, dict):
        raise ValueError("step_has_no_effect")
    live = {id(c) for c in _finish_checks(effect)}
    checks = [dict(c, confirmed=True) if id(c) in live else dict(c) for c in effect.get("checks") or []]
    validation["effect"] = {**effect, "checks": checks}
    step["validation"] = validation
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


def _with_typed_check(step: dict[str, Any], clean: list[str]) -> dict[str, Any]:
    validation = dict(step.get("validation") or {})
    effect = dict(validation.get("effect") or {})
    checks = [dict(c) for c in effect.get("checks") or []]
    if not any((c.get("probe") or {}).get("type") == "new_text" and (c.get("probe") or {}).get("words") == clean for c in checks):
        # Before the failure signal, which stays last: it is a veto that beats any good news.
        at = next((i for i, c in enumerate(checks) if c.get("role") == "veto"), len(checks))
        ids = {str(c.get("id") or "") for c in checks}
        n = len(checks) + 1
        while f"c{n}" in ids:
            n += 1
        checks.insert(at, {"id": f"c{n}", "rung": "completed", "witness": "renderer", "role": "support",
                           "probe": {"type": "new_text", "words": clean}, "plain": f"the app says “{' '.join(clean)}”",
                           "confirmed": True, "source": "typed"})
    validation["effect"] = {**effect, "checks": checks}
    step["validation"] = validation
    return step


def add_typed_proof(document: dict[str, Any], step_index: int, words: list[str], body_path: str | None = None) -> dict[str, Any]:
    """The author typed words they see on the screen once a step that cannot be undone has worked ("Created Task").
    Built by code from those words alone (owner, 2026-12-11): a ``new_text`` completion check the author has agreed to
    (``confirmed``), so the step's proof is no longer a guess. No model, no selector. Words already checked are not added twice.
    ``body_path`` (a step_path body route, e.g. ``outcome_fork.states[0].options[1].steps[0]``) puts the check on a step
    inside a popup option or loop body (EZ-70c); None puts it on the top-level step."""
    clean = [w for w in dict.fromkeys(str(w).lower() for w in words) if w][:12]
    if not clean:
        raise ValueError("no_words")
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    if body_path:
        try:
            nested = parse_nested_step_path(body_path)
            if nested is None:
                raise ValueError("step_not_found")
            step = with_nested_step(step, nested, _with_typed_check(get_nested_step(step, nested), clean))
        except StepPathError as exc:
            raise ValueError(exc.code) from exc
    else:
        step = _with_typed_check(step, clean)
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


# The basis written when the author unticked a completion check: never a check id, so it is never read as a test run's.
AUTHOR_UNTICKED = "author_unticked"


def widen_read_to_rows(document: dict[str, Any], step_index: int, *, whole_list: bool = False) -> dict[str, Any]:
    """The author said the heading a read step captured was only the title of a table or list ("the table under it").
    The step keeps its target and output name and now reads every row of the nearest table or list after that heading
    (``extract.below_heading``, read by ``page_scripts.readRows``). Code only; asked from the person's answer in Clarify,
    never from a model. Only a text read of a heading or a word or two may be widened.

    ``whole_list``: the read was one item of a repeated list (one search result) and the person meant the whole list
    (BUG-04). The runtime then finds the list by its rows' own selector (``extract.rows_selector``, the recorded row
    binding's container) and never looks for the one recorded item, which is not there on the next search."""
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    action = step.get("action")
    name = str(action if isinstance(action, str) else (action or {}).get("action") or "")
    extract = step.get("extract") if isinstance(step.get("extract"), dict) else None
    if name != "extract" or extract is None or extract.get("shape") == "rows" or str(extract.get("source") or "text") != "text":
        raise ValueError("step_is_not_a_text_read")
    if whole_list:
        rows_selector = str((step.get("entity_binding") or {}).get("container_selector") or "")
        if not rows_selector:
            raise ValueError("no_list_found")
        step["extract"] = {"source": "text", "shape": "rows", "max_rows": 50, "whole_list": True, "rows_selector": rows_selector}
    else:
        step["extract"] = {"source": "text", "shape": "rows", "max_rows": 50, "below_heading": True}
    # The step's name says what it now does, not "Read one result" (UX-58).
    step["semantic_description"] = "Read the whole list" if whole_list else "Read the table or list"
    signals = dict(step.get("signals") or {})
    signals["extract_hint"] = {"rows": True, "label": str((signals.get("extract_hint") or {}).get("label") or "")[:60]}
    step["signals"] = signals
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


def keep_heading_read(document: dict[str, Any], step_index: int) -> dict[str, Any]:
    """The author said the heading a read step captured is the value they want ("Yes, show it", BUG-31): a page that has
    only that heading (a "New Window" page) is a real answer, so the runtime must not call it "only the title". Code only,
    from the person's answer in Clarify. Only a text read may carry it."""
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    action = step.get("action")
    name = str(action if isinstance(action, str) else (action or {}).get("action") or "")
    extract = step.get("extract") if isinstance(step.get("extract"), dict) else None
    if name != "extract" or extract is None or extract.get("shape") == "rows":
        raise ValueError("step_is_not_a_text_read")
    step["extract"] = {**extract, "heading_ok": True}
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


def retire_effect(document: dict[str, Any], step_index: int) -> dict[str, Any]:
    """The author unticked a step's completion checks in "How can we tell it worked?" (BUILD-103 (2)): they no longer
    count. Written as the dead mark every reader already honours (``effects._dead``, the runtime's ``effect_probes`` /
    ``result_probes`` / ``run.js``), so no proof path can still lean on one. Only the person's untick calls this; a step
    left with nothing to prove it ends "couldn't confirm", never a pass. Code only, the opposite of ``confirm_effect``."""
    from conxa_compile.compiler.effects import _finish_checks

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    validation = dict(step.get("validation") or {})
    effect = validation.get("effect")
    if not isinstance(effect, dict):
        raise ValueError("step_has_no_effect")
    live = {id(c) for c in _finish_checks(effect)}
    checks = [dict(c, confirmed=False, calibrated=False, calibration_basis=[AUTHOR_UNTICKED]) if id(c) in live else dict(c)
              for c in effect.get("checks") or []]
    validation["effect"] = {**effect, "checks": checks}
    # The compiler's stand-in "the page changes" goes with them: unticking must not leave a check behind (T-BUG-30).
    if isinstance(validation.get("assertions"), list):
        validation["assertions"] = [a for a in validation["assertions"] if not (isinstance(a, dict) and a.get("type") == "state_changed")]
    step["validation"] = validation
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


def calibrate_effects(document: dict[str, Any], observed_by_key: dict[str, dict[str, str]]) -> tuple[dict[str, Any], int]:
    """Apply what a PASSING test run showed to the steps' effects: ``{step_key: {check_id: answer}}``. Returns the new
    document and how many steps changed. A step whose key is not found, or that has no effect, is left alone."""
    from conxa_compile.compiler.effects import calibrate_effect

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        return doc, 0
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    keys = step_keys([s if isinstance(s, dict) else {} for s in steps])
    changed = 0
    for i, key in enumerate(keys):
        observed = observed_by_key.get(key)
        step = steps[i]
        effect = (step.get("validation") or {}).get("effect") if isinstance(step, dict) else None
        if not observed or not isinstance(effect, dict):
            continue
        new_effect = calibrate_effect(effect, observed)
        if new_effect != effect:
            step = dict(step)
            step["validation"] = {**(step.get("validation") or {}), "effect": new_effect}
            steps[i] = step
            changed += 1
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc, changed


def set_fork_policy(
    document: dict[str, Any], step_index: int, state_id: str, policy: dict[str, Any]
) -> dict[str, Any]:
    """The author's decision for one popup state of an outcome fork -- the ONLY writer of a state's
    ``policy`` and so of ``author_approved`` (patch_gate refuses a generic patch to a fork, and the
    compiler always writes ``author_approved: false``).

    ``policy`` is one of ``{"mode": "auto", "option_id"}`` (the author picked an option to run every
    time; picking it here IS the approval, including for a consequential one), ``{"mode":
    "by_input"[, "input"]}`` (the person running it chooses per run: declares a select input whose
    options are the option labels plus "ask", default "ask"), ``{"mode": "ask_human"}`` or
    ``{"mode": "stop"[, "message"]}``. A state the author has answered is marked ``reviewed`` so it
    is never asked about again.

    ``policy["then"]`` (optional, alone or with a mode) says where the workflow goes after an option
    that is not the recorded one: ``{"<option_id>": "rejoin" | "end" | "stop"}``. ``rejoin`` is the
    default (carry on with the next recorded step), ``end`` finishes the run on that path, ``stop``
    ends it as "this path is not covered". A call with ``then`` and no mode changes nothing else."""
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    action = step.get("action")
    if (action.get("action") if isinstance(action, dict) else action) != "outcome_fork":
        raise ValueError("step_is_not_an_outcome_fork")
    fork = dict(step.get("outcome_fork") or {})
    states = [dict(s) for s in fork.get("states") or [] if isinstance(s, dict)]
    state = next((s for s in states if s.get("id") == state_id), None)
    if state is None:
        raise ValueError("fork_state_not_found")
    options = [dict(o) for o in state.get("options") or [] if isinstance(o, dict)]
    state["options"] = options

    raw_then = (policy or {}).get("then")
    if raw_then is not None:
        if not isinstance(raw_then, dict):
            raise ValueError("fork_then_invalid")
        known = {o.get("id") for o in options}
        for option_id, how in raw_then.items():
            if option_id not in known:
                raise ValueError("fork_option_not_found")
            if how not in ("rejoin", "end", "stop"):
                raise ValueError("fork_then_invalid")
        for o in options:
            how = raw_then.get(o.get("id"))
            if how == "rejoin":
                o.pop("then", None)
            elif how:
                o["then"] = how
        state["then_reviewed"] = True

    mode = str((policy or {}).get("mode") or "")
    new_policy: dict[str, Any]
    if not mode and raw_then is not None:
        new_policy = dict(state.get("policy") or {})  # tails only: the policy itself is untouched
    elif mode == "auto":
        option_id = str(policy.get("option_id") or "")
        if option_id not in {o.get("id") for o in options}:
            raise ValueError("fork_option_not_found")
        new_policy = {"mode": "auto", "option_id": option_id, "author_approved": True}
    elif mode == "by_input":
        input_id = re.sub(r"[^a-z0-9_]+", "_", str(policy.get("input") or "on_popup").lower()).strip("_") or "on_popup"
        new_policy = {"mode": "by_input", "input": input_id}
        recorded = next((o.get("id") for o in options if o.get("recorded")), None)
        if recorded:
            new_policy["suggested"] = recorded
    elif mode == "ask_human":
        recorded = next((o.get("id") for o in options if o.get("recorded")), None)
        new_policy = {"mode": "ask_human", **({"suggested": recorded} if recorded else {})}
    elif mode == "stop":
        new_policy = {"mode": "stop", "message": str(policy.get("message") or f"Needs a decision: {(state.get('signature') or {}).get('title') or 'a popup'}")}
    else:
        raise ValueError("fork_policy_mode_invalid")
    if mode or raw_then is None:
        new_policy["reviewed"] = True
    state["policy"] = new_policy
    fork["states"] = [state if s.get("id") == state_id else s for s in states]
    step["outcome_fork"] = fork

    inputs = [dict(i) for i in doc.get("inputs") or [] if isinstance(i, dict)]
    if mode == "by_input":
        input_id = new_policy["input"]
        spec = {
            "id": input_id,
            "type": "select",
            "options": [str(o.get("label") or o.get("id")) for o in options] + ["ask"],
            "default": "ask",
            "optional": True,
        }
        inputs = [i for i in inputs if str(i.get("id") or "").lower() != input_id.lower()] + [spec]
        _validate_skill_inputs(inputs)
        # The step names the input it reads, so "this input is unused" never flags it.
        step["input_binding"] = input_id
        step["value"] = "{{" + input_id + "}}"
    elif step.get("input_binding") and not any(
        s.get("policy", {}).get("mode") == "by_input" for s in fork["states"]
    ):
        step["input_binding"] = None
        step["value"] = None
    doc["inputs"] = inputs

    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def flatten_fork_to_recorded_option(
    document: dict[str, Any], step_index: int, state_id: str
) -> dict[str, Any]:
    """The author says the popup shows up EVERY time and the recorded choice is the answer: the fork
    becomes the ordinary steps that were recorded (EXEC-49 G3). Picking it is the approval, as picking an
    option is; a consequential recorded click stays a destructive step and goes through the usual gates.
    The step that opened the popup gets its "popup is present" check back as required, so a run where the
    popup does NOT show up fails there instead of carrying on blind.

    Only a fork with a single popup state can be flattened (another state would have no place to go)."""
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    action = step.get("action")
    if (action.get("action") if isinstance(action, dict) else action) != "outcome_fork":
        raise ValueError("step_is_not_an_outcome_fork")
    states = [s for s in (step.get("outcome_fork") or {}).get("states") or [] if isinstance(s, dict)]
    if len(states) != 1:
        raise ValueError("fork_has_other_states")
    state = states[0]
    if state.get("id") != state_id:
        raise ValueError("fork_state_not_found")
    recorded = next((o for o in state.get("options") or [] if isinstance(o, dict) and o.get("recorded") and o.get("steps")), None)
    if recorded is None:
        raise ValueError("fork_option_not_found")
    body = [dict(s) for s in recorded["steps"] if isinstance(s, dict)]

    container = str((state.get("signature") or {}).get("container_selector") or "")
    if container:
        for j in range(step_index - 1, -1, -1):
            validation = dict(steps[j].get("validation") or {})
            assertions = [dict(a) for a in validation.get("assertions") or [] if isinstance(a, dict)]
            hit = False
            for a in assertions:
                if a.get("type") == "selector_present" and str(a.get("target")) == container and not a.get("required"):
                    a["required"] = True
                    hit = True
            if hit:
                validation["assertions"] = assertions
                steps[j] = {**steps[j], "validation": validation}
                break

    if step.get("input_binding") and (state.get("policy") or {}).get("mode") == "by_input":
        gone = str(step["input_binding"]).lower()
        doc["inputs"] = [i for i in doc.get("inputs") or [] if str(i.get("id") or "").lower() != gone]

    steps[step_index:step_index + 1] = body
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def apply_variant_observation(
    document: dict[str, Any], step_index: int, session_id: str, observation: dict[str, Any]
) -> dict[str, Any]:
    """Fold what a variant recording showed into an outcome fork WITHOUT recompiling.

    ``observation`` is compiler/variant_align.py::compare_variant's result. A clean path the variant
    observed flips ``clean.observed``; a decision popup only the variant saw becomes a new state.
    Anything in ``unexplained`` is deliberately ignored here -- it is reported to the author, never
    merged. Existing states, their policies and the author's other edits are untouched, which is
    exactly why this is a mutation on the saved skill and not a second compile."""
    from conxa_compile.compiler.outcome_fork import state_from_dialog
    from conxa_core.models.skill_spec import SkillStep

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    action = step.get("action")
    if (action.get("action") if isinstance(action, dict) else action) != "outcome_fork":
        raise ValueError("step_is_not_an_outcome_fork")
    fork = dict(step.get("outcome_fork") or {})
    states = [dict(s) for s in fork.get("states") or [] if isinstance(s, dict)]

    if observation.get("clean_observed"):
        clean = dict(fork.get("clean") or {})
        seen = [x for x in clean.get("observed_in") or [] if x != session_id] + [session_id]
        fork["clean"] = {"observed": True, "observed_in": seen}

    template_dict = next(
        (o["steps"][0] for s in states for o in s.get("options") or [] if isinstance(o, dict) and o.get("steps")), None
    )
    if template_dict is not None:
        template = SkillStep.model_validate(template_dict)
        used = {str(s.get("id")) for s in states}
        for ctx in observation.get("new_dialogs") or []:
            new_state = state_from_dialog(ctx, template, session_id, used)
            if new_state is not None:
                states.append(new_state)
                used.add(new_state["id"])
    fork["states"] = states
    step["outcome_fork"] = fork
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def confirm_optional_interstitial(
    document: dict[str, Any], step_index: int, keep_as_step: bool = False, may_be_missing: bool | None = None
) -> dict[str, Any]:
    """Human-gated resolution of a recorder-flagged optional interstitial (recording-next-steps.md
    Priority 2; SkillStep.optional_hint).

    The only conversion of a hint into a branch: the person's answer "only sometimes". The compiler's
    second-opinion pass never converts one by itself (EZ-76); it only suggests.

    keep_as_step=True is the reviewer's "No" answer (mandatory Human Edit review questions): the
    hint is cleared without converting the step, so it never resurfaces as a pending question,
    but the step's action/branch are left exactly as compiled. ``may_be_missing`` (with keep_as_step) also writes
    whether a run may go on without it.
    """
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    hint = step.get("optional_hint") if isinstance(step.get("optional_hint"), dict) else None
    if not hint:
        # A "close it" click the recorder never flagged (clarify.is_dismiss_click) has no hint: "keep it" changes
        # nothing, "skip it when missing" builds the same branch from the step's own selector alone.
        from conxa_compile.conversation.clarify import is_dismiss_click

        if may_be_missing is None:
            if not is_dismiss_click(step):
                raise ValueError("step_has_no_optional_hint")
            if keep_as_step:
                return document
        hint = {}

    if not keep_as_step:
        target = step.get("target") if isinstance(step.get("target"), dict) else {}
        built = build_try_dismiss_from_hint(str(target.get("primary_selector") or ""), str((step.get("signals") or {}).get("popup") or ""))
        action = dict(step.get("action") if isinstance(step.get("action"), dict) else {})
        action["action"] = "try_dismiss"
        step["action"] = action
        step["intent"] = built["intent"]
        step["branch"] = built["branch"]
        step["recovery"] = built["recovery"]
    elif may_be_missing is not None:
        step["may_be_missing"] = may_be_missing
    step["optional_hint"] = None  # consumed by this confirmation

    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def _last_known_page_url(steps: list[Any], insert_after: int) -> str:
    for raw in reversed(steps[: insert_after + 1]):
        step = dict(raw) if isinstance(raw, dict) else {}
        action = step.get("action") if isinstance(step.get("action"), dict) else {}
        url = str(action.get("url") or step.get("url") or "").strip()
        if url.startswith(("http://", "https://")):
            return url
        signals = step.get("signals") if isinstance(step.get("signals"), dict) else {}
        context = signals.get("context") if isinstance(signals.get("context"), dict) else {}
        url = str(context.get("page_url") or "").strip()
        if url.startswith(("http://", "https://")):
            return url
    return ""


def _new_manual_step(action_kind: str, page_url: str) -> dict[str, Any]:
    kind = action_kind.strip().lower().replace("-", "_")
    if not is_supported_action(kind) or not action_spec(kind).insertable:
        raise ValueError("unsupported_action_kind")

    intent = {
        "navigate": "navigate_to_page",
        "click": "click_target",
        "dblclick": "double_click_target",
        "right_click": "right_click_target",
        "hover": "hover_target",
        "focus": "focus_target",
        "type": "type_into_field",
        "fill": "fill_field",
        "set_checkbox": "set_checkbox",
        "set_radio": "set_radio_option",
        "select": "select_option",
        "select_option": "select_option",
        "date_pick": "pick_date",
        "drag_drop": "drag_and_drop",
        "keyboard_shortcut": "press_keyboard_shortcut",
        "scroll": "scroll_page",
        "check": "check_page_state",
        "assert": "assert_page_state",
        "wait": "wait_for_page",
        "wait_until": "wait_until_condition",
        "call_workflow": "call_another_workflow",
        "clipboard_write": "copy_to_clipboard",
        "clipboard_read": "read_clipboard",
        "screenshot": "capture_screenshot",
        "upload": "upload_file",
        "if_present": "dismiss_if_present",
        "try_dismiss": "try_dismiss_interstitial",
        "wait_for_one_of": "wait_for_one_of_states",
        "for_each": "process_each_row",
        "agent_span": "agent_span_goal",
    }.get(kind, f"{kind}_target")
    url = page_url if page_url.startswith(("http://", "https://")) else ""
    action: dict[str, Any] = {"action": kind}
    if kind == "navigate":
        action["url"] = url or "https://example.com"
        url = action["url"]
    elif kind == "scroll":
        action["delta"] = 600
    elif kind == "wait":
        action["ms"] = 1000
    default_value = default_action_value(kind)
    if default_value is not None:
        action["value"] = default_value

    step: dict[str, Any] = {
        "action": action,
        "intent": intent,
        "url": url,
        "target": {
            "primary_selector": "",
            "fallback_selectors": [],
        },
        "signals": {
            "dom": {},
            "selectors": {"css": "", "aria": "", "text_based": "", "xpath": ""},
            "semantic": {"final_intent": intent, "llm_intent": intent},
            "context": {"page_url": url, "page_title": ""},
            "anchors": [],
            "visual": {},
        },
        "state": {},
        "value": default_value,
        "input_binding": None,
        "validation": {
            "wait_for": {"type": "none", "timeout": 5000},
            "success_conditions": {},
        },
        "recovery": no_recovery_block(intent),
        "confidence_protocol": {},
        "decision_policy": {},
    }
    if kind == "navigate":
        step["validation"] = {
            "wait_for": {"type": "url_change", "target": url, "timeout": 60000},
            "success_conditions": {"url": url},
        }
    if kind in {"check", "assert"}:
        step["check_kind"] = "url"
        step["check_pattern"] = url
    if kind in {"if_present", "try_dismiss", "wait_for_one_of"}:
        # Branch bodies are best-effort and never enter the Tier 1-4 recovery cascade — see
        # CLAUDE.md Key Invariants. Scaffold an empty body per kind; authored via
        # BranchBodyEditor.tsx (nested steps for if_present) or the probe/candidate/option
        # selector fields directly (try_dismiss/wait_for_one_of) — see patch_gate.py.
        if kind == "if_present":
            step["branch"] = {"steps": [], "timeout_ms": 3000}
        elif kind == "try_dismiss":
            step["branch"] = {"candidates": [], "timeout_ms": 3000}
        else:  # wait_for_one_of
            step["branch"] = {"options": [], "timeout_ms": 5000, "required": True}
    if kind == "call_workflow":
        step["call_workflow_inputs"] = {}
        step["call_workflow_outputs"] = {}
    if kind == "wait_until":
        step["wait_until_kind"] = "load_state"
        step["wait_until_timeout_ms"] = 30000
        step["wait_until_on_timeout"] = "fail"
    if kind == "for_each":
        # EXEC-38: same best-effort-scaffold pattern as the branch primitives above, but
        # max_iterations is REQUIRED (the runtime refuses to run an uncapped loop) — scaffold a
        # conservative default rather than leaving it unset, so a freshly-inserted step is at
        # least loadable while the author fills in rows.container_selector and a body.
        step["for_each"] = {
            "rows": {"container_selector": ""},
            "as": "row",
            "max_iterations": 50,
            "on_row_error": "stop",
            "steps": [],
        }
    if kind == "agent_span":
        from conxa_compile.editor.patch_gate import AGENT_SPAN_KINDS  # noqa: PLC0415 -- patch_gate imports this module's neighbours

        # Engine v2 C4: the goal rides `value`; these top-level fields are what patch_gate.py validates and
        # the packager reads. The goal is left blank on purpose: a span with no goal is dropped at build with a
        # compile-report warning rather than shipping empty. `until` is optional: the agent ends the span with done.
        step["agent_span_allowed"] = list(AGENT_SPAN_KINDS)
        step["agent_span_budget"] = {"actions": 25, "seconds": 600}
        step["agent_span_on_budget"] = "fail"
    return step


def add_known_popup_fork(document: dict[str, Any], step_index: int, popup: dict[str, Any]) -> dict[str, Any]:
    """Put an outcome fork for a popup the app map knows right after step ``step_index``: a popup
    other workflows met there but this recording did not (``outcome_fork.fork_from_known_popup``).
    Refuses when a fork already follows that step, or when the popup has fewer than two buttons
    that can be addressed."""
    from conxa_compile.compiler.outcome_fork import fork_from_known_popup

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")

    def is_fork(s: Any) -> bool:
        a = s.get("action") if isinstance(s, dict) else None
        return (a.get("action") if isinstance(a, dict) else a) == "outcome_fork"

    if is_fork(steps[step_index]) or (step_index + 1 < len(steps) and is_fork(steps[step_index + 1])):
        raise ValueError("fork_already_here")
    fork = fork_from_known_popup(steps[step_index], popup)
    if fork is None:
        raise ValueError("popup_not_addable")
    original_len = len(steps)
    insert_at = step_index + 1
    steps.insert(insert_at, fork)
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    doc = _remap_intent_graph_indices(doc, {i: (i if i < insert_at else i + 1) for i in range(original_len)})
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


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
    from conxa_compile.compiler.build import _build_identity_bundle, _build_target, _load_step_snapshot  # noqa: PLC0415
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


def apply_for_each_loop_suggestion(
    document: dict[str, Any], suggestion: dict[str, Any], *, remove_redundant_click: bool = True
) -> dict[str, Any]:
    """Apply a `compiler/loop_suggestion.py` finding: wrap the steps between (and including) a
    navigate whose URL names one recorded file and its matching `download_observed` into a new
    `for_each` step driven by a runtime input, then rebind the later upload step to the whole
    run's download folder.

    One atomic document write, not insert-then-patch: `patch_gate.py::_validate_for_each_patch`
    rejects a `steps` key in a `for_each` patch (`for_each_steps_not_patchable_here`), and there
    is no `for_each.steps[N]` path-addressed patch route today (`_BRANCH_STEP_PATH_RE` is
    `branch`-only) — an empty-bodied `for_each` also silently vanishes from `execution.json` at
    package time (`_saved_for_each_step` returns None for an empty body). So the wrap, the body
    rewrite, the upload rebind, and the new input all land in this one document transformation.

    Re-resolves every step_key at apply time (never trusts a stale index) — the same staleness
    discipline `copilot_proposals.py::resolve_step_index` established for chat-driven proposals.

    `remove_redundant_click` is the reviewer's answer to the SEPARATE "remove this leftover
    click too?" question Human Edit asks only when `suggestion["redundant_click_key"]` is set —
    the loop question itself never implies an answer to it (ReviewQuestionsDialog.tsx asks them
    as two distinct popups). The click is never wrapped into the loop body either way (a
    hardcoded click on one fixed filename would fire on every iteration only to have the
    per-item navigate override it) — the only choice is whether it's archived (default) or left
    in place as an inert standalone step immediately before the new loop.
    """
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    keys = step_keys(steps)
    key_to_index = {k: i for i, k in enumerate(keys)}

    start = key_to_index.get(str(suggestion.get("wrap_start_key") or ""))
    end = key_to_index.get(str(suggestion.get("wrap_end_key") or ""))
    upload_index = key_to_index.get(str(suggestion.get("upload_step_key") or ""))
    if start is None or end is None or upload_index is None or start > end or upload_index <= end:
        raise ValueError("suggestion_stale")

    # A hardcoded click on the one recorded file, right before the per-item navigate, is
    # redundant once the loop navigates straight to each item's URL — the detector
    # (compiler/loop_suggestion.py) already folded it into wrap_start_key when present. Split
    # it back out here: it gets archived, not wrapped into the loop body, since wrapping it
    # would click one fixed filename on every iteration only to have the navigate override it.
    redundant_click_key = suggestion.get("redundant_click_key")
    redundant_index: int | None = None
    if redundant_click_key:
        redundant_index = key_to_index.get(str(redundant_click_key))
        if redundant_index is None or redundant_index != start or start == end:
            raise ValueError("suggestion_stale")
    keep_click = redundant_index is not None and not remove_redundant_click
    body_start = start + 1 if redundant_index is not None else start

    template_literal = str(suggestion.get("template_literal") or "")
    as_name = str(suggestion.get("as_name") or "row").strip() or "row"
    input_name = str(suggestion.get("suggested_input_name") or "files").strip() or "files"
    if not template_literal:
        raise ValueError("suggestion_missing_template_literal")

    # Defensive re-check: an intervening manual edit may have changed the very URL this
    # suggestion is about to template — refuse rather than substitute blindly. Decodes
    # percent-encoding before checking (url_contains_literal) — a raw substring check here
    # would wrongly refuse every filename containing a URL-reserved character, since the
    # recorded literal is decoded but the step's own url field is not (see that function's
    # docstring — this is the same bug that had to be fixed in the detector itself).
    if not any(
        url_contains_literal(str(steps[i].get("url") or ""), template_literal)
        for i in range(body_start, end + 1)
    ):
        raise ValueError("suggestion_stale")

    archived_click: dict[str, Any] | None = None
    if redundant_index is not None and not keep_click:
        archived_click = {
            "step_key": str(redundant_click_key),
            "step": copy.deepcopy(steps[redundant_index]),
            "category": "superseded_by_loop_navigate",
            "why": (
                "This click picked one fixed file by name; the new loop navigates straight to "
                "each item's URL, so the click is redundant and was removed."
            ),
        }

    body = []
    for i in range(body_start, end + 1):
        wrapped = copy.deepcopy(steps[i])
        url = str(wrapped.get("url") or "")
        # replace_url_literal decodes percent-encoding before matching/replacing — a raw
        # `url.replace(template_literal, ...)` would silently no-op whenever the literal
        # contains a URL-reserved character (the recorded filename is decoded, the step's own
        # url field is not), leaving the loop hardcoded to one file with no error. The returned
        # URL is the decoded form, which page.goto() (runtime/app/handlers.js) accepts fine.
        templated = replace_url_literal(url, template_literal, f"{{{{{as_name}_id}}}}")
        if templated is not None:
            wrapped["url"] = templated
        # EXEC-44: url is not the only field that can carry the recorded filename. A body step's
        # entity_binding.identifier is what runtime/app/resolution.js::entityRoots actually
        # narrows the live page to on EVERY iteration — left as the one recorded row's literal
        # text, iteration 1 (matching the original recording) passes and every other iteration
        # fails closed (entityRoots requires exactly one hasText match). Same match rule and same
        # literal→{{var}} rewrite compiler/entity_binding.py::upgrade_entity_binding_identifiers
        # already applies elsewhere — adapted here for a dict-shaped step rather than the
        # pydantic SkillStep that helper expects.
        eb = wrapped.get("entity_binding")
        if isinstance(eb, dict) and eb.get("source") == "literal" and eb.get("identifier"):
            ident_lower = str(eb["identifier"]).lower()
            literal_lower = template_literal.lower().strip()
            if literal_lower and (literal_lower in ident_lower or ident_lower in literal_lower):
                eb = dict(eb)
                eb["identifier"] = f"{{{{{as_name}_id}}}}"
                eb["source"] = "input"
                wrapped["entity_binding"] = eb
        # Deliberately not generalized further: a wrapped step's `value` or an assertion's text
        # is left untouched even if it happens to contain the filename — entity_binding is the
        # only field with a proven runtime consequence, and blindly substring-replacing arbitrary
        # text risks corrupting content that merely coincides with the filename.
        body.append(wrapped)

    wrapper = _new_manual_step("for_each", "")
    wrapper["intent"] = "download_each_selected_file"
    wrapper["for_each"] = {
        "items": input_name,
        "as": as_name,
        "max_iterations": 50,
        "on_row_error": "stop",
        "steps": body,
    }

    original_len = len(steps)
    kept_click_step = [steps[start]] if keep_click else []
    new_steps = steps[:start] + kept_click_step + [wrapper] + steps[end + 1:]
    block["steps"] = new_steps
    skills[0] = block
    doc["skills"] = skills

    # The upload step's own content is unchanged by the splice, so its step_key is stable —
    # re-resolve its new position rather than doing splice-index arithmetic by hand.
    new_keys = step_keys(new_steps)
    new_upload_index = new_keys.index(keys[upload_index])
    upload_step = dict(new_steps[new_upload_index])
    upload_step["value"] = "{{downloaded_files_dir}}"
    upload_step["input_binding"] = None
    new_steps[new_upload_index] = upload_step
    block["steps"] = new_steps
    skills[0] = block
    doc["skills"] = skills

    inputs = list(doc.get("inputs") or [])
    if not any(str(i.get("id") or "").strip().lower() == input_name.lower() for i in inputs if isinstance(i, dict)):
        # `optional` is deliberately left at the model default (False, required) — the loop
        # cannot run without a value for `files`, so requiring it is correct, not an oversight.
        inputs.append({
            "id": input_name, "type": "text", "default": None, "options": [],
            "description": "Filenames to download, comma-separated.",
        })
    # EXEC-44: this used to append straight to doc["inputs"] with no shape/uniqueness check,
    # unlike every other input-declaring path (merge_skill_inputs runs this same validator). A
    # bad id or a case-insensitive collision with an existing input landed silently.
    _validate_skill_inputs(inputs)
    doc["inputs"] = inputs

    # Old index `start` is the click when one was absorbed (redundant_index == start),
    # otherwise the first body step. Either way it maps to `start` unchanged: with no click,
    # `start` becomes the new for_each step's own slot; with a kept click, the click itself
    # stays at `start` (unmoved) and the wrapper is the one that lands at start+1 instead.
    # start+1..end are merged into the wrapper (no single new index to point at — dropped,
    # same as a delete); everything after `end` shifts down by however many steps the wrap
    # actually collapsed away — one fewer than the remove-click case when the click was kept,
    # since it's still occupying a slot rather than having been dropped. Advisory-only per-step
    # data, same "gone is honest, misattributed is not" reasoning as delete_step_at above.
    collapsed = (end - start - 1) if keep_click else (end - start)
    old_to_new = {}
    for i in range(original_len):
        if i < start:
            old_to_new[i] = i
        elif i == start:
            old_to_new[i] = start
        elif i <= end:
            old_to_new[i] = None
        else:
            old_to_new[i] = i - collapsed
    doc = _remap_intent_graph_indices(doc, old_to_new)
    _invalidate_compile_report(doc)

    # Clear ALL pending suggestions, not just the applied one: `download_observed`'s fallback
    # step_key (compiler/step_key.py) hashes on action+url alone, which is identical across
    # every download_observed step in a workflow — moving one occurrence out of the top-level
    # list (into this wrap's nested body) shifts the OCCURRENCE ORDINAL of every remaining
    # sibling download_observed still at top level, invalidating any other pending suggestion's
    # step_key silently. Matches `_invalidate_compile_report`'s own philosophy just above: wipe
    # derived data that can no longer be trusted rather than risk it pointing at the wrong step
    # — a recompile regenerates whatever is still genuinely there.
    report = doc.get("compile_report")
    if isinstance(report, dict) and report.get("for_each_suggestions"):
        report = dict(report)
        report["for_each_suggestions"] = []
        doc["compile_report"] = report

    if archived_click is not None:
        # EXEC-44: NOT compile_report["archived_steps"] — compiler/build.py::_apply_second_opinion
        # rebuilds compile_report from scratch on every recompile from that compile's OWN
        # flag_noise findings alone; anything written here would be silently discarded the next
        # time this workflow is compiled. editor_archived_steps is a document-level field the
        # compile pipeline never reads or writes, so an editor-time archive (this one) actually
        # survives a recompile, unlike the docs' prior "stays reversible" claim implied.
        doc["editor_archived_steps"] = list(doc.get("editor_archived_steps") or []) + [archived_click]

    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def _input_error_code(input_id: str, exc: PydanticValidationError) -> str:
    """Collapse a Pydantic ValidationError into the compact `code:detail` string the RPC layer
    surfaces. `cmd_update_workflow_inputs` uses str(exc) as the machine-readable error code, so
    a raw multi-line Pydantic message must never reach it."""
    first = exc.errors()[0]
    field = str(first["loc"][0]) if first.get("loc") else "input"
    if field == "id":
        return f"invalid_input_id:{input_id}"
    # A model_validator raises its own already-compact code (e.g. select_default_not_in_options).
    if first.get("type") == "value_error":
        return str(first.get("ctx", {}).get("error") or first.get("msg") or f"invalid_input:{input_id}")
    return f"invalid_input_{field}:{input_id}"


def _validate_skill_inputs(inputs: list[dict[str, Any]]) -> None:
    """Trust boundary for every saved input row. Shape/field rules live in SkillInputVariable so
    the declared DTO and the enforced contract can't drift; only the cross-row uniqueness check
    stays here, because no single-row model can see its siblings."""
    seen: set[str] = set()
    for item in inputs:
        if not isinstance(item, dict):
            raise ValueError("input_must_be_object")
        input_id = str(item.get("id") or "").strip()
        if not input_id:
            raise ValueError("input_id_required")
        # Validates the id grammar, the text/select type, and that a select's default is one of
        # its options — the form already enforces these, but the Advanced JSON editor and direct
        # RPC bypass the form (audit finding L-5).
        try:
            SkillInputVariable.model_validate({**item, "id": input_id})
        except PydanticValidationError as exc:
            raise ValueError(_input_error_code(input_id, exc)) from exc
        # Ids collide case-insensitively at runtime ({{Email}} and {{email}} bind the same
        # slot), so uniqueness must be enforced the same way — matching the frontend
        # rowsToServerPayload check so the Advanced JSON editor / direct RPC can't slip a
        # pair past the trust boundary (audit finding L-4/L-5 sibling).
        id_key = input_id.lower()
        if id_key in seen:
            raise ValueError(f"duplicate_input_id:{input_id}")
        seen.add(id_key)


def _scan_placeholder_ids(value: Any, out: set[str]) -> None:
    """Collect every {{id}} variable referenced anywhere in a step (matches the frontend's
    collectVariableIdsFromSteps whole-step scan so 'spotted' means the same on both sides)."""
    if isinstance(value, str):
        for m in PLACEHOLDER_RE.finditer(value):
            out.add(m.group(1))
    elif isinstance(value, list):
        for item in value:
            _scan_placeholder_ids(item, out)
    elif isinstance(value, dict):
        for item in value.values():
            _scan_placeholder_ids(item, out)


def _date_pick_defaults(steps: list[Any]) -> dict[str, str]:
    """{{input_binding}} -> recorded ISO date/datetime, for every date_pick step the custom-
    calendar collapse pass produced (compiler/date_picker.py). Native `<input type=date>` steps
    carry the same shape once collapsed through the same handler_hints.date_picker contract, so
    this covers both without distinguishing them."""
    out: dict[str, str] = {}
    for step in steps:
        if not isinstance(step, dict):
            continue
        action = step.get("action")
        action_name = action if isinstance(action, str) else (action or {}).get("action")
        if action_name != "date_pick":
            continue
        binding = str(step.get("input_binding") or "").strip()
        if not binding:
            continue
        hints = step.get("handler_hints") or {}
        date_picker = hints.get("date_picker") if isinstance(hints, dict) else None
        recorded = (date_picker or {}).get("recorded_value") if isinstance(date_picker, dict) else None
        if recorded:
            out[binding] = str(recorded)
    return out


def _choice_specs(steps: list[Any]) -> dict[str, dict[str, Any]]:
    """{{input_binding}} -> {type, options, default} for every choice step compiler/choice.py
    produced (radio/select/aria_radio/aria_listbox/checkbox-group). Mirrors _date_pick_defaults's
    shape/role: options come from the group's own recorded label set, never the answer, so the
    auto-declared input is a real MCQ (`enum` in input.json, constrained in the MCP tool schema)
    instead of a free-text field."""
    out: dict[str, dict[str, Any]] = {}
    for step in steps:
        if not isinstance(step, dict):
            continue
        hints = step.get("handler_hints") or {}
        if not isinstance(hints, dict) or hints.get("control_kind") != "choice":
            continue
        choice = hints.get("choice")
        if not isinstance(choice, dict):
            continue
        binding = str(step.get("input_binding") or "").strip()
        if not binding:
            continue
        options = [
            str(o.get("label") or o.get("value") or "")
            for o in (choice.get("options") or [])
            if isinstance(o, dict) and (o.get("label") or o.get("value"))
        ]
        if not options:
            continue
        if choice.get("multi"):
            values_by_value = {str(o.get("value") or ""): str(o.get("label") or o.get("value") or "") for o in (choice.get("options") or []) if isinstance(o, dict)}
            default_labels = [values_by_value.get(v, v) for v in (choice.get("recorded_values") or [])]
            out[binding] = {"type": "multiselect", "options": options, "default": default_labels}
        else:
            default_label = str(choice.get("recorded_label") or "")
            out[binding] = {"type": "select", "options": options, "default": default_label if default_label in options else ""}
    return out


def run_produced_names(steps: list[Any]) -> set[str]:
    """Names the run fills in itself, so nobody is ever asked for them (lower-case): an agent span's answer and
    ``<name>_<field>`` for each field of its schema, an extract's or a clipboard read's name. Mirrors the
    packager's ``_produced_names`` on the saved-document shape (top-level steps; a span never runs in a body)."""
    out: set[str] = set()
    for step in steps:
        if not isinstance(step, dict):
            continue
        act = action_name(step).lower()
        if act == "agent_span" and isinstance(step.get("agent_span_answer_schema"), dict):
            name = str(step.get("agent_span_output_name") or "").strip()
            if name:
                props = step["agent_span_answer_schema"].get("properties")
                out |= {name.lower()} | {f"{name}_{f}".lower() for f in (props if isinstance(props, dict) else {})}
        elif act in ("extract", "clipboard_read"):
            name = str(step.get("value") or "").strip()
            if name:
                out.add(name.lower())
    return out


def reconcile_inputs_with_step_values(document: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """Auto-declare any {{var}} referenced in a step but missing from the inputs list.

    Without this, editing a value to reference {{new}} left the runtime prompting for the
    old, now-dead variable while {{new}} resolved to empty at execution (audit finding M-3).
    Orphaned declarations are deliberately left in place — an unrelated value edit shouldn't
    silently drop a variable the user may still be wiring up; the drawer flags those as unused.
    Returns (possibly-mutated document, whether anything was added).
    """
    document, unpinned = _unpin_reads_for_inputs(document)
    steps = ((document.get("skills") or [{}])[0] or {}).get("steps") or []
    spotted: set[str] = set()
    for step in steps:
        if isinstance(step, dict):
            _scan_placeholder_ids(step, spotted)
    if not spotted:
        return document, unpinned
    date_defaults = _date_pick_defaults(steps)
    choice_specs = _choice_specs(steps)
    # Two families of {{placeholder}} are populated automatically at replay time and must never
    # become a user-facing input: a for_each loop's own {{<as>_id}}/{{<as>_index}} (run.js sets
    # them from the loop's row/items list) and the {{downloaded_file*}}/{{downloaded_files_dir}}
    # family (run.js's download_observed handler binds them from an earlier download in the same
    # run — see upload_binding.py). The compile handler used to rely on a SEPARATE downstream
    # filter_runtime_only_inputs() call to strip the latter after this function ran, but two
    # editor RPCs (handlers/workflow_editor.py's patch-value and replace-literal paths) call this
    # function directly with no such follow-up — a step whose value already held
    # {{downloaded_file}} (e.g. via upload_binding's own rewrite) would have that surfaced as a
    # real "supply a value" input the moment either RPC ran. Excluding both families right here
    # is the fix that covers every caller, not just the compile handler's.
    loop_vars = for_each_loop_variable_names(steps)
    produced = run_produced_names(steps)
    inputs = list(document.get("inputs") or [])
    declared = {str(i.get("id") or "").strip().lower() for i in inputs if isinstance(i, dict)}
    added = False
    for sid in sorted(spotted):
        if sid in loop_vars or _RUNTIME_ONLY_PLACEHOLDER_RE.match(sid) or sid.lower() in produced:
            continue
        if sid.lower() not in declared:
            spec = choice_specs.get(sid)
            if spec is not None:
                row = {"id": sid, "type": spec["type"], "default": spec["default"], "options": spec["options"]}
            else:
                default = date_defaults.get(sid)
                row = {"id": sid, "type": "date" if default else "text", "default": default, "options": []}
            inputs.append(row)
            declared.add(sid.lower())
            added = True
    if not added:
        return document, unpinned
    doc = dict(document)
    doc["inputs"] = inputs
    return doc, True


def inputs_a_run_needs(document: dict[str, Any]) -> list[dict[str, Any]]:
    """The inputs a run of this workflow needs: every declared input some step still mentions, plus every ``{{name}}`` a
    step uses that was never declared. The test card asks for exactly these; the package builder applies the same two
    rules (``_merge_saved_inputs_with_execution_placeholders`` + ``_drop_unreferenced_inputs``) to what it ships, so a
    test never asks for a value the package does not need, and never lacks one it does (BUILD-95 (7))."""
    doc, _ = reconcile_inputs_with_step_values(_uploads_as_packaged(document))
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    blob = json.dumps(steps, ensure_ascii=False, default=str)
    return [r for r in doc.get("inputs") or [] if isinstance(r, dict) and r.get("id") and names_input(blob, str(r["id"]))]


def recorded_file_input(document: dict[str, Any], ref: str, label: str) -> tuple[str, list[dict[str, Any]]]:
    """The input that always sends the file picked while recording, and the input list with it (owner's choice "Always send
    this file"). The row holds a reference; the path stays on this computer (compiler/upload_binding.py, PG-20)."""
    if not ref:
        raise ValueError("file_place_unknown")
    inputs = [i for i in document.get("inputs") or [] if isinstance(i, dict)]
    for row in inputs:
        if row.get("recorded_file") == ref:
            return str(row["id"]), inputs
    taken = {str(i.get("id") or "").lower() for i in inputs}
    name = next(n for n in ("recorded_file", *(f"recorded_file_{k}" for k in range(2, len(taken) + 3))) if n not in taken)
    return name, [*inputs, {"id": name, "type": "text", "label": label, "recorded_file": ref}]


def names_input(blob: str, name: str) -> bool:
    """Whether steps written as JSON use the input ``name``: inside ``{{...}}``, or as a whole value of its own (a loop's
    list, a popup's or "skip when empty" input). The same letters inside a page's words or address are not a use (PG-10)."""
    word = re.escape(name)
    return re.search(r"\{\{[^{}]*(?<!\w)" + word + r"(?!\w)[^{}]*\}\}|\"" + word + r'\\*"', blob) is not None


def _uploads_as_packaged(document: dict[str, Any]) -> dict[str, Any]:
    """The document with each upload step reading what the package will make it read: a browser records a file's name and
    never where it is, so without a real path the step asks for ``{{file_path}}`` (PG-20)."""
    def no_path(step: dict[str, Any]) -> bool:
        value = step.get("value")
        text = (value if isinstance(value, str) else json.dumps(value) if value else "").strip()
        return action_name(step).lower() in ("upload", "upload_intent") and (not text or is_recorded_file_metadata(text))

    if not any(no_path(s) for s in walk_steps(steps_of(document))):
        return document
    doc = copy.deepcopy(document)
    for step in walk_steps(steps_of(doc)):
        if no_path(step):
            step["value"] = "{{file_path}}"
    return doc


def _remap_intent_graph_indices(
    document: dict[str, Any], old_to_new: dict[int, int | None]
) -> dict[str, Any]:
    """Renumber intent_graph.steps[].index after a structural edit so the advisory per-step
    plan keeps lining up with the steps it describes (audit finding L-1). Entries whose step
    was deleted (mapped to None) are dropped; the rest are re-sorted by their new index."""
    graph = document.get("intent_graph")
    if not isinstance(graph, dict):
        return document
    entries = graph.get("steps")
    if not isinstance(entries, list) or not entries:
        return document
    remapped: list[dict[str, Any]] = []
    for entry in entries:
        if not isinstance(entry, dict):
            continue
        new_index = old_to_new.get(int(entry.get("index", -1)), None)
        if new_index is None:
            continue
        e = dict(entry)
        e["index"] = new_index
        remapped.append(e)
    remapped.sort(key=lambda e: e["index"])
    doc = dict(document)
    new_graph = dict(graph)
    new_graph["steps"] = remapped
    doc["intent_graph"] = new_graph
    return doc


def _fix_picks_of_dropped_inputs(doc: dict[str, Any], gone: dict[str, str]) -> None:
    """A click that picks a suggestion named an input; once that input is gone the pick never refers to it again (MD-22).
    Straight after the typing step it takes "the words that step types now" (``suggestion_after_typed``, read when the
    package is built, as for EZ-74), so a later edit of the typed text is followed. With another step between them it
    keeps the typing step's fixed text, else the input's old default. In place. Only the nearest typing step before the pick
    counts: one that types another input or a mixed text clears what was read, so a text typed in another box never leaks
    into this pick, and each body (branch, loop, popup option) starts with nothing read. A pick whose nearest typing step still
    says ``{{input}}`` is left alone: that input is still in use."""
    from conxa_core.models.step_identity import child_step_lists  # noqa: PLC0415

    def typed_now(step: dict[str, Any]) -> tuple[str, str] | None:
        """(text, binding) of a typing step, else None."""
        if action_name(step).lower() not in ("type", "fill"):
            return None
        return str(step.get("value") or "").strip(), str(step.get("input_binding") or "")

    def fix(steps: list[Any]) -> None:
        prev: dict[str, Any] | None = None
        nearest: tuple[str, str] | None = None   # the nearest typing step before this point, in this body
        for step in steps:
            if not isinstance(step, dict):
                continue
            hints = step.get("handler_hints")
            name = str(hints.get("suggestion_input") or "") if isinstance(hints, dict) else ""
            if name in gone and not (nearest and "{{" + name + "}}" in nearest[0]):
                # A fixed text this input's own typing step types now. "Nothing changes" puts the text back and drops the
                # step's input_binding first, so an unbound fixed text counts as the input's own.
                fixed = nearest[0] if nearest and nearest[1] in ("", name) and nearest[0] and "{{" not in nearest[0] else ""
                prev_typing = prev is not None and typed_now(prev) is not None
                if prev_typing and fixed:
                    new = {"suggestion_after_typed": True, "suggestion_text": ""}
                else:
                    words = fixed or gone[name]
                    # Never both empty without the flag: the build then refuses a pick that has no words to look for.
                    new = {"suggestion_text": words} if words else {"suggestion_after_typed": True, "suggestion_text": ""}
                step["handler_hints"] = {**hints, "suggestion_input": "", **new}
            typed = typed_now(step)
            if typed is not None:
                nearest = typed
            for _suffix, body in child_step_lists(step):
                fix(body)
            prev = step

    fix(steps_of(doc))


def merge_skill_inputs(document: dict[str, Any], inputs: list[dict[str, Any]], title: str | None) -> dict[str, Any]:
    _validate_skill_inputs(inputs)
    doc = dict(document)
    kept = {str(i.get("id")) for i in inputs if isinstance(i, dict)}
    gone = {str(i.get("id")): str(i.get("default") or "").strip() for i in document.get("inputs") or []
            if isinstance(i, dict) and str(i.get("id")) not in kept}
    if gone and any(isinstance(s.get("handler_hints"), dict) and s["handler_hints"].get("suggestion_input") in gone
                    for s in walk_steps(steps_of(document))):
        doc["skills"] = copy.deepcopy(document.get("skills"))   # the caller's own document is left as it was
        _fix_picks_of_dropped_inputs(doc, gone)
    # The variables screen sends back only the fields it shows: an "always send this file" row keeps what makes it one.
    files = {i.get("id"): i["recorded_file"] for i in document.get("inputs") or [] if isinstance(i, dict) and i.get("recorded_file")}
    doc["inputs"] = [{**i, "recorded_file": files[i["id"]]} if i["id"] in files else i for i in inputs]
    if title is not None:
        meta = dict(doc.get("meta") or {})
        meta["title"] = title
        doc["meta"] = meta
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def _replace_outside_placeholders(val: str, find: str, replace: str) -> tuple[str, int]:
    """Replace `find` only in the literal segments between {{...}} placeholders, never inside
    a placeholder. Protects both a pure `{{id}}` value AND a mixed one like `{{db}}/extra` —
    a naive replace of `db`→`{{db_name}}` on the latter would nest braces into
    `{{{{db_name}}}}/extra`, which no scanner interpolates (audit finding L-3)."""
    out: list[str] = []
    count = 0
    last = 0
    for m in PLACEHOLDER_RE.finditer(val):
        segment = val[last : m.start()]
        count += segment.count(find)
        out.append(segment.replace(find, replace))
        out.append(m.group(0))  # placeholder span left untouched
        last = m.end()
    tail = val[last:]
    count += tail.count(find)
    out.append(tail.replace(find, replace))
    return "".join(out), count


def _replace_in_step(step: dict[str, Any], find: str, replace: str) -> tuple[dict[str, Any], int]:
    """Replace `find` with `replace` inside this step's own `value` field only (never
    selectors/URLs/identity signals — audit finding C1), recursing into if_present branch
    bodies. Only the literal text outside any {{id}} placeholder is touched, so an unrelated
    replace can't corrupt or nest braces inside an existing binding (audit findings M3/L-3)."""
    step = dict(step)
    count = 0
    val = step.get("value")
    if isinstance(val, str) and find in val:
        new_val, seg_count = _replace_outside_placeholders(val, find, replace)
        if seg_count:
            step["value"] = new_val
            count += seg_count
    branch = step.get("branch")
    if isinstance(branch, dict):
        nested = branch.get("steps")
        if isinstance(nested, list):
            new_nested = []
            for nested_step in nested:
                if isinstance(nested_step, dict):
                    nested_step, nested_count = _replace_in_step(nested_step, find, replace)
                    count += nested_count
                new_nested.append(nested_step)
            branch = dict(branch)
            branch["steps"] = new_nested
            step["branch"] = branch
    return step, count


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


def _template_assertion_targets(steps: list[Any], literal: str, token: str) -> None:
    """A page-address or message check recorded with the literal (``/orders/847291``, "Order 847291
    created") would fail on a run that supplies another value; the runtime interpolates an
    assertion's ``target`` per run, so the literal becomes the same token. Only these two types: a
    selector-type assertion's target is a raw selector and is never rewritten."""
    # shortcut: this repairs workflows built before validation_planner._drop_echoes stopped creating echo checks;
    # remove it once no such workflow is left.
    # Words of the literal on their own ("kicad", "gitignore" from "KiCad.gitignore"): an optional text check on one of
    # them was recorded for THIS value and would be wrong on a run that supplies another.
    parts = {p.lower() for p in re.split(r"\W+", literal) if len(p) >= 3}
    for step in walk_steps(steps):   # loop, branch and popup-option bodies too: a check there names the value as well
        validation = step.get("validation")
        if isinstance(validation, dict) and isinstance(validation.get("assertions"), list):
            validation["assertions"] = [
                a for a in validation["assertions"]
                if not (isinstance(a, dict) and a.get("type") == "text_present" and a.get("required") is False
                        and str(a.get("target") or "").strip().lower() in parts)
            ]
        for a in (step.get("validation") or {}).get("assertions") or []:
            if not isinstance(a, dict) or a.get("type") not in ("url_pattern", "url_changed", "text_present"):
                continue
            target = a.get("target")
            if not isinstance(target, str):
                continue
            # a url_pattern is a RegExp, so the recorded literal may appear escaped
            forms = {literal, re.escape(literal)} if a["type"] == "url_pattern" else {literal}
            # Only outside a {{token}} already there: a check naming two values ("Saved Alice Adams") gets both (WF-11).
            pieces = re.split(r"(\{\{.*?\}\})", target)
            for i in range(0, len(pieces), 2):
                for form in sorted(forms, key=len, reverse=True):
                    pieces[i] = re.sub(re.escape(form), lambda _m: token, pieces[i], flags=re.IGNORECASE)
            a["target"] = "".join(pieces)


def _action_of(step: dict[str, Any]) -> str:
    act = step.get("action")
    return str(act.get("action") if isinstance(act, dict) else act or "").lower()


def _scrub_recorded_echoes(doc: dict[str, Any], literal: str, token: str) -> None:
    """Once a recorded value becomes a run input, the places that only COPIED it stop being true.

    Parameterizing rewrites the steps that act on the value. A skill also carries copies of it that
    nothing acts on directly, and each would keep describing the recorded run:
    - ``meta.structural_fingerprint.landmarks``: the pre-run drift check looks for them on the live
      page, so a landmark named after the recorded item would read as "the page changed" on every
      run that picks another one. A landmark that names the value is dropped (fewer is safe; none
      skips the check).
    - ``target.fallback_selectors``: a selector that names the recorded item. Dropped.
    - ``video_context`` and ``intent_graph``: words for the Tier B agent and for a reader. The value
      becomes ``{{name}}`` so they describe any run, the same way the step descriptions do.
    Whole-word, case-insensitive; selectors and identity are never rewritten here."""
    if len(literal) < 3:
        return                      # too short to tell the value apart from ordinary words
    pattern = re.compile(r"(?<![\w])" + re.escape(literal) + r"(?![\w])", re.IGNORECASE)

    def mentions(node: Any) -> bool:
        if isinstance(node, str):
            return bool(pattern.search(node))
        if isinstance(node, dict):
            return any(mentions(v) for v in node.values())
        if isinstance(node, list):
            return any(mentions(v) for v in node)
        return False

    def reword(node: Any) -> Any:
        if isinstance(node, str):
            return pattern.sub(lambda _m: token, node)
        if isinstance(node, dict):
            return {k: reword(v) for k, v in node.items()}
        if isinstance(node, list):
            return [reword(v) for v in node]
        return node

    # Recovery anchors and intent names copy the clicked words; the failed-run report shows them as the target.
    slug = re.sub(r"\W+", "_", literal.lower()).strip("_")
    name = token.strip("{}")

    def reintent(node: Any) -> Any:
        if isinstance(node, str):
            node = node.replace("_" + slug, "_" + name) if slug else node
            return pattern.sub(lambda _m: token, node)
        if isinstance(node, dict):
            return {k: reintent(v) for k, v in node.items()}
        if isinstance(node, list):
            return [reintent(v) for v in node]
        return node

    fingerprint = (doc.get("meta") or {}).get("structural_fingerprint")
    if isinstance(fingerprint, dict) and isinstance(fingerprint.get("landmarks"), list):
        kept = [lm for lm in fingerprint["landmarks"] if not mentions(lm)]
        fingerprint["landmarks"], fingerprint["landmark_count"] = kept, len(kept)
    top_steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    # A step that READS a value (extract) is not told which word was searched: what it reads ("Dune") is the result of the
    # search, so it stays as recorded. Rewriting it made the step look for a heading that says the search word (BUG-11).
    reads = {i for i, s in enumerate(top_steps) if isinstance(s, dict) and _action_of(s) == "extract"}
    for step in walk_steps(top_steps):
        target = step.get("target")
        if isinstance(target, dict) and isinstance(target.get("fallback_selectors"), list):
            target["fallback_selectors"] = [s for s in target["fallback_selectors"] if not mentions(s)]
        if isinstance(step.get("video_context"), dict):
            step["video_context"] = reword(step["video_context"])
        for key in ("intent", "recovery"):
            if step.get(key) and not (key == "recovery" and _action_of(step) == "extract"):
                step[key] = reintent(step[key])
    graph = doc.get("intent_graph")
    if isinstance(graph, dict):
        kept = {i: (graph["steps"][i].get("verification_anchor") if isinstance(graph.get("steps"), list) and i < len(graph["steps"])
                    and isinstance(graph["steps"][i], dict) else None) for i in reads}
        doc["intent_graph"] = reword(graph)
        for i, anchor in kept.items():
            if anchor is not None and i < len(doc["intent_graph"].get("steps") or []):
                doc["intent_graph"]["steps"][i]["verification_anchor"] = anchor
    _unpin_reads(top_steps, literal)


def _unpin_reads(steps: list[Any], literal: str) -> bool:
    """A step that reads text the run's input now picks (the heading of the guide that was clicked, the title of the
    searched book) must not be found by the recorded words: on another run those words belong to another page, or to
    a menu link that holds them on every page (BUG-42, BUG-43). The words come out of its identity; where it sits and
    what is around it find it. Never leaves a step with no way to be found: when every address names the words they stay."""
    want = _words(literal).lower()
    changed = False
    if len(want) < 3:
        return changed
    for step in walk_steps(steps):
        bundle = step.get("identity_bundle")
        spec = step.get("extract")
        if (_action_of(step) != "extract" or not isinstance(bundle, dict)
                or str((spec if isinstance(spec, dict) else {}).get("source") or "text") != "text"):
            continue
        fp = bundle.get("fingerprint") if isinstance(bundle.get("fingerprint"), dict) else {}
        # The section the read sat in, and the words around it, hold the recorded search word too ("Dune"): another
        # search is never in that section (BUG-43: "First published in 1965" read tied to the Dune result).
        said = lambda text: len(text) >= 3 and want in text  # noqa: E731
        heading = _words(fp.get("section_heading")).lower()
        if said(heading):
            fp["section_heading"] = ""
            changed = True
        anchors = fp.get("anchor_phrases")
        if isinstance(anchors, list) and any(said(_words(a).lower()) for a in anchors):
            fp["anchor_phrases"] = [a for a in anchors if not said(_words(a).lower())]
            changed = True
        read = _words(fp.get("inner_text")).lower()
        if len(read) < 3 or not (read == want or want in read or read in want):
            continue
        signals = [s for s in bundle.get("signals") or [] if isinstance(s, dict)]
        kept = [s for s in signals if read not in str(s.get("selector") or "").lower()]
        if not kept or len(kept) == len(signals):
            continue
        changed = True
        bundle["signals"] = kept
        bundle["stable_hash"] = ""   # it named the recorded words; the runtime then skips its hash tie-break
        for field in _FINGERPRINT_TEXT_FIELDS:
            if read in _words(fp.get(field)).lower():
                fp[field] = ""
        step["compiled_selectors"] = [c for c in step.get("compiled_selectors") or [] if read not in str(c).lower()]
        target = step.get("target")
        if isinstance(target, dict) and read in str(target.get("primary_selector") or "").lower():
            target["primary_selector"] = str(kept[0].get("selector") or "").replace("internal:", "", 1)
    return changed


def _unpin_reads_for_inputs(document: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """``_unpin_reads`` for every declared input whose recorded value a text read repeats: a typed search whose result is
    read back (BUG-43). Works on a copy; the caller's document is left alone when nothing changes."""
    steps = ((document.get("skills") or [{}])[0] or {}).get("steps") or []
    defaults = [str(i.get("default") or "") for i in document.get("inputs") or [] if isinstance(i, dict)]
    if not any(len(_words(d)) >= 3 for d in defaults) or not any(
            isinstance(s, dict) and _action_of(s) == "extract" for s in walk_steps(steps)):
        return document, False
    doc = copy.deepcopy(document)
    copied = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    changed = any([_unpin_reads(copied, d) for d in defaults])
    return (doc, True) if changed else (document, False)


_CLICK_TEXT_ENGINES = frozenset({"role", "text_based", "text", "aria"})
_FINGERPRINT_TEXT_FIELDS = ("inner_text", "aria_label", "name", "title", "alt", "label_text", "placeholder")
_CLICK_LABEL_FIELDS = ("inner_text", "aria_label", "label_text", "title", "alt")


def _words(text: Any) -> str:
    return " ".join(str(text or "").split())


def click_text_label(step: dict[str, Any]) -> str:
    """The visible label a clicked item is known by (same precedence the understanding check uses)."""
    fp = ((step.get("identity_bundle") or {}).get("fingerprint")) or {}
    for field in _CLICK_LABEL_FIELDS:
        text = _words(fp.get(field))
        if text:
            return text[:80]
    return ""


def _sub_ci(text: str, literal: str, token: str) -> str:
    return re.sub(re.escape(literal), lambda _m: token, text, flags=re.IGNORECASE)


def _templated_click_step(step: dict[str, Any], literal: str, token: str) -> dict[str, Any] | None:
    """A copy of one click step whose clicked item is named by ``token`` instead of ``literal``, or
    None when that is not safe. Substitution only, done in code. Not safe when no text signal names the
    item (nothing would find the run's item). Every other signal that could still pin the RECORDED
    item is dropped: one that contains the literal, or a structural one that matched exactly one node
    at compile time. The ones left match many items and are settled by fingerprint scoring and the
    resolver's uniqueness margin, which now compare against this run's text."""
    bundle = step.get("identity_bundle")
    if not isinstance(bundle, dict) or click_text_label(step).lower() != _words(literal).lower():
        return None
    needle = literal.lower()
    kept: list[dict[str, Any]] = []
    templated = 0
    dropped_testid = False
    for sig in bundle.get("signals") or []:
        if not isinstance(sig, dict):
            continue
        sel = str(sig.get("selector") or "")
        names_item = needle in sel.lower()
        if sig.get("engine") in _CLICK_TEXT_ENGINES and names_item:
            kept.append({**sig, "selector": _sub_ci(sel, literal, token)})
            templated += 1
        elif names_item or sig.get("unique_at_compile"):
            dropped_testid = dropped_testid or sig.get("engine") in ("testid", "css-id")
        else:
            kept.append(sig)
    if not templated:
        return None
    out = copy.deepcopy(step)
    out.pop("name_pattern", None)      # the runtime would follow the pattern and ignore what the person typed
    fp = dict(bundle.get("fingerprint") or {})
    for field in _FINGERPRINT_TEXT_FIELDS:
        if isinstance(fp.get(field), str) and needle in fp[field].lower():
            fp[field] = _sub_ci(fp[field], literal, token)
    if dropped_testid:
        fp["data_testid"] = ""      # it named the recorded item; it must neither reward nor veto this run's
    out["identity_bundle"] = {**bundle, "signals": kept, "fingerprint": fp}
    out["compiled_selectors"] = [_sub_ci(c, literal, token) for c in step.get("compiled_selectors") or []
                                 if isinstance(c, str) and needle in c.lower()]
    target = out.get("target")
    if isinstance(target, dict) and isinstance(target.get("primary_selector"), str):
        primary = target["primary_selector"]
        if needle in primary.lower():
            target["primary_selector"] = _sub_ci(primary, literal, token)
        else:
            # a structural display selector would pin the recorded item in string mode
            target["primary_selector"] = next(
                (str(sg["selector"]).replace("internal:", "", 1) for sg in kept if token in str(sg.get("selector"))), "")
    return out


def click_text_templatable(step: dict[str, Any]) -> bool:
    """True when a click's visible text can become a run input (see ``_templated_click_step``)."""
    label = click_text_label(step)
    return bool(label) and _templated_click_step(step, label, "{{x}}") is not None


def cannot_be_undone(step: dict[str, Any]) -> bool:
    """A saved step's own verdict: the label set at build time counts as well as the judgement, which sits inside the
    step's signals and is not read off the raw step (PG-33)."""
    from conxa_compile.compiler.destructive_semantics import classify_consequence
    from conxa_compile.editor.step_view import skill_step_for_destructive_check
    from conxa_compile.policy.bundle import get_policy_bundle

    return bool(step.get("consequence") == "irreversible" or step.get("destructive")
                or (step.get("identity_bundle") or {}).get("destructive") or judged_irreversible(step)
                or classify_consequence(skill_step_for_destructive_check(step), get_policy_bundle().data) == "irreversible")


def _address_step(step: dict[str, Any], literal: str, token: str) -> dict[str, Any] | None:
    """A "open this address" step in place of a link click whose recorded landing address names ``literal``
    (owner, 2026-12-08): a list on the page shows only some items, the address reaches any of them. The address
    is the recorded one with that path part replaced by ``token``; code only, no model input. None unless the
    click is a link, not irreversible, and the whole path part(s) match."""
    from conxa_compile.compiler.build import _navigate_step  # noqa: PLC0415 -- editor imports the compiler

    if action_name(step).lower() != "click" or cannot_be_undone(step):
        return None
    if (step.get("handler_hints") or {}).get("new_tab"):
        return None   # later steps run on the tab this click opens; an address in this tab would open none
    fp = (step.get("identity_bundle") or {}).get("fingerprint") or {}
    if str(fp.get("role") or "").lower() != "link" and str(fp.get("tag") or "").lower() != "a":
        return None
    state = step.get("state") or {}
    before = str((state.get("before") or {}).get("url") or "")
    after = str((state.get("after") or {}).get("url") or "")
    if not after or after == before:
        return None
    parts = urlsplit(after)
    if parts.scheme not in ("http", "https"):
        return None
    path = unquote(parts.path)
    found = re.search(r"(?<=/)" + re.escape(literal) + r"(?=/|$)", path, flags=re.IGNORECASE)
    if not found:
        return None
    url = urlunsplit((parts.scheme, parts.netloc, path[:found.start()] + token + path[found.end():], parts.query, ""))
    out = _navigate_step(url, step.get("tab") or {}).model_dump(mode="json")
    for key in ("step_id", "phase", "state", "run_if"):
        if step.get(key) is not None:
            out[key] = step[key]
    out["semantic_description"] = f"Open the {token.strip('{}').replace('_', ' ')} page"
    return out


_ITEM_CHECKS = frozenset({"text_present", "text_absent", "url_pattern", "value_equals"})


def _follow_row_file(steps: list[dict[str, Any]], row_words: str) -> None:
    """After "Always the first row", a later click that saves the recorded row's own file ("Download attachment A.txt")
    takes the one control with the same words around another file's name (PG-32); none or several stop the run, and so
    does a control whose words hold no file name ("Open settings"). Only when the recording shows it three times over:
    the row showed the file's name, the control is named after it, and that very file came straight from the click.
    Anything else named after the old item stays as recorded."""
    for i, step in enumerate(steps):
        if action_name(step).lower() not in ("click", "dblclick") or cannot_be_undone(step):
            continue
        came = next((s for s in steps[i + 1:] if action_name(s).lower() not in ("tab_open", "popup")), None)
        if came is None or action_name(came).lower() != "download_observed":
            continue
        try:
            name = _words(json.loads(str(came.get("value") or "{}")).get("suggested_filename"))
        except (ValueError, AttributeError):
            continue
        fp = (step.get("identity_bundle") or {}).get("fingerprint") or {}
        words = _words(fp.get("aria_label") or fp.get("inner_text"))
        if not re.search(r"\.\w+$", name) or name not in row_words or words.count(name) != 1:
            continue
        if re.search(r"[^\W\d_]{2,}", words.replace(name, "")):    # words of its own say what the control does
            step["name_pattern"] = r"^\s*" + re.escape(words).replace(re.escape(name), r".+\.\w+") + r"\s*$"


def bind_first_row(document: dict[str, Any], step_index: int, binding: dict[str, Any]) -> dict[str, Any]:
    """The person's "Always the first row" (owner, 2026-12-25): the click acts on the row on top of the recorded list, at
    the spot that was clicked, instead of on the recorded item. ``binding`` is what compiler/first_row.py read off the
    recorded page. The recorded item's words leave the step, and the checks that named them too, or every other item would
    fail. Never for a step that cannot be undone."""
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    if not 0 <= step_index < len(steps) or not isinstance(steps[step_index], dict):
        raise ValueError("step_index_out_of_range")
    step = steps[step_index]
    container, spot = str(binding.get("container_selector") or ""), str(binding.get("target") or "")
    if not container or not binding.get("like") or action_name(step).lower() not in ("click", "dblclick"):
        raise ValueError("no_first_row")
    if cannot_be_undone(step):
        raise ValueError("first_row_cannot_be_undone")
    step["entity_binding"] = {"container_selector": container, "position": 1, "spot": spot,
                              "spot_like": dict(binding.get("like") or {}), "self_target": not spot, "confirmed": True}
    bundle = step.get("identity_bundle") or {}
    was = bundle.get("fingerprint") or {}
    _follow_row_file(steps[step_index + 1:], _words(was.get("inner_text") or was.get("aria_label")))
    # The signal is only what an older runtime reads: it looks for it inside the first row, and nowhere else.
    step["identity_bundle"] = {
        **bundle, "stable_hash": "", "compat_fingerprint": "", "guid_like_attrs": [],
        "fingerprint": {k: was[k] for k in ("role", "tag", "input_type") if was.get(k)},
        "signals": [{"engine": "css-structural", "selector": spot or ":scope", "durability": 0.4,
                     "orthogonality_class": "structural", "unique_at_compile": True, "source": "compiler"}]}
    step["target"] = {"primary_selector": spot or ":scope", "fallback_selectors": [], "css": spot or ":scope",
                      **{k: v for k, v in (step.get("target") or {}).items() if k in ("role", "type")}}
    step["compiled_selectors"] = []
    step["name_pattern"] = ""
    step["handler_hints"] = {**(step.get("handler_hints") or {}), "suggestion_input": "", "suggestion_text": "", "suggestion_after_typed": False}
    if isinstance(step.get("recovery"), dict):
        step["recovery"] = {**step["recovery"], "anchors": []}
    checks = step.get("validation") if isinstance(step.get("validation"), dict) else {}
    success = checks.get("success_conditions") if isinstance(checks.get("success_conditions"), dict) else {}
    step["validation"] = {**checks, "effect": None,
                          "success_conditions": {**success, "expected_text_tokens": [], "control_text": []},
                          "assertions": [a for a in checks.get("assertions") or [] if a.get("type") not in _ITEM_CHECKS]}
    step["video_context"] = None
    step["semantic_description"] = "Open the first row of the list"
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def click_to_address(document: dict[str, Any], step_index: int, name: str) -> dict[str, Any]:
    """Chat's version of the same swap, for a click already made to follow the input ``name``. The recorded
    words are the input's default (set when the click was parameterized)."""
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    if not 0 <= step_index < len(steps) or not isinstance(steps[step_index], dict):
        raise ValueError("step_index_out_of_range")
    row = next((r for r in doc.get("inputs") or [] if isinstance(r, dict) and r.get("id") == name), None)
    literal = _words((row or {}).get("default"))
    token = "{{%s}}" % name
    step = steps[step_index]
    if not literal or token not in str(step.get("identity_bundle")):
        raise ValueError("no_address")
    new = _address_step(step, literal, token)
    if new is None:
        raise ValueError("no_address")
    steps[step_index] = new
    _invalidate_compile_report(doc)
    doc, _ = reconcile_inputs_with_step_values(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def item_words(step: dict[str, Any]) -> str:
    """What a clicked item is called in the address it opened ("Accounting" of /wiki/Accounting): a part of its label
    that later checks and links name on their own, without the rest of the label. "" when the click opened no address
    that says it."""
    state = step.get("state") or {}
    before, after = (str((state.get(k) or {}).get("url") or "") for k in ("before", "after"))
    if not after or after == before:
        return ""
    words = _spoken(urlsplit(after).path.rstrip("/").rsplit("/", 1)[-1])
    return words if len(words) >= 3 and _names(click_text_label(step), words) else ""


def _spoken(text: Any) -> str:
    """An address or selector as words: decoded, separators as spaces, no regex escapes, lower case."""
    return _words(re.sub(r"[_+\-]", " ", unquote(str(text or "")).replace("\\", ""))).lower()


def _names(text: Any, words: str) -> bool:
    return bool(re.search(r"(?<!\w)" + re.escape(_spoken(words)) + r"(?!\w)", _spoken(text)))


def _drop_item_echoes(steps: list[Any], words: str, token: str = "") -> None:
    """After the clicked item became "another one every run", nothing from that click on may still name the recorded
    one: a check for it fails on any other item, and a link to it opens the wrong one. With ``token`` the words are the
    input itself (the typed title), so a text check follows it instead of going. A step keeps at least one way to be
    found. ``steps`` starts at the clicked step."""
    clicked = steps[0] if steps else None
    for step in walk_steps(steps):
        validation = step.get("validation") if isinstance(step.get("validation"), dict) else {}
        if isinstance(validation.get("assertions"), list):
            kept_checks = []
            for a in validation["assertions"]:
                kind, target = a.get("type"), str(a.get("target") or "")
                if token and kind == "text_present":
                    target = _sub_ci(target, words, token)
                    a = {**a, "target": target}
                # Optional fixed words were read off the recorded item's own page: another item shows other words.
                page_words = kind == "text_present" and a.get("required") is False and "{{" not in target
                if kind == "url_changed" or not (page_words or _names(target, words)):   # url_changed: the address before
                    kept_checks.append(a)
            validation["assertions"] = kept_checks
        success = validation.get("success_conditions")
        if isinstance(success, dict):
            for key in ("expected_text_tokens", "control_text"):
                if isinstance(success.get(key), list):
                    success[key] = [t for t in success[key] if not _names(t, words)]
        bundle = step.get("identity_bundle") if isinstance(step.get("identity_bundle"), dict) else {}
        signals = [s for s in bundle.get("signals") or [] if isinstance(s, dict)]
        kept = [s for s in signals if not _names(s.get("selector"), words)]
        if not kept:
            continue
        fp = bundle.get("fingerprint") if isinstance(bundle.get("fingerprint"), dict) else {}
        for field in _FINGERPRINT_TEXT_FIELDS:
            if _names(fp.get(field), words):
                fp[field], bundle["stable_hash"] = "", ""
        bundle["signals"] = kept
        step["compiled_selectors"] = [c for c in step.get("compiled_selectors") or [] if not _names(c, words)]
        target = step.get("target")
        if isinstance(target, dict):
            if _names(target.get("primary_selector"), words):
                target["primary_selector"] = str(kept[0].get("selector") or "").replace("internal:", "", 1)
            if _names(target.get("css"), words):
                target["css"] = ""
            # The clicked item's own "where it sat" fallback is the first suggestion, whatever was asked for.
            target["fallback_selectors"] = [
                s for s in target.get("fallback_selectors") or []
                if not _names(s, words) and not (step is clicked and str(s).startswith(("/", "xpath=")))]


def bind_titled_pick(document: dict[str, Any], step_index: int, input_name: str, title: str,
                     container: str) -> dict[str, Any]:
    """The picked item's title is exactly what was typed to find it, so that one input picks it: the one title under
    ``container`` that reads the typed words (runtime/app/resolution.js::entityRoots). ``container`` comes from
    compiler/first_row.py::titled_pick. Only on the person's "different every time"; never a step that cannot be undone."""
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    step = steps[step_index] if 0 <= step_index < len(steps) else None
    token = "{{%s}}" % input_name
    if not isinstance(step, dict) or cannot_be_undone(step) or not PLACEHOLDER_RE.fullmatch(token):
        raise ValueError("no_titled_pick")
    label, slug = click_text_label(step), item_words(step)
    bundle = step.get("identity_bundle") or {}
    was = bundle.get("fingerprint") or {}
    step["entity_binding"] = {"container_selector": container, "identifier": token, "source": "input", "match": "reads",
                              "self_target": True, "confirmed": True}
    step["identity_bundle"] = {
        **bundle, "stable_hash": "", "compat_fingerprint": "", "guid_like_attrs": [],
        "fingerprint": {k: was[k] for k in ("role", "tag") if was.get(k)},
        "signals": [{"engine": "css-structural", "selector": ":scope", "durability": 0.4,
                     "orthogonality_class": "structural", "unique_at_compile": True, "source": "compiler"}]}
    step["target"] = {"primary_selector": ":scope", "fallback_selectors": [], "css": ":scope",
                      **{k: v for k, v in (step.get("target") or {}).items() if k in ("role", "type")}}
    step["compiled_selectors"], step["name_pattern"], step["video_context"] = [], "", None
    if isinstance(step.get("recovery"), dict):
        step["recovery"] = {**step["recovery"], "anchors": []}
    step["semantic_description"] = f"Open the result titled with the {input_name.replace('_', ' ')}"
    _drop_item_echoes(steps[step_index:], title, token)
    if slug and slug != _spoken(title):
        _drop_item_echoes(steps[step_index:], slug)
    _scrub_recorded_echoes(doc, label, token)
    _invalidate_compile_report(doc)
    doc, _ = reconcile_inputs_with_step_values(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def parameterize_click_text(
    document: dict[str, Any], literal: str, name: str, *, default: str = ""
) -> tuple[dict[str, Any], int]:
    """Turn the visible text of a clicked item ("download file X from a list") into a run input.

    The only edit outside the compiler that writes ``identity_bundle`` / ``compiled_selectors``, and
    only as literal substitution of one label by ``{{name}}`` -- see ``_templated_click_step``. A click
    inside a row scope (``entity_binding``) is left to ``parameterize_literal``. Returns (new_document,
    steps changed); raises ValueError("literal_not_found") when no click carried that label safely."""
    literal = _words(literal)
    if not literal:
        raise ValueError("literal_must_be_nonempty")
    token = "{{%s}}" % name
    if not PLACEHOLDER_RE.fullmatch(token):
        raise ValueError("invalid_input_name")
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    changed = 0
    items: list[tuple[int, str]] = []   # (step, what the address it opened calls the item)
    for i, step in enumerate(steps):
        if not isinstance(step, dict) or step.get("optional_hint") or step.get("entity_binding"):
            continue
        act = step.get("action")
        if str(act.get("action") if isinstance(act, dict) else act or "").lower() not in ("click", "dblclick", "right_click"):
            continue
        new = _templated_click_step(step, literal, token)
        if new is not None:
            steps[i] = _address_step(step, literal, token) or new
            items.append((i, item_words(step)))
            changed += 1
    if not changed:
        raise ValueError("literal_not_found")
    _template_assertion_targets(steps, literal, token)
    for i, words in items:
        if words:
            _drop_item_echoes(steps[i:], words)
    _scrub_recorded_echoes(doc, literal, token)
    doc, _ = reconcile_inputs_with_step_values(doc)
    if default:
        for row in doc.get("inputs") or []:
            if isinstance(row, dict) and str(row.get("id") or "").lower() == name.lower() and not row.get("default"):
                row["default"] = default
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc, changed


def _probe_selector(step: dict[str, Any]) -> str:
    """The best signal of a step, in its display form (no ``internal:`` prefix): what a person reads."""
    signals = [s for s in ((step.get("identity_bundle") or {}).get("signals")) or [] if isinstance(s, dict) and s.get("selector")]
    signals.sort(key=lambda s: -float(s.get("durability") or 0))
    return str(signals[0]["selector"]).replace("internal:", "", 1) if signals else ""


def wrap_variant_branch(document: dict[str, Any], start: int, segment_steps: list[dict[str, Any]]) -> dict[str, Any]:
    """"Record another way from here": from step ``start`` on, the workflow can go two ways. The steps the
    workflow already has from ``start`` become one option and ``segment_steps`` (the new recording, which
    picked up at ``start``) the other. Each option is found on the page by its own first step's identity
    bundle, so the run takes whichever way the page offers. One ``wait_for_one_of`` step with
    ``branch.flow`` set replaces everything from ``start`` on (see runtime/app/run.js runVariantBranchStep).

    Refuses when the two ways begin with the same element: the page cannot tell them apart, so a branch
    would always take the first and the new recording would never run."""
    steps = ((document.get("skills") or [{}])[0] or {}).get("steps") or []
    if not 0 <= start < len(steps):
        raise ValueError("step_range_out_of_bounds")
    tail = [s for s in steps[start:] if isinstance(s, dict)]
    segment = [s for s in segment_steps if isinstance(s, dict)]
    if not segment:
        raise ValueError("empty_segment")
    if any(isinstance(s.get("branch"), dict) and s["branch"].get("flow") for s in tail):
        raise ValueError("branch_inside_branch")      # a branch from a branch is read by nobody; keep it flat
    first_a, first_b = _probe_selector(tail[0]), _probe_selector(segment[0])
    if not first_a or not first_b:
        raise ValueError("no_way_to_tell_them_apart")
    hash_a = (tail[0].get("identity_bundle") or {}).get("stable_hash")
    hash_b = (segment[0].get("identity_bundle") or {}).get("stable_hash")
    if first_a == first_b or (hash_a and hash_a == hash_b):
        raise ValueError("both_start_the_same_way")
    branch = {
        "action": "wait_for_one_of",
        "intent": "go_one_of_two_ways",
        "semantic_description": "From here the workflow can go two ways; it takes the one the page offers.",
        "branch": {
            "flow": True, "required": True, "timeout_ms": 5000,
            "options": [
                {"selector": first_a, "identity_bundle": copy.deepcopy(tail[0].get("identity_bundle") or {}), "steps": copy.deepcopy(tail)},
                {"selector": first_b, "identity_bundle": copy.deepcopy(segment[0].get("identity_bundle") or {}), "steps": copy.deepcopy(segment)},
            ],
        },
    }
    return replace_step_range(document, start, [branch])


def set_date_offset(document: dict[str, Any], step_index: int, days: int) -> dict[str, Any]:
    """Make a ``date_pick`` step relative: the date is worked out at run time as today plus ``days``
    (``handler_hints.date_picker.date_offset_days``, honoured by runtime/app/handlers.js) instead of
    replaying the recorded one. The step stops taking an input, so it is unbound and its value cleared;
    the caller drops the now-unused input. Raises ValueError for any other step."""
    if isinstance(days, bool) or not isinstance(days, int) or abs(days) > 3660:
        raise ValueError("date_offset_invalid")
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    if not 0 <= step_index < len(steps) or not isinstance(steps[step_index], dict):
        raise ValueError("step_index_out_of_range")
    step = steps[step_index]
    act = step.get("action")
    if str(act.get("action") if isinstance(act, dict) else act or "").lower() != "date_pick":
        raise ValueError("not_a_date_step")
    hints = dict(step.get("handler_hints") or {})
    hints["date_picker"] = {**(hints.get("date_picker") or {}), "date_offset_days": days}
    step["handler_hints"] = hints
    step["value"] = ""
    step["input_binding"] = None
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def parameterize_literal(
    document: dict[str, Any], literal: str, name: str, *, default: str = ""
) -> tuple[dict[str, Any], int]:
    """Turn one recorded value that isn't typed text into a run input: "this changes each run".

    Rewrites the literal to ``{{name}}`` in exactly the two places the runtime re-reads at every
    run: a navigate step's ``url`` and an entity-bound step's ``entity_binding.identifier`` (the
    row it must act on). It never touches ``target``, ``identity_bundle`` or any selector, and it
    is the same rewrite ``apply_for_each_loop_suggestion`` already applies to a loop body. The
    input is declared by ``reconcile_inputs_with_step_values`` with the recorded value as its
    default, so a run that omits it still behaves as recorded. Returns (new_document, places
    changed); raises ValueError("literal_not_found") when nothing matched.
    """
    literal = (literal or "").strip()
    if not literal:
        raise ValueError("literal_must_be_nonempty")
    token = "{{%s}}" % name
    if not PLACEHOLDER_RE.fullmatch(token):
        raise ValueError("invalid_input_name")
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    needle = literal.lower()
    changed = 0
    for step in steps:
        if not isinstance(step, dict):
            continue
        act = step.get("action")
        act = str(act.get("action") if isinstance(act, dict) else act or "").lower()
        if act == "navigate" and step.get("url"):
            templated = replace_url_literal(str(step["url"]), literal, token)
            if templated is not None:
                step["url"] = templated
                changed += 1
        eb = step.get("entity_binding")
        if isinstance(eb, dict) and eb.get("identifier") and "{{" not in str(eb["identifier"]):
            ident = str(eb["identifier"]).lower().strip()
            if needle in ident or ident in needle:
                # Only the literal part becomes the input ("Invoice #{{invoice}}"): the runtime matches a cell whole.
                templated = template_identifier(str(eb["identifier"]).strip(), literal, name) if needle in ident else token
                eb["identifier"] = templated if "{{" in templated else token
                eb["source"] = "input"
                changed += 1
    if not changed:
        raise ValueError("literal_not_found")
    _template_assertion_targets(steps, literal, token)
    _scrub_recorded_echoes(doc, literal, token)
    doc, _ = reconcile_inputs_with_step_values(doc)
    if default:
        for row in doc.get("inputs") or []:
            if isinstance(row, dict) and str(row.get("id") or "").lower() == name.lower() and not row.get("default"):
                row["default"] = default
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc, changed


def replace_string_literals_in_skill_document(
    document: dict[str, Any], find: str, replace: str
) -> tuple[dict[str, Any], int]:
    """Replace a literal substring inside every step's `value` field (the recorded user-typed
    content) — never selectors, URLs, identity_bundle signals, or meta, which a blind
    substring replace previously corrupted (audit finding C1). Returns (new_document,
    match_count) so callers can surface a no-op or a large blast radius to the user."""
    if not isinstance(find, str) or not find:
        raise ValueError("find_must_be_nonempty")
    if not isinstance(replace, str):
        raise ValueError("replace_with_must_be_string")
    new_doc = dict(document)
    skills = [dict(s) for s in (new_doc.get("skills") or [])]
    match_count = 0
    if skills:
        block = dict(skills[0])
        steps = list(block.get("steps") or [])
        new_steps = []
        for step in steps:
            if isinstance(step, dict):
                step, count = _replace_in_step(step, find, replace)
                match_count += count
            new_steps.append(step)
        block["steps"] = new_steps
        skills[0] = block
    new_doc["skills"] = skills
    meta = dict(new_doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    new_doc["meta"] = meta
    return new_doc, match_count


def wrap_repeated_entries(document: dict[str, Any], suggestion: dict[str, Any], *, input_name: str = "entries") -> dict[str, Any]:
    """Turn N back-to-back copies of one block (``compiler/loop_suggestion.py::detect_repeated_entries``) into one
    table loop over a ``rows`` input whose default is the N recorded rows. The person chose this ("a list I give each
    time"); code does every rewrite. One atomic document write, like ``apply_for_each_loop_suggestion``.

    Body = the first copy. A value that differed between copies becomes ``{{row.<column>}}`` (in the step and in any
    check that names it); a value typed the same in every copy is typed as recorded. Copies 2..N are removed: the
    rows default keeps every recorded value. Re-checks the repeat on the document as it is now (``suggestion_stale``)."""
    import json

    from conxa_compile.compiler.loop_suggestion import repeat_signature

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    keys = step_keys(steps)
    start = keys.index(str(suggestion.get("start_key") or "")) if suggestion.get("start_key") in keys else None
    block_len, count = int(suggestion.get("block_len") or 0), int(suggestion.get("count") or 0)
    columns = [c for c in suggestion.get("columns") or [] if isinstance(c, dict)]
    rows = [r for r in suggestion.get("rows") or [] if isinstance(r, dict)]
    # count 1 is chat's "repeat these steps for each row of a list" (make_table_loop): one recorded copy, no re-check.
    if start is None or block_len < 1 or count < 1 or not columns or len(rows) != count:
        raise ValueError("suggestion_stale")
    end = start + block_len * count
    sig = repeat_signature(steps)
    if end > len(steps) or any(sig[start + c * block_len:start + (c + 1) * block_len] != sig[start:start + block_len]
                               for c in range(1, count)):
        raise ValueError("suggestion_stale")

    def rewrite(step: dict[str, Any], new_value: str) -> dict[str, Any]:
        old = str(step.get("value") or "")
        step["value"], step["input_binding"] = new_value, None
        validation = step.get("validation") if isinstance(step.get("validation"), dict) else None
        if validation and old:
            validation["assertions"] = [
                {**a, **{k: a[k].replace(old, new_value) for k in ("target", "expected") if isinstance(a.get(k), str)}}
                if isinstance(a, dict) else a for a in validation.get("assertions") or []]
        return step

    body = [copy.deepcopy(s) for s in steps[start:start + block_len]]
    old_ids: set[str] = set()
    for s in steps[start:end]:
        _scan_placeholder_ids(s, old_ids)
    def swap(node: Any, old: str, new: str) -> Any:
        if isinstance(node, str):
            return node.replace(old, new)
        if isinstance(node, dict):
            return {k: swap(v, old, new) for k, v in node.items()}
        return [swap(v, old, new) for v in node] if isinstance(node, list) else node

    for c in columns:
        step = body[int(c["offset"])]
        old, new = str(step.get("value") or ""), f"{{{{row.{c['name']}}}}}"
        rewrite(step, new)
        # Other steps in the loop (a check after "Create", a click into the box) name the same input: they follow the
        # row too, or the old single-value input would stay and be asked for twice.
        if FULL_PLACEHOLDER_RE.match(old):
            body = swap(body, old, new)
    # A later step's checks name the first copy's typed words too (the Add click: "Alice" is on the page). Left as
    # recorded they would look for row 1 on every row, so they follow the row (or, optional, are dropped) (WF-11).
    # Longest first: "alice@example.com" is the email, not "Alice" plus "@example.com".
    for c in sorted(columns, key=lambda c: -len(str(rows[0].get(c["name"]) or "").strip())):
        literal = str(rows[0].get(c["name"]) or "").strip()
        if literal:
            _template_assertion_targets(body, literal, f"{{{{row.{c['name']}}}}}")
    for f in suggestion.get("fixed") or []:
        if isinstance(f, dict):
            rewrite(body[int(f["offset"])], str(f.get("value") or ""))

    names = [str(c["name"]) for c in columns]
    wrapper = _new_manual_step("for_each", "")
    wrapper["intent"] = "repeat_for_each_entry"
    wrapper["for_each"] = {"items_rows": input_name, "columns": names, "as": "row",
                           "max_iterations": max(50, count), "on_row_error": "stop", "steps": body}
    new_steps = steps[:start] + [wrapper] + steps[end:]
    block["steps"] = new_steps
    skills[0] = block
    doc["skills"] = skills

    still: set[str] = set()
    for s in new_steps:
        _scan_placeholder_ids(s, still)
    inputs = [i for i in doc.get("inputs") or []
              if not (isinstance(i, dict) and str(i.get("id")) in old_ids and str(i.get("id")) not in still)]
    if any(isinstance(i, dict) and str(i.get("id") or "").lower() == input_name.lower() for i in inputs):
        raise ValueError(f"duplicate_input_id:{input_name}")
    inputs.append({"id": input_name, "type": "rows", "columns": names, "label": "Entries",
                   "default": json.dumps([{n: str(r.get(n, "")) for n in names} for r in rows]),
                   "description": "One row per entry to add."})
    _validate_skill_inputs(inputs)
    doc["inputs"] = inputs

    collapsed = end - start - 1
    doc = _remap_intent_graph_indices(doc, {i: (i if i < start else start if i == start else None if i < end else i - collapsed)
                                            for i in range(len(steps))})
    _invalidate_compile_report(doc)
    report = doc.get("compile_report")
    if isinstance(report, dict) and report.get("for_each_suggestions"):
        doc["compile_report"] = {**report, "for_each_suggestions": []}  # step keys moved
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def _table_columns(columns: Any) -> list[str]:
    """1-12 unique column names: the same rule the loop's own patch gate holds."""
    from conxa_compile.editor.patch_gate import _validate_for_each_patch

    cols = [str(c).strip() for c in columns] if isinstance(columns, list) else columns
    _validate_for_each_patch({"columns": cols})
    return cols


def set_loop_table(document: dict[str, Any], step_index: int, columns: Any) -> dict[str, Any]:
    """Chat's "make this loop go through a list with these columns" (EXEC-63): in one write, the loop's input becomes
    (or stays) a table with ``columns`` and the loop reads it (``items_rows``), so the one-row-source rule never sees a
    half state. The loop body is not touched: ``{{row_id}}`` is the first column's value. A loop that reads rows off
    the page is refused (where it reads them is a person's change in Human Edit), and so is dropping a column a body
    step still uses. Recorded rows carry over when every row still has a value in every column."""
    import json

    cols = _table_columns(columns)
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    if not (0 <= step_index < len(steps)) or action_name(steps[step_index]).lower() != "for_each":
        raise ValueError("not_a_loop")
    fe = steps[step_index].get("for_each") if isinstance(steps[step_index].get("for_each"), dict) else {}
    if str((fe.get("rows") or {}).get("container_selector") or "").strip():
        raise ValueError("loop_reads_the_page")
    input_id = str(fe.get("items_rows") or fe.get("items") or "").strip()
    if not input_id:
        raise ValueError("loop_has_no_input")
    used: set[str] = set()
    _scan_placeholder_ids(fe.get("steps"), used)
    prefix = f"{fe.get('as') or 'row'}."
    gone = sorted(u[len(prefix):] for u in used if u.startswith(prefix) and u[len(prefix):] not in cols)
    if gone:
        raise ValueError(f"column_in_use:{gone[0]}")
    elsewhere: set[str] = set()
    _scan_placeholder_ids([s for i, s in enumerate(steps) if i != step_index], elsewhere)
    if input_id.lower() in {u.lower() for u in elsewhere}:
        raise ValueError(f"input_used_elsewhere:{input_id}")

    inputs = [dict(i) for i in doc.get("inputs") or [] if isinstance(i, dict)]
    old = next((i for i in inputs if str(i.get("id") or "").lower() == input_id.lower()), {})
    raw = str(old.get("default") or "").strip()
    if old.get("type") == "rows":
        try:
            parsed = json.loads(raw) if raw else []
        except ValueError:
            parsed = []
        rows = [r for r in parsed if isinstance(r, dict)] if isinstance(parsed, list) else []
    else:  # a comma list fills a one-column table only
        rows = [{cols[0]: v.strip()} for v in raw.split(",") if v.strip()] if len(cols) == 1 else []
    rows = [{c: str(r.get(c) or "").strip() for c in cols} for r in rows]
    row = {"id": input_id, "type": "rows", "columns": cols, "label": old.get("label") or "Entries",
           "description": old.get("description") or "One row per entry."}
    if rows and all(all(r.values()) for r in rows):
        row["default"] = json.dumps(rows)
    inputs = [row if i is old else i for i in inputs] if old else inputs + [row]
    _validate_skill_inputs(inputs)
    doc["inputs"] = inputs

    new_fe = {k: v for k, v in fe.items() if k not in ("items", "rows")}
    new_fe.update(items_rows=input_id, columns=cols)
    steps[step_index]["for_each"] = new_fe
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def make_table_loop(document: dict[str, Any], from_key: str, to_key: str, columns: Any, *, input_name: str = "entries") -> dict[str, Any]:
    """Chat's "repeat these steps for every row of a list" (EXEC-63): the recorded steps ``from_key``..``to_key`` become
    one table loop, each named typing step's value becomes ``{{row.<name>}}``. The same rewrite as a recording that made
    the entry several times (``wrap_repeated_entries`` with one copy); the list starts with the one recorded row.
    ``columns`` is ``[{name, step_key}]``; the model names them, code does every rewrite."""
    from conxa_compile.compiler.loop_suggestion import _REPEAT_EXCLUDED

    steps = ((document.get("skills") or [{}])[0] or {}).get("steps") or []
    keys = step_keys(steps)
    if from_key not in keys or to_key not in keys or keys.index(from_key) > keys.index(to_key):
        raise ValueError("steps_not_found")
    start, end = keys.index(from_key), keys.index(to_key) + 1
    while end < len(steps) and action_name(steps[end]).lower() == "scroll":
        end += 1   # a scroll of the page the loop leaves behind means nothing once the loop is over
    if any(action_name(s).lower() in _REPEAT_EXCLUDED for s in steps[start:end]):
        raise ValueError("cannot_repeat_these_steps")
    cols = [c for c in columns if isinstance(c, dict)] if isinstance(columns, list) else []
    names = _table_columns([c.get("name") for c in cols])
    defaults = {str(i.get("id") or ""): str(i.get("default") or "") for i in document.get("inputs") or [] if isinstance(i, dict)}
    out, row = [], {}
    for name, c in zip(names, cols):
        key = str(c.get("step_key") or "")
        if key not in keys[start:end] or action_name(steps[keys.index(key)]).lower() not in ("type", "fill"):
            raise ValueError(f"column_not_a_typed_step:{name}")
        value = str(steps[keys.index(key)].get("value") or "")
        whole = FULL_PLACEHOLDER_RE.match(value)
        row[name] = (defaults.get(whole.group(1), "") if whole else value).strip()
        out.append({"name": name, "offset": keys.index(key) - start})
    if len({c["offset"] for c in out}) != len(out):
        raise ValueError("two_columns_one_step")
    doc = wrap_repeated_entries(document, {"start_key": from_key, "block_len": end - start, "count": 1,
                                           "columns": out, "rows": [row], "fixed": []}, input_name=input_name)
    if not all(row.values()):  # a blank column ends the run: no default beats a broken one
        for i in doc.get("inputs") or []:
            if isinstance(i, dict) and i.get("id") == input_name:
                i.pop("default", None)
    return doc


def add_popup_answer(
    document: dict[str, Any], signature: dict[str, Any], choice: str, fills: dict[str, Any] | None = None,
    often: str | None = None, step_key: str | None = None,
) -> dict[str, Any]:
    """A person's answer to a popup nobody recorded, kept in the workflow so every computer repeats it
    (runtime/app/popup_memory.js reads ``popup_answers`` from the manifest). One answer per popup, newest wins.
    A choice that deletes, replaces, pays or sends is refused: that popup is asked about every time."""
    return {**document, "popup_answers": with_answer(document.get("popup_answers"), signature, choice, fills, often, step_key)}


def remove_popup_answer(document: dict[str, Any], index: int) -> dict[str, Any]:
    answers = list(document.get("popup_answers") or [])
    if index < 0 or index >= len(answers):
        raise ValueError("popup_answer_not_found")
    del answers[index]
    return {**document, "popup_answers": answers}
