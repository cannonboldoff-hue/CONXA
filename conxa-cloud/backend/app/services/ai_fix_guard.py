"""What an AI fix may change. A person who may only run a workflow can submit one, so the cloud checks the change itself.

The fix replaces a run of steps in ``execution.json`` and nothing else: every step before and after is the same as in the
live version, the replacement is made of plain page actions (never an agent span, a script or a hand-over), and nothing
outside the one file is touched. Any other change is refused, and the admin is the only one who can release a fix unless
the workflow's owner turned automatic approval on.
"""

from __future__ import annotations

from typing import Any

# What a fix may be made of: things a person did on the page. Never an agent span, a script, a call to another workflow
# or a pause for a person.
ALLOWED_TYPES = frozenset({"click", "fill", "type", "select", "select_option", "set_radio", "set_checkbox", "press_key", "check", "uncheck"})
MAX_REPLACED = 20


class AiFixRefused(Exception):
    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def check(live: Any, fixed: Any, first: int, last: int) -> int:
    """Raise AiFixRefused unless ``fixed`` is ``live`` with steps ``first``..``last`` (counted from 0, both included)
    replaced. Returns how many steps the fix put in their place."""
    if not isinstance(live, list) or not isinstance(fixed, list):
        raise AiFixRefused("ai_fix_not_steps")
    if not (isinstance(first, int) and isinstance(last, int) and 0 <= first <= last < len(live)) or last - first + 1 > MAX_REPLACED:
        raise AiFixRefused("ai_fix_bad_range")
    before, after = live[:first], live[last + 1:]
    if fixed[:first] != before:
        raise AiFixRefused("ai_fix_changed_earlier_step")
    if len(fixed) < len(before) + len(after) or (after and fixed[len(fixed) - len(after):] != after):
        raise AiFixRefused("ai_fix_changed_later_step")
    inside = fixed[first:len(fixed) - len(after)]
    if not inside:
        raise AiFixRefused("ai_fix_removes_steps")
    for step in inside:
        if not isinstance(step, dict) or step.get("type") not in ALLOWED_TYPES:
            raise AiFixRefused("ai_fix_step_not_allowed")
        if step.get("destructive") is True and not any(isinstance(s, dict) and s.get("destructive") is True for s in live[first:last + 1]):
            raise AiFixRefused("ai_fix_adds_irreversible_step")
    return len(inside)
