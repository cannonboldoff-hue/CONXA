"""Intent- and failure-class-aware recovery defaults (policy-driven, not fixed lists only)."""

from __future__ import annotations

from typing import Any

from conxa_compile.compiler.decision_layer import intent_recovery_extra_strategies
from conxa_compile.compiler.wait_for_shape import leaf_wait_for_conditions


def recovery_strategies_for_intent(intent: str, policy: dict[str, Any]) -> list[str]:
    rd = policy.get("recovery_defaults") if isinstance(policy.get("recovery_defaults"), dict) else {}
    base = list(rd.get("strategies") or [])
    if not isinstance(base, list):
        base = ["semantic match", "position match", "visual match"]
    intent_l = (intent or "").lower()
    out = list(base)
    glue = rd.get("intent_strategy_glue")
    if isinstance(glue, list):
        for rule in glue:
            if not isinstance(rule, dict):
                continue
            add = str(rule.get("add") or "").strip()
            subs = rule.get("substrings")
            if not add or not isinstance(subs, list):
                continue
            if any(str(s).lower() in intent_l for s in subs if s):
                if add not in out:
                    out.append(add)
    else:
        if "scroll" in intent_l and "scroll_anchor" not in out:
            out.append("scroll_anchor")
        if any(k in intent_l for k in ("select", "dropdown", "combobox", "listbox")) and "role_match" not in out:
            out.append("role_match")
    for extra in intent_recovery_extra_strategies(intent, policy):
        if extra not in out:
            out.append(extra)
    return out


def merge_recovery_strategies_for_wait_shape(
    recovery: dict[str, Any],
    wait_for: dict[str, Any],
    policy: dict[str, Any],
) -> dict[str, Any]:
    """Append policy-driven strategies based on compiled wait_for type (deterministic)."""
    val = policy.get("validation") if isinstance(policy.get("validation"), dict) else {}
    hints = val.get("wait_for_recovery_strategy_hints")
    if not isinstance(hints, dict):
        return recovery
    strategies = list(recovery.get("strategies") or [])
    wf = dict(wait_for) if isinstance(wait_for, dict) else {}
    for leaf in leaf_wait_for_conditions(wf):
        wt = str(leaf.get("type") or "none")
        extra = hints.get(wt)
        if not isinstance(extra, list):
            continue
        for s in extra:
            ss = str(s).strip()
            if ss and ss not in strategies:
                strategies.append(ss)
    return {**recovery, "strategies": strategies}


def default_recovery_block(intent: str, anchors: list[dict[str, Any]], policy: dict[str, Any]) -> dict[str, Any]:
    rd = policy.get("recovery_defaults") if isinstance(policy.get("recovery_defaults"), dict) else {}
    fin = str(intent or "").strip()
    return {
        "intent": fin,
        "final_intent": fin,
        "anchors": anchors,
        "strategies": recovery_strategies_for_intent(fin, policy),
        "confidence_threshold": float(rd.get("confidence_threshold", 0.85)),
        "max_attempts": int(rd.get("max_attempts", 2)),
        "require_diverse_attempts": bool(rd.get("require_diverse_attempts", True)),
    }
