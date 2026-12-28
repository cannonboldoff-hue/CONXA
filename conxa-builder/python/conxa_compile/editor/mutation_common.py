"""What every structural edit shares: stale compile report, index remapping and the blank hand-added step."""

from __future__ import annotations

from typing import Any

from conxa_compile.compiler.action_policy import no_recovery_block
from conxa_compile.editor.action_registry import action_spec, default_action_value, is_supported_action
from conxa_compile.policy.bundle import get_policy_bundle


def _invalidate_compile_report(doc: dict[str, Any]) -> None:
    """Mark `compile_report` stale in place after a mutation changes the top-level step list's
    length, order, or per-step action/intent.

    compile_report (compiler/build_report.py::_build_compile_report) is built once at compile time and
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


def _refuse_span_before_irreversible(steps: list[Any]) -> None:
    """The shared order rule (patch_gate.check_step_order) for every structural change below."""
    from conxa_compile.editor.patch_gate import check_step_order  # noqa: PLC0415 -- patch_gate imports this module's neighbours

    check_step_order(steps, get_policy_bundle().data)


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
