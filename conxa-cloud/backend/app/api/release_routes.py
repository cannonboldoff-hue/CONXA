"""Release-management endpoints layered on top of publish_routes.py's publish
transaction: preview a candidate before publishing, inspect a published
release, diff it against its predecessor, roll the stable channel back to an
earlier release, and read deployment/audit state for a slug.

Nothing here writes a skill-pack artifact — that's exclusively publish_routes.
This module only ever reads immutable release snapshots, or (for rollback)
moves the channel pointer and refreshes the same mutable mirror publish
refreshes. See docs/archive/design/Implementation-Plan.md §3.4 and the release-system plan.
"""

from __future__ import annotations

import hashlib
import re
import time
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.db import db_get, db_list, db_list_kv, db_set
from conxa_core.workspace import workspace_dir_slug

from app.api.deps import check_builder, check_group_perm, current_principal
from app.api.product_ownership import (
    validate_installer_version,
)
from app.api.publish_routes import PublishFile, _validate_rel_path, _validate_slug, _SEMVER_RE
from app.api.skillpack_storage import (
    forget_popup_answers,
    get_known_group,
    group_status,
    list_known_groups,
    list_known_skills,
    read_pack_json_mirror,
    read_release_snapshot,
    save_known_group,
    skillpack_known_skills_ns,
    skillpack_versions_ns,
    write_mutable_mirror_files,
    write_pack_json_mirror,
)
from conxa_core.storage.skill_pack_store import get_skill_pack, get_or_create_skill_pack
from app.api.skillpack_update_routes import _STALE_RUNTIME_DAYS
from app.api.updates_routes import _COMPONENT_VERSIONS_NS, _MANIFEST_NS, _compose_manifest
from app.services import access, notices, release_channel, release_diff
from app.services.rbac import require_admin
from app.services.saas import add_audit_event

router = APIRouter(prefix="/workflows", tags=["releases"])


class ReleasePreviewBody(BaseModel):
    version: str = Field(default="", max_length=32)
    skill_slug: str = Field(..., min_length=1, max_length=64)
    group_id: str = Field(default="", max_length=64)
    files: list[PublishFile] = Field(default_factory=list)


class UpsertGroupBody(BaseModel):
    group_name: str = Field(..., min_length=1, max_length=128)
    company_name: str = Field(default="", max_length=128)
    display_name: str = Field(default="", max_length=128)  # what Build Studio sends


class RejectBody(BaseModel):
    reason: str = Field(default="", max_length=500)


def _skill_dir_group(slug: str, group_id: str) -> str:
    """The value written into pack.json's ``skill_groups`` map — what the runtime nests a
    skill's directory under (``skill-packs/<company>/<this>/<skill_slug>/``). Never the raw
    group_id: that's an opaque UUID a customer would otherwise see in a file path. Uses the
    group's display name instead, deduped with the same ``name-<id prefix>`` scheme Build
    Studio's own group_store.create_group uses for its local slug, so two groups sharing a
    name still get distinct directories. Falls back to the raw id if the name isn't known yet
    (e.g. a pre-Groups publish, or a group Studio never upserted via PUT .../groups/{id})."""
    if not group_id or group_id == access.DEFAULT_GROUP_ID:
        return group_id
    row = get_known_group(slug, group_id) or {}
    if row.get("dir_name"):
        return str(row["dir_name"])   # frozen the first time: a rename never moves skills already on computers
    name = row.get("group_name", "").strip()
    if not name:
        return group_id
    base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "group"
    value = f"{base}-{group_id[:8]}"
    save_known_group({**row, "dir_name": value})
    return value


def _require_owned_slug(request: Request):
    """Guard for admin actions: dashboard admin + the slug from the authenticated
    workspace_id. No path parameter needed."""
    principal = current_principal(request)
    require_admin(principal)
    return principal, workspace_dir_slug(principal.workspace_id)


def _skill_group_id(slug: str, skill_slug: str) -> str:
    row = _known_skill_row(slug, skill_slug) or {}
    return str(row.get("released_group_id") or row.get("group_id") or "")


def _require_builder_slug(request: Request, skill_slug: str):
    """Guard for what a Builder may read about a workflow: ``view`` on its group."""
    principal = current_principal(request)
    check_builder(principal)
    slug = workspace_dir_slug(principal.workspace_id)
    if skill_slug and _known_skill_row(slug, skill_slug) is not None:
        check_group_perm(principal, _skill_group_id(slug, skill_slug), "view")
    return principal, slug


def _decode_preview_files(files: list[PublishFile]) -> dict[str, bytes]:
    import base64

    decoded: dict[str, bytes] = {}
    for f in files:
        rel = _validate_rel_path(f.path)
        try:
            decoded[rel] = base64.b64decode(f.content_base64, validate=True)
        except (ValueError, base64.binascii.Error) as exc:  # type: ignore[attr-defined]
            raise HTTPException(status_code=400, detail=f"invalid_base64: {rel}") from exc
    return decoded


def _artifact_sha256(files: dict[str, bytes]) -> str:
    hasher = hashlib.sha256()
    for path in sorted(files):
        hasher.update(path.encode("utf-8"))
        hasher.update(b"\x00")
        hasher.update(files[path])
        hasher.update(b"\x00")
    return hasher.hexdigest()


def _version_row(slug: str, skill_slug: str, version: str) -> dict[str, Any] | None:
    row = db_get(skillpack_versions_ns(slug, skill_slug), version)
    return row if isinstance(row, dict) else None


def _known_skill_row(slug: str, skill_slug: str) -> dict[str, Any] | None:
    row = db_get(skillpack_known_skills_ns(), f"{slug}:{skill_slug}")
    return row if isinstance(row, dict) else None


def _require_not_archived(slug: str, skill_slug: str) -> None:
    """Release and rollback both move a skill back onto customers' machines —
    reject either while the skill is archived, so an admin can't silently
    un-archive a skill by releasing a new version onto it."""
    row = _known_skill_row(slug, skill_slug)
    if row is not None and row.get("archived"):
        raise HTTPException(status_code=409, detail="skill_archived")


@router.post("/{installer_version}/releases/preview")
def post_release_preview(installer_version: str, body: ReleasePreviewBody, request: Request) -> dict[str, Any]:
    """Everything the Release Center's "Release Candidate" + "What Will Change"
    sections need before the user clicks Publish — computed the exact same way
    publish itself computes it, so the numbers shown here never drift from what
    actually gets recorded once they do publish. Scoped to one skill: the
    diff, previous version, and duplicate/no-op checks are all against that
    skill's own history only."""
    validate_installer_version(installer_version)
    principal, slug = _require_builder_slug(request, body.skill_slug.strip())
    skill_slug = body.skill_slug.strip()
    if not skill_slug:
        raise HTTPException(status_code=400, detail="skill_slug_required")

    decoded_files = _decode_preview_files(body.files)
    artifact_sha256 = _artifact_sha256(decoded_files)

    current_stable_version = release_channel.get_stable_version(slug, skill_slug)
    previous_row = _version_row(slug, skill_slug, current_stable_version) if current_stable_version else None
    previous_files = read_release_snapshot(slug, skill_slug, current_stable_version) if current_stable_version else {}

    group_id = body.group_id.strip()
    diff = release_diff.compute_diff(
        previous_files,
        decoded_files,
        previous_skill_groups={skill_slug: (previous_row or {}).get("group_id", "")} if previous_row else {},
        candidate_skill_groups={skill_slug: group_id} if group_id else {},
    )

    proposed_version = body.version.strip()
    version_valid = bool(proposed_version) and bool(_SEMVER_RE.fullmatch(proposed_version))
    version_available = True
    if version_valid:
        existing = _version_row(slug, skill_slug, proposed_version)
        version_available = existing is None or existing.get("status", "published") == "pending"

    artifact_unchanged = bool(previous_row) and previous_row.get("artifact_sha256") == artifact_sha256

    return {
        "slug": slug,
        "skill_slug": skill_slug,
        "previous_version": current_stable_version,
        "proposed_version": proposed_version or None,
        "version_valid": version_valid,
        "version_available": version_available,
        "artifact_sha256": artifact_sha256,
        "artifact_unchanged": artifact_unchanged,
        "diff": diff,
    }


@router.get("/{installer_version}/releases/events")
def get_release_events(installer_version: str, skill_slug: str, request: Request) -> dict[str, Any]:
    # Registered BEFORE /releases/{version} below — FastAPI matches routes in
    # registration order, and a single-segment static path here would
    # otherwise always lose to {version} capturing "events" as a version string.
    validate_installer_version(installer_version)
    _principal, slug = _require_builder_slug(request, skill_slug)
    return {"slug": slug, "skill_slug": skill_slug, "events": release_channel.list_release_events(slug, skill_slug)}


@router.get("/{installer_version}/releases/{version}")
def get_release_detail(
    installer_version: str, version: str, skill_slug: str, request: Request
) -> dict[str, Any]:
    validate_installer_version(installer_version)
    _principal, slug = _require_builder_slug(request, skill_slug)
    row = _version_row(slug, skill_slug, version)
    if row is None:
        raise HTTPException(status_code=404, detail="release_not_found")

    snapshot = read_release_snapshot(slug, skill_slug, version)
    files = [
        {"path": path, "sha256": hashlib.sha256(raw).hexdigest(), "size": len(raw)}
        for path, raw in sorted(snapshot.items())
    ]
    return {
        "slug": slug,
        "skill_slug": skill_slug,
        "release": row,
        "is_stable": release_channel.get_stable_version(slug, skill_slug) == version,
        "files": files,
        "snapshot_available": bool(snapshot),
    }


@router.get("/{installer_version}/releases/{version}/diff")
def get_release_diff(
    installer_version: str, version: str, skill_slug: str, request: Request
) -> dict[str, Any]:
    """Deterministic diff against the release immediately preceding this one in
    this skill's own publish order (not channel order — a rollback shouldn't
    change what "the previous release" means for a version that's already
    published). A sibling skill's releases are never part of this scan."""
    validate_installer_version(installer_version)
    _principal, slug = _require_builder_slug(request, skill_slug)
    row = _version_row(slug, skill_slug, version)
    if row is None:
        raise HTTPException(status_code=404, detail="release_not_found")

    all_rows = [
        r for _k, r in db_list_kv(skillpack_versions_ns(slug, skill_slug))
        if isinstance(r, dict) and r.get("status", "published") == "published"
    ]
    all_rows.sort(key=lambda r: float(r.get("published_at") or 0))
    prior_row = None
    for r in all_rows:
        if float(r.get("published_at") or 0) < float(row.get("published_at") or 0):
            prior_row = r
        else:
            break

    curr_snapshot = read_release_snapshot(slug, skill_slug, version)
    if not curr_snapshot:
        return {"slug": slug, "available": False, "reason": "release_snapshot_unavailable", "version": version}

    prior_version = prior_row.get("version") if prior_row else None
    prior_snapshot = read_release_snapshot(slug, skill_slug, prior_version) if prior_version else {}
    if prior_version and not prior_snapshot:
        return {
            "slug": slug,
            "available": False,
            "reason": "previous_release_snapshot_unavailable",
            "version": version,
            "from_version": prior_version,
        }

    prior_group_id = (prior_row or {}).get("group_id", "")
    curr_group_id = row.get("group_id", "")
    diff = release_diff.compute_diff(
        prior_snapshot,
        curr_snapshot,
        previous_skill_groups={skill_slug: prior_group_id} if prior_group_id else {},
        candidate_skill_groups={skill_slug: curr_group_id} if curr_group_id else {},
    )
    return {"slug": slug, "skill_slug": skill_slug, "available": True, "from_version": prior_version, "to_version": version, **diff}


@router.post("/{installer_version}/releases/{version}/rollback")
def post_release_rollback(
    installer_version: str, version: str, skill_slug: str, request: Request
) -> dict[str, Any]:
    """Move ONE skill's stable channel pointer back to an already-published
    release of that same skill. Never rebuilds, copies, or mutates an
    artifact — see release_channel.py and the release-system plan §9. Scoped
    end-to-end to (slug, skill_slug): no other skill's channel, live files, or
    component_versions entry is ever touched by rolling this one back."""
    validate_installer_version(installer_version)
    principal = current_principal(request)
    require_admin(principal)
    slug = workspace_dir_slug(principal.workspace_id)
    version = str(version or "").strip()
    skill_slug = str(skill_slug or "").strip()
    if not skill_slug:
        raise HTTPException(status_code=400, detail="skill_slug_required")
    return rollback_version(principal, slug, skill_slug, version)


def rollback_version(principal: Any, slug: str, skill_slug: str, version: str, reason: str = "") -> dict[str, Any]:
    """The rollback itself, shared by the Roll back button and the fix Undo button."""
    _require_not_archived(slug, skill_slug)

    target_row = _version_row(slug, skill_slug, version)
    if target_row is None:
        raise HTTPException(status_code=404, detail="release_not_found")
    if target_row.get("status", "published") != "published":
        raise HTTPException(status_code=400, detail="release_not_published")

    current_stable_version = release_channel.get_stable_version(slug, skill_slug)
    if current_stable_version == version:
        raise HTTPException(status_code=400, detail="already_stable")

    snapshot = read_release_snapshot(slug, skill_slug, version)
    if not snapshot:
        raise HTTPException(status_code=409, detail="release_snapshot_unavailable")

    release_channel.record_release_event(
        principal, slug, skill_slug, release_channel.EVT_ROLLBACK_STARTED,
        metadata={"from": current_stable_version, "to": version},
    )

    current_row = _version_row(slug, skill_slug, current_stable_version) if current_stable_version else None
    if current_row and current_row.get("origin") == "ai_fix":
        db_set(skillpack_versions_ns(slug, skill_slug), current_stable_version, {
            **current_row, "ai_fix": {**(current_row.get("ai_fix") or {}), "rolled_back_at": time.time(),
                                      "rolled_back_by": {"user_id": principal.user_id, "name": principal.name or principal.email or ""}}})
        add_audit_event(principal, "ai_fix_rolled_back", resource_type="skill_pack", resource_id=slug,
                        metadata={"skill_slug": skill_slug, "from": current_stable_version, "to": version, "reason": reason})
        notices.add(principal.workspace_id, "fix_rolled_back", f"A fix for {_skill_name(slug, skill_slug)} was undone.",
                    f"/workflows/{_skill_group_id(slug, skill_slug)}/{skill_slug}?tab=versions", "")

    # 1. Move the pointer — the single act of activation, same as publish.
    release_channel.set_stable_version(
        slug, skill_slug, version, set_by=principal.user_id, reason="rollback", from_version=current_stable_version
    )

    _set_released_group(slug, skill_slug, str(target_row.get("group_id") or ""))
    forget_popup_answers(slug, skill_slug, current_stable_version or "", version)

    # 2. Restore the mutable "currently live" mirror from the immutable snapshot —
    #    no artifact is copied into a new location or rebuilt, just re-served.
    #    `snapshot` is only this skill's own files (never pack.json — see
    #    skillpack_storage.write_release_snapshot), so company-level pack.json
    #    fields (target_url, tracking, other skills' entries) are untouched.
    write_mutable_mirror_files(slug, snapshot)

    # 3. Rewrite this skill's own component_versions entry (what the runtime's
    #    delta compares against) — no other skill's entry is touched.
    released_at_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    index = db_get(_MANIFEST_NS, "skill_pack_index") or []
    identifier = f"{slug}:{skill_slug}"
    db_set(
        _COMPONENT_VERSIONS_NS,
        f"skill_packs:{slug}:{skill_slug}",
        {"version": version, "released_at": released_at_iso, "files": []},
    )
    if identifier not in index:
        index.append(identifier)
        db_set(_MANIFEST_NS, "skill_pack_index", index)
    _compose_manifest()

    # 4. is_latest now tracks the channel, not "most recently published" —
    #    scoped to this skill's own version history only.
    for _key, row in db_list_kv(skillpack_versions_ns(slug, skill_slug)):
        if not isinstance(row, dict):
            continue
        should_be_latest = row.get("version") == version
        if bool(row.get("is_latest")) != should_be_latest:
            row["is_latest"] = should_be_latest
            db_set(skillpack_versions_ns(slug, skill_slug), row.get("version"), row)

    add_audit_event(
        principal, "rollback", resource_type="skill_pack", resource_id=slug,
        metadata={"skill_slug": skill_slug, "from": current_stable_version, "to": version},
    )
    release_channel.record_release_event(
        principal, slug, skill_slug, release_channel.EVT_CHANNEL_CHANGED,
        metadata={"channel": release_channel.STABLE, "from": current_stable_version, "to": version},
    )
    release_channel.record_release_event(
        principal, slug, skill_slug, release_channel.EVT_ROLLBACK_COMPLETED,
        metadata={"from": current_stable_version, "to": version},
    )

    return {"slug": slug, "skill_slug": skill_slug, "rolled_back_to": version, "previous_stable": current_stable_version}


class ReleaseBody(BaseModel):
    group_id: str = Field(default="", max_length=64)
    reason: str = Field(default="", max_length=300)


@router.post("/{installer_version}/releases/{version}/release")
def post_release_release(
    installer_version: str, version: str, skill_slug: str, request: Request, body: ReleaseBody | None = None
) -> dict[str, Any]:
    """Activate ONE skill's "ready" (published-but-undeployed) version — the
    Cloud-only Release/Deploy action. This is what "publish ≠ deploy" means in
    practice: publish_routes.post_publish_v2 only ever gets a version to
    "ready"; moving the stable channel, refreshing the mutable mirror runtimes
    actually sync, and recording this skill's component_versions entry all
    happen here, and nowhere else for a first-time release. Mirrors
    post_release_rollback's structure — the only difference is the
    precondition (a "ready" row here, an already-"published" one there) and
    that this also folds the skill into pack.json's skills/skill_groups union,
    which rollback never needs to touch since the skill is already listed."""
    validate_installer_version(installer_version)
    principal = current_principal(request)
    require_admin(principal)
    slug = workspace_dir_slug(principal.workspace_id)
    version = str(version or "").strip()
    skill_slug = str(skill_slug or "").strip()
    if not skill_slug:
        raise HTTPException(status_code=400, detail="skill_slug_required")
    return release_version(principal, slug, skill_slug, version, reason=body.reason if body else "",
                           group_id=body.group_id if body else "")


def release_version(principal: Any, slug: str, skill_slug: str, version: str, *, reason: str = "", group_id: str = "") -> dict[str, Any]:
    """Move one skill's "ready" version live. The admin's Release button and the fix Deploy button come through here: one set of rules."""
    _require_not_archived(slug, skill_slug)

    target_row = _version_row(slug, skill_slug, version)
    if target_row is None:
        raise HTTPException(status_code=404, detail="release_not_found")
    if target_row.get("status") != "ready":
        raise HTTPException(status_code=400, detail="release_not_ready")
    group_id = str(group_id or "").strip()
    if group_id:
        if get_known_group(slug, group_id) is None:
            raise HTTPException(status_code=404, detail="group_not_found")
        target_row["group_id"] = group_id
    elif _needs_group(slug, target_row):
        raise HTTPException(status_code=409, detail="group_required")
    target_group = str(target_row.get("group_id") or "")
    if target_group and group_status(get_known_group(slug, target_group)) != "approved":
        raise HTTPException(status_code=409, detail="group_not_approved")

    current_stable_version = release_channel.get_stable_version(slug, skill_slug)
    snapshot = read_release_snapshot(slug, skill_slug, version)
    if not snapshot:
        raise HTTPException(status_code=409, detail="release_snapshot_unavailable")

    release_channel.record_release_event(
        principal, slug, skill_slug, release_channel.EVT_RELEASE_STARTED,
        metadata={"from": current_stable_version, "to": version},
    )

    try:
        # 1. Refresh the mutable "currently live" mirror that _build_delta
        #    serves — this skill's own files only (never pack.json).
        write_mutable_mirror_files(slug, snapshot)

        # 2. Fold this skill into pack.json's skills/skill_groups union — a
        #    no-op if it's already there (every release after the first for
        #    this skill), the thing that first makes it runtime-visible if not.
        existing_pack = read_pack_json_mirror(slug)
        existing_skills = [s for s in (existing_pack.get("skills") or []) if isinstance(s, str)]
        if skill_slug not in existing_skills:
            existing_skills.append(skill_slug)
        existing_skill_groups = dict(existing_pack.get("skill_groups") or {})
        group_id = str(target_row.get("group_id") or "")
        if group_id:
            existing_skill_groups[skill_slug] = _skill_dir_group(slug, group_id)
        write_pack_json_mirror(slug, {"skills": existing_skills, "skill_groups": existing_skill_groups})

        # 3. Rewrite this skill's own component_versions entry (what the
        #    runtime's delta compares against) — no other skill's entry touched.
        released_at_iso = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        index = db_get(_MANIFEST_NS, "skill_pack_index") or []
        identifier = f"{slug}:{skill_slug}"
        db_set(
            _COMPONENT_VERSIONS_NS,
            f"skill_packs:{slug}:{skill_slug}",
            {"version": version, "released_at": released_at_iso, "files": []},
        )
        if identifier not in index:
            index.append(identifier)
            db_set(_MANIFEST_NS, "skill_pack_index", index)
        _compose_manifest()

        # 4. Move the stable channel pointer — the single act of activation,
        #    and the last write that matters.
        release_channel.set_stable_version(
            slug, skill_slug, version, set_by=principal.user_id, reason="release", from_version=current_stable_version
        )

        # Permissions follow the group of what is live, not of what is merely submitted.
        _set_released_group(slug, skill_slug, target_group)

        # 5. Flip this row to "published" / is_latest within this skill's own
        #    version history.
        target_row["status"] = "published"
        target_row["is_latest"] = True
        target_row["released_at"] = time.time()
        if target_row.get("origin") == "ai_fix":
            target_row["ai_fix"] = {**(target_row.get("ai_fix") or {}), "deployed_at": time.time(),
                                    "deployed_by": {"user_id": principal.user_id, "name": principal.name or principal.email or ""}}
        db_set(skillpack_versions_ns(slug, skill_slug), version, target_row)
        for _key, row in db_list_kv(skillpack_versions_ns(slug, skill_slug)):
            if not isinstance(row, dict):
                continue
            should_be_latest = row.get("version") == version
            if bool(row.get("is_latest")) != should_be_latest:
                row["is_latest"] = should_be_latest
                db_set(skillpack_versions_ns(slug, skill_slug), row.get("version"), row)

        add_audit_event(
            principal, "release", resource_type="skill_pack", resource_id=slug,
            metadata={"skill_slug": skill_slug, "from": current_stable_version, "to": version},
        )
        if target_row.get("origin") == "ai_fix":
            add_audit_event(
                principal, "ai_fix_released", resource_type="skill_pack", resource_id=slug,
                metadata={"skill_slug": skill_slug, "version": version, "approver": principal.user_id, "reason": reason},
            )
            notices.add(principal.workspace_id, "fix_deployed", f"A fix for {_skill_name(slug, skill_slug)} was deployed.",
                        f"/workflows/{target_group}/{skill_slug}?tab=versions", "")
        release_channel.record_release_event(
            principal, slug, skill_slug, release_channel.EVT_CHANNEL_CHANGED,
            metadata={"channel": release_channel.STABLE, "from": current_stable_version, "to": version},
        )
        release_channel.record_release_event(
            principal, slug, skill_slug, release_channel.EVT_RELEASE_SUCCEEDED,
            metadata={"from": current_stable_version, "to": version},
        )
    except Exception as exc:  # noqa: BLE001
        release_channel.record_release_event(
            principal, slug, skill_slug, release_channel.EVT_RELEASE_FAILED,
            metadata={"version": version, "error": str(exc)[:300]},
        )
        raise

    return {"slug": slug, "skill_slug": skill_slug, "released": version, "previous_stable": current_stable_version}


def _skill_name(slug: str, skill_slug: str) -> str:
    return str((_known_skill_row(slug, skill_slug) or {}).get("workflow_name") or "A workflow")


def _needs_group(slug: str, row: dict[str, Any]) -> bool:
    """A version still in the private default group reaches nobody who only runs: the admin must pick the group,
    once the company has an approved one to pick."""
    if str(row.get("group_id") or "") not in ("", access.DEFAULT_GROUP_ID):
        return False
    return any(g["group_id"] != access.DEFAULT_GROUP_ID and group_status(g) == "approved" for g in list_known_groups(slug))


def _set_released_group(slug: str, skill_slug: str, group_id: str) -> None:
    row = _known_skill_row(slug, skill_slug)
    if row is not None:
        row["released_group_id"] = group_id
        db_set(skillpack_known_skills_ns(), f"{slug}:{skill_slug}", row)


def _close_submission(slug: str, skill_slug: str, version: str, status: str, **extra: Any) -> dict[str, Any]:
    row = _version_row(slug, skill_slug, version)
    if row is None:
        raise HTTPException(status_code=404, detail="release_not_found")
    if row.get("status") != "ready":
        raise HTTPException(status_code=400, detail="release_not_ready")
    row.update(status=status, **extra)
    db_set(skillpack_versions_ns(slug, skill_slug), version, row)
    return row


@router.post("/{installer_version}/releases/{version}/reject")
def post_release_reject(
    installer_version: str, version: str, skill_slug: str, body: RejectBody, request: Request
) -> dict[str, Any]:
    """The admin's "no", with a reason the Builder sees. The live version is untouched."""
    validate_installer_version(installer_version)
    principal, slug = _require_owned_slug(request)
    reject_version(principal, slug, skill_slug, version, body.reason.strip())
    return {"slug": slug, "skill_slug": skill_slug, "rejected": version}


def reject_version(principal: Any, slug: str, skill_slug: str, version: str, reason: str = "") -> dict[str, Any]:
    """The admin's "no", shared by the Reject button and the fix Reject button."""
    row = _close_submission(
        slug, skill_slug, version, "rejected", reason=reason, reviewed_by=principal.user_id, reviewed_at=time.time(),
    )
    forget_popup_answers(slug, skill_slug, version, release_channel.get_stable_version(slug, skill_slug) or "")
    add_audit_event(
        principal, "release_reject", resource_type="skill_pack", resource_id=slug,
        metadata={"skill_slug": skill_slug, "version": version},
    )
    if row.get("origin") == "ai_fix":
        db_set(skillpack_versions_ns(slug, skill_slug), version,
               {**row, "ai_fix": {**(row.get("ai_fix") or {}), "rejected_at": time.time(),
                                  "rejected_by": {"user_id": principal.user_id, "name": principal.name or principal.email or ""}}})
        add_audit_event(principal, "ai_fix_rejected", resource_type="skill_pack", resource_id=slug,
                        metadata={"skill_slug": skill_slug, "version": version, "reason": reason})
    return row


@router.post("/{installer_version}/releases/{version}/withdraw")
def post_release_withdraw(installer_version: str, version: str, skill_slug: str, request: Request) -> dict[str, Any]:
    """The submitter takes back a version that is still waiting."""
    validate_installer_version(installer_version)
    principal, slug = _require_builder_slug(request, skill_slug)
    row = _version_row(slug, skill_slug, version)
    if row is not None and row.get("owner_user_id") != principal.user_id and not access.is_admin(principal):
        raise HTTPException(status_code=403, detail="group_permission_denied")
    _close_submission(slug, skill_slug, version, "withdrawn")
    return {"slug": slug, "skill_slug": skill_slug, "withdrawn": version}


@router.post("/{installer_version}/skills/archive")
def post_skill_archive(installer_version: str, skill_slug: str, request: Request) -> dict[str, Any]:
    """Take a published skill out of pack.json's skills/skill_groups union so
    every installed runtime drops it from list_skills on its next sync —
    without deleting anything already on disk on those machines. Version
    history, snapshots, component_versions and the stable channel are all left
    untouched, which is what makes unarchive a one-step restore."""
    validate_installer_version(installer_version)
    principal, slug = _require_owned_slug(request)
    skill_slug = str(skill_slug or "").strip()
    if not skill_slug:
        raise HTTPException(status_code=400, detail="skill_slug_required")

    row = _known_skill_row(slug, skill_slug)
    if row is None:
        raise HTTPException(status_code=404, detail="skill_not_found")
    if row.get("archived"):
        raise HTTPException(status_code=400, detail="already_archived")

    archive_skill(principal, slug, row)
    return {"slug": slug, "skill_slug": skill_slug, "archived": True}


def archive_skill(principal: Any, slug: str, row: dict[str, Any], *, reason: str = "") -> None:
    """Take one skill out of the runtime-facing union. ``reason`` lets a group restore undo only its own."""
    skill_slug = row["skill_slug"]
    row["archived"] = True
    row["archived_at"] = time.time()
    row["archived_reason"] = reason
    db_set(skillpack_known_skills_ns(), f"{slug}:{skill_slug}", row)

    existing_pack = read_pack_json_mirror(slug)
    remaining_skills = [s for s in (existing_pack.get("skills") or []) if isinstance(s, str) and s != skill_slug]
    remaining_groups = {k: v for k, v in dict(existing_pack.get("skill_groups") or {}).items() if k != skill_slug}
    write_pack_json_mirror(slug, {"skills": remaining_skills, "skill_groups": remaining_groups})

    release_channel.record_release_event(principal, slug, skill_slug, release_channel.EVT_SKILL_ARCHIVED)


@router.post("/{installer_version}/skills/unarchive")
def post_skill_unarchive(installer_version: str, skill_slug: str, request: Request) -> dict[str, Any]:
    """Restore an archived skill. If it has a stable release, folds it back
    into pack.json's skills/skill_groups union — the same union-membership
    logic post_release_release uses — so runtimes pick it back up on their
    next sync. A skill that was archived before ever being released stays out
    of pack.json (there's nothing to restore) but is no longer flagged."""
    validate_installer_version(installer_version)
    principal, slug = _require_owned_slug(request)
    skill_slug = str(skill_slug or "").strip()
    if not skill_slug:
        raise HTTPException(status_code=400, detail="skill_slug_required")

    row = _known_skill_row(slug, skill_slug)
    if row is None:
        raise HTTPException(status_code=404, detail="skill_not_found")
    if not row.get("archived"):
        raise HTTPException(status_code=400, detail="not_archived")
    reason = str(row.get("archived_reason") or "")
    if reason.startswith("group:") and group_status(get_known_group(slug, reason[6:])) == "deleted":
        raise HTTPException(status_code=409, detail="group_deleted")

    restored = unarchive_skill(principal, slug, row)
    return {"slug": slug, "skill_slug": skill_slug, "archived": False, "restored": restored}


def unarchive_skill(principal: Any, slug: str, row: dict[str, Any]) -> bool:
    skill_slug = row["skill_slug"]
    row["archived"] = False
    row.pop("archived_at", None)
    row.pop("archived_reason", None)
    db_set(skillpack_known_skills_ns(), f"{slug}:{skill_slug}", row)

    stable_version = release_channel.get_stable_version(slug, skill_slug)
    if stable_version:
        existing_pack = read_pack_json_mirror(slug)
        existing_skills = [s for s in (existing_pack.get("skills") or []) if isinstance(s, str)]
        if skill_slug not in existing_skills:
            existing_skills.append(skill_slug)
        existing_skill_groups = dict(existing_pack.get("skill_groups") or {})
        group_id = str(row.get("released_group_id") or row.get("group_id") or "")
        if group_id:
            existing_skill_groups[skill_slug] = _skill_dir_group(slug, group_id)
        write_pack_json_mirror(slug, {"skills": existing_skills, "skill_groups": existing_skill_groups})

    release_channel.record_release_event(principal, slug, skill_slug, release_channel.EVT_SKILL_UNARCHIVED)
    return bool(stable_version)


@router.put("/{installer_version}/groups/{group_id}")
def put_group(
    installer_version: str, group_id: str, body: UpsertGroupBody, request: Request
) -> dict[str, Any]:
    """The app no longer makes or renames groups (owner decision 2026-12-06); an older app still calls this for
    every local group, so an unchanged name answers quietly."""
    validate_installer_version(installer_version)
    principal = current_principal(request)
    check_builder(principal)
    slug = workspace_dir_slug(principal.workspace_id)
    gid = _validate_slug(group_id)
    name = body.group_name.strip()
    if get_skill_pack(principal.workspace_id) is None:
        display = body.company_name.strip() or body.display_name.strip() or principal.workspace_name or slug
        get_or_create_skill_pack(principal.workspace_id, display_name=display)

    row = get_known_group(slug, gid)
    if group_status(row) == "deleted":
        raise HTTPException(status_code=410, detail="group_deleted")
    if row is None:
        if gid != access.DEFAULT_GROUP_ID:
            raise HTTPException(status_code=403, detail="groups_admin_only")
        row = save_known_group({
            "slug": slug, "group_id": gid, "group_name": name, "created_at": time.time(),
            "submitted_by": principal.user_id, "status": "approved",
        })
    elif gid != access.DEFAULT_GROUP_ID and name != row.get("group_name"):
        raise HTTPException(status_code=403, detail="groups_admin_only")
    return {
        "slug": slug, "group_id": gid, "group_name": row.get("group_name", name),
        "status": group_status(row), "pending_name": "",
    }


@router.get("/{installer_version}/groups")
def get_groups(installer_version: str, request: Request) -> dict[str, Any]:
    """Cloud's Skill Packages → Group → Workflow navigation. Unions Studio-synced
    groups (possibly empty) with every skill ever published (from the publish-time
    skill registry, not the runtime-facing pack.json mirror). A Builder sees only the
    groups they hold ``view`` on; deleted groups are listed for the admin to restore."""
    validate_installer_version(installer_version)
    principal = current_principal(request)
    check_builder(principal)
    slug = workspace_dir_slug(principal.workspace_id)
    from app.api.approval_routes import close_group_requests

    close_group_requests(principal.workspace_id)
    visible = access.visible_group_ids(principal, "view")

    groups: dict[str, dict[str, Any]] = {}
    for row in list_known_groups(slug):
        group_id = str(row.get("group_id") or "")
        if not group_id:
            continue
        groups[group_id] = {
            "group_id": group_id,
            "group_name": str(row.get("group_name") or ""),
            "status": group_status(row),
            "pending_name": str(row.get("pending_name") or ""),
            "reason": str(row.get("reason") or ""),
            "workflows": [],
        }
    for row in list_known_skills(slug):
        skill_slug = str(row.get("skill_slug") or "")
        if not skill_slug:
            continue
        group_id = str(row.get("released_group_id") or row.get("group_id") or "")
        group = groups.setdefault(group_id, {
            "group_id": group_id, "group_name": "", "status": "approved", "pending_name": "", "reason": "",
            "workflows": [],
        })
        if not group["group_name"] and row.get("group_name"):
            group["group_name"] = row["group_name"]

        current_stable_version = release_channel.get_stable_version(slug, skill_slug)
        ready_row = None
        for _k, v in db_list_kv(skillpack_versions_ns(slug, skill_slug)):
            if isinstance(v, dict) and v.get("status") == "ready":
                if ready_row is None or float(v.get("published_at") or 0) > float(ready_row.get("published_at") or 0):
                    ready_row = v
        group["workflows"].append(
            {
                "skill_slug": skill_slug,
                "workflow_name": row.get("workflow_name") or skill_slug,
                "current_stable_version": current_stable_version,
                "has_ready_version": ready_row is not None,
                "ready_version": ready_row.get("version") if ready_row else None,
                "archived": bool(row.get("archived")),
            }
        )

    shown = [
        g for g in groups.values()
        if (visible is None or g["group_id"] in visible) and (principal.client == "dashboard" or g["status"] != "deleted")
    ]
    return {"slug": slug, "groups": shown}


@router.get("/{installer_version}/deployments")
def get_deployments(installer_version: str, skill_slug: str, request: Request) -> dict[str, Any]:
    """Runtime deployment status for ONE skill, derived only from data the
    runtime actually reports (runtime_registrations) — never fabricated. A
    registration that predates skill-version reporting (an already-deployed
    runtime that hasn't self-updated yet) reads as "unknown", not "up to
    date". A machine missing only this skill (but current on others) reads
    "pending", not "up to date" — this never looks at a sibling skill's
    version."""
    validate_installer_version(installer_version)
    principal, slug = _require_owned_slug(request)

    desired_version = release_channel.get_stable_version(slug, skill_slug)
    stale_cutoff = time.time() - _STALE_RUNTIME_DAYS * 86400

    machines: list[dict[str, Any]] = []
    counts = {"up_to_date": 0, "pending": 0, "failed": 0, "offline": 0, "unknown": 0}
    for reg in db_list("runtime_registrations"):
        if not isinstance(reg, dict) or reg.get("company") != slug or reg.get("workspace_id") != principal.workspace_id:
            continue
        all_installed = reg.get("skill_versions") if isinstance(reg.get("skill_versions"), dict) else None
        installed = all_installed.get(skill_slug) if all_installed else None
        all_sync_errors = reg.get("sync_errors") if isinstance(reg.get("sync_errors"), dict) else None
        sync_error = all_sync_errors.get(skill_slug) if all_sync_errors else None
        last_seen = float(reg.get("last_seen") or 0)
        is_offline = last_seen < stale_cutoff
        if is_offline:
            status = "offline"
        elif sync_error and installed != desired_version:
            # A machine that already caught up (installed == desired) never
            # reads "failed" just because an older error is still cached —
            # only an unresolved failure (the version still hasn't advanced)
            # counts.
            status = "failed"
        elif installed is None or desired_version is None:
            status = "unknown"
        elif installed == desired_version:
            status = "up_to_date"
        else:
            status = "pending"
        counts[status] += 1
        machines.append(
            {
                "machine_id": reg.get("install_id") or reg.get("platform") or "",
                "platform": reg.get("platform", ""),
                "runtime_version": reg.get("runtime_version", ""),
                "installed_skill_versions": installed,
                "desired_skill_version": desired_version,
                "status": status,
                "sync_error": sync_error if status == "failed" else None,
                "last_seen": last_seen,
                "last_sync": last_seen,
            }
        )
    machines.sort(key=lambda m: m["last_seen"], reverse=True)

    return {
        "slug": slug,
        "skill_slug": skill_slug,
        "desired_version": desired_version,
        "machines": machines,
        "summary": {"total": len(machines), **counts},
    }
