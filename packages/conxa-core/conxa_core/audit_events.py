"""The one list of what the computer may tell the cloud's audit trail (spec B.15). Shared by the computer (it only
ever queues these) and the cloud (it only ever keeps these), so the two cannot drift.

An event is who did what, when and with what result, as codes, ids and counts. Never a typed value, page text, a label,
an address, a file name, a cookie, a chat message or an AI answer: every value must look like an id or a code."""

from __future__ import annotations

import re
from typing import Any

# kind -> area (what the dashboard filters by)
KIND_AREA: dict[str, str] = {
    # build
    "wf_created": "build", "recording_finished": "build", "compiled": "build", "draft_saved": "build",
    "question_answered": "build", "test_finished": "build", "approved": "build", "archived": "build",
    "unarchived": "build", "renamed": "build", "deleted": "build",
    # run
    "run_started": "run", "run_paused": "run", "run_resumed": "run", "run_finished": "run", "run_stopped": "run",
    "run_waiting": "run", "run_failed": "run", "run_done": "run",
    # sign-in
    "bucket_saved": "sign_in", "sign_in_expired": "sign_in",
    # schedule
    "schedule_created": "schedule", "schedule_changed": "schedule", "schedule_removed": "schedule",
    "schedule_paused": "schedule",
    # app
    "update_applied": "app", "sync_failed": "app",
}

# The only fields an event may carry. All values are short ids, codes or numbers.
FIELDS: tuple[str, ...] = (
    "workflow_id", "skill", "group_id", "run_id", "schedule_id", "version", "draft_revision", "trigger", "result",
    "reason", "kind", "step", "since", "count", "rows", "rows_done", "rows_failed", "duration_ms", "minutes",
    "question_id", "outcome", "failed_step", "apps", "skill_sha",
)

_CODE = re.compile(r"^[A-Za-z0-9_.:@~-]{0,80}$")


def clean_fields(fields: dict[str, Any]) -> dict[str, Any]:
    """Keep only allowed fields whose value is a number, a bool or an id/code-looking string."""
    out: dict[str, Any] = {}
    for key in FIELDS:
        value = fields.get(key)
        if isinstance(value, bool) or (isinstance(value, (int, float)) and not isinstance(value, bool)):
            out[key] = value
        elif isinstance(value, str) and _CODE.match(value):
            out[key] = value
    return out
