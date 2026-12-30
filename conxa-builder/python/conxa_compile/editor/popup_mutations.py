"""Popups and branches a run may meet: fork policy, variants, optional interstitials and kept answers."""

from __future__ import annotations

import copy
import re
from typing import Any

from conxa_compile.compiler.second_opinion import build_try_dismiss_from_hint
from conxa_compile.editor.input_mutations import _validate_skill_inputs
from conxa_compile.editor.mutation_common import _invalidate_compile_report, _remap_intent_graph_indices
from conxa_compile.editor.workflow_mutations import replace_step_range
from conxa_core.popup_answers import with_answer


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
        # A "close it" click the recorder never flagged (step_naming.is_dismiss_click) has no hint: "keep it" changes
        # nothing, "skip it when missing" builds the same branch from the step's own selector alone.
        from conxa_compile.conversation.step_naming import is_dismiss_click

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
    ``branch.flow`` set replaces everything from ``start`` on (see runtime/app/run/nested_steps.js runVariantBranchStep).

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


def add_popup_answer(
    document: dict[str, Any], signature: dict[str, Any], choice: str, fills: dict[str, Any] | None = None,
    often: str | None = None, step_key: str | None = None,
) -> dict[str, Any]:
    """A person's answer to a popup nobody recorded, kept in the workflow so every computer repeats it
    (runtime/app/popups/popup_memory.js reads ``popup_answers`` from the manifest). One answer per popup, newest wins.
    A choice that deletes, replaces, pays or sends is refused: that popup is asked about every time."""
    return {**document, "popup_answers": with_answer(document.get("popup_answers"), signature, choice, fills, often, step_key)}


def remove_popup_answer(document: dict[str, Any], index: int) -> dict[str, Any]:
    answers = list(document.get("popup_answers") or [])
    if index < 0 or index >= len(answers):
        raise ValueError("popup_answer_not_found")
    del answers[index]
    return {**document, "popup_answers": answers}
