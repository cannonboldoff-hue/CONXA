"""Customer installers built by Conxa's own GitHub Actions (Windows ``.exe`` and Mac ``.pkg``).

An org admin gives the company a name and logo in the dashboard and presses Build. The cloud records the
job and tells GitHub Actions (``build-installer.yml``) to build both installers there: signing keys live
only in GitHub, never on a customer's or vendor's computer. The jobs fetch their inputs from here, build,
and upload the finished files back. Admins download them from the dashboard.

This sits beside the older Studio-built installer upload (``publish_routes``) and does not touch it; those
files keep their own storage and links. Installers built here live in their own folder and namespaces.

Trust: the dashboard routes are admin-only (``require_admin``: a desktop app's token is never enough). The
``/ci/...`` routes accept only the server-side admin credential ``CONXA_ADMIN_TOKEN`` that Conxa's CI already
holds (it skips the Clerk gate in the middleware; ``_require_admin`` checks it here). A build's inputs include the
company's secret sync token, so nothing here ever logs ``pack.json``. Downloads use the same signed,
time-limited links as the other installers.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import secrets
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Header, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from conxa_core.config import active_environment, settings
from conxa_core.db import db_get, db_set
from conxa_core.sync_paths import sync_delta_path
from conxa_core.workspace import workspace_dir_slug

from app.api.deps import current_principal, entitlement_http_error
from app.api.installer_storage import sign_installer, verify_installer_signature
from app.api.skillpack_storage import read_pack_json_mirror, write_pack_json_mirror
from app.api import publish_routes, updates_routes
from app.services.entitlements import ensure_trial_active, ensure_white_label_allowed
from app.services.rbac import require_admin
from app.services.saas import add_audit_event

router = APIRouter(prefix="/installer-builds", tags=["installer-builds"])
logger = logging.getLogger(__name__)

PLATFORMS = ("win", "mac")
_EXT = {"win": ".exe", "mac": ".pkg"}
_BRANDING_NS = "installer_branding"
_JOBS_NS = "installer_build_jobs"
_LATEST_NS = "installer_build_latest"
_MAX_LOGO_BYTES = 512 * 1024
_ACTIVE_WINDOW_S = 45 * 60  # a build that has not reported back for this long is treated as stuck
_PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
_WORKFLOW_FILE = "build-installer.yml"


# ── helpers ─────────────────────────────────────────────────────────────────────

def _slug(principal: Any) -> str:
    return workspace_dir_slug(principal.workspace_id)


def _require_ci(authorization: str) -> None:
    updates_routes._require_admin(authorization)


def _validate_platform(platform: str) -> str:
    if platform not in PLATFORMS:
        raise HTTPException(status_code=400, detail="invalid_platform")
    return platform


def _artifact_path(slug: str, platform: str, filename: str) -> Path:
    return Path(settings.data_dir) / "installer_builds" / slug / platform / filename


def _safe_filename(name: str, platform: str) -> str:
    """A download name made only of letters, digits, dash, underscore and dot, ending in the platform's extension."""
    cleaned = "".join(c for c in name if c.isalnum() or c in "-_.").strip(".") or "Conxa-Setup"
    if not cleaned.lower().endswith(_EXT[platform]):
        cleaned += _EXT[platform]
    return cleaned[:120]


def _download_url(slug: str, platform: str) -> str:
    url = f"/api/v1/installer-builds/download/{slug}/{platform}"
    if settings.installer_signing_key:
        ts = int(time.time())
        url += f"?ts={ts}&sig={sign_installer(slug, f'cloud-{platform}', ts)}"
    return url


def _job_is_active(job: dict[str, Any]) -> bool:
    if job.get("status") not in ("queued", "building"):
        return False
    return time.time() - float(job.get("updated_at") or 0) < _ACTIVE_WINDOW_S


def _dispatch_workflow(build_id: str) -> None:
    """Ask GitHub Actions to run build-installer.yml. Only the build id travels in the request: workflow
    inputs are visible in the Actions UI, so no secret may be placed there."""
    token = os.environ.get("CONXA_GITHUB_DISPATCH_TOKEN", "")
    if not token:
        raise HTTPException(status_code=503, detail="installer_builds_not_configured")
    repo = os.environ.get("CONXA_GITHUB_REPO", "cannonboldoff-hue/CONXA")
    ref = os.environ.get("CONXA_INSTALLER_WORKFLOW_REF", "main")
    req = urllib.request.Request(
        f"https://api.github.com/repos/{repo}/actions/workflows/{_WORKFLOW_FILE}/dispatches",
        data=json.dumps({"ref": ref, "inputs": {"build_id": build_id}}).encode(),
        method="POST",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:  # noqa: S310 — fixed https host
        if resp.status not in (200, 201, 204):
            raise RuntimeError(f"GitHub answered {resp.status}")


def _platform_view(slug: str, platform: str, job: dict[str, Any] | None, latest: dict[str, Any]) -> dict[str, Any]:
    entry = latest.get(platform) if isinstance(latest.get(platform), dict) else None
    building = bool(job and _job_is_active(job) and job.get("platforms", {}).get(platform) == "queued")
    failed = bool(job and job.get("platforms", {}).get(platform) == "failed" and job.get("status") == "failed")
    on_disk = bool(entry and _artifact_path(slug, platform, entry["filename"]).is_file())
    if entry and on_disk:
        state = "ready"
    elif entry:
        state = "expired"  # built before, but the hosting disk was wiped: Rebuild restores it
    else:
        state = "not_built"
    if building:
        state = "building"
    elif failed and state != "ready":
        state = "failed"
    view: dict[str, Any] = {"state": state}
    if entry:
        view.update({k: entry.get(k) for k in ("filename", "size", "sha256", "built_at", "version")})
    if state == "ready":
        view["download_url"] = _download_url(slug, platform)
    if state == "failed" and job:
        view["error"] = job.get("error", "")
    return view


# ── dashboard (admin) ───────────────────────────────────────────────────────────

class BrandingBody(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=64)
    # PNG, base64. Omit to keep the current logo; an empty string removes it.
    logo_base64: str | None = None


class BuildBody(BaseModel):
    version: str = Field(default="", max_length=32)


@router.get("")
def get_installer_builds(request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    slug = _slug(principal)
    branding = db_get(_BRANDING_NS, slug)
    branding = branding if isinstance(branding, dict) else {}
    pack = read_pack_json_mirror(slug)
    latest = db_get(_LATEST_NS, slug)
    latest = latest if isinstance(latest, dict) else {}
    job_id = latest.get("job_id")
    job = db_get(_JOBS_NS, job_id) if job_id else None
    job = job if isinstance(job, dict) else None
    return {
        "slug": slug,
        "display_name": branding.get("display_name") or pack.get("display_name") or "",
        "has_logo": bool(branding.get("logo_base64")),
        "configured": bool(os.environ.get("CONXA_GITHUB_DISPATCH_TOKEN") and updates_routes._ADMIN_TOKEN),
        "building": bool(job and _job_is_active(job)),
        "platforms": {p: _platform_view(slug, p, job, latest) for p in PLATFORMS},
    }


@router.put("/branding")
def put_branding(body: BrandingBody, request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    slug = _slug(principal)
    current = db_get(_BRANDING_NS, slug)
    current = current if isinstance(current, dict) else {}
    logo_b64 = current.get("logo_base64", "")
    if body.logo_base64 is not None:
        if body.logo_base64 == "":
            logo_b64 = ""
        else:
            try:
                raw = base64.b64decode(body.logo_base64, validate=True)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail="invalid_logo") from exc
            if not raw.startswith(_PNG_MAGIC):
                raise HTTPException(status_code=400, detail="logo_must_be_png")
            if len(raw) > _MAX_LOGO_BYTES:
                raise HTTPException(status_code=413, detail="logo_too_large")
            try:
                ensure_white_label_allowed(principal, custom_branding=True)
            except Exception as exc:  # noqa: BLE001
                raise entitlement_http_error(exc) from exc
            logo_b64 = body.logo_base64
    db_set(_BRANDING_NS, slug, {
        "display_name": body.display_name.strip(),
        "logo_base64": logo_b64,
        "updated_at": time.time(),
        "updated_by": principal.user_id,
    })
    return {"ok": True, "display_name": body.display_name.strip(), "has_logo": bool(logo_b64)}


def _ensure_pack_credentials(slug: str, principal: Any, request: Request) -> None:
    """An installer carries the company's sync token. Mint it now if nothing was published yet,
    so the installer can be built first; skills reach it later through delta sync."""
    pack = read_pack_json_mirror(slug)
    if pack.get("sync_token") and pack.get("sync_endpoint"):
        return
    api_base = publish_routes._api_base(request)
    ws, uid = principal.workspace_id, principal.user_id
    write_pack_json_mirror(slug, {
        "workspace_id": slug,
        "display_name": pack.get("display_name") or slug,
        "sync_endpoint": f"{api_base}{sync_delta_path(slug, None)}",
        "sync_token": publish_routes._sync_token(slug, ws, "installer", uid),
        "tracking": {
            "enabled": True,
            "tracking_url": f"{api_base}/api/tracking/{slug}/events",
            "tracking_token": publish_routes._tracking_token(slug, ws, "installer", uid),
            "workspace_id": slug,
            "schema_version": 1,
            "protocol_version": 1,
        },
    })


@router.post("")
def start_build(body: BuildBody, request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    try:
        ensure_trial_active(principal)
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc
    slug = _slug(principal)

    _ensure_pack_credentials(slug, principal, request)
    branding = db_get(_BRANDING_NS, slug)
    if not (isinstance(branding, dict) and branding.get("display_name")):
        raise HTTPException(status_code=409, detail="company_name_required")

    latest = db_get(_LATEST_NS, slug)
    latest = latest if isinstance(latest, dict) else {}
    running = db_get(_JOBS_NS, latest.get("job_id")) if latest.get("job_id") else None
    if isinstance(running, dict) and _job_is_active(running):
        raise HTTPException(status_code=409, detail="build_in_progress")

    now = datetime.now(timezone.utc)
    version = body.version.strip() or f"{now.year}.{now.month}.{now.day}"
    build_id = secrets.token_hex(8)
    job = {
        "build_id": build_id,
        "slug": slug,
        "workspace_id": principal.workspace_id,
        "requested_by": principal.user_id,
        "version": version,
        "status": "queued",
        "platforms": {p: "queued" for p in PLATFORMS},
        "error": "",
        "created_at": time.time(),
        "updated_at": time.time(),
    }
    db_set(_JOBS_NS, build_id, job)
    db_set(_LATEST_NS, slug, {**latest, "job_id": build_id})
    try:
        _dispatch_workflow(build_id)
    except HTTPException:
        job.update(status="failed", error="Installer building is not set up on this server yet.", updated_at=time.time())
        db_set(_JOBS_NS, build_id, job)
        raise
    except Exception as exc:  # noqa: BLE001 — the person sees a plain message; the detail goes to the log
        logger.warning("installer_build_dispatch_failed build=%s error=%s", build_id, exc)
        job.update(status="failed", error="Could not start the build. Try again in a minute.", updated_at=time.time())
        db_set(_JOBS_NS, build_id, job)
        raise HTTPException(status_code=502, detail="build_dispatch_failed") from exc
    add_audit_event(principal, "installer_build_started", resource_type="installer", resource_id=slug,
                    metadata={"build_id": build_id, "version": version})
    return {"ok": True, "build_id": build_id, "version": version}


# ── downloads (signed link, like the other installers) ─────────────────────────────

@router.get("/download/{slug}/{platform}")
def download_installer(slug: str, platform: str, request: Request) -> FileResponse:
    platform = _validate_platform(platform)
    verify_installer_signature(slug, f"cloud-{platform}", request)
    latest = db_get(_LATEST_NS, slug)
    entry = latest.get(platform) if isinstance(latest, dict) else None
    if not isinstance(entry, dict):
        raise HTTPException(status_code=404, detail="installer_not_built")
    path = _artifact_path(slug, platform, entry["filename"])
    if not path.is_file():
        raise HTTPException(status_code=404, detail="installer_not_built")
    return FileResponse(
        path,
        media_type="application/octet-stream",
        filename=entry["filename"],
        headers={"X-Conxa-SHA256": str(entry.get("sha256", ""))},
    )


# ── GitHub Actions (CI credential only) ────────────────────────────────────────────

def _load_job(build_id: str) -> dict[str, Any]:
    job = db_get(_JOBS_NS, build_id)
    if not isinstance(job, dict):
        raise HTTPException(status_code=404, detail="build_not_found")
    return job


@router.get("/ci/{build_id}/inputs")
def ci_inputs(build_id: str, authorization: str = Header(default="")) -> dict[str, Any]:
    _require_ci(authorization)
    job = _load_job(build_id)
    slug = job["slug"]
    branding = db_get(_BRANDING_NS, slug)
    branding = branding if isinstance(branding, dict) else {}
    pack = read_pack_json_mirror(slug)
    if not (pack.get("sync_token") and pack.get("sync_endpoint")):
        raise HTTPException(status_code=409, detail="publish_first")
    if job.get("status") == "queued":
        job.update(status="building", updated_at=time.time())
        db_set(_JOBS_NS, build_id, job)
    return {
        "build_id": build_id,
        "slug": slug,
        "workspace_id": job["workspace_id"],
        "display_name": branding.get("display_name") or pack.get("display_name") or slug,
        "version": job["version"],
        "environment": active_environment(),
        "pack": pack,
        "logo_base64": branding.get("logo_base64") or None,
    }


@router.post("/ci/{build_id}/result")
async def ci_result(build_id: str, platform: str, filename: str, request: Request,
                    authorization: str = Header(default="")) -> dict[str, Any]:
    _require_ci(authorization)
    platform = _validate_platform(platform)
    job = _load_job(build_id)
    slug = job["slug"]
    name = _safe_filename(filename, platform)

    max_bytes = settings.build_artifact_upload_max_bytes
    cl = request.headers.get("content-length")
    if cl and cl.isdigit() and int(cl) > max_bytes:
        raise HTTPException(status_code=413, detail="installer_too_large")
    dest = _artifact_path(slug, platform, name)
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_name(dest.name + ".tmp")
    digest, size = hashlib.sha256(), 0
    try:
        with open(tmp, "wb") as out:
            async for chunk in request.stream():
                size += len(chunk)
                if size > max_bytes:
                    raise HTTPException(status_code=413, detail="installer_too_large")
                digest.update(chunk)
                out.write(chunk)
        if size == 0:
            raise HTTPException(status_code=400, detail="empty_installer_body")
        tmp.replace(dest)
    finally:
        tmp.unlink(missing_ok=True)

    # The older file of this platform is replaced, not kept: an installer carries a secret token.
    latest = db_get(_LATEST_NS, slug)
    latest = latest if isinstance(latest, dict) else {}
    previous = latest.get(platform)
    if isinstance(previous, dict) and previous.get("filename") and previous["filename"] != name:
        _artifact_path(slug, platform, previous["filename"]).unlink(missing_ok=True)
    latest[platform] = {
        "build_id": build_id, "filename": name, "size": size, "sha256": digest.hexdigest(),
        "version": job["version"], "built_at": time.time(),
    }
    db_set(_LATEST_NS, slug, latest)

    job["platforms"][platform] = "ready"
    job["updated_at"] = time.time()
    if all(v == "ready" for v in job["platforms"].values()):
        job["status"] = "ready"
    db_set(_JOBS_NS, build_id, job)
    return {"ok": True, "size": size, "sha256": digest.hexdigest()}


class FailedBody(BaseModel):
    platform: str
    error: str = Field(default="", max_length=500)


@router.post("/ci/{build_id}/failed")
def ci_failed(build_id: str, body: FailedBody, authorization: str = Header(default="")) -> dict[str, Any]:
    _require_ci(authorization)
    platform = _validate_platform(body.platform)
    job = _load_job(build_id)
    job["platforms"][platform] = "failed"
    # The person sees a plain sentence; the CI log holds the technical reason.
    job["error"] = "The installer could not be built. Try again, and contact support if it keeps happening."
    job["status"] = "failed"
    job["updated_at"] = time.time()
    db_set(_JOBS_NS, build_id, job)
    logger.warning("installer_build_failed build=%s platform=%s reason=%s", build_id, platform, body.error[:300])
    return {"ok": True}
