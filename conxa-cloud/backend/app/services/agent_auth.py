"""Per-person sign-in for the external-agent channel (Claude Desktop and other MCP hosts).

Device flow: the runtime asks for a code, the person confirms it in a browser where they
are already signed in, and the runtime receives a token for that machine. Only the token's
hash is stored. No Clerk token ever reaches a customer machine.

There is no licence and no limit on how many people or machines may sign in; what a token
can download is the person's ``run`` permission, read fresh on every sync.
"""

from __future__ import annotations

import hashlib
import secrets
import time
from typing import Any

from conxa_core.db import db_delete, db_get, db_list, db_set

from app.services.entitlements import EntitlementError, _locked_store

_CODES = "agent_device_codes"
_USER_CODES = "agent_user_codes"
_TOKENS = "agent_tokens"

CODE_TTL_SECONDS = 15 * 60
POLL_INTERVAL_SECONDS = 5
TOKEN_PREFIX = "cxa_"
# No 0/O/1/I: a person reads this off one screen and compares it with another.
_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
_STARTS = "agent_code_starts"
MAX_STARTS_PER_WINDOW = 60  # per company, per CODE_TTL_SECONDS


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _new_user_code() -> str:
    raw = "".join(secrets.choice(_ALPHABET) for _ in range(8))
    return f"{raw[:4]}-{raw[4:]}"


def start(*, slug: str, workspace_id: str, install_id: str, device_name: str) -> dict[str, Any]:
    device_code = secrets.token_urlsafe(32)
    user_code = _new_user_code()
    now = time.time()
    with _locked_store(f"agent-starts:{slug}") as store:
        row = store.get(_STARTS, slug)
        recent = [t for t in (row or {}).get("at", []) if now - t < CODE_TTL_SECONDS]
        if len(recent) >= MAX_STARTS_PER_WINDOW:
            raise EntitlementError("agent_too_many_codes", 429)
        store.set(_STARTS, slug, {"at": [*recent, now]})
    db_set(_CODES, _hash(device_code), {
        "slug": slug,
        "workspace_id": workspace_id,
        "install_id": install_id,
        "device_name": device_name,
        "user_code": user_code,
        "status": "pending",
        "expires_at": now + CODE_TTL_SECONDS,
    })
    db_set(_USER_CODES, user_code, {"code_key": _hash(device_code)})
    return {
        "device_code": device_code,
        "user_code": user_code,
        "expires_in": CODE_TTL_SECONDS,
        "interval": POLL_INTERVAL_SECONDS,
    }


def pending(user_code: str) -> tuple[str, dict[str, Any]]:
    """``(code_key, row)`` for a code still waiting for a person, else 404."""
    pointer = db_get(_USER_CODES, str(user_code or "").strip().upper())
    key = str(pointer.get("code_key") or "") if isinstance(pointer, dict) else ""
    row = db_get(_CODES, key) if key else None
    if not isinstance(row, dict) or row.get("status") != "pending" or time.time() > float(row.get("expires_at") or 0):
        raise EntitlementError("agent_code_not_found", 404)
    return key, row


def approve(code_key: str, *, email: str, user_id: str, admin: bool) -> None:
    with _locked_store(f"agent-code:{code_key}") as store:
        row = store.get(_CODES, code_key)
        if not isinstance(row, dict) or row.get("status") != "pending":
            raise EntitlementError("agent_code_not_found", 404)
        store.set(_CODES, code_key, {**row, "status": "approved", "email": email, "user_id": user_id, "admin": admin})


def exchange(device_code: str) -> dict[str, Any]:
    """``{"status": "pending"}`` until approved, then the token — once."""
    key = _hash(str(device_code or ""))
    with _locked_store(f"agent-code:{key}") as store:
        row = store.get(_CODES, key)
        if not isinstance(row, dict) or time.time() > float(row.get("expires_at") or 0):
            raise EntitlementError("agent_code_expired", 410)
        if row.get("status") == "pending":
            return {"status": "pending"}
        if row.get("status") != "approved":
            raise EntitlementError("agent_code_expired", 410)
        store.set(_CODES, key, {**row, "status": "consumed"})
    token = issue(
        slug=row["slug"], workspace_id=row["workspace_id"], email=row["email"], user_id=row.get("user_id", ""),
        admin=bool(row.get("admin")), install_id=row["install_id"], device_name=row["device_name"],
    )
    return {"status": "approved", "token": token, "email": row["email"]}


def issue(
    *, slug: str, workspace_id: str, email: str, user_id: str, admin: bool, install_id: str, device_name: str
) -> str:
    """A new machine token for a person already proven. Signing in again replaces the old one."""
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    now = time.time()
    for old_key, old in _tokens_for(workspace_id, email):
        if old.get("install_id") == install_id and old.get("slug") == slug:
            db_delete(_TOKENS, old_key)
    db_set(_TOKENS, _hash(token), {
        "token_id": _hash(token),
        "workspace_id": workspace_id,
        "slug": slug,
        "email": email,
        "user_id": user_id,
        "admin": admin,
        "install_id": install_id,
        "device_name": device_name,
        "created_at": now,
        "last_seen": now,
    })
    return token


def lookup(token: str | None) -> dict[str, Any] | None:
    if not token or not token.startswith(TOKEN_PREFIX):
        return None
    row = db_get(_TOKENS, _hash(token))
    return dict(row) if isinstance(row, dict) else None


def touch(token: str) -> None:
    row = lookup(token)
    if row and time.time() - float(row.get("last_seen") or 0) > 600:
        db_set(_TOKENS, _hash(token), {**row, "last_seen": time.time()})


def _tokens_for(workspace_id: str, email: str) -> list[tuple[str, dict[str, Any]]]:
    return [
        (r["token_id"], r)
        for r in db_list(_TOKENS)
        if isinstance(r, dict) and r.get("workspace_id") == workspace_id and r.get("email") == email
    ]


def list_devices(workspace_id: str, email: str) -> list[dict[str, Any]]:
    return [
        {k: r.get(k) for k in ("token_id", "device_name", "install_id", "created_at", "last_seen")}
        for _key, r in _tokens_for(workspace_id, email)
        if not r.get("revoked")
    ]


def revoke_device(workspace_id: str, email: str, token_id: str) -> bool:
    for key, row in _tokens_for(workspace_id, email):
        if key == token_id:
            # Kept and marked, not deleted, so that machine's next sync removes its workflows.
            db_set(_TOKENS, key, {**row, "revoked": True})
            return True
    return False


def revoke_for_email(workspace_id: str, email: str) -> None:
    """The rows stay, so the next sync is answered with "nothing" and the machine empties."""
    for key, row in _tokens_for(workspace_id, email):
        db_set(_TOKENS, key, {**row, "revoked": True})


def allowed_group_ids(row: dict[str, Any]) -> set[str] | None:
    """Groups this token may download; ``None`` means all (the workspace admin)."""
    from app.services import access

    if row.get("revoked"):
        return set()
    if row.get("admin"):
        return None
    groups = access.groups_for_email(row["workspace_id"], row["email"])
    return {g for g, perms in groups.items() if "run" in perms}
