"""Per-person machine tokens: how a computer proves who is signed in on it.

The signed-in app asks for a token for its computer (``issue``). Only the token's hash is
stored, and no Clerk token is ever kept for the engine to use.

The plan limits how many computers may sign in (one ``install_id`` is one computer), checked only
at sign-in; a computer already signed in is never switched off by the limit. What a token can
download is the person's ``run`` permission, read fresh on every sync.
"""

from __future__ import annotations

import hashlib
import secrets
import time
from typing import Any

from conxa_core.db import db_delete, db_get, db_list, db_set

_TOKENS = "agent_tokens"

TOKEN_PREFIX = "cxa_"
# No 0/O/1/I: a person reads this off one screen and compares it with another.


def _hash(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def issue(
    *, slug: str, workspace_id: str, email: str, user_id: str, admin: bool, install_id: str, device_name: str,
    machine: str = "",
) -> str:
    """A new machine token for a person already proven. Signing in again replaces the old one."""
    token = TOKEN_PREFIX + secrets.token_urlsafe(32)
    now = time.time()
    for old_key, old in _tokens_for(workspace_id, email):
        # The same hardware for the same person under a new install id (a reinstall, a new data folder) is one computer,
        # not two lines in the list and two places against the plan (T-BUG-24).
        if old.get("slug") == slug and (old.get("install_id") == install_id or (machine and old.get("machine") == machine)):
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
        "machine": machine,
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


_SEEN: dict[tuple[str, str], float] = {}


def note_app(workspace_id: str, install_id: str, app_version: str) -> None:
    """The app on this computer just called: it is online, and this is its version. Written at most every 5 minutes."""
    key = (workspace_id, install_id)
    now = time.time()
    if not install_id or now - _SEEN.get(key, 0) < 300:
        return
    _SEEN[key] = now
    for r in db_list(_TOKENS):
        if isinstance(r, dict) and r.get("workspace_id") == workspace_id and r.get("install_id") == install_id:
            db_set(_TOKENS, r["token_id"], {**r, "last_seen": now, **({"app_version": app_version[:40]} if app_version else {})})


def _tokens_for(workspace_id: str, email: str) -> list[tuple[str, dict[str, Any]]]:
    return [
        (r["token_id"], r)
        for r in db_list(_TOKENS)
        if isinstance(r, dict) and r.get("workspace_id") == workspace_id and r.get("email") == email
    ]


def find_install(workspace_id: str, install_id: str) -> dict[str, Any] | None:
    """Who is signed in on a computer, for naming a run in the audit trail."""
    rows = [r for r in db_list(_TOKENS) if isinstance(r, dict)
            and r.get("workspace_id") == workspace_id and r.get("install_id") == install_id]
    return max(rows, key=lambda r: float(r.get("created_at") or 0), default=None)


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


def computers(workspace_id: str) -> dict[str, dict[str, Any]]:
    """install_id -> its newest non-revoked token row: the computers using a place."""
    out: dict[str, dict[str, Any]] = {}
    for r in db_list(_TOKENS):
        if isinstance(r, dict) and r.get("workspace_id") == workspace_id and r.get("install_id") and not r.get("revoked"):
            old = out.get(r["install_id"])
            if old is None or float(r.get("created_at") or 0) > float(old.get("created_at") or 0):
                out[r["install_id"]] = r
    return out


def computer_count(workspace_id: str) -> int:
    return len(computers(workspace_id))


def sign_out_computer(workspace_id: str, install_id: str) -> int:
    """Revoke every token on this computer (all people). Rows are kept, so its next sync empties it."""
    n = 0
    for r in db_list(_TOKENS):
        if (isinstance(r, dict) and r.get("workspace_id") == workspace_id and r.get("install_id") == install_id
                and not r.get("revoked")):
            db_set(_TOKENS, r["token_id"], {**r, "revoked": True})
            n += 1
    return n
