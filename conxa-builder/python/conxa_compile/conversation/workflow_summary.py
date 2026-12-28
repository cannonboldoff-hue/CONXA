"""The plain summary of what was built: step effects and checks."""

from __future__ import annotations

from typing import Any

from conxa_compile.conversation.completion_checks import _ASSERTION_TYPES
from conxa_compile.conversation.step_naming import _action_name, _steps, step_name
from conxa_core.config import settings
from conxa_core.models.prose_binding import say_text


# Steps that are something an earlier action CAUSED, not something the person did: the file that
# download produced, the tab or browser dialog it raised.
_EFFECT_ACTIONS = frozenset({"download_observed", "tab_open", "dialog_appeared", "dialog_accept", "dialog_dismiss"})


def effect_parents(steps: list[dict[str, Any]]) -> list[int | None]:
    """For each step, the index of the action that caused it, or None. Display only: the steps stay
    separate everywhere they run and are edited; a screen may indent an effect under its cause.
    An effect belongs to the nearest earlier step that is not itself an effect, and only when it
    follows that step directly (or through other effects of it). With navigation folding off,
    nothing is nested: every step shows flat."""
    if not settings.compile_pass("fold_navigations"):
        return [None] * len(steps)
    out: list[int | None] = []
    cause: int | None = None
    for i, s in enumerate(steps):
        user_opened_tab = _action_name(s) == "tab_open" and (s.get("tab") or {}).get("opened_by") == "user"
        if _action_name(s) in _EFFECT_ACTIONS and cause is not None and not user_opened_tab:
            out.append(cause)
        else:
            out.append(None)
            cause = i
    return out


def _assertion_words(step: dict[str, Any]) -> list[str]:
    """A step's required checks in everyday words (selector-type checks are left out)."""
    out: list[str] = []
    for a in (step.get("validation") or {}).get("assertions") or []:
        if isinstance(a, dict) and a.get("required") and a.get("type") in _ASSERTION_TYPES:
            if a.get("type") == "text_present":
                out.append(f"{say_text(a.get('target') or a.get('text') or a.get('value'))} appears")
            elif a.get("type") == "url_changed":
                out.append("the page address changes")
            elif a.get("type") == "state_changed":
                out.append("the file is uploaded" if _action_name(step) in ("upload", "upload_intent") else "the page changes")
    return out


def step_checks(step: dict[str, Any]) -> list[str]:
    """What the step is checked against, in plain words, for the summary card's sub-steps: the
    proof-of-done checks (not vetoes, not ones a test run showed dead) plus required assertions."""
    out: list[str] = []
    effect = (step.get("validation") or {}).get("effect") or {}
    for c in effect.get("checks") or []:
        if c.get("role") == "veto" or (c.get("calibrated") is False and c.get("calibration_basis")):
            continue
        if c.get("plain") and c["plain"] != "the file was chosen":
            out.append(str(c["plain"]))
    out += _assertion_words(step)
    for inner in (step.get("for_each") or {}).get("steps") or []:   # a loop's checks are on its inner steps
        out += _assertion_words(inner)
    return list(dict.fromkeys(out))[:3]


def build_summary(doc: dict[str, Any], *, recorded_actions: int, added_steps: int, name: str, uncertain: int) -> dict[str, Any]:
    """The workflow summary card's data. The counts add up across screens: actions recorded →
    steps compiled → steps now (after answers added some)."""
    steps = _steps(doc)
    names = [step_name(s) for s in steps]
    # The workflow is done when its LAST action did what it should; a check on an earlier step
    # (every page load checks its address changed) says nothing about the goal.
    last = next((s for s in reversed(steps) if _action_name(s) not in _EFFECT_ACTIONS), None)
    required_checks = _assertion_words(last or {})
    inputs = [i for i in doc.get("inputs") or [] if isinstance(i, dict)]
    return {
        "name": name,
        "version": int((doc.get("meta") or {}).get("version") or 1),
        "recorded_actions": recorded_actions,
        "steps": len(steps),
        "added_steps": added_steps,
        "inputs": len(inputs),
        "uncertain": uncertain,
        "step_names": names,
        "step_kinds": [_action_name(s) for s in steps],   # display only: lets the card fold a run of scrolls into one line
        "step_parents": effect_parents(steps),
        "step_checks": [step_checks(s) for s in steps],
        "done_when": required_checks[:3],
    }
