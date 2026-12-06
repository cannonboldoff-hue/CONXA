"""Build Studio's workspace sync: so another authorized Builder can carry on the same work.

A bundle (one workflow, one group's settings, or one person's private files) is a list of
``path -> sha256``; file contents are stored once per hash. A commit names the revision it was
based on, so two people changing the same workflow get a conflict, never a silent overwrite.

Every answer is filtered by the caller's group permissions, read from the group the bundle is
**stored** under, never from what the caller says. ``studio_sync_files`` is the allowlist both sides use:
video, screenshots and saved sign-ins cannot be uploaded.

Where file contents live depends on the workspace: Conxa's database, or (Enterprise) the
customer's own bucket through presigned URLs, or nowhere (local only).
"""

from __future__ import annotations

import base64
import binascii
import gzip
import hashlib
import time
import urllib.request
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.config import settings
from conxa_core.db import db_get, db_list, db_set
from conxa_core.slugs import name_key
from conxa_core.studio_sync_files import MAX_BUNDLE_FILES, MAX_FILE_BYTES, allowed_path, is_sha256, parse_bundle_id
from conxa_core.workspace import workspace_dir_slug

from app.api.deps import check_builder, current_principal, entitlement_http_error
from app.api.skillpack_storage import get_known_group, group_status
from app.services import access, ai_settings, s3_presign
from app.services.entitlements import EntitlementError, _locked_store, normalize_plan
from app.services.rbac import require_admin
from app.services.saas import Principal, add_audit_event, billing_for_workspace

router = APIRouter(tags=["studio-sync"])

_BUNDLES = "studio_bundle"
_FILES = "studio_file"
SYNC_MODES = ("conxa", "local", "customer_bucket")
MAX_HISTORY = 30


class FileBody(BaseModel):
    sha: str = Field(..., min_length=64, max_length=64)
    content_base64: str = Field(default="", max_length=MAX_FILE_BYTES * 2)


class CommitBody(BaseModel):
    group_id: str = Field(default="", max_length=128)
    base_rev: int = Field(default=0, ge=0)
    files: dict[str, str] = Field(default_factory=dict)
    deleted: bool = False
    name: str = Field(default="", max_length=200)  # a workflow bundle's name, for the one-name-per-company rule
    signed_off: bool = False  # the author approved this version: from then on the group's builders may see the workflow


class StorageBody(BaseModel):
    sync_mode: str
    endpoint: str = Field(default="", max_length=500)
    region: str = Field(default="us-east-1", max_length=64)
    bucket: str = Field(default="", max_length=128)
    prefix: str = Field(default="conxa", max_length=128)
    access_key: str = Field(default="", max_length=256)
    secret_key: str = Field(default="", max_length=256)


def sync_mode(workspace_id: str) -> str:
    """The admin's choice; Enterprise stays on each computer until they choose otherwise."""
    chosen = access.get_settings(workspace_id).get("sync_mode")
    if chosen in SYNC_MODES:
        return chosen
    return "local" if normalize_plan(billing_for_workspace(workspace_id)) == "enterprise" else "conxa"


def _ns(base: str, workspace_id: str) -> str:
    return f"{base}__{workspace_dir_slug(workspace_id)}"


def _builder(request: Request) -> tuple[Principal, str]:
    principal = current_principal(request)
    check_builder(principal)
    if not settings.studio_sync_enabled:
        raise HTTPException(status_code=503, detail="sync_disabled")
    mode = sync_mode(principal.workspace_id)
    if mode == "local":
        raise HTTPException(status_code=409, detail="sync_local_only")
    return principal, mode


def name_taken(workspace_id: str, name: str, exclude: str = "") -> bool:
    """True when a live workflow bundle in this company already has this name. ``exclude`` is a workflow id.
    A bundle saved before name checks carries no key; the computer saves it once more (the manifest shows the gap)."""
    key = name_key(name)
    if not key:
        return False
    return any(
        isinstance(r, dict) and r.get("kind") == "workflow" and not r.get("deleted") and r.get("name_key") == key
        and r.get("bundle_id") != f"workflow:{exclude}"
        for r in db_list(_ns(_BUNDLES, workspace_id))
    )


def _bundle(workspace_id: str, bundle_id: str) -> dict[str, Any] | None:
    row = db_get(_ns(_BUNDLES, workspace_id), bundle_id)
    return row if isinstance(row, dict) else None


def _can(principal: Principal, kind: str, row_or_group: str, perm: str, owner: str = "") -> bool:
    if kind == "private":
        return owner == principal.user_id
    return access.is_admin(principal) or perm in access.group_perms(principal, row_or_group)


def _visible(principal: Principal, row: dict[str, Any]) -> bool:
    if not _can(principal, row["kind"], row.get("group_id", ""), "view", row.get("owner", "")):
        return False
    if row["kind"] != "workflow" or access.is_admin(principal) or row.get("owner") == principal.user_id:
        return True
    # A draft is its author's (and the admin's) until it has been approved once. Rows saved before this rule
    # carry no mark and stay visible.
    return bool(row.get("approved_once", True))


@router.get("/studio-sync/status")
def get_sync_status(request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    check_builder(principal)
    return {"enabled": settings.studio_sync_enabled, "mode": sync_mode(principal.workspace_id)}


@router.get("/studio-sync/manifest")
def get_manifest(request: Request) -> dict[str, Any]:
    """Everything the caller may see. A full list each time, so lost permissions show up too."""
    principal, mode = _builder(request)
    bundles = [
        {k: row.get(k) for k in ("bundle_id", "kind", "group_id", "rev", "files", "deleted", "updated_by", "updated_at", "name_key")}
        for row in db_list(_ns(_BUNDLES, principal.workspace_id))
        if isinstance(row, dict) and _visible(principal, row)
    ]
    return {"mode": mode, "bundles": bundles}


def _bucket_url(workspace_id: str, method: str, sha: str) -> str:
    cfg = access.get_settings(workspace_id).get("bucket") or {}
    if not cfg.get("endpoint"):
        raise HTTPException(status_code=409, detail="sync_storage_not_configured")
    key = "/".join(p for p in (cfg.get("prefix", "").strip("/"), "files", sha[:2], sha) if p)
    return s3_presign.presign(
        method, endpoint=cfg["endpoint"], bucket=cfg["bucket"], key=key, access_key=cfg["access_key"],
        secret_key=ai_settings.decrypt(cfg["secret"]), region=cfg.get("region") or "us-east-1",
    )


@router.post("/studio-sync/files/target")
def post_file_target(body: FileBody, request: Request) -> dict[str, Any]:
    """Ask before sending: is this content already stored, and where should it go?"""
    principal, mode = _builder(request)
    if not is_sha256(body.sha):
        raise HTTPException(status_code=400, detail="invalid_file")
    stored = db_get(_ns(_FILES, principal.workspace_id), body.sha)
    if mode == "customer_bucket":
        return {"mode": mode, "exists": bool(stored), "url": _bucket_url(principal.workspace_id, "PUT", body.sha)}
    return {"mode": mode, "exists": bool(stored), "url": ""}


@router.post("/studio-sync/files")
def post_file(body: FileBody, request: Request) -> dict[str, Any]:
    """Store one file's content (Conxa storage), or record that it reached the customer's bucket."""
    principal, mode = _builder(request)
    if not is_sha256(body.sha):
        raise HTTPException(status_code=400, detail="invalid_file")
    if mode == "customer_bucket":
        # The bytes never pass through here; only the fact that they were uploaded.
        db_set(_ns(_FILES, principal.workspace_id), body.sha, {"bucket": True})
        return {"stored": body.sha}
    try:
        raw = base64.b64decode(body.content_base64, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise HTTPException(status_code=400, detail="invalid_file") from exc
    if len(raw) > MAX_FILE_BYTES:
        raise HTTPException(status_code=413, detail="request_body_too_large")
    if hashlib.sha256(raw).hexdigest() != body.sha:
        raise HTTPException(status_code=400, detail="checksum_mismatch")
    db_set(_ns(_FILES, principal.workspace_id), body.sha,
           {"gz_base64": base64.b64encode(gzip.compress(raw)).decode("ascii"), "size": len(raw)})
    return {"stored": body.sha}


@router.get("/studio-sync/files/{sha}")
def get_file(sha: str, bundle_id: str, request: Request) -> dict[str, Any]:
    """One file, only through a bundle the caller may see."""
    principal, mode = _builder(request)
    row = _bundle(principal.workspace_id, bundle_id)
    if row is None or not _visible(principal, row) or sha not in row.get("files", {}).values():
        raise HTTPException(status_code=404, detail="file_not_found")
    if mode == "customer_bucket":
        return {"mode": mode, "url": _bucket_url(principal.workspace_id, "GET", sha)}
    stored = db_get(_ns(_FILES, principal.workspace_id), sha)
    if not isinstance(stored, dict) or not stored.get("gz_base64"):
        raise HTTPException(status_code=404, detail="file_not_found")
    raw = gzip.decompress(base64.b64decode(stored["gz_base64"]))
    return {"mode": mode, "content_base64": base64.b64encode(raw).decode("ascii")}


@router.get("/studio-sync/bundles/{bundle_id}/revisions")
def get_revisions(bundle_id: str, request: Request) -> dict[str, Any]:
    """The Version list of one workflow: its current revision and when the earlier ones were saved."""
    principal, _mode = _builder(request)
    row = _bundle(principal.workspace_id, bundle_id)
    if row is None or not _visible(principal, row):
        raise HTTPException(status_code=404, detail="bundle_not_found")
    history = [{"rev": h.get("rev"), "at": h.get("at"), "by": h.get("by")} for h in row.get("history") or []]
    return {"rev": row.get("rev", 0), "updated_at": row.get("updated_at"), "history": history[::-1]}


@router.post("/studio-sync/bundles/{bundle_id}/commit")
def post_commit(bundle_id: str, body: CommitBody, request: Request) -> dict[str, Any]:
    principal, _mode = _builder(request)
    parsed = parse_bundle_id(bundle_id)
    if parsed is None:
        raise HTTPException(status_code=400, detail="invalid_bundle")
    kind, ident = parsed
    if len(body.files) > MAX_BUNDLE_FILES:
        raise HTTPException(status_code=400, detail="invalid_bundle")
    for path, sha in body.files.items():
        if not allowed_path(kind, path) or not is_sha256(sha):
            raise HTTPException(status_code=400, detail="file_not_allowed")

    workspace_id = principal.workspace_id
    group_id = ident if kind == "group" else body.group_id.strip()
    with _locked_store(f"studio-sync:{workspace_id}:{bundle_id}") as store:
        ns = _ns(_BUNDLES, workspace_id)
        current = store.get(ns, bundle_id)
        current = current if isinstance(current, dict) else None
        owner = (current or {}).get("owner") or principal.user_id
        if kind == "private":
            own_ident = "".join(c if c.isalnum() or c in "_-" else "_" for c in principal.user_id)[:128]
            if owner != principal.user_id or ident != own_ident:
                raise HTTPException(status_code=403, detail="group_permission_denied")
        else:
            stored_group = (current or {}).get("group_id", "")
            target = group_id or stored_group or access.DEFAULT_GROUP_ID
            if group_status(get_known_group(workspace_dir_slug(workspace_id), target)) == "deleted":
                raise HTTPException(status_code=410, detail="group_deleted")
            try:
                if current is None:
                    access.require_group_perm(principal, target, "create")
                else:
                    access.require_group_perm(principal, stored_group, "edit")
                    if target != stored_group:
                        access.require_group_perm(principal, target, "create")
            except EntitlementError as exc:
                raise entitlement_http_error(exc) from exc
            group_id = target
        rev = int((current or {}).get("rev") or 0)
        if body.base_rev != rev:
            raise HTTPException(status_code=409, detail="sync_conflict")
        # New, or renamed (a bundle saved before name checks has no key yet, so its first save is checked too).
        if (kind == "workflow" and not body.deleted and body.name
                and (current is None or name_key(body.name) != (current or {}).get("name_key"))
                and name_taken(workspace_id, body.name, exclude=ident)):
            raise HTTPException(status_code=409, detail="name_taken")
        missing = [s for s in set(body.files.values()) if not db_get(_ns(_FILES, workspace_id), s)]
        if missing:
            raise HTTPException(status_code=412, detail="sync_files_missing")
        history = [h for h in (current or {}).get("history") or [] if isinstance(h, dict)]
        if current:  # the Version list: when each earlier revision was saved and by whom (no contents)
            history.append({"rev": rev, "at": current.get("updated_at"), "by": current.get("updated_by")})
        row = {
            "approved_once": kind != "workflow" or bool((current or {}).get("approved_once", False)) or body.signed_off,
            "history": history[-MAX_HISTORY:],
            "bundle_id": bundle_id, "kind": kind, "group_id": group_id, "owner": owner, "rev": rev + 1,
            "files": {} if body.deleted else body.files, "deleted": body.deleted,
            "updated_by": principal.user_id, "updated_at": time.time(),
            "name_key": name_key(body.name) if body.name else (current or {}).get("name_key", ""),
        }
        store.set(ns, bundle_id, row)
    return {"bundle_id": bundle_id, "rev": row["rev"]}


# ── where contents live (admin) ─────────────────────────────────────────────


def _public_storage(workspace_id: str) -> dict[str, Any]:
    cfg = access.get_settings(workspace_id).get("bucket") or {}
    return {
        "enabled": settings.studio_sync_enabled,
        "sync_mode": sync_mode(workspace_id),
        "bucket_allowed": normalize_plan(billing_for_workspace(workspace_id)) in ("enterprise", "development"),
        **{k: cfg.get(k, "") for k in ("endpoint", "region", "bucket", "prefix", "access_key")},
        "has_secret": bool(cfg.get("secret")),
    }


@router.get("/access/storage")
def get_storage(request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    return _public_storage(principal.workspace_id)


@router.put("/access/storage")
def put_storage(body: StorageBody, request: Request) -> dict[str, Any]:
    principal = current_principal(request)
    require_admin(principal)
    workspace_id = principal.workspace_id
    if body.sync_mode not in SYNC_MODES:
        raise HTTPException(status_code=400, detail="invalid_sync_mode")
    patch: dict[str, Any] = {"sync_mode": body.sync_mode}
    if body.sync_mode == "customer_bucket":
        if normalize_plan(billing_for_workspace(workspace_id)) not in ("enterprise", "development"):
            raise HTTPException(status_code=402, detail="customer_storage_requires_enterprise")
        old = access.get_settings(workspace_id).get("bucket") or {}
        if not s3_presign.public_https_endpoint(body.endpoint) or not body.bucket or not body.access_key:
            raise HTTPException(status_code=400, detail="invalid_storage_settings")
        secret = ai_settings.encrypt(body.secret_key) if body.secret_key else old.get("secret")
        if not secret:
            raise HTTPException(status_code=400, detail="invalid_storage_settings")
        patch["bucket"] = {
            "endpoint": body.endpoint.rstrip("/"), "region": body.region, "bucket": body.bucket,
            "prefix": body.prefix, "access_key": body.access_key, "secret": secret,
        }
    access.save_settings(workspace_id, patch)
    add_audit_event(principal, "sync_storage_changed", resource_type="workspace", resource_id=workspace_id,
                    metadata={"sync_mode": body.sync_mode})
    return _public_storage(workspace_id)


@router.post("/access/storage/test")
def post_storage_test(request: Request) -> dict[str, Any]:
    """Write one tiny object to the customer's bucket, so a wrong key shows up now and not mid-sync."""
    principal = current_principal(request)
    require_admin(principal)
    cfg = access.get_settings(principal.workspace_id).get("bucket") or {}
    if not s3_presign.public_https_endpoint(cfg.get("endpoint", "")):
        raise HTTPException(status_code=409, detail="sync_storage_not_configured")
    url = _bucket_url(principal.workspace_id, "PUT", hashlib.sha256(b"conxa-test").hexdigest())
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=b"conxa-test", method="PUT"), timeout=10):
            pass
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "detail": str(getattr(exc, "code", "") or type(exc).__name__)}
    return {"ok": True, "detail": ""}
