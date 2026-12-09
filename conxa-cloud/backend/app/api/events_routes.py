"""Audit events from the computer (spec B.15). The computer queues them and sends them here; each carries its own
``event_id``, so a repeated send never makes a second line."""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, Field

from app.api.deps import current_principal
from app.services import notices, saas
from conxa_core.audit_events import KIND_AREA, clean_fields
from conxa_core.db import db_get, db_set

router = APIRouter(tags=["events"])
MAX_EVENTS = 100
_SEEN = "event-ids/{}"
TEST_NS = "workflow-tests/{}"


class EventBody(BaseModel):
    event_id: str = Field(min_length=8, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
    kind: str = Field(max_length=40)
    at: int = 0
    fields: dict[str, Any] = Field(default_factory=dict)


class EventsBody(BaseModel):
    events: list[EventBody] = Field(max_length=MAX_EVENTS)


@router.post("/events")
def post_events(body: EventsBody, request: Request) -> dict[str, Any]:
    """Keep every new, known event. ``accepted`` lists every id the computer may now forget: kept, already
    seen, or of a kind this cloud will never keep (so the queue cannot jam on it)."""
    principal = current_principal(request)
    seen_ns = _SEEN.format(principal.workspace_id)
    accepted: list[str] = []
    for ev in body.events:
        if ev.kind in KIND_AREA and db_get(seen_ns, ev.event_id) is None:
            fields = clean_fields(ev.fields)
            if ev.kind in saas.RUN_END_KINDS and not saas.claim_run_end(principal.workspace_id, str(fields.get("run_id") or "")):
                db_set(seen_ns, ev.event_id, {"t": time.time()})   # this run's end is already on the trail
                accepted.append(ev.event_id)
                continue
            meta = {"area": KIND_AREA[ev.kind], "at": ev.at, "event_id": ev.event_id, **fields}
            saas.add_audit_event(
                principal, ev.kind, resource_type=KIND_AREA[ev.kind],
                resource_id=str(fields.get("workflow_id") or fields.get("run_id") or fields.get("schedule_id") or "") or None,
                metadata=meta,
            )
            if ev.kind == "run_waiting":
                from app.api.release_routes import _known_skill_row, _skill_group_id
                from conxa_core.workspace import workspace_dir_slug

                slug, skill = workspace_dir_slug(principal.workspace_id), str(fields.get("skill") or "")
                known = _known_skill_row(slug, skill) if skill else None
                key = str(fields.get("schedule_id") or fields.get("run_id") or ev.event_id)
                name = (known or {}).get("workflow_name") or "A workflow"
                notices.add(principal.workspace_id, "run_waiting", f"{name} has waited for a person for over an hour.",
                            f"/workflows/{_skill_group_id(slug, skill)}/{skill}?tab=runs" if known else "/workflows", f"run_waiting:{key}")
            if ev.kind == "test_finished" and fields.get("workflow_id") and fields.get("skill_sha"):
                # What the approval is checked against: the newest test of this exact build of the workflow.
                test_ns, at = TEST_NS.format(principal.workspace_id), ev.at or int(time.time() * 1000)
                last = db_get(test_ns, str(fields["workflow_id"]))
                if not (isinstance(last, dict) and int(last.get("at") or 0) > at):  # an older event never replaces a newer one
                    db_set(test_ns, str(fields["workflow_id"]),
                           {"skill_sha": fields["skill_sha"], "outcome": fields.get("outcome", ""), "at": at})
            # shortcut: one small row per event id, never trimmed; move to month-keyed lists if this grows large.
            db_set(seen_ns, ev.event_id, {"t": time.time()})
        accepted.append(ev.event_id)
    return {"accepted": accepted}
