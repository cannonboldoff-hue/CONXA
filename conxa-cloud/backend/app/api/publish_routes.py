"""Publish endpoints used by Build Studio.

Build Studio compiles locally, then publishes the data-only skill pack here so
signed-in computers can pull deltas (served by skillpack_update_routes).

Ownership: the first workspace to publish a slug owns it. Subsequent publishes
must come from the same workspace (403 otherwise).
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import re
import secrets
import time
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.config import settings
from conxa_core.db import db_get, db_set, db_list_kv
from conxa_core.sync_paths import sync_delta_path
from conxa_core.workspace import workspace_dir_slug
from conxa_core.storage.skill_pack_store import (
    get_or_create_skill_pack,
    save_skill_pack,
)
from conxa_core.models.workflow import SkillPackBuild
from app.api.events_routes import TEST_NS
from app.api.deps import check_builder, check_group_perm, current_principal, entitlement_http_error
from app.api.product_ownership import (
    SUPPORTED_INSTALLER_GENERATIONS,
    validate_installer_version,
)
from app.api.skillpack_storage import (
    read_pack_json_mirror,
    get_known_group,
    group_status,
    record_known_skill,
    save_known_group,
    skillpack_known_skills_ns,
    skill_packs_dir,
    skillpack_versions_ns,
    write_pack_json_mirror,
    write_release_snapshot,
)
from app.services.entitlements import (
    ensure_trial_active,
    ensure_workflow_publishable,
    normalize_plan,
    record_published_workflow,
)
from app.services import access, notices
from app.services.rbac import require_admin
from app.services.saas import add_audit_event, billing_for
from app.services import release_channel
from app.services.tracking_analytics import seed_recorded_baseline
from app.api.updates_routes import _require_admin

router = APIRouter(prefix="/workflows", tags=["publish"])
admin_router = APIRouter(prefix="/admin", tags=["admin"])
logger = logging.getLogger(__name__)

_SAFE_SLUG = set("abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_")
_SEMVER_RE = re.compile(
    r"^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$"
)

# Settings KV singleton holding the "current" installer generation stamped
# into newly built installers. Falls back to the last entry in
# SUPPORTED_INSTALLER_GENERATIONS when unset.
_PLATFORM_SETTINGS_NS = "platform"
_INSTALLER_GENERATIONS_KEY = "installer_generations"


# ---------------------------------------------------------------------------
# Request bodies
# ---------------------------------------------------------------------------

class PublishFile(BaseModel):
    path: str = Field(..., min_length=1, max_length=256)
    content_base64: str = Field(..., min_length=1)


class PublishBody(BaseModel):
    slug: str = Field(default="", max_length=64)  # Deprecated — ignored, workspace_id derived from principal
    skill_slug: str = Field(..., min_length=1, max_length=64)
    group_id: str = Field(default="", max_length=64)
    # The Studio workflow this came from: two different workflows must not share one skill name.
    workflow_id: str = Field(default="", max_length=128)
    # Display-only names for Cloud's Skill Packages → Group → Workflow
    # navigation — Build Studio already has both on its Group/Workflow
    # entities. Falls back to the slug/group_id itself when absent (an older
    # Build Studio that hasn't picked this up yet).
    group_name: str = Field(default="", max_length=128)
    workflow_name: str = Field(default="", max_length=128)
    display_name: str = Field(default="", max_length=128)
    target_url: str = Field(default="")
    protected_url: str = Field(default="")
    skill_pack_version: str = Field(..., min_length=1, max_length=32)
    release_notes: str = Field(default="", max_length=2000)
    # Whether Build Studio's local test run passed for this workflow before
    # publish — surfaced to Cloud admins reviewing a "ready for release"
    # version alongside its diff and artifact.
    tests_passed: bool = Field(default=False)
    # Fingerprint of the built workflow the test ran on. The cloud holds the newest test result it was told of and
    # refuses a version whose workflow was not passed as it stands. Empty from an older Studio: not checked.
    skill_sha: str = Field(default="", max_length=64)
    # How long the human took to perform the workflow once, live, during recording
    # (Build Studio's Workflow.recording_duration_seconds). Seeds the ROI baseline —
    # see tracking_analytics.seed_recorded_baseline. None for a Build Studio that
    # hasn't picked this up yet, or if the recording predates the field.
    recording_duration_seconds: float | None = Field(default=None)
    files: list[PublishFile] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _validate_slug(slug: str) -> str:
    s = slug.strip()
    if not s or any(c not in _SAFE_SLUG for c in s) or ".." in s:
        raise HTTPException(status_code=400, detail="invalid_slug")
    return s


def _validate_rel_path(rel: str) -> str:
    r = rel.strip().replace("\\", "/")
    if not r or r.startswith("/") or ".." in r.split("/"):
        raise HTTPException(status_code=400, detail=f"invalid_file_path: {rel}")
    return r


def _validate_skill_pack_version(version: str) -> str:
    value = str(version or "").strip()
    if not _SEMVER_RE.fullmatch(value):
        raise HTTPException(status_code=400, detail="invalid_skill_pack_version")
    return value


def _validate_release_notes(notes: str | None) -> str:
    value = str(notes or "").strip()
    if not value:
        raise HTTPException(status_code=400, detail="release_notes_required")
    if len(value) > 2000:
        raise HTTPException(status_code=400, detail="release_notes_too_long")
    return value


def _mint_pack_token(
    namespace: str, slug: str, workspace_id: str, version: str, owner_user_id: str
) -> str:
    """Return the per-company long-lived token in ``namespace``, minting one on
    first publish and reusing it on republish.

    Rotating a token is done by deleting its KV entry, which forces a new one on
    the next publish. Keyed by slug (the workspace identifier) so that tracking
    aggregation and verification can find tokens by the workspace slug."""
    existing = db_get(namespace, slug)
    if isinstance(existing, dict) and existing.get("token"):
        token = str(existing["token"])
    else:
        token = secrets.token_urlsafe(32)
    db_set(
        namespace,
        slug,
        {
            "token": token,
            "company": slug,
            "version": version,
            "workspace_id": workspace_id,
            "owner_user_id": owner_user_id,
            "updated_at": time.time(),
        },
    )
    return token


def _tracking_token(slug: str, workspace_id: str, version: str, owner_user_id: str) -> str:
    """Telemetry ingest token embedded in pack.json (see tracking_routes)."""
    return _mint_pack_token("tracking_tokens", slug, workspace_id, version, owner_user_id)


def _api_base(request: Request) -> str:
    if settings.api_base_url:
        return settings.api_base_url.rstrip("/")
    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",", 1)[0].strip()
    forwarded_host = request.headers.get("x-forwarded-host", "").split(",", 1)[0].strip()
    if forwarded_proto and forwarded_host:
        return f"{forwarded_proto}://{forwarded_host}".rstrip("/")
    return str(request.base_url).rstrip("/")


def _upsert_published_skill_pack(
    body: PublishBody, slug: str, skill_pack_version: str, workspace_id: str
) -> None:
    """Mirror a publish into the cloud's own SkillPack record for this workspace —
    dashboard-visible build metadata. The workflows that compiled into this
    release live in Build Studio's local store, not here; the cloud only ever
    sees the published artifact, so it tracks the package, not the sources."""
    name = body.display_name.strip() or slug
    pack = get_or_create_skill_pack(workspace_id, display_name=name)
    pack.build = SkillPackBuild(last_built_at=time.time(), output_path="", version=skill_pack_version)
    save_skill_pack(pack)


def _decode_publish_files(files: list[PublishFile]) -> dict[str, bytes]:
    """Validate + base64-decode every file once, so the artifact hash, the
    immutable snapshot, and the mutable mirror all read from the same bytes."""
    decoded: dict[str, bytes] = {}
    for f in files:
        rel = _validate_rel_path(f.path)
        try:
            decoded[rel] = base64.b64decode(f.content_base64, validate=True)
        except (ValueError, base64.binascii.Error) as exc:
            raise HTTPException(status_code=400, detail=f"invalid_base64: {rel}") from exc
    return decoded


def _artifact_sha256(files: dict[str, bytes]) -> str:
    """Canonical hash over sorted (path, bytes) pairs — the release fingerprint
    used both to identify a published release and to detect a byte-identical
    republish (``skill_pack_artifact_unchanged`` below)."""
    hasher = hashlib.sha256()
    for path in sorted(files):
        hasher.update(path.encode("utf-8"))
        hasher.update(b"\x00")
        hasher.update(files[path])
        hasher.update(b"\x00")
    return hasher.hexdigest()


# ---------------------------------------------------------------------------
# Publish skill pack data
# ---------------------------------------------------------------------------

def _publish_skill_pack_impl(
    slug: str, body: PublishBody, principal: Any, request: Request, installer_version: str | None
) -> dict[str, Any]:
    """Shared by the legacy ``/publish`` route and the versioned
    ``/{installer_version}/{slug}/skill-packs/upload`` route. ``installer_version``
    is ``None`` for the legacy route (unversioned URLs are minted into pack.json,
    matching every runtime already deployed against them).

    Publishing is a release transaction (docs/archive/design/Implementation-Plan.md §3.4): the
    stable channel only ever moves after the immutable per-version snapshot and
    its version-history row are durably persisted, and never moves at all if
    anything before that fails — see the numbered steps below. A duplicate
    version number is rejected outright; a byte-identical republish (same
    artifact hash as the current stable release) is rejected explicitly rather
    than silently minting a no-op version.
    """
    skill_slug = body.skill_slug.strip()
    if not skill_slug:
        raise HTTPException(status_code=400, detail="skill_slug_required")

    try:
        ensure_trial_active(principal)
        ensure_workflow_publishable(principal, [skill_slug])
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc

    if body.skill_sha and body.workflow_id:
        tested = db_get(TEST_NS.format(principal.workspace_id), body.workflow_id)
        if not (isinstance(tested, dict) and tested.get("outcome") == "passed" and tested.get("skill_sha") == body.skill_sha):
            raise HTTPException(status_code=409, detail="test_required")

    skill_pack_version = _validate_skill_pack_version(body.skill_pack_version)
    decoded_files = _decode_publish_files(body.files)
    artifact_sha256 = _artifact_sha256(decoded_files)

    group_id = body.group_id.strip() or access.DEFAULT_GROUP_ID
    known = db_get(skillpack_known_skills_ns(), f"{slug}:{skill_slug}")
    known = known if isinstance(known, dict) else {}
    if body.workflow_id and known.get("workflow_id") and known["workflow_id"] != body.workflow_id:
        raise HTTPException(status_code=409, detail="skill_slug_taken")
    check_builder(principal)
    check_group_perm(principal, group_id, "submit")
    old_group = str(known.get("released_group_id") or known.get("group_id") or "")
    if old_group and old_group != group_id:
        check_group_perm(principal, old_group, "edit")  # moving a workflow out of a group
    group_row = get_known_group(slug, group_id)
    if group_status(group_row) == "deleted":
        raise HTTPException(status_code=410, detail="group_deleted")

    # What was submitted for review is what gets released: a version number is never
    # overwritten. Two exceptions: a publish that crashed before reaching "ready"
    # (legacy "pending"), and a retry that uploads byte-identical files.
    existing_row = db_get(skillpack_versions_ns(slug, skill_slug), skill_pack_version)
    if isinstance(existing_row, dict) and existing_row.get("status", "published") != "pending":
        if not (existing_row.get("status") == "ready" and existing_row.get("artifact_sha256") == artifact_sha256):
            raise HTTPException(status_code=409, detail="skill_pack_version_exists")

    # Publishing an artifact byte-identical to what's already live is almost
    # always a mistake (forgot to rebuild, re-ran a stale script) — reject it
    # explicitly instead of quietly minting a no-op version. Prefer blocking
    # over an implicit "republish" per the release-system plan. Scoped to this
    # skill's own stable version — a sibling skill's artifact never affects it.
    current_stable_version = release_channel.get_stable_version(slug, skill_slug)
    if current_stable_version:
        current_stable_row = db_get(skillpack_versions_ns(slug, skill_slug), current_stable_version)
        if isinstance(current_stable_row, dict) and current_stable_row.get("artifact_sha256") == artifact_sha256:
            raise HTTPException(status_code=409, detail="skill_pack_artifact_unchanged")

    release_channel.record_release_event(
        principal, slug, skill_slug, release_channel.EVT_PUBLISH_STARTED, metadata={"version": skill_pack_version}
    )

    try:
        published_at = time.time()
        api_base = _api_base(request)
        if installer_version:
            sync_url_path = sync_delta_path(slug, installer_version)
            tracking_url_path = f"/api/v1/workflows/{installer_version}/{slug}/tracking/events"
        else:
            sync_url_path = sync_delta_path(slug, None)
            tracking_url_path = f"/api/v1/tracking/{slug}/events"
        tracking = {
            "enabled": True,
            "tracking_url": f"{api_base}{tracking_url_path}",
            "tracking_token": _tracking_token(slug, principal.workspace_id, skill_pack_version, principal.user_id),
            "workspace_id": slug,
            "schema_version": 1,
            "protocol_version": 1,
        }
        # 1. Write the immutable per-version snapshot FIRST. This is the artifact
        #    a future rollback (or the initial Release) restores from — never
        #    touched again after this call. Scoped to this skill's own files
        #    only (never pack.json — see skillpack_storage.write_release_snapshot).
        write_release_snapshot(slug, skill_slug, skill_pack_version, decoded_files)

        # 2. Version-history row, written as "ready" — uploaded and durably
        #    persisted, but NOT yet activated. A Cloud admin's explicit
        #    Release/Deploy action (release_routes.post_release_release) is
        #    what flips this to "published" and moves the stable channel —
        #    publishing here never touches runtime-servable state. One row
        #    per (slug, skill_slug, version) — this skill's own independent
        #    history.
        history_row = {
            "slug": slug,
            "skill_slug": skill_slug,
            "version": skill_pack_version,
            "release_notes": body.release_notes.strip(),
            "group_id": group_id,
            "workflow_id": body.workflow_id,
            "tests_passed": body.tests_passed,
            "workspace_id": principal.workspace_id,
            "owner_user_id": principal.user_id,
            "published_by": {"user_id": principal.user_id, "email": principal.email, "name": principal.name},
            "published_at": published_at,
            "files_written": len(decoded_files),
            "file_count": len(decoded_files),
            "size_bytes": sum(len(v) for v in decoded_files.values()),
            "artifact_sha256": artifact_sha256,
            "status": "ready",
            "is_latest": False,
        }
        db_set(skillpack_versions_ns(slug, skill_slug), skill_pack_version, history_row)
        # One submission waits for review at a time: the newest.
        for _key, older in db_list_kv(skillpack_versions_ns(slug, skill_slug)):
            if isinstance(older, dict) and older.get("status") == "ready" and older.get("version") != skill_pack_version:
                db_set(skillpack_versions_ns(slug, skill_slug), older["version"], {**older, "status": "superseded"})
        # A group the admin has not seen yet goes into the approval queue with its first workflow.
        if group_row is None:
            save_known_group({
                "slug": slug, "group_id": group_id,
                "group_name": body.group_name.strip() or ("Default" if group_id == access.DEFAULT_GROUP_ID else ""),
                "created_at": time.time(), "submitted_by": principal.user_id,
                "status": "approved" if group_id == access.DEFAULT_GROUP_ID else "pending",
            })
        release_channel.record_release_event(
            principal, slug, skill_slug, release_channel.EVT_VERSION_CREATED, metadata={"version": skill_pack_version}
        )

        # Company-level pack.json plumbing only — sync endpoint, tracking,
        # display name. Deliberately excludes `skills`/`skill_groups` (the union
        # that tells a runtime "what skills does this company have") and any
        # component_versions/manifest entry for this skill — those are what
        # `_build_delta` actually serves, and moving them here would make this
        # skill downloadable before anyone released it. The Release/Deploy
        # endpoint (release_routes.post_release_release) adds them.
        existing_pack = read_pack_json_mirror(slug)
        pack_updates = {
            "workspace_id": slug,
            "display_name": body.display_name.strip() or existing_pack.get("display_name") or slug,
            "release_notes": body.release_notes.strip(),
            "published_at": published_at,
            "sync_endpoint": f"{api_base}{sync_url_path}",
            "tracking": tracking,
        }
        if installer_version:
            pack_updates["installer_version"] = installer_version
        write_pack_json_mirror(slug, pack_updates)
        _upsert_published_skill_pack(body, slug, skill_pack_version, principal.workspace_id)
        record_known_skill(
            slug, skill_slug,
            group_id=group_id, group_name=body.group_name.strip(), workflow_name=body.workflow_name.strip(),
            workflow_id=body.workflow_id,
        )
        record_published_workflow(principal.workspace_id, skill_slug)
        seed_recorded_baseline(principal.workspace_id, skill_slug, body.recording_duration_seconds)

        add_audit_event(
            principal,
            "publish",
            resource_type="skill_pack",
            resource_id=slug,
            metadata={"skill_slug": skill_slug, "version": skill_pack_version, "files_written": len(decoded_files)},
        )
        notices.add(principal.workspace_id, "workflow_waiting", f"{body.workflow_name.strip() or 'A workflow'} is waiting for your release.",
                    "/workflows", f"publish:{slug}:{skill_slug}:{skill_pack_version}")
        release_channel.record_release_event(
            principal, slug, skill_slug, release_channel.EVT_PUBLISH_SUCCEEDED, metadata={"version": skill_pack_version}
        )
    except Exception as exc:  # noqa: BLE001
        release_channel.record_release_event(
            principal,
            slug,
            skill_slug,
            release_channel.EVT_PUBLISH_FAILED,
            metadata={"version": skill_pack_version, "error": str(exc)[:300]},
        )
        raise

    billing = billing_for(principal)
    return {
        "slug": slug,
        "version": skill_pack_version,
        "files_written": len(decoded_files),
        "sync_url": sync_url_path,
        "tracking": tracking,
        "workspace_id": principal.workspace_id,
        "published_at": published_at,
        "plan": normalize_plan(billing),
    }


@router.post("/publish")
def post_publish(body: PublishBody, request: Request) -> dict[str, Any]:
    """Legacy, unversioned publish route. Kept permanently — see
    ``post_publish_v2`` for the versioned equivalent, and docs/TRD.md §3.3
    for why this can never be removed."""
    principal = current_principal(request)
    slug = workspace_dir_slug(principal.workspace_id)
    return _publish_skill_pack_impl(slug, body, principal, request, installer_version=None)


@router.post("/{installer_version}/skill-packs/upload")
def post_publish_v2(
    installer_version: str, body: PublishBody, request: Request
) -> dict[str, Any]:
    principal = current_principal(request)
    installer_version = validate_installer_version(installer_version)
    slug = workspace_dir_slug(principal.workspace_id)
    return _publish_skill_pack_impl(slug, body, principal, request, installer_version=installer_version)


@router.get("/{installer_version}/skill-packs/versions")
def get_skill_pack_versions_v2(
    installer_version: str, skill_slug: str, request: Request
) -> dict[str, Any]:
    principal = current_principal(request)
    slug = workspace_dir_slug(principal.workspace_id)
    return _skill_pack_versions_impl(slug, skill_slug, request)


def _skill_pack_versions_impl(slug: str, skill_slug: str, request: Request) -> dict[str, Any]:
    """Authenticated release history for ONE skill — the
    version/release-comment/publishing-limit surface for Skill Pack Publishing.
    Every skill has its own independent history; a sibling skill's versions
    never appear here."""
    principal = current_principal(request)
    check_builder(principal)
    slug = _validate_slug(slug)
    known = db_get(skillpack_known_skills_ns(), f"{slug}:{skill_slug}")
    if isinstance(known, dict):
        check_group_perm(principal, str(known.get("released_group_id") or known.get("group_id") or ""), "view")

    versions = [
        row
        for _key, row in db_list_kv(skillpack_versions_ns(slug, skill_slug))
        if isinstance(row, dict) and row.get("workspace_id") == principal.workspace_id
    ]
    versions.sort(key=lambda item: float(item.get("published_at") or 0), reverse=True)
    for v in versions:   # the Versions tab tells a recorded version from an AI fix or a popup answer
        by = v.get("published_by") or {}
        v["origin"] = v.get("origin") if v.get("origin") in ("ai_fix", "popup_answer") else "recorded"
        v["made_by"] = {"email": by.get("email") or "", "name": by.get("name") or ""} if by else None
        v["fix_id"] = f"{skill_slug}@{v.get('version')}" if v["origin"] == "ai_fix" else None

    current_stable_version = release_channel.get_stable_version(slug, skill_slug)
    current_stable = next((v for v in versions if v.get("version") == current_stable_version), None)
    return {"slug": slug, "skill_slug": skill_slug, "versions": versions, "current_stable": current_stable}


# ---------------------------------------------------------------------------
# Installer upload (authed) + download (public)
# ---------------------------------------------------------------------------

@router.get("/generations")
def get_installer_generations() -> dict[str, Any]:
    """Public. Returns the current default installer generation that Build
    Studio/CI should stamp into newly built installers, plus the full
    supported/deprecated sets. `{installer_version}` is frozen into each
    installer at build time — this endpoint only ever affects *new* builds,
    never already-installed runtimes."""
    row = db_get(_PLATFORM_SETTINGS_NS, _INSTALLER_GENERATIONS_KEY)
    if isinstance(row, dict) and row.get("current") in SUPPORTED_INSTALLER_GENERATIONS:
        return {
            "current": row["current"],
            "supported": list(SUPPORTED_INSTALLER_GENERATIONS),
            "deprecated": list(row.get("deprecated") or []),
        }
    return {
        "current": SUPPORTED_INSTALLER_GENERATIONS[-1],
        "supported": list(SUPPORTED_INSTALLER_GENERATIONS),
        "deprecated": [],
    }


@admin_router.post("/workflows/generations")
def post_installer_generations(body: dict[str, Any], authorization: str = Header(default="")) -> dict[str, Any]:
    """Admin-only (Bearer CONXA_ADMIN_TOKEN). Flips the default generation
    stamped into new installer builds. Never affects already-installed
    runtimes — see ``get_installer_generations`` docstring above."""
    _require_admin(authorization)
    current = str(body.get("current") or "").strip()
    if current not in SUPPORTED_INSTALLER_GENERATIONS:
        raise HTTPException(status_code=400, detail="unsupported_installer_version")
    deprecated = [v for v in (body.get("deprecated") or []) if v in SUPPORTED_INSTALLER_GENERATIONS]
    row = {"current": current, "deprecated": deprecated, "updated_at": time.time()}
    db_set(_PLATFORM_SETTINGS_NS, _INSTALLER_GENERATIONS_KEY, row)
    return row
