"""Turn what an AI did to repair a failed step into ordinary workflow steps.

The AI's actions (runtime ``agent_span.js`` ``state.actions``) say what it did and what each element was (tag, role, type,
visible name, test id), never a selector. Here code builds the steps: the element is described the way the recorder
describes one (``IdentityBundle`` + ``selector_grammar``), so the repaired workflow runs and heals like a recorded one and the
model never writes a selector. A value typed that equals what an input held for this run becomes that input, so the
fix does not freeze one run's data into the workflow.
"""

from __future__ import annotations

from typing import Any

from conxa_compile.compiler.selector_grammar import to_playwright_grammar
from conxa_core.models.skill_spec import ElementFingerprint, IdentityBundle, IdentitySignal

_TYPES = {"click": "click", "fill": "fill", "select": "select", "send_keys": "press_key"}
_ROLE_FOR = {"link": "link", "button": "button", "select": "combobox", "textbox": "textbox", "checkbox": "checkbox",
             "radio": "radio", "tab": "tab", "menuitem": "menuitem", "option": "option"}


class AiFixError(ValueError):
    pass


def _bundle(target: dict[str, Any]) -> tuple[IdentityBundle, str, list[str]]:
    name = str(target.get("name") or "").strip()
    role = _ROLE_FOR.get(str(target.get("role") or ""), "")
    testid = str(target.get("testid") or "").strip()
    signals: list[IdentitySignal] = []
    if testid:
        signals.append(IdentitySignal(engine="testid", selector=to_playwright_grammar("testid", testid), durability=0.95,
                                      orthogonality_class="test-contract", source="compiler"))
    if role and name:
        signals.append(IdentitySignal(engine="role", selector=to_playwright_grammar("role", role, name), durability=0.8,
                                      orthogonality_class="semantic-aria", source="compiler"))
    if name:
        signals.append(IdentitySignal(engine="text", selector=to_playwright_grammar("text", name), durability=0.6,
                                      orthogonality_class="visible-text", source="compiler"))
    if not signals:
        raise AiFixError("an element with no name or test id cannot be described safely")
    bundle = IdentityBundle(signals=signals, fingerprint=ElementFingerprint(
        role=role, tag=str(target.get("tag") or ""), inner_text=name[:120], name=name, input_type=str(target.get("type") or "")))
    return bundle, signals[0].selector, [s.selector for s in signals[1:]]


def steps_from_actions(actions: list[dict[str, Any]], run_inputs: dict[str, Any] | None = None, *, intent_prefix: str = "",
                       replaces_irreversible: bool = False) -> list[dict[str, Any]]:
    """Plain steps for the actions that changed the page. ``run_inputs`` maps an input name to the value it held in this run.
    ``replaces_irreversible``: a replaced step cannot be undone, so every click in its place is treated the same."""
    held = {str(v): k for k, v in (run_inputs or {}).items() if str(v).strip()}
    steps: list[dict[str, Any]] = []
    for action in actions or []:
        kind = _TYPES.get(str(action.get("kind")))
        if not kind:
            continue
        step: dict[str, Any] = {"type": kind, "tab": "tab_0", "origin": "ai_fix"}
        if replaces_irreversible and kind == "click":
            step["destructive"] = True
        target = action.get("target")
        if kind == "press_key":
            step["value"] = str(action.get("value") or "")
        else:
            if not isinstance(target, dict):
                raise AiFixError("an action on an element has no description of it")
            bundle, primary, fallbacks = _bundle(target)
            step["target"] = {"primary_selector": primary, "fallback_selectors": fallbacks}
            step["identity_bundle"] = bundle.model_dump()
            label = str(target.get("name") or target.get("role") or "element")
            step["intent"] = f"{intent_prefix}{kind} {label}"[:120]
            if kind in ("fill", "select"):
                value = str(action.get("value") or "")
                bound = held.get(value)
                step["value"] = "{{%s}}" % bound if bound else value
                if bound:
                    step["input_binding"] = bound
        steps.append(step)
    if not steps:
        raise AiFixError("the AI did nothing that changed the page")
    return steps
