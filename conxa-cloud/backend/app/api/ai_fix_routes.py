"""An AI fix: someone who runs a workflow sends the cloud the steps that repaired it. Only the admin releases it, unless the
workflow's owner switched automatic approval on and the change stays inside what ai_fix_guard allows."""

from __future__ import annotations

import base64
import hashlib
import json
import re
import time
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.db import db_get, db_list_kv, db_set
from conxa_core.workspace import workspace_dir_slug

from app.api.deps import current_principal
from app.api.product_ownership import validate_installer_version
from app.api.release_routes import _known_skill_row, _skill_group_id, release_version
from app.api.skillpack_storage import (
    read_release_snapshot,
    skillpack_known_skills_ns,
    skillpack_versions_ns,
    write_release_snapshot,
)
from app.services import access, release_channel
from app.services.ai_fix_guard import AiFixRefused, check
from app.services.rbac import require_admin
from app.services import notices
from app.services.saas import add_audit_event

router = APIRouter(prefix="/workflows", tags=["ai-fixes"])

_PATCH = re.compile(r"^(\d+)\.(\d+)\.(\d+)$")


class AiFixBody(BaseModel):
    skill_slug: str = Field(..., min_length=1, max_length=64)
    base_version: str = Field(..., min_length=1, max_length=32)
    first_step: int = Field(..., ge=0)
    last_step: int = Field(..., ge=0)
    execution_json_base64: str = Field(..., min_length=1)
    ai_source: str = Field(default="", max_length=32)   # conxa | company | gateway | local
    model: str = Field(default="", max_length=80)


class PolicyBody(BaseModel):
    skill_slug: str = Field(..., min_length=1, max_length=64)
    auto_approve_ai_fixes: bool


def _next_version(slug: str, skill_slug: str, base: str) -> str:
    m = _PATCH.match(base)
    if not m:
        raise HTTPException(status_code=409, detail="ai_fix_base_version_not_plain")
    major, minor, patch = (int(g) for g in m.groups())
    taken = {str(r.get("version")) for _k, r in db_list_kv(skillpack_versions_ns(slug, skill_slug)) if isinstance(r, dict)}
    while True:
        patch += 1
        if f"{major}.{minor}.{patch}" not in taken:
            return f"{major}.{minor}.{patch}"


def _exec_path(files: dict[str, bytes]) -> str:
    return next((p for p in files if p.endswith("/execution.json") or p == "execution.json"), "")


@router.post("/{installer_version}/ai-fixes")
def post_ai_fix(installer_version: str, body: AiFixBody, request: Request) -> dict[str, Any]:
    validate_installer_version(installer_version)
    principal = current_principal(request)
    slug = workspace_dir_slug(principal.workspace_id)
    skill_slug = body.skill_slug.strip()
    row = _known_skill_row(slug, skill_slug)
    if row is None:
        raise HTTPException(status_code=404, detail="skill_not_found")
    group_id = _skill_group_id(slug, skill_slug) or access.DEFAULT_GROUP_ID
    # Anyone who may run this workflow may send a fix for it; being allowed to build is not required.
    if not access.may_run(principal, principal.workspace_id) or not (access.is_admin(principal) or "run" in access.group_perms(principal, group_id)):
        raise HTTPException(status_code=403, detail="not_allowed_to_run_workflow")

    stable = release_channel.get_stable_version(slug, skill_slug)
    if not stable or stable != body.base_version:
        raise HTTPException(status_code=409, detail="ai_fix_not_on_live_version")   # the workflow moved on: run it again
    live_files = read_release_snapshot(slug, skill_slug, stable)
    path = _exec_path(live_files)
    if not path:
        raise HTTPException(status_code=409, detail="release_snapshot_unavailable")
    try:
        fixed = json.loads(base64.b64decode(body.execution_json_base64, validate=True).decode("utf-8"))
        live = json.loads(live_files[path].decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="ai_fix_not_json") from None
    live_steps = live.get("steps") if isinstance(live, dict) else live
    fixed_steps = fixed.get("steps") if isinstance(fixed, dict) else fixed
    try:
        if type(fixed) is not type(live) or (isinstance(live, dict) and {k: v for k, v in fixed.items() if k != "steps"}
                                             != {k: v for k, v in live.items() if k != "steps"}):
            raise AiFixRefused("ai_fix_changed_outside_steps")
        inside = check(live_steps, fixed_steps, body.first_step, body.last_step)
    except AiFixRefused as exc:
        add_audit_event(principal, "ai_fix_refused", resource_type="skill_pack", resource_id=slug,
                        metadata={"skill_slug": skill_slug, "reason": exc.code})
        raise HTTPException(status_code=422, detail=exc.code) from exc

    # Built from the live snapshot, never the submitted bytes: only the checked steps come from the submitter.
    rebuilt_steps = [*live_steps[:body.first_step], *inside, *live_steps[body.last_step + 1:]]
    rebuilt = {**live, "steps": rebuilt_steps} if isinstance(live, dict) else rebuilt_steps
    files = {**live_files, path: json.dumps(rebuilt, ensure_ascii=False).encode("utf-8")}
    n_new = len(inside)
    version = _next_version(slug, skill_slug, stable)
    note = f"Fixed by AI at step {body.first_step + 1}" + (f" ({n_new} steps)" if n_new > 1 else "")
    sha = hashlib.sha256(b"".join(k.encode() + v for k, v in sorted(files.items()))).hexdigest()
    write_release_snapshot(slug, skill_slug, version, files)
    history = {
        "slug": slug, "skill_slug": skill_slug, "version": version, "release_notes": note,
        "group_id": group_id, "workflow_id": row.get("workflow_id", ""), "tests_passed": False,
        "workspace_id": principal.workspace_id, "owner_user_id": principal.user_id,
        "published_by": {"user_id": principal.user_id, "email": principal.email, "name": principal.name},
        "published_at": time.time(), "file_count": len(files), "size_bytes": sum(len(v) for v in files.values()),
        "artifact_sha256": sha, "status": "ready", "is_latest": False,
        "origin": "ai_fix", "ai_fix": {"ai_source": body.ai_source[:32], "model": body.model[:80], "first_step": body.first_step,
                                       "last_step": body.last_step, "base_version": stable, "allowed_by": ""},
    }
    db_set(skillpack_versions_ns(slug, skill_slug), version, history)
    for _k, older in db_list_kv(skillpack_versions_ns(slug, skill_slug)):
        if isinstance(older, dict) and older.get("status") == "ready" and older.get("version") != version:
            db_set(skillpack_versions_ns(slug, skill_slug), older["version"], {**older, "status": "superseded"})
    add_audit_event(principal, "ai_fix_submitted", resource_type="skill_pack", resource_id=slug,
                    metadata={"skill_slug": skill_slug, "version": version, "from": stable, "ai_source": body.ai_source[:32],
                              "model": body.model[:80], "steps": f"{body.first_step + 1}-{body.last_step + 1}"})

    auto = bool(row.get("auto_approve_ai_fixes"))
    if auto:
        history["ai_fix"]["allowed_by"] = "auto"
        db_set(skillpack_versions_ns(slug, skill_slug), version, history)
        release_version(principal, slug, skill_slug, version)
        add_audit_event(principal, "ai_fix_released", resource_type="skill_pack", resource_id=slug,
                        metadata={"skill_slug": skill_slug, "version": version, "approver": "auto"})
    if not auto:
        notices.add(principal.workspace_id, "ai_fix_waiting", "An AI fix is waiting for your approval.",
                    "/approvals", f"ai_fix:{slug}:{skill_slug}:{version}")
    return {"version": version, "status": "released" if auto else "waiting_for_admin", "release_notes": note}


@router.put("/{installer_version}/ai-fix-policy")
def put_ai_fix_policy(installer_version: str, body: PolicyBody, request: Request) -> dict[str, Any]:
    """The admin decides whether this workflow's AI fixes go live at once. Default: they wait in Approvals."""
    validate_installer_version(installer_version)
    principal = current_principal(request)
    require_admin(principal)
    slug = workspace_dir_slug(principal.workspace_id)
    row = _known_skill_row(slug, body.skill_slug.strip())
    if row is None:
        raise HTTPException(status_code=404, detail="skill_not_found")
    db_set(skillpack_known_skills_ns(), f"{slug}:{body.skill_slug.strip()}", {**row, "auto_approve_ai_fixes": body.auto_approve_ai_fixes})
    add_audit_event(principal, "ai_fix_policy", resource_type="skill_pack", resource_id=slug,
                    metadata={"skill_slug": body.skill_slug.strip(), "auto_approve": body.auto_approve_ai_fixes})
    return {"skill_slug": body.skill_slug.strip(), "auto_approve_ai_fixes": body.auto_approve_ai_fixes}
