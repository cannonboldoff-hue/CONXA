"""The compile log and a step's action name, used by every part of the build."""

from __future__ import annotations

from typing import Any

from conxa_core.models.skill_spec import SkillStep
from conxa_core.progress import append_current_job_event


def _compile_log(event: str, message: str, data: dict[str, Any] | None = None) -> None:
    append_current_job_event(event, message, data or {})


_TYPED_ACTIONS = frozenset({"type", "fill"})
_KEYED_PRESSES = frozenset({"keyboard_shortcut", "drag_drop"})   # judged since BUILD-111 (6)


def _step_action_name(step: SkillStep) -> str | None:
    action = step.action
    return action.get("action") if isinstance(action, dict) else action
