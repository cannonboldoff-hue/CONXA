"""The checks and waits of a compiled step: assertions, validation and proof."""

from __future__ import annotations

from typing import Any

from conxa_compile.compiler.action_semantics import (
    commit_intent_hit, is_editable_field_click, judged_irreversible,
)
from conxa_compile.compiler.build_common import _KEYED_PRESSES, _step_action_name
from conxa_compile.compiler.build_identity import _own_selectors
from conxa_compile.compiler.destructive_semantics import destructive_compiler_step
from conxa_compile.compiler.effects import build_effect
from conxa_compile.compiler.navigation_effects import generalize_url_pattern
from conxa_compile.compiler.state_validation import (
    capture_state_snapshot, compare_state, merge_dom_diff_evidence, validation_from_diff,
)
from conxa_core.models.skill_spec import Assertion, SkillStep, ValidationBlock


def action_name_is_click(ev: dict[str, Any]) -> bool:
    return str((ev.get("action") or {}).get("action") or "").lower() == "click"


_VALUE_ROLES = {"textbox", "searchbox", "combobox", "spinbutton", "slider"}


def _recorded_on_value_field(ev: dict[str, Any]) -> bool:
    """False only when the recording says the acted-on element is not a field that holds a value (a menu option or a
    card in a custom dropdown: its words are the option's whole description, and it is gone once the menu closes), so
    a "box still holds this" check on it can never be read (EZ-41). Only a pick is judged (typing into a rich-text box
    has no flag in the recording); unknown tag or role counts as a field."""
    if str((ev.get("action") or {}).get("action") or "").lower() not in {"select", "select_option"}:
        return True
    t = ev.get("target") if isinstance(ev.get("target"), dict) else {}
    tag, role = str(t.get("tag") or "").lower(), str(t.get("role") or "").lower()
    return not tag or tag in {"input", "textarea", "select"} or role in _VALUE_ROLES


def _address_moved(delta: Any) -> bool:
    """True when the recording saw the step end on another address (the part after ``#`` aside)."""
    delta = delta or {}
    after = str(delta.get("after") or "").split("#", 1)[0]
    return bool(after) and str(delta.get("before") or "").split("#", 1)[0] != after


def _build_assertions(
    ev: dict[str, Any],
    validation: ValidationBlock,
    policy: dict[str, Any],
    target: dict[str, Any],
    value: Any = None,
) -> list[Assertion]:
    """Compile verifiable post-action assertions from all available evidence.

    Deterministic "primary signal picker": every consequential action gets exactly one
    REQUIRED (enforced) assertion — the single post-condition the runtime must re-confirm
    after the action and after every recovery remedy. All other evidence stays advisory
    (required=False). focus/scroll have no observable post-action outcome and get nothing.
    """
    assertions: list[Assertion] = []
    action = str((ev.get("action") or {}).get("action") or "").lower()

    if action in {"focus", "scroll"}:
        return []

    wf = validation.wait_for
    wf_type = str(wf.get("type") or "")
    wf_target = str(wf.get("target") or "")
    wf_timeout = int(wf.get("timeout") or 5000)
    primary_selector = str(target.get("primary_selector") or "")

    # Post-condition distillation (recording-next-steps.md Priority 1): the recorder already
    # classified the observed delta in-page (bridge.js::buildPostCondition). Prefer that specific
    # evidence for the enforced assertion over the generic wait_for/success_conditions inference
    # below — it is captured live against the running page, not reconstructed after the fact.
    post_condition = ev.get("post_condition") if isinstance(ev.get("post_condition"), dict) else {}
    classified_effect = str(post_condition.get("classified_effect") or "")
    value_readback = post_condition.get("value_readback")
    dialog_signal = post_condition.get("dialog_signal")

    if classified_effect == "dialog_opened" and dialog_signal:
        assertions.append(Assertion(
            type="selector_present",
            target=str(dialog_signal),
            timeout_ms=wf_timeout,
            required=True,
        ))
    elif classified_effect == "dialog_closed" and not (
        # A move to another address took the box with it, and that page may keep its own box of the same kind (EZ-95).
        post_condition.get("document") == "left" and _address_moved(post_condition.get("url_delta"))
    ):
        # The click closed a box: it must be gone (the runtime only counts this as proof when it was there before).
        closed_sig = str((ev.get("dialog_context") or {}).get("container_signal") or "")
        if closed_sig:
            assertions.append(Assertion(
                type="selector_absent",
                target=closed_sig,
                timeout_ms=wf_timeout,
                required=True,
            ))

    # Text entry / selection: the enforced post-condition is that the field actually holds the
    # value we typed/selected — this is the action's own direct effect, independent of wait_for.
    # Prefer the live readback (catches framework normalization/combobox commits the recorded
    # intent value wouldn't show) over the recorded value; redacted/absent readback falls back.
    # Never override a templated {{binding}} value, though — the whole point of a bound input is
    # that a later run supplies a DIFFERENT value than what was recorded, and runtime's
    # assertions.js interpolates `expected` against that run's inputs. Overwriting it with the
    # literal recorded readback bakes in this recording's answer forever, so the assertion
    # fails on every subsequent run with different input (audit finding — see FIX.md).
    raw_value = (ev.get("action") or {}).get("value")
    is_key_event = isinstance(raw_value, str) and raw_value.strip().startswith("{")
    is_bound_value = isinstance(value, str) and value.startswith("{{")
    effective_value = value
    if (
        classified_effect == "value_set"
        and isinstance(value_readback, str)
        and value_readback
        and value_readback != "{{REDACTED}}"
        and not is_bound_value
    ):
        effective_value = value_readback
    if (
        not assertions
        and action in {"fill", "type", "select", "select_option", "date_pick"}
        and primary_selector
        and effective_value
        and not is_key_event
        and _recorded_on_value_field(ev)
    ):
        assertions.append(Assertion(
            type="value_equals",
            target=primary_selector,
            expected=str(effective_value),
            timeout_ms=wf_timeout,
            required=True,
        ))

    required_assigned = bool(assertions)  # dialog/value_equals already claimed the enforced slot

    # Primary wait_for assertion — becomes the enforced post-condition for actions that didn't
    # already claim one above (navigation / commit / destructive clicks with DOM evidence).
    # A click that downloads a file changes no page: its proof is the file (the download step), never a "page changed" check.
    if wf_type == "url_change" and not (ev.get("extras") or {}).get("caused_download"):
        before_url = str((ev.get("page") or {}).get("url") or "")
        # URL must change but we don't know to what — assert it differs from current.
        # Required only when the recorder itself saw the address change: a click that opened a panel or menu with the
        # address staying put is not held to a move the recording did not see (EZ-38).
        # An optional address check claims no slot: a consequential click still gets its required proof below.
        req = not required_assigned and classified_effect in ("", "navigation")
        assertions.append(Assertion(
            type="url_changed",
            target=before_url,
            timeout_ms=wf_timeout,
            required=req,
        ))
        required_assigned = required_assigned or req
    elif wf_type == "element_appear" and wf_target and wf_target not in _own_selectors(ev, primary_selector):
        # Several wait rules name the clicked element's own selector. "It is there afterwards" would hold had the
        # click done nothing, and after a delete it is the opposite of the result (WF-3 A: the row's bin icon was
        # required to be present after its row was deleted, failing every correct run). Never a check.
        assertions.append(Assertion(
            type="selector_present",
            target=wf_target,
            timeout_ms=wf_timeout,
            required=not required_assigned,
        ))
        required_assigned = True

    # A click only counts as "consequential" (submit/commit a form, destructive confirm) when
    # the deterministic action-semantics helpers say so — this gates BOTH the required_elements
    # promotion below and the state_changed synthesis, so an incidental click (menu toggle,
    # tooltip reveal) with unrelated DOM evidence never gets forced into a required assertion.
    is_consequential_click = (
        action == "click"
        and not is_editable_field_click(ev)
        and (commit_intent_hit(ev, policy) or destructive_compiler_step(ev, policy))
    ) or (action in _KEYED_PRESSES and judged_irreversible(ev) is True)
    # Uploads never get a wait_for/success_conditions match above (a file input rarely moves the
    # URL or visible DOM on its own — most sites don't react until a later, separate submit), so
    # without this they'd compile with zero assertions. Folded into the same evidence-less-commit
    # fallback below rather than its own branch.
    # A pick that only fills the file box (a later press sends the files: effects.py::choose_file_presses) changes nothing
    # an assertion could see; its proof is the box holding the files (its ``choose_files`` effect).
    is_upload_action = action in {"upload", "upload_intent"} and not (ev.get("extras") or {}).get("choose_files")

    # success_conditions evidence: for a consequential click, the first required_element is
    # promoted to the enforced post-condition if nothing has claimed that slot yet; everything
    # else (and all required_elements on non-consequential steps) stays advisory.
    sc = validation.success_conditions
    own = _own_selectors(ev, primary_selector)
    required_elements = [el for el in (sc.get("required_elements") or [])[:3] if el and isinstance(el, str) and el not in own]
    expected_tokens = [tok for tok in (sc.get("expected_text_tokens") or [])[:3] if tok and isinstance(tok, str)]

    for i, el in enumerate(required_elements):
        promote = not required_assigned and i == 0 and is_consequential_click
        assertions.append(Assertion(
            type="selector_present",
            target=el,
            timeout_ms=wf_timeout,
            required=promote,
        ))
        if promote:
            required_assigned = True

    control_words = {str(w).lower() for w in (sc.get("control_text") or [])}
    for tok in expected_tokens:
        assertions.append(Assertion(
            type="text_present",
            target=tok,
            timeout_ms=min(wf_timeout, 5000),
            required=False,
            source="control" if tok.lower() in control_words else "result",
        ))

    # Consequential clicks (and uploads — see is_upload_action above) that still have no enforced
    # signal (no URL change, no DOM evidence recorded) get a synthesized state_changed check:
    # confirms the action produced SOME observable effect instead of silently no-oping.
    # Deliberately stricter than leaving these advisory — accepted tradeoff for evidence-less
    # commits (see plan).
    if not required_assigned and (is_consequential_click or is_upload_action):
        assertions.append(Assertion(
            type="state_changed",
            timeout_ms=wf_timeout,
            required=True,
        ))
        required_assigned = True

    # Where an action's own navigation landed (a click that redirected, or one folded in from a
    # standalone navigation by navigation_effects.py) is evidence, never a target: advisory only,
    # with per-run ids/tokens generalized away, so the run follows wherever the app sends it.
    if classified_effect == "navigation" and not any(a.type == "url_pattern" for a in assertions):
        landed = generalize_url_pattern(str(((post_condition.get("url_delta") or {}).get("after")) or ""))
        if landed:
            assertions.append(Assertion(type="url_pattern", target=landed, timeout_ms=wf_timeout, required=False))

    return assertions


def _build_validation(ev: dict[str, Any], state_diff: dict[str, Any], policy: dict[str, Any]) -> ValidationBlock:
    action = str((ev.get("action") or {}).get("action") or "")
    intent = str((ev.get("semantic") or {}).get("llm_intent") or "")
    timeout = int((ev.get("timing") or {}).get("timeout") or 5000)
    page_url = str((ev.get("page") or {}).get("url") or "")
    dynamic = validation_from_diff(
        action, intent, state_diff, timeout, page_url=page_url, source_step=ev, policy=policy
    )
    return ValidationBlock(
        wait_for=dynamic.get("wait_for") or {},
        success_conditions=dynamic.get("success_conditions") or {},
    )


def _proof_for(
    ev_with_intent: dict[str, Any], validation: ValidationBlock, policy: dict[str, Any], target: dict[str, Any],
    value: Any, consequence: str,
) -> ValidationBlock:
    """``validation`` with the checks and the effect checklist the recording supports for this step. Used when the step
    is first built and again when a model's judgement changes what kind of action it is (``follow_judgement``)."""
    assertions = _build_assertions(ev_with_intent, validation, policy, target, value)
    # Proof of Done: a step that starts work (an upload, a send, a delete, a long job) is not done when its button
    # was pressed. Give it a checklist of what must be true afterwards, built only from what the recording showed.
    destructive = destructive_compiler_step(ev_with_intent, policy)
    judgement = (ev_with_intent.get("semantic") or {}).get("effect_judgement")
    if isinstance(judgement, dict) and judgement.get("kind") not in (None, "deletes"):
        destructive = False  # judged to send, save or pay: its proof is never "what you removed is gone"
    kind = None
    if str((ev_with_intent.get("action") or {}).get("action") or "") in _KEYED_PRESSES \
            and judged_irreversible(ev_with_intent) is True:
        # classify_kind reads button words; a key or a drag has none, so the judgement names the work.
        kind = {"saves": "save", "deletes": "delete"}.get((judgement or {}).get("kind"), "send")
    effect = build_effect(
        ev_with_intent,
        consequence=consequence,
        is_commit=action_name_is_click(ev_with_intent) and commit_intent_hit(ev_with_intent, policy),
        destructive=destructive,
        kind=kind,
    )
    if not assertions and effect is None:
        return validation
    return ValidationBlock(wait_for=validation.wait_for, success_conditions=validation.success_conditions,
                           assertions=assertions, effect=effect)


def _flag_weak_evidence(protocol: dict[str, Any], validation: ValidationBlock) -> dict[str, Any]:
    """A synthesized state_changed assertion (the fallback for a consequential click with no other evidence: no address
    change, no recorded page change) means there was nothing real to verify against, only "something happened". Shown
    in the compile report, the same way a weak fingerprint is, instead of being found out at run time."""
    warnings = dict(protocol.get("compile_warnings") or {})
    warnings.pop("weak_evidence", None)
    if any(a.type == "state_changed" for a in validation.assertions):
        warnings["weak_evidence"] = True
    if not warnings and "compile_warnings" not in protocol:
        return protocol
    return {**protocol, "compile_warnings": warnings}


def follow_judgement(
    steps: list[SkillStep], events: list[dict[str, Any]], policy: dict[str, Any], rebinds: list[dict[str, Any]],
) -> int:
    """BUILD-111 (4), owner rule 2026-11-29: where a model's "can this be undone?" disagrees with what the button's words
    suggested when the step was built, the step's wait and proof are built again from the judgement. Code builds them;
    the model writes neither. How the element is found is never touched. Returns how many steps changed."""
    from conxa_compile.compiler.destructive_semantics import destructive_compiler_step as is_destructive  # noqa: PLC0415
    from conxa_compile.editor.parameterize import _template_assertion_targets  # noqa: PLC0415

    by_seq = {(e.get("extras") or {}).get("sequence"): e for e in events}
    changed = 0
    for i, step in enumerate(steps):
        semantic = (step.signals or {}).get("semantic")
        ev = by_seq.get(step.source_event)
        if (ev is None or not isinstance(semantic, dict) or not isinstance(semantic.get("effect_judgement"), dict)
                or _step_action_name(step) not in _REJUDGED_ACTIONS or step.handler_hints.control_kind
                or step.extract or step.branch or step.outcome_fork):
            continue
        judged = {**ev, "semantic": semantic}
        unjudged = {**ev, "semantic": {k: v for k, v in semantic.items() if k != "effect_judgement"}}

        def big(candidate: dict[str, Any]) -> bool:
            return commit_intent_hit(candidate, policy) or is_destructive(candidate, policy)

        if _step_action_name(step) in _KEYED_PRESSES:
            if judged_irreversible(judged) is not True:
                continue  # these never had a proof from the words: only a "cannot be undone" adds one
        elif big(judged) == big(unjudged):
            continue
        before = capture_state_snapshot(ev, before=True)
        after = capture_state_snapshot(ev, before=False)
        if (ev.get("post_condition") or {}).get("document") == "same":
            after["document"] = "same"
        validation = _build_validation(judged, merge_dom_diff_evidence(ev, compare_state(before, after)), policy)
        validation = _proof_for(judged, validation, policy, step.target, step.value, step.consequence)
        # A result found by a run input (BUILD-22b) keeps its checks worded with that input.
        for rebind in rebinds:
            if any(s.source_event == rebind["event"] for s in steps[:i + 1]):
                data = {"validation": validation.model_dump(mode="json")}
                _template_assertion_targets([data], rebind["literal"], "{{" + rebind["input"] + "}}")
                validation = ValidationBlock.model_validate(data["validation"])
        step.validation = validation
        step.confidence_protocol = _flag_weak_evidence(step.confidence_protocol, validation)
        changed += 1
    return changed


_REJUDGED_ACTIONS = frozenset({"click", "dblclick"}) | _KEYED_PRESSES
