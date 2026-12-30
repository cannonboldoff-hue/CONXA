"""Validate editor patches before persisting (selectors, intent, destructive pairing)."""

from __future__ import annotations

import re
from copy import deepcopy
from typing import Any

from conxa_compile.compiler.action_semantics import action_name, commit_intent_hit, is_editable_field_click
from conxa_compile.compiler.destructive_semantics import destructive_compiler_step
from conxa_compile.compiler.intent_access import get_effective_intent_from_skill_step
from conxa_compile.compiler.patch import deep_merge, record_effect_answer
from conxa_compile.compiler.selector_filters import selector_passes_filters
from conxa_compile.compiler.wait_for_shape import destructive_wait_for_is_non_none
from conxa_compile.editor.action_registry import action_spec, is_supported_action
from conxa_compile.editor.placeholder_grammar import (
    FULL_PLACEHOLDER_RE,
    LOOSE_BRACE_RE,
    is_valid_placeholder_id,
)
from conxa_compile.editor.step_view import skill_step_for_destructive_check
from conxa_compile.policy.intent_ontology import sanitize_intent_token

# Per-action-kind patch key allow-lists — the single source of truth both `validate_editor_patch`
# below and `editor/capability_manifest.py` read, so the copilot's capability manifest can never
# drift from what the gate actually enforces (they are the same object, not two lists kept in
# sync by hand).
# run_if lets a step run only when an input says so. Deliberately absent from AGENT_SPAN / HANDOVER / FORK:
# a confirmation or a hand-over to a person must never be switchable by an input, or a destructive step
# after it could run unguarded.
_RUN_IF = frozenset({"run_if"})
_ON_MISSING = frozenset({"on_missing", "may_be_missing"})
NAVIGATE_ALLOWED_KEYS = frozenset({"intent", "semantic_description", "action", "url", "validation", "recovery", "frame"}) | _RUN_IF
SCROLL_ALLOWED_KEYS = frozenset({"intent", "semantic_description", "action", "frame"}) | _RUN_IF
WAIT_SCREENSHOT_ALLOWED_KEYS = frozenset({"intent", "semantic_description", "action", "validation", "recovery", "value", "frame"}) | _RUN_IF
CALL_WORKFLOW_ALLOWED_KEYS = frozenset({
    "intent", "semantic_description", "action", "value", "frame",
    "call_workflow_inputs", "call_workflow_outputs",
}) | _RUN_IF
_IDENT = re.compile(r"[a-zA-Z][a-zA-Z0-9_]*")
CLIPBOARD_ALLOWED_KEYS = frozenset({"intent", "semantic_description", "action", "value", "frame"}) | _RUN_IF
WAIT_UNTIL_KINDS = frozenset({"element_visible", "element_hidden", "text_visible", "url_contains", "load_state"})
WAIT_UNTIL_LOAD_STATES = frozenset({"load", "domcontentloaded", "networkidle"})
WAIT_UNTIL_MAX_MS = 120_000
WAIT_UNTIL_ALLOWED_KEYS = frozenset({
    "intent", "semantic_description", "action", "value", "frame",
    "wait_until_kind", "wait_until_timeout_ms", "wait_until_on_timeout",
}) | _RUN_IF
CHECK_ASSERT_ALLOWED_KEYS = frozenset({
    "intent", "semantic_description", "action", "check_kind", "check_pattern", "check_threshold",
    "check_selector", "check_text", "signals", "recovery", "frame",
})
HANDOVER_ALLOWED_KEYS = frozenset({
    "intent", "semantic_description", "action", "validation", "value", "frame",
    "handover_on_failure", "handover_resume_when", "handover_resume_when_timeout_ms",
})
# Engine v2 C4: an agent span (a Browser-Use-style agent; it also replaced the old ai_review question, 2026-11-06).
# The goal rides the generic `value`; run_if is absent on purpose (an input must never be able to skip a span's
# guards), and there is no `recovery`: nothing here is re-located.
AGENT_SPAN_ALLOWED_KEYS = frozenset({
    "intent", "semantic_description", "action", "validation", "value", "frame",
    "agent_span_allowed", "agent_span_until", "agent_span_budget", "agent_span_on_budget",
    "agent_span_answer_schema", "agent_span_output_name", "agent_span_on_failure",
    "agent_span_default_value", "agent_span_attach",
})
# Mirrors runtime/app/runs/agent_span.js ALLOWED_KINDS (done / give_up / wait / read_text are always available).
AGENT_SPAN_KINDS = (
    "click", "fill", "select", "scroll", "send_keys", "navigate", "go_back", "open_tab", "switch_tab", "close_tab",
)
# The assertion types the second opinion may already add: text, address and state only, never a selector.
AGENT_SPAN_UNTIL_TYPES = ("text_present", "text_absent", "url_changed", "url_pattern", "state_changed")
AGENT_SPAN_MAX_ACTIONS = 100
AGENT_SPAN_MAX_SECONDS = 1800
# The most free agent spans one run may start; the runtime stops before the next (run/agent_span_rules.js MAX_AGENT_SPANS_PER_RUN).
MAX_AGENT_SPANS_PER_RUN = 5
BRANCH_ALLOWED_KEYS = frozenset({"intent", "semantic_description", "action", "target", "frame", "branch", "validation", "recovery"}) | _RUN_IF
FOR_EACH_ALLOWED_KEYS = frozenset({"intent", "semantic_description", "action", "frame", "for_each"}) | _RUN_IF
# An outcome fork's states/options/policy change only through the set_fork_policy mutation (the
# sole writer of policy.author_approved). A generic patch may rename the step and nothing else.
FORK_ALLOWED_KEYS = frozenset({"intent", "semantic_description"})
DEFAULT_ALLOWED_KEYS = frozenset({
    "intent", "semantic_description", "action", "target", "frame", "validation", "recovery", "value", "input_binding",
}) | _RUN_IF | _ON_MISSING
# An extract step: a recorded target, an output name (`value`) and what to read. No input_binding -- its
# value is a name the run produces, never one the caller supplies.
EXTRACT_ALLOWED_KEYS = (DEFAULT_ALLOWED_KEYS - {"input_binding"}) | {"extract"}
EXTRACT_SOURCES = ("text", "value", "attribute")
EXTRACT_SHAPES = ("value", "rows")   # one value, or every row of a table or list
MAX_EXTRACT_ROWS = 500
RUN_IF_OPS = ("not_empty", "equals", "not_equals")



def _validate_value_placeholders(value: str) -> None:
    """Reject a step-value edit containing a malformed {{...}} attempt (hyphens, digits-first,
    empty, etc.) rather than silently persisting text `interpolate()` will never substitute
    (see CONXA replace-variable audit finding M5/C3)."""
    for match in LOOSE_BRACE_RE.finditer(value):
        if not FULL_PLACEHOLDER_RE.match(match.group(0)):
            raise ValueError(f"invalid_placeholder_syntax:{match.group(0)}")


def _merge_step_shell(step: dict[str, Any], patch: dict[str, Any]) -> dict[str, Any]:
    out = deepcopy(step)
    for key in (
        "target",
        "signals",
        "frame",
        "validation",
        "recovery",
        "confidence_protocol",
        "decision_policy",
        # PROD-3: without this, a patch confirming entity_binding.confirmed would validate
        # against the unpatched (pre-confirmation) step and always fail the new
        # irreversible_step_requires_confirmed_entity_binding invariant below.
        "entity_binding",
    ):
        if key in patch and isinstance(patch[key], dict):
            base = out.get(key) or {}
            out[key] = deep_merge(dict(base), dict(patch[key]))
    if "action" in patch and isinstance(patch["action"], dict):
        current = out.get("action")
        base = dict(current) if isinstance(current, dict) else {"action": str(current or "")}
        out["action"] = deep_merge(base, dict(patch["action"]))
    if "intent" in patch and isinstance(patch["intent"], str):
        out["intent"] = str(patch["intent"]).strip()
        signals = dict(out.get("signals") or {})
        sem = dict(signals.get("semantic") or {})
        resolved = out["intent"]
        if resolved:
            sem["final_intent"] = resolved
            sem["llm_intent"] = resolved
        signals["semantic"] = sem
        out["signals"] = signals
    if "semantic_description" in patch and isinstance(patch["semantic_description"], str):
        # Human-readable per-step description (the workflow-intent graph's prose).
        # Deliberately NOT funneled into intent/final_intent — the machine token
        # drives deterministic logic and stays validated separately.
        out["semantic_description"] = str(patch["semantic_description"]).strip()
    if "value" in patch:
        out["value"] = patch["value"]
        # Keep input_binding in sync with the edited value instead of leaving it stale: a
        # human edit that turns {{old_name}} into {{new_name}} (or into plain literal text)
        # must not leave input_binding still pointing at "old_name" (audit finding L0).
        new_value = patch["value"]
        if isinstance(new_value, str):
            full_match = FULL_PLACEHOLDER_RE.match(new_value.strip())
            out["input_binding"] = full_match.group(1) if full_match else None
        else:
            out["input_binding"] = None
    if "url" in patch and isinstance(patch["url"], str):
        out["url"] = str(patch["url"]).strip()
    return out


def _validate_run_if(raw: Any) -> None:
    """A condition over the run's inputs only. {} / None clears it."""
    if raw in (None, {}):
        return
    if not isinstance(raw, dict):
        raise ValueError("run_if_must_be_object")
    if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]*", str(raw.get("input") or "")):
        raise ValueError("run_if_input_invalid")
    op = str(raw.get("op") or "not_empty")
    if op not in RUN_IF_OPS:
        raise ValueError("run_if_op_invalid")
    if op in ("equals", "not_equals") and raw.get("value") in (None, ""):
        raise ValueError("run_if_value_required")


def _validate_agent_span_attach(raw: Any) -> None:
    """Names of run inputs that hold a file path the agent is shown. None / [] clears it."""
    if raw in (None, []):
        return
    if not isinstance(raw, list) or len(raw) > 5:
        raise ValueError("agent_span_attach_invalid")
    for name in raw:
        if not isinstance(name, str) or not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]*", name):
            raise ValueError("agent_span_attach_invalid")


def _validate_agent_span_until(raw: Any) -> None:
    """The check that ends an agent span: optional (None clears it), and only a text, address or state claim."""
    if raw is None:
        return
    if not isinstance(raw, dict):
        raise ValueError("agent_span_until_invalid")
    kind = str(raw.get("type") or "").strip()
    if kind not in AGENT_SPAN_UNTIL_TYPES:
        raise ValueError("agent_span_until_type_invalid")
    target = str(raw.get("target") or "").strip()
    if kind in ("state_changed", "url_changed"):
        if target:
            raise ValueError("agent_span_until_target_not_allowed")
    elif not target or len(target) > 200:
        raise ValueError("agent_span_until_target_invalid")


def _validate_agent_span_fields(patch: dict[str, Any], step: dict[str, Any]) -> None:
    if "agent_span_allowed" in patch:
        allowed = patch.get("agent_span_allowed")
        # An empty list is a question-only span; it then needs an answer schema (checked below).
        if (not isinstance(allowed, list) or len(set(allowed)) != len(allowed)
                or any(a not in AGENT_SPAN_KINDS for a in allowed)):
            raise ValueError("agent_span_allowed_invalid")
    if "agent_span_until" in patch:
        _validate_agent_span_until(patch.get("agent_span_until"))
    if "agent_span_budget" in patch:
        budget = patch.get("agent_span_budget")
        actions = budget.get("actions") if isinstance(budget, dict) else None
        seconds = budget.get("seconds") if isinstance(budget, dict) else None
        if (isinstance(actions, bool) or not isinstance(actions, int) or not 1 <= actions <= AGENT_SPAN_MAX_ACTIONS
                or isinstance(seconds, bool) or not isinstance(seconds, (int, float))
                or not 10 <= seconds <= AGENT_SPAN_MAX_SECONDS):
            raise ValueError("agent_span_budget_invalid")
    if "agent_span_on_budget" in patch and str(patch.get("agent_span_on_budget") or "").strip().lower() != "fail":
        raise ValueError("agent_span_on_budget_invalid")
    if "agent_span_answer_schema" in patch:
        schema = patch.get("agent_span_answer_schema")
        if schema is not None and not isinstance(schema, dict):
            raise ValueError("agent_span_answer_schema_must_be_object")
    if "agent_span_output_name" in patch:
        name = str(patch.get("agent_span_output_name") or "").strip()
        if name and not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]*", name):
            raise ValueError("agent_span_output_name_invalid")
    if "agent_span_attach" in patch:
        _validate_agent_span_attach(patch.get("agent_span_attach"))
    if "agent_span_on_failure" in patch:
        on_failure = str(patch.get("agent_span_on_failure") or "").strip().lower()
        if on_failure not in {"abort", "use_default", "continue"}:
            raise ValueError("agent_span_on_failure_invalid")
        if on_failure == "use_default" and "agent_span_default_value" not in patch \
                and "agent_span_default_value" not in step:
            raise ValueError("agent_span_use_default_requires_default_value")
    merged = {**step, **patch}
    if not merged.get("agent_span_allowed") and not merged.get("agent_span_answer_schema"):
        raise ValueError("agent_span_needs_actions_or_answer")


def _model_gated_run_if_input(run_if: Any, earlier_steps: list[dict[str, Any]] | None) -> bool:
    """True when ``run_if`` reads an answer a free-form agent span produced.

    A span with an answer binds it as ``<output_name>`` and one input per plain field,
    ``<output_name>_<field>``. A confirm-only span is exempt: it can only gate *whether* a step runs."""
    if not isinstance(run_if, dict) or not run_if.get("input"):
        return False
    wanted = str(run_if["input"])
    for earlier in earlier_steps or []:
        if action_name(earlier).lower() != "agent_span" or not earlier.get("agent_span_answer_schema") \
                or is_confirm_only_span(earlier):
            continue
        out = str(earlier.get("agent_span_output_name") or "").strip()
        if out and (wanted == out or wanted.startswith(out + "_")):
            return True
    return False


def _validate_extract_spec(raw: Any) -> None:
    if not isinstance(raw, dict):
        raise ValueError("extract_must_be_object")
    source = str(raw.get("source") or "text")
    if source not in EXTRACT_SOURCES:
        raise ValueError("extract_source_invalid")
    if source == "attribute" and not str(raw.get("attribute") or "").strip():
        raise ValueError("extract_attribute_required")
    if str(raw.get("shape") or "value") not in EXTRACT_SHAPES:
        raise ValueError("extract_shape_invalid")
    if raw.get("max_rows") is not None:
        rows = raw["max_rows"]
        if isinstance(rows, bool) or not isinstance(rows, int) or not 1 <= rows <= MAX_EXTRACT_ROWS:
            raise ValueError("extract_max_rows_invalid")
    pattern = str(raw.get("pattern") or "")
    if pattern:
        if len(pattern) > 200:
            raise ValueError("extract_pattern_too_long")
        try:
            re.compile(re.sub(r"\{\{[^{}]*\}\}", "x", pattern))
        except re.error as exc:
            raise ValueError("extract_pattern_invalid") from exc


def _validate_frame_patch(raw: Any) -> None:
    if raw is None:
        return
    if not isinstance(raw, dict):
        raise ValueError("frame_must_be_object")
    chain = raw.get("chain")
    if chain in (None, []):
        return
    if not isinstance(chain, list):
        raise ValueError("frame_chain_must_be_array")
    for index, item in enumerate(chain):
        if not isinstance(item, dict):
            raise ValueError(f"frame_chain_{index}_must_be_object")
        selector = str(item.get("selector") or "").strip()
        if not selector:
            raise ValueError(f"frame_chain_{index}_selector_required")
        lowered = selector.lower()
        if lowered.startswith(("/", "./", "//")) or "xpath" in lowered:
            raise ValueError(f"frame_chain_{index}_selector_must_not_be_xpath")
        fallbacks = item.get("fallback_selectors") or []
        if not isinstance(fallbacks, list):
            raise ValueError(f"frame_chain_{index}_fallback_selectors_must_be_array")
        for fb in fallbacks:
            fb_text = str(fb or "").strip()
            if fb_text.lower().startswith(("/", "./", "//")) or "xpath" in fb_text.lower():
                raise ValueError(f"frame_chain_{index}_fallback_selector_must_not_be_xpath")


def _coerce_scroll_delta(raw: Any) -> int:
    if raw is None:
        raise ValueError("scroll_amount_required")
    try:
        return int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError("scroll_amount_must_be_integer") from exc


def _coerce_branch_timeout_ms(raw: Any) -> None:
    if raw is None:
        return
    try:
        timeout = int(raw)
    except (TypeError, ValueError) as exc:
        raise ValueError("branch_timeout_ms_must_be_integer") from exc
    if timeout < 0 or timeout > 60000:
        raise ValueError("branch_timeout_ms_out_of_range")


def _validate_branch_patch(kind: str, raw: Any) -> None:
    """Validate a patch to step["branch"] (if_present/try_dismiss/wait_for_one_of — EXEC-1).

    Nested `if_present` body steps are NOT edited through this key — they're structural
    (insert/delete/reorder RPCs mirroring the top-level ones) plus per-nested-step patches
    addressed by `path` (see cmd_patch_step), so any `steps` content here is rejected to avoid
    a blind deep-merge clobbering edits made through that path-addressed flow. `wait_for_one_of`
    option bodies are read-only this pass (see StepEditorDTO.branch_summary's `options` — full
    per-option step editing is an explicit follow-up), so a `steps` key on any option is rejected
    too, keeping that boundary honest rather than silently accepting content nothing renders.
    """
    if raw is None:
        return
    if not isinstance(raw, dict):
        raise ValueError("branch_must_be_object")
    _coerce_branch_timeout_ms(raw.get("timeout_ms"))

    if kind == "if_present":
        if "steps" in raw:
            raise ValueError("branch_if_present_steps_not_patchable_here")
        return

    if kind == "try_dismiss":
        # Which popup it may close is a fingerprint code took from the popup itself; a made-up one closes nothing.
        if "popup" in raw and not re.fullmatch(r"[0-9a-f]{64}", str(raw["popup"])):
            raise ValueError("branch_popup_invalid")
        candidates = raw.get("candidates")
        if candidates is not None:
            if not isinstance(candidates, list):
                raise ValueError("branch_candidates_must_be_array")
            for i, c in enumerate(candidates):
                text = str(c or "").strip()
                if text and not selector_passes_filters(text):
                    raise ValueError(f"branch_candidate_{i}_failed_quality_gates")
        return

    if kind == "wait_for_one_of":
        options = raw.get("options")
        if options is not None:
            if not isinstance(options, list):
                raise ValueError("branch_options_must_be_array")
            for i, opt in enumerate(options):
                if not isinstance(opt, dict):
                    raise ValueError(f"branch_option_{i}_must_be_object")
                if "steps" in opt:
                    raise ValueError(f"branch_option_{i}_steps_not_patchable_here")
                selector = str(opt.get("selector") or "").strip()
                if not selector:
                    raise ValueError(f"branch_option_{i}_selector_required")
                if not selector_passes_filters(selector):
                    raise ValueError(f"branch_option_{i}_selector_failed_quality_gates")
        required = raw.get("required")
        if required is not None and not isinstance(required, bool):
            raise ValueError("branch_required_must_be_boolean")


def _validate_for_each_patch(raw: Any) -> None:
    """Validate a patch to step["for_each"] (EXEC-38). Nested body steps are NOT edited through
    this key — same reasoning as `_validate_branch_patch`'s if_present case — so a `steps`
    key here is rejected to avoid a blind deep-merge clobbering edits made through the
    path-addressed flow (`for_each.steps[j]`)."""
    if raw is None:
        return
    if not isinstance(raw, dict):
        raise ValueError("for_each_must_be_object")
    if "steps" in raw:
        raise ValueError("for_each_steps_not_patchable_here")
    rows = raw.get("rows")
    if rows is not None:
        if not isinstance(rows, dict):
            raise ValueError("for_each_rows_must_be_object")
        selector = str(rows.get("container_selector") or "").strip()
        if selector and not selector_passes_filters(selector):
            raise ValueError("for_each_rows_container_selector_failed_quality_gates")
    items = raw.get("items")
    if items is not None and not is_valid_placeholder_id(str(items).strip()):
        raise ValueError("for_each_items_must_be_valid_input_id")
    items_rows = raw.get("items_rows")
    if items_rows is not None and str(items_rows).strip() and not is_valid_placeholder_id(str(items_rows).strip()):
        raise ValueError("for_each_items_must_be_valid_input_id")
    columns = raw.get("columns")
    if columns is not None:
        if (not isinstance(columns, list) or not columns or len(columns) > 12
                or not all(isinstance(c, str) and is_valid_placeholder_id(c.strip()) for c in columns)
                or len({c.strip() for c in columns}) != len(columns)):
            raise ValueError("for_each_columns_must_be_unique_names")
    as_name = raw.get("as")
    if as_name is not None and not str(as_name).strip():
        raise ValueError("for_each_as_must_be_non_empty_string")
    if "max_iterations" in raw:
        try:
            max_iterations = int(raw.get("max_iterations"))
        except (TypeError, ValueError) as exc:
            raise ValueError("for_each_max_iterations_must_be_integer") from exc
        # A generous sanity ceiling, not the enforced cap — the runtime's own
        # CONXA_MAX_LOOP_ITERATIONS (default 100) is what actually bounds a run; this just
        # rejects an obviously-wrong value (0, negative, or absurdly large) at edit time.
        if max_iterations <= 0 or max_iterations > 1000:
            raise ValueError("for_each_max_iterations_out_of_range")
    on_row_error = raw.get("on_row_error")
    if on_row_error is not None and on_row_error not in ("stop", "continue"):
        raise ValueError("for_each_on_row_error_invalid")


def _validate_for_each_source(step: dict[str, Any], raw_patch: Any) -> None:
    """Exactly one row source — `rows.container_selector` (a DOM scan) or `items` (a named
    runtime input, comma-split at execution) — same rule `_saved_for_each_step` enforces at
    package time, checked here against the EFFECTIVE for_each (existing step merged with this
    patch) rather than the raw patch alone: a patch touching only `items` must still be
    rejected if the step's existing `rows.container_selector` would be left in place, and vice
    versa. Shallow merge is enough — `items`/`rows` are the only keys this check reads, and a
    patch that sets `rows` always means "replace the row spec", never "merge into it"."""
    if not isinstance(raw_patch, dict):
        return
    existing = step.get("for_each") if isinstance(step.get("for_each"), dict) else {}
    effective = {**existing, **raw_patch}
    eff_rows = effective.get("rows") if isinstance(effective.get("rows"), dict) else {}
    has_selector = bool(str(eff_rows.get("container_selector") or "").strip())
    has_items = bool(str(effective.get("items") or "").strip())
    has_table = bool(str(effective.get("items_rows") or "").strip())
    if sum((has_selector, has_items, has_table)) != 1:
        raise ValueError("for_each_requires_exactly_one_row_source")
    if has_table and not (isinstance(effective.get("columns"), list) and effective["columns"]):
        raise ValueError("for_each_table_needs_columns")


# `enum: [true]` is what makes "no" end the run: a span answer that doesn't satisfy the
# schema is re-asked a bounded number of times and then `on_failure: abort` applies, whereas a
# valid `{confirmed: false}` would simply be bound and the run would carry on.
CONFIRM_ONLY_SPAN_SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["confirmed"],
    "properties": {"confirmed": {"type": "boolean", "enum": [True]}},
}


def _is_destructive(step: dict[str, Any], policy: dict[str, Any]) -> bool:
    """The compiler's label, or the same classifier the gate already uses on a step being patched."""
    if step.get("consequence") == "irreversible":
        return True
    try:
        return bool(destructive_compiler_step(skill_step_for_destructive_check(step), policy))
    except Exception:  # noqa: BLE001 -- an unreadable step is not evidence it is safe, but not grounds to block an edit
        return False


def is_confirm_only_span(step: dict[str, Any]) -> bool:
    """A question-only agent span whose only acceptable answer is "yes" and whose "no" ends the run.

    A destructive step is refused directly after an agent span because a model's free answer or last
    action must never supply *what* a destructive step acts on. A confirm-only span (no allowed actions,
    schema exactly ``{confirmed: boolean (only true allowed)}``, ``on_failure == "abort"``) can only gate
    *whether* the next step runs, never what it acts on, so Clarify's "a person confirms before sending"
    is allowed to sit directly before the step it guards (BUILD-39). TRD §11.7."""
    if step.get("agent_span_allowed"):
        return False
    schema = step.get("agent_span_answer_schema")
    if not isinstance(schema, dict):
        return False
    props = schema.get("properties")
    if not isinstance(props, dict) or set(props) != {"confirmed"}:
        return False
    confirmed = props.get("confirmed")
    if (
        not isinstance(confirmed, dict)
        or confirmed.get("type") != "boolean"
        or confirmed.get("enum") != [True]
        or set(confirmed) - {"type", "enum", "description"}
    ):
        return False
    if set(schema.get("required") or []) != {"confirmed"}:
        return False
    return str(step.get("agent_span_on_failure") or "abort").strip().lower() == "abort"


def span_before_irreversible(steps: list[dict[str, Any]], policy: dict[str, Any]) -> int | None:
    """Index of the first free agent span sitting directly before a step that can't be undone, or None.

    The one rule every way two steps can end up side by side goes through (insert, move, delete, splice,
    chat, build): a model's last action or free answer must never be what an irreversible step builds on.
    Only a confirm-only span may sit there. TRD §11.7."""
    for i in range(len(steps) - 1):
        span = steps[i] if isinstance(steps[i], dict) else {}
        if action_name(span).lower() == "agent_span" and not is_confirm_only_span(span) \
                and isinstance(steps[i + 1], dict) and _is_destructive(steps[i + 1], policy):
            return i
    return None


def check_step_order(steps: list[dict[str, Any]], policy: dict[str, Any]) -> None:
    """Raise the shared refusal when a structural change leaves a free span right before an irreversible step."""
    if span_before_irreversible(steps, policy) is not None:
        raise ValueError("agent_span_cannot_directly_precede_a_destructive_step")


_OUTCOME_ASSERTION_TYPES = frozenset({"text_present", "url_changed", "url_pattern", "state_changed"})


def _has_required_outcome(step: dict[str, Any]) -> bool:
    """Whether the step already carries proof of its result: a required text / address / page-change check, or a
    proof-of-done effect with checks."""
    validation = step.get("validation") if isinstance(step.get("validation"), dict) else {}
    for a in validation.get("assertions") or []:
        if isinstance(a, dict) and a.get("required") and a.get("type") in _OUTCOME_ASSERTION_TYPES:
            return True
    effect = validation.get("effect") if isinstance(validation.get("effect"), dict) else {}
    return bool(effect.get("checks"))


def validate_editor_patch(
    step: dict[str, Any],
    patch: dict[str, Any],
    policy: dict[str, Any],
    *,
    in_branch_body: bool = False,
    previous_step: dict[str, Any] | None = None,
    next_step: dict[str, Any] | None = None,
    earlier_steps: list[dict[str, Any]] | None = None,
) -> None:
    """Raise ValueError with a human-readable message if the patch is not allowed.

    `in_branch_body=True` marks a patch to a nested step inside another step's branch body
    (if_present's `branch.steps[j]`, addressed via cmd_patch_step's `path` parameter). Branch
    bodies run best-effort and never enter the Tier 1-4 recovery cascade (CLAUDE.md Key
    Invariants), so a nested step's `recovery`/`validation` blocks are meaningless there and any
    attempt to patch them is rejected rather than silently accepted.

    A for_each loop body step (`for_each.steps[j]`) is deliberately NOT covered by this flag —
    the opposite case from branch: EXEC-38 runs a loop body through `executeOneStep`, the exact
    same tab-resolution/GATE/VERIFY/recovery-cascade path every top-level step gets (see
    runtime/app/run.js), so `recovery`/`validation` are meaningful there and must stay patchable —
    Human Edit's Validation panel is exactly this. Callers patching a for_each nested
    step pass `in_branch_body=False` (the default), same as an ordinary top-level step.

    `previous_step`, when given, is the step immediately before this one in the same step list
    (top-level only — the destructive-after-agent_span lint below only makes sense there;
    branch bodies never enter recovery and don't carry agent spans either). Omitted by callers that
    can't cheaply resolve it (e.g. a first step has none); the lint below simply doesn't fire.

    `earlier_steps`, when given, is every top-level step before this one. It lets the gate refuse a
    `run_if` on a destructive step that reads a free-form agent-span answer (a model may gate whether a
    step runs only when its answer is a plain yes/no confirmation, never choose which irreversible
    action runs). Omitted by callers that can't resolve it; the lint then doesn't fire.
    """
    if in_branch_body and ("recovery" in patch or "validation" in patch):
        raise ValueError("branch_body_step_cannot_patch_recovery_or_validation")

    if "value" in patch and isinstance(patch.get("value"), str):
        _validate_value_placeholders(patch["value"])

    if "frame" in patch:
        _validate_frame_patch(patch.get("frame"))

    if "run_if" in patch:
        _validate_run_if(patch.get("run_if"))

    if earlier_steps:
        effective_run_if = patch["run_if"] if "run_if" in patch else step.get("run_if")
        if _model_gated_run_if_input(effective_run_if, earlier_steps) and _is_destructive({**step, **patch}, policy):
            raise ValueError("destructive_step_cannot_be_gated_by_span_answer")

    if "on_missing" in patch:
        if patch.get("on_missing") not in (None, "", "fail", "skip", "ask"):
            raise ValueError("on_missing_invalid")
        bound = (_merge_step_shell(step, patch).get("entity_binding") or {})
        if patch.get("on_missing") in ("skip", "ask") and not (isinstance(bound, dict) and bound.get("container_selector")):
            raise ValueError("on_missing_needs_a_bound_record")

    if "may_be_missing" in patch:
        if not isinstance(patch["may_be_missing"], bool):
            raise ValueError("may_be_missing_must_be_boolean")
        if patch["may_be_missing"] and _is_destructive({**step, **patch}, policy):
            raise ValueError("may_be_missing_not_for_irreversible")

    merged = _merge_step_shell(step, patch)
    # "Can be undone" is judged by the answer being written, not by the one it replaces: a step the person had marked
    # "cannot be undone" kept the old answer here, was held to every irreversible-step rule, and chat could not switch
    # it back (EZ-71). The other direction is left to those rules' own later checks (Approve still blocks it).
    if patch.get("consequence") in ("reversible", "read_only"):
        record_effect_answer(merged, False)

    if "intent" in patch:
        raw = str(patch.get("intent") or "").strip()
        if not raw:
            raise ValueError("intent_empty")
        if not sanitize_intent_token(raw, ""):
            raise ValueError("invalid_intent_slug")

    if "semantic_description" in patch:
        raw = str(patch.get("semantic_description") or "").strip()
        if not raw:
            raise ValueError("semantic_description_empty")

    act = action_name(merged).lower()
    spec = action_spec(act)
    if not is_supported_action(act):
        raise ValueError("unsupported_action_kind")
    if spec.marker:
        invalid_keys = sorted(set(patch))
        if invalid_keys:
            raise ValueError("recording_marker_steps_are_read_only")
        return
    if act == "navigate":
        invalid_keys = sorted(set(patch) - NAVIGATE_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("navigate_step_allows_only_url_intent_validation_recovery")
        action_patch = patch.get("action")
        url = ""
        if isinstance(action_patch, dict):
            url = str(action_patch.get("url") or "").strip()
        url = url or str(patch.get("url") or merged.get("url") or "").strip()
        if not url.startswith(("http://", "https://")):
            raise ValueError("navigate_url_must_be_http_url")
        return
    if act == "scroll":
        invalid_keys = sorted(set(patch) - SCROLL_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("scroll_step_allows_only_intent_and_action")
        action_patch = patch.get("action")
        if not isinstance(action_patch, dict):
            raise ValueError("scroll_action_patch_required")
        if str(action_patch.get("action") or "scroll").strip().lower() != "scroll":
            raise ValueError("scroll_action_kind_invalid")
        selector = str(action_patch.get("selector") or "").strip()
        if selector:
            if not selector_passes_filters(selector):
                raise ValueError("scroll_selector_failed_quality_gates")
        else:
            delta = _coerce_scroll_delta(action_patch.get("delta"))
            if abs(delta) > 20000:
                raise ValueError("scroll_amount_out_of_range")
        return
    if act in {"wait", "screenshot"}:
        invalid_keys = sorted(set(patch) - WAIT_SCREENSHOT_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError(f"{act}_step_allows_only_action_intent_validation_recovery")
    if act in {"check", "assert"}:
        invalid_keys = sorted(set(patch) - CHECK_ASSERT_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("check_step_allows_only_check_fields")
    if act == "extract":
        # "Always the first result?" answered yes (clarify.py pick_match) turns on the place binding code already wrote:
        # only its `confirmed` flag, never where it points (BUILD-117 (2)). Chat may send the same flag and nothing more:
        # editable_fields("extract") lists only entity_binding.confirmed.
        eb = patch.get("entity_binding")
        confirm_only = isinstance(eb, dict) and set(eb) == {"confirmed"} and isinstance(step.get("entity_binding"), dict)
        invalid_keys = sorted(set(patch) - EXTRACT_ALLOWED_KEYS - ({"entity_binding"} if confirm_only else set()))
        if invalid_keys:
            raise ValueError("extract_step_allows_only_target_output_name_and_extract_fields")
        if "value" in patch:
            name = str(patch.get("value") or "").strip()
            if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]*", name):
                raise ValueError("extract_output_name_invalid")
        if "extract" in patch:
            _validate_extract_spec(patch.get("extract"))
    if act == "handover":
        # EXEC-21 (hand-over shape): the human sibling of the agent span below — same "no recovery
        # block, config lives in top-level fields" shape, but the message shown to the person
        # rides the generic `value` field (VALUE_LABELS covers this in action_registry.py)
        # rather than a dedicated `handover_message` field, since that's the one thing every
        # action-kind editor already renders a labeled text box for.
        if "recovery" in patch:
            raise ValueError("handover_step_cannot_patch_recovery")
        invalid_keys = sorted(set(patch) - HANDOVER_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("handover_step_allows_only_handover_fields")
        message = str(merged.get("value") or "").strip()
        if not message:
            raise ValueError("handover_message_empty")
        if "handover_on_failure" in patch:
            on_failure = str(patch.get("handover_on_failure") or "").strip().lower()
            # No use_default: a hand-over produces no answer value, so there's nothing to fall
            # back to — only abort (default) or continue past it are meaningful.
            if on_failure not in {"abort", "continue"}:
                raise ValueError("handover_on_failure_invalid")
        if "handover_resume_when" in patch:
            resume_when = patch.get("handover_resume_when")
            if resume_when is not None and not isinstance(resume_when, dict):
                raise ValueError("handover_resume_when_must_be_object")
        if "handover_resume_when_timeout_ms" in patch:
            timeout_ms = patch.get("handover_resume_when_timeout_ms")
            if timeout_ms is not None and (not isinstance(timeout_ms, (int, float)) or timeout_ms <= 0):
                raise ValueError("handover_resume_when_timeout_ms_invalid")
    if act == "agent_span":
        # Engine v2 C4: the caller's agent works toward a goal one action at a time (or answers one question).
        # It is outside the recovery cascade (no `recovery`) and an input can never skip it (no `run_if`). It
        # may not sit directly in front of a destructive step: an agent's last action or free answer must not be
        # what an irreversible step then builds on. Put a person's confirmation (a confirm-only span) between them.
        # Editing a confirm-only span into a free one in front of a destructive step would quietly turn a person's
        # go/no-go into a model's answer, so that is refused too.
        after_edit = {**step, **{k: v for k, v in patch.items() if k.startswith("agent_span_")}}
        if (next_step is not None and is_confirm_only_span(step) and not is_confirm_only_span(after_edit)
                and _is_destructive(next_step, policy)):
            raise ValueError("confirmation_guards_a_destructive_step")
        if "recovery" in patch:
            raise ValueError("agent_span_step_cannot_patch_recovery")
        invalid_keys = sorted(set(patch) - AGENT_SPAN_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("agent_span_step_allows_only_agent_span_fields")
        if "value" in patch and not str(patch.get("value") or "").strip():
            raise ValueError("agent_span_goal_empty")
        _validate_agent_span_fields(patch, step)
        if next_step is not None and not is_confirm_only_span(after_edit) and _is_destructive(next_step, policy):
            raise ValueError("agent_span_cannot_directly_precede_a_destructive_step")
    if act == "call_workflow":
        # Runs another workflow's steps, so nothing here to re-locate. The called workflow's id rides
        # the generic `value`; what is handed over and brought back are two name maps. Whether that
        # workflow exists, takes these inputs and produces these results is checked at build, where
        # every workflow is known (call_workflow_pin.py).
        if "recovery" in patch:
            raise ValueError("call_workflow_step_cannot_patch_recovery")
        invalid_keys = sorted(set(patch) - CALL_WORKFLOW_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("call_workflow_step_allows_only_call_fields")
        if "value" in patch and not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_-]*", str(patch.get("value") or "").strip()):
            raise ValueError("call_workflow_value_invalid")
        if "call_workflow_inputs" in patch:
            given = patch.get("call_workflow_inputs")
            if given is not None and (not isinstance(given, dict) or len(given) > 20
                                      or any(not _IDENT.fullmatch(str(k)) or not isinstance(v, str) for k, v in given.items())):
                raise ValueError("call_workflow_inputs_invalid")
        if "call_workflow_outputs" in patch:
            asked = patch.get("call_workflow_outputs")
            if asked is not None and (not isinstance(asked, dict) or len(asked) > 20
                                      or any(not _IDENT.fullmatch(str(k)) or not isinstance(v, str) or not _IDENT.fullmatch(v) for k, v in asked.items())):
                raise ValueError("call_workflow_outputs_invalid")
    if act in {"clipboard_write", "clipboard_read"}:
        # Nothing to re-locate, so no recovery block; config is the generic `value` only.
        if "recovery" in patch:
            raise ValueError(f"{act}_step_cannot_patch_recovery")
        invalid_keys = sorted(set(patch) - CLIPBOARD_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError(f"{act}_step_allows_only_value_and_description")
        text = str((patch["value"] if "value" in patch else merged.get("value")) or "").strip()
        if not text:
            raise ValueError(f"{act}_value_empty")
        if act == "clipboard_read" and not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]*", text):
            raise ValueError("clipboard_read_name_invalid")
    if act == "wait_until":
        # Waits for something that happens on its own, so there is nothing to re-locate and no
        # recovery block. WHAT to wait for rides the generic `value` (selector / text / address
        # fragment / load state); the rest are top-level `wait_until_*` fields.
        if "recovery" in patch:
            raise ValueError("wait_until_step_cannot_patch_recovery")
        invalid_keys = sorted(set(patch) - WAIT_UNTIL_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("wait_until_step_allows_only_wait_until_fields")
        kind = str(patch.get("wait_until_kind", step.get("wait_until_kind")) or "load_state").strip().lower()
        if kind not in WAIT_UNTIL_KINDS:
            raise ValueError("wait_until_kind_invalid")
        what = str((patch["value"] if "value" in patch else merged.get("value")) or "").strip()
        if not what:
            raise ValueError("wait_until_value_empty")
        if kind == "load_state" and what not in WAIT_UNTIL_LOAD_STATES:
            raise ValueError("wait_until_load_state_invalid")
        if "wait_until_timeout_ms" in patch:
            timeout_ms = patch.get("wait_until_timeout_ms")
            if isinstance(timeout_ms, bool) or not isinstance(timeout_ms, (int, float)) or not 1000 <= timeout_ms <= WAIT_UNTIL_MAX_MS:
                raise ValueError("wait_until_timeout_ms_invalid")
        if "wait_until_on_timeout" in patch:
            if str(patch.get("wait_until_on_timeout") or "").strip().lower() not in {"fail", "continue"}:
                raise ValueError("wait_until_on_timeout_invalid")
    if act in {"if_present", "try_dismiss", "wait_for_one_of"}:
        invalid_keys = sorted(set(patch) - BRANCH_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("branch_step_allows_only_target_branch_intent_validation_recovery_frame")
        if "branch" in patch:
            _validate_branch_patch(act, patch.get("branch"))
    if act == "outcome_fork":
        invalid_keys = sorted(set(patch) - FORK_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("outcome_fork_step_allows_only_intent_and_description")
    if act == "for_each":
        invalid_keys = sorted(set(patch) - FOR_EACH_ALLOWED_KEYS)
        if invalid_keys:
            raise ValueError("for_each_step_allows_only_intent_for_each_frame")
        if "for_each" in patch:
            _validate_for_each_patch(patch.get("for_each"))
            _validate_for_each_source(step, patch.get("for_each"))
    if act != "scroll":
        eff = get_effective_intent_from_skill_step(merged) or str(merged.get("intent") or "").strip()
        if not eff.strip():
            # A step that never had a purpose stays editable for what it was not about (a done-when answer, a
            # wait). Only blanking a purpose, or editing the purpose to nothing, is refused.
            had = get_effective_intent_from_skill_step(step) or str(step.get("intent") or "").strip()
            if "intent" in patch or had:
                raise ValueError("intent_required_for_non_scroll_step")

    tgt = merged.get("target") if isinstance(merged.get("target"), dict) else {}
    # Only a selector this patch writes is judged. One the step already had is left alone, or an unrelated edit (a
    # typed "how can we tell it worked", a rename) on a step recorded with a page-made id would be refused (EZ-37).
    old_tgt = step.get("target") if isinstance(step.get("target"), dict) else {}
    had = {str(old_tgt.get("primary_selector") or "").strip(), *(str(f).strip() for f in old_tgt.get("fallback_selectors") or [])}
    primary = str(tgt.get("primary_selector") or "").strip()
    if primary and primary not in had and not selector_passes_filters(primary):
        raise ValueError("primary_selector_failed_quality_gates")
    for fb in tgt.get("fallback_selectors") or []:
        s = str(fb).strip()
        if s and s not in had and not selector_passes_filters(s):
            raise ValueError("fallback_selector_failed_quality_gates")

    view = skill_step_for_destructive_check(merged)
    if destructive_compiler_step(view, policy):
        wf = (merged.get("validation") or {}).get("wait_for") or {}
        wf_d = dict(wf) if isinstance(wf, dict) else {}
        # A step that cannot be undone needs some proof its result landed: a non-trivial wait, or a required outcome
        # check. Refusing a patch that ADDS that check (WF-9 F-8) left the person no way to give the step one.
        if not destructive_wait_for_is_non_none(wf_d) and not _has_required_outcome(merged):
            raise ValueError("destructive_step_requires_non_none_wait_for")
        anchors = (merged.get("signals") or {}).get("anchors") or []
        if not anchors:
            raise ValueError("destructive_step_requires_signals_anchors")
        # EXEC-13 / PROD-3 guardrail: a destructive step reading its target straight off an
        # agent span's answer (or built on its last action) has no entity binding to prove it's acting
        # on the right record. PROD-3's entity binding is now real (see below), but a span answer still isn't a
        # declared run input or a recorded literal a binding can be built from — route through a
        # conditional (EXEC-1) instead: let a confirm-only span gate WHETHER the destructive step runs,
        # not WHAT it acts on.
        if previous_step is not None and action_name(previous_step).lower() == "agent_span" \
                and not is_confirm_only_span(previous_step):
            raise ValueError("destructive_step_cannot_directly_follow_agent_span")

        # PROD-3: when the compiler detected this step's target sits inside a repeating
        # container (a table row, a list item — see conxa_compile.compiler.entity_binding), a
        # machine guess is never enough authorization to delete/pay/submit against it. The
        # vendor must explicitly confirm the binding in the editor before this step can be
        # saved. A step with no detected container has nothing to confirm — there is no wrong
        # row to guard against, so it is unaffected.
        eb_raw = merged.get("entity_binding")
        eb = eb_raw if isinstance(eb_raw, dict) else {}
        # A patch that only adds the outcome check is let through before the row is confirmed (the row answer needs
        # the outcome check and the outcome answer needs the row, so each would refuse the other). Publish still
        # refuses an unconfirmed row (handlers/workflows.py::_require_confirmed_entity_bindings).
        if eb.get("container_selector") and not eb.get("confirmed") and set(patch) != {"validation"}:
            raise ValueError("irreversible_step_requires_confirmed_entity_binding")

    # Proof of Done: a hand edit to a step's completion checklist must still be a valid checklist, and a step that
    # cannot be undone must not lose the check that proves its work finished. Chat never reaches this: the copilot's
    # editable fields offer validation.assertions only, so a check is only ever agreed to (confirm_effect), never written.
    validation_patch = patch.get("validation")
    if isinstance(validation_patch, dict) and "effect" in validation_patch:
        from conxa_compile.compiler.effects import has_real_proof
        from conxa_core.models.skill_spec import Effect

        new_effect = (merged.get("validation") or {}).get("effect")
        if new_effect is not None:
            try:
                Effect.model_validate(new_effect)
            except Exception as exc:  # noqa: BLE001 -- any shape problem is the same refusal
                raise ValueError("effect_is_not_a_valid_checklist") from exc
        old_effect = (step.get("validation") or {}).get("effect")
        if destructive_compiler_step(view, policy) and has_real_proof(old_effect) and not has_real_proof(new_effect):
            raise ValueError("irreversible_step_requires_completion_check")

    # Any consequential action must retain at least one enforced (required=True) post-condition
    # assertion after the edit — mirrors the destructive wait_for invariant above. Prevents a
    # human edit (e.g. clearing validation.assertions) from silently dropping the check that
    # confirms the action actually produced its intended result.
    #
    # Only enforced when there is something to protect: either the patch explicitly touches
    # `validation` (the Human Editor's Validation phase), or the step already carried a required
    # assertion before this edit. This keeps packs compiled before enforced post-conditions
    # existed editable via unrelated patches (intent rename) without forcing a
    # recompile — see the plan's backward-compatibility decision.
    consequential_input = act in {"fill", "type", "select", "select_option"} and bool(merged.get("value"))
    consequential_click = (
        act == "click"
        and not is_editable_field_click(view)
        and (commit_intent_hit(view, policy) or destructive_compiler_step(view, policy))
    )
    if consequential_input or consequential_click:
        def _has_required(step_dict: dict[str, Any]) -> bool:
            assertions = (step_dict.get("validation") or {}).get("assertions") or []
            return any(isinstance(a, dict) and a.get("required", True) is not False for a in assertions)

        if ("validation" in patch or _has_required(step)) and not _has_required(merged):
            raise ValueError("consequential_step_requires_required_assertion")
