"""The admin's approval queue, a Builder's submission status, and safe group deletion."""

from __future__ import annotations

import hashlib
import json
import time
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.db import db_list, db_list_kv, db_set
from conxa_core.workspace import workspace_dir_slug

from app.api.deps import check_builder, current_principal
from app.api.release_routes import archive_skill, unarchive_skill
from app.api.skillpack_storage import (
    get_known_group,
    group_status,
    list_known_groups,
    list_known_skills,
    save_known_group,
    skillpack_versions_ns,
)
from app.services import access, release_channel
from app.services.rbac import require_admin
from app.services.saas import Principal, add_audit_event

router = APIRouter(tags=["approvals"])


class DeleteGroupBody(BaseModel):
    confirm_name: str = Field(..., max_length=128)
    state_hash: str = Field(..., max_length=64)


def _admin(request: Request) -> tuple[Principal, str]:
    principal = current_principal(request)
    require_admin(principal)
    return principal, workspace_dir_slug(principal.workspace_id)


def close_group_requests(workspace_id: str) -> None:
    """Groups the app asked for before the admin alone made them are closed once, as deleted (the admin can restore one).
    Never approved on anyone's behalf."""
    if access.get_settings(workspace_id).get("groups_d5_at"):
        return
    slug = workspace_dir_slug(workspace_id)
    for g in list_known_groups(slug):
        if group_status(g) == "pending":
            save_known_group({**g, "previous_status": "approved", "status": "deleted", "reason": "request_closed",
                              "deleted_at": time.time()})
        elif g.get("pending_name"):
            g.pop("pending_name")
            save_known_group(g)
    access.save_settings(workspace_id, {"groups_d5_at": time.time()})


def _versions(slug: str, skill_slug: str) -> list[dict[str, Any]]:
    return [r for _k, r in db_list_kv(skillpack_versions_ns(slug, skill_slug)) if isinstance(r, dict)]


def _skill_group(row: dict[str, Any]) -> str:
    return str(row.get("released_group_id") or row.get("group_id") or "")


def _group_row(slug: str, group_id: str) -> dict[str, Any]:
    row = get_known_group(slug, group_id)
    if row is None:
        raise HTTPException(status_code=404, detail="group_not_found")
    return row


@router.get("/approvals")
def get_approvals(request: Request) -> dict[str, Any]:
    _principal, slug = _admin(request)
    names = {g["group_id"]: g.get("group_name", "") for g in list_known_groups(slug)}
    versions = []
    for skill in list_known_skills(slug):
        stable = release_channel.get_stable_version(slug, skill["skill_slug"])
        for row in _versions(slug, skill["skill_slug"]):
            if row.get("status") != "ready":
                continue
            group_id = str(row.get("group_id") or "")
            versions.append({
                "skill_slug": skill["skill_slug"],
                "workflow_name": skill.get("workflow_name") or skill["skill_slug"],
                "version": row.get("version"),
                "group_id": group_id,
                "group_name": names.get(group_id, ""),
                "group_status": group_status(get_known_group(slug, group_id)),
                "submitted_by": (row.get("published_by") or {}).get("email") or row.get("owner_user_id", ""),
                "submitted_at": row.get("published_at"),
                "release_notes": row.get("release_notes", ""),
                "tests_passed": row.get("tests_passed"),
                "is_revision": bool(stable),
                "live_version": stable,
            })
    versions.sort(key=lambda v: float(v["submitted_at"] or 0))
    return {"slug": slug, "versions": versions, "total": len(versions)}


@router.get("/me/submissions")
def get_my_submissions(request: Request) -> dict[str, Any]:
    """Review status of what this Builder sent, for Studio's status labels."""
    principal = current_principal(request)
    check_builder(principal)
    slug = workspace_dir_slug(principal.workspace_id)
    visible = access.visible_group_ids(principal, "view")
    groups = {
        g["group_id"]: {
            "status": group_status(g), "name": g.get("group_name", ""),
            "pending_name": g.get("pending_name", ""), "reason": g.get("reason", ""),
        }
        for g in list_known_groups(slug)
        if visible is None or g["group_id"] in visible
    }
    workflows: dict[str, Any] = {}
    for skill in list_known_skills(slug):
        if visible is not None and _skill_group(skill) not in visible:
            continue
        rows = sorted(_versions(slug, skill["skill_slug"]), key=lambda r: float(r.get("published_at") or 0))
        if not rows:
            continue
        latest = rows[-1]
        workflows[skill.get("workflow_id") or skill["skill_slug"]] = {
            "skill_slug": skill["skill_slug"],
            "latest_version": latest.get("version"),
            "latest_status": latest.get("status", "published"),
            "reason": latest.get("reason", ""),
            "live_version": release_channel.get_stable_version(slug, skill["skill_slug"]),
            "archived": bool(skill.get("archived")),   # the admin put it away: it will never be released (BUG-12)
        }
    return {"groups": groups, "workflows": workflows}


# ── group deletion ──────────────────────────────────────────────────────────


def _impact(principal: Principal, slug: str, group_id: str) -> dict[str, Any]:
    row = _group_row(slug, group_id)
    workflows = []
    for skill in list_known_skills(slug):
        if _skill_group(skill) != group_id or skill.get("archived"):
            continue
        pending = [r.get("version") for r in _versions(slug, skill["skill_slug"]) if r.get("status") == "ready"]
        workflows.append({
            "skill_slug": skill["skill_slug"],
            "workflow_name": skill.get("workflow_name") or skill["skill_slug"],
            "live_version": release_channel.get_stable_version(slug, skill["skill_slug"]),
            "pending_versions": sorted(pending),
        })
    workflows.sort(key=lambda w: w["skill_slug"])
    people = [
        {"email": email, "permissions": perms}
        for email, perms in sorted(access.get_group_access(principal.workspace_id, group_id).items())
    ]
    names = {w["skill_slug"] for w in workflows if w["live_version"]}
    installs = {
        str(reg.get("install_id") or reg.get("platform"))
        for reg in db_list("runtime_registrations")
        if isinstance(reg, dict) and reg.get("company") == slug
        and names & set(reg.get("skill_versions") or {})
    }
    state = json.dumps([group_status(row), row.get("group_name"), workflows, people], sort_keys=True)
    return {
        "group": {"group_id": group_id, "group_name": row.get("group_name", ""), "status": group_status(row)},
        "workflows": workflows,
        "released_count": len(names),
        "pending_count": sum(len(w["pending_versions"]) for w in workflows),
        "people": people,
        "installs_affected": len(installs),
        "state_hash": hashlib.sha256(state.encode()).hexdigest(),
    }


def _deletable(slug: str, group_id: str) -> dict[str, Any]:
    if group_id == access.DEFAULT_GROUP_ID:
        raise HTTPException(status_code=409, detail="group_protected")
    return _group_row(slug, group_id)


@router.get("/groups/{group_id}/delete-impact")
def get_delete_impact(group_id: str, request: Request) -> dict[str, Any]:
    principal, slug = _admin(request)
    _deletable(slug, group_id)
    return _impact(principal, slug, group_id)


@router.delete("/groups/{group_id}")
def delete_group(group_id: str, body: DeleteGroupBody, request: Request) -> dict[str, Any]:
    """Soft delete: its workflows stop reaching machines on their next sync, nothing is erased,
    and restore brings back exactly what this removed."""
    principal, slug = _admin(request)
    row = _deletable(slug, group_id)
    if group_status(row) == "deleted":
        raise HTTPException(status_code=410, detail="group_deleted")
    if body.confirm_name.strip() != str(row.get("group_name") or "").strip():
        raise HTTPException(status_code=400, detail="confirm_name_mismatch")
    impact = _impact(principal, slug, group_id)
    if impact["state_hash"] != body.state_hash:
        raise HTTPException(status_code=409, detail="impact_changed")

    # Mark first, so nothing can be sent into the group while it is being emptied.
    row.update(previous_status=group_status(row), status="deleted", deleted_at=time.time(), deleted_by=principal.user_id)
    row.pop("pending_name", None)
    save_known_group(row)
    affected = {w["skill_slug"] for w in impact["workflows"]}
    for skill in list_known_skills(slug):
        name = skill["skill_slug"]
        if name not in affected:
            continue
        for version in _versions(slug, name):
            if version.get("status") == "ready":
                db_set(skillpack_versions_ns(slug, name), version["version"], {**version, "status": "withdrawn"})
        archive_skill(principal, slug, skill, reason=f"group:{group_id}")
    add_audit_event(
        principal, "group_delete", resource_type="group", resource_id=group_id,
        metadata={"name": row.get("group_name", ""), "workflows": sorted(affected)},
    )
    return {"deleted": group_id, "workflows_removed": len(affected)}


@router.post("/groups/{group_id}/restore")
def post_restore_group(group_id: str, request: Request) -> dict[str, Any]:
    principal, slug = _admin(request)
    row = _group_row(slug, group_id)
    if group_status(row) != "deleted":
        raise HTTPException(status_code=400, detail="group_not_deleted")
    row["status"] = row.pop("previous_status", "approved")
    row.pop("deleted_at", None)
    row.pop("deleted_by", None)
    save_known_group(row)
    restored = 0
    for skill in list_known_skills(slug):
        if skill.get("archived_reason") == f"group:{group_id}":
            unarchive_skill(principal, slug, skill)
            restored += 1
    add_audit_event(principal, "group_restore", resource_type="group", resource_id=group_id)
    return {"restored": group_id, "workflows_restored": restored}
