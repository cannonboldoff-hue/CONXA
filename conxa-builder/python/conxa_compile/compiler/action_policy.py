"""Shared action-gated recovery and retry policy."""

from __future__ import annotations

from typing import Any


RECOVERY_ACTION_TYPES = frozenset({
    "click", "dblclick", "right_click", "hover",
    "type", "fill", "set_checkbox", "set_radio", "select", "select_option", "date_pick",
    "drag_drop", "keyboard_shortcut",
    "upload", "focus", "extract",
})


def normalize_action_kind(action: Any) -> str:
    if isinstance(action, dict):
        raw = action.get("action")
    else:
        raw = action
    kind = str(raw or "").strip().lower().replace("-", "_")
    if kind in {"goto", "go_to", "open"}:
        return "navigate"
    return kind


def recovery_enabled_for_action(action: Any) -> bool:
    return normalize_action_kind(action) in RECOVERY_ACTION_TYPES


def no_recovery_block(intent: str = "") -> dict[str, Any]:
    fin = str(intent or "").strip()
    return {
        "intent": fin,
        "final_intent": fin,
        "anchors": [],
        "strategies": [],
        "confidence_threshold": 0.85,
        "max_attempts": 0,
        "require_diverse_attempts": False,
    }
