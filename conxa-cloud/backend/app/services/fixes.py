"""AI fixes as the admin sees them: a card per fix, waiting or decided. Id = "{skill_slug}@{version}".

Nothing here releases anything by itself: the actions are wrappers over the one release path (release_routes)."""

from __future__ import annotations

import time
from typing import Any

from conxa_core.db import db_get, db_list_kv, db_set
from conxa_core.workspace import workspace_dir_slug

from app.api.skillpack_storage import (
    get_known_group, list_known_skills, skillpack_known_skills_ns, skillpack_versions_ns,
)
from app.services import access, agent_auth, failure_words, release_channel, tracking
from app.services.saas import Principal
from fastapi import HTTPException

_DAY_S = 86_400
_RANGE_DAYS = {"7d": 7, "30d": 30, "90d": 90}


def fix_id(skill_slug: str, version: str) -> str:
    return f"{skill_slug}@{version}"


def parse(value: str) -> tuple[str, str]:
    skill, sep, version = str(value or "").rpartition("@")
    if not sep or not skill or not version:
        raise HTTPException(status_code=404, detail="fix_not_found")
    return skill, version


def outcome(row: dict[str, Any]) -> str | None:
    status = row.get("status")
    if status == "ready":
        return "waiting"
    if status == "rejected":
        return "rejected"
    if status == "published":
        return "rolled_back" if (row.get("ai_fix") or {}).get("rolled_back_at") else "deployed"
    return None   # superseded or withdrawn: not listed


def computers_in_group(workspace_id: str, group_id: str) -> int:
    """Computers whose signed-in person may run this group (the admin's computer counts)."""
    n = 0
    for row in agent_auth.computers(workspace_id).values():
        if row.get("admin") or "run" in access.groups_for_email(workspace_id, row.get("email") or "").get(group_id, []):
            n += 1
    return n


def _ms(value: Any) -> int | None:
    return int(float(value) * 1000) if value else None


def _record_ms(record: dict[str, Any]) -> int:
    return tracking._record_time_ms(record)


def _held(records: list[dict[str, Any]], skill_slug: str, version: str, deployed_at: float) -> dict[str, int]:
    runs = [r for r in records if (r.get("summary") or {}).get("workflow_id") == skill_slug
            and (r.get("summary") or {}).get("workflow_ver") == version
            and (r.get("summary") or {}).get("status") in ("ok", "fail") and _record_ms(r) >= int(deployed_at * 1000)]
    return {"worked": sum(1 for r in runs if r["summary"]["status"] == "ok"), "runs": len(runs)}


def _first_run_worked(records: list[dict[str, Any]], skill_slug: str, version: str, deployed_at: float) -> bool:
    runs = sorted((r for r in records if (r.get("summary") or {}).get("workflow_id") == skill_slug
                   and (r.get("summary") or {}).get("workflow_ver") == version
                   and (r.get("summary") or {}).get("status") in ("ok", "fail") and _record_ms(r) >= int(deployed_at * 1000)),
                  key=_record_ms)
    return bool(runs) and runs[0]["summary"]["status"] == "ok"


def card(principal: Principal, slug: str, known: dict[str, Any], row: dict[str, Any], stable: str | None,
         records: list[dict[str, Any]] | None) -> dict[str, Any]:
    fix = row.get("ai_fix") or {}
    skill = str(known.get("skill_slug") or row.get("skill_slug") or "")
    version = str(row.get("version") or "")
    group_id = str(row.get("group_id") or known.get("released_group_id") or known.get("group_id") or "")
    group = get_known_group(slug, group_id) or {}
    done = outcome(row)
    by = dict(row.get("published_by") or {})
    by["name"] = by.get("name") or (access.get_person(principal.workspace_id, str(by.get("email") or "")) or {}).get("name") or ""
    person = str(by["name"] or str(by.get("email") or "").split("@")[0] or "someone")
    failure = fix.get("failure") if isinstance(fix.get("failure"), dict) else {}
    decided_at = {"deployed": fix.get("deployed_at"), "rolled_back": fix.get("rolled_back_at"), "rejected": fix.get("rejected_at")}.get(done or "")
    stamp = {"deployed": fix.get("deployed_by"), "rolled_back": fix.get("rolled_back_by"), "rejected": fix.get("rejected_by")}.get(done or "") or {}
    decided_by = stamp.get("name") if isinstance(stamp, dict) else None
    if done == "deployed" and fix.get("allowed_by") == "auto":
        decided_by = "Automatic (old setting)"
    base = _version_row(slug, skill, str(fix.get("base_version") or ""))
    return {
        "fix_id": fix_id(skill, version), "skill_slug": skill, "workflow_name": known.get("workflow_name") or skill,
        "group_id": group_id, "group_name": group.get("group_name", ""), "version": version,
        "base_version": str(fix.get("base_version") or ""), "created_at": _ms(row.get("published_at")) or 0,
        "allowed_by": {"email": by.get("email") or "", "name": by.get("name") or ""},
        "failure_run_id": failure.get("run_id") or None,
        "words": failure_words.sentences(slug, skill, row, person),
        "steps_changed": int(fix.get("last_step") or 0) - int(fix.get("first_step") or 0) + 1,
        "computers": computers_in_group(principal.workspace_id, group_id),
        "held": _held(records, skill, version, float(fix.get("deployed_at") or 0)) if done == "deployed" and records is not None else None,
        "outcome": done, "decided_at": _ms(decided_at), "decided_by": decided_by or (None if decided_at is None else ""),
        "can_undo": done == "deployed" and stable == version and bool(base) and base.get("status") == "published",
        "technical": {
            "first_step": fix.get("first_step"), "last_step": fix.get("last_step"), "model": fix.get("model") or "",
            "ai_source": fix.get("ai_source") or "", "failure_type": failure.get("type"),
            "failure_step_index": failure.get("step_index"), "failure_code": failure.get("code"),
        },
    }


def _version_row(slug: str, skill_slug: str, version: str) -> dict[str, Any] | None:
    row = db_get(skillpack_versions_ns(slug, skill_slug), version)
    return row if isinstance(row, dict) else None


def _all(slug: str) -> list[tuple[dict[str, Any], dict[str, Any]]]:
    out = []
    for known in list_known_skills(slug):
        for _k, row in db_list_kv(skillpack_versions_ns(slug, known["skill_slug"])):
            if isinstance(row, dict) and row.get("origin") == "ai_fix":
                out.append((known, row))
    return out


def get(principal: Principal, value: str, *, with_records: bool = True) -> dict[str, Any]:
    slug = workspace_dir_slug(principal.workspace_id)
    skill, version = parse(value)
    row = _version_row(slug, skill, version)
    known = db_get(skillpack_known_skills_ns(), f"{slug}:{skill}")
    if not (isinstance(row, dict) and row.get("origin") == "ai_fix" and isinstance(known, dict)) or outcome(row) is None:
        raise HTTPException(status_code=404, detail="fix_not_found")
    records = tracking._visible_run_records(principal) if with_records and outcome(row) == "deployed" else None
    return card(principal, slug, {**known, "skill_slug": skill}, row, release_channel.get_stable_version(slug, skill), records)


def list_fixes(principal: Principal, *, status: str, workflow: str = "", group: str = "", outcome_filter: str = "",
               range_value: str = "") -> dict[str, Any]:
    slug = workspace_dir_slug(principal.workspace_id)
    rows = [(k, r) for k, r in _all(slug) if outcome(r) is not None
            and (outcome(r) == "waiting") == (status == "waiting")
            and (not workflow or k["skill_slug"] == workflow)]
    records = tracking._visible_run_records(principal) if status != "waiting" else None
    cards = []
    for known, row in rows:
        c = card(principal, slug, {**known}, row, release_channel.get_stable_version(slug, known["skill_slug"]), records)
        if (group and c["group_id"] != group) or (outcome_filter and c["outcome"] != outcome_filter):
            continue
        if status != "waiting" and range_value in _RANGE_DAYS and (c["decided_at"] or 0) < (time.time() - _RANGE_DAYS[range_value] * _DAY_S) * 1000:
            continue
        cards.append(c)
    cards.sort(key=lambda c: (c["decided_at"] or c["created_at"]) if status != "waiting" else c["created_at"], reverse=True)
    out: dict[str, Any] = {"fixes": cards}
    if status != "waiting":
        held = 0
        for c in cards:
            if c["outcome"] == "deployed" and c["held"] is not None:
                row = _version_row(slug, c["skill_slug"], c["version"]) or {}
                held += _first_run_worked(records or [], c["skill_slug"], c["version"], float((row.get("ai_fix") or {}).get("deployed_at") or 0))
        out["totals"] = {"fixes": len(cards), "held": held, "rolled_back": sum(1 for c in cards if c["outcome"] == "rolled_back")}
    return out


def snooze(principal: Principal, value: str) -> dict[str, Any]:
    slug = workspace_dir_slug(principal.workspace_id)
    skill, version = parse(value)
    row = _version_row(slug, skill, version)
    if not (row and row.get("origin") == "ai_fix" and row.get("status") == "ready"):
        raise HTTPException(status_code=404, detail="fix_not_found")
    db_set(skillpack_versions_ns(slug, skill), version,
           {**row, "ai_fix": {**(row.get("ai_fix") or {}), "snoozed_until": time.time() + _DAY_S}})
    return get(principal, value, with_records=False)
