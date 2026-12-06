"""The admin's bell: short plain lines about what needs the admin, kept per workspace.

A line holds a fixed sentence and at most a workflow name, never a typed value, page text or file name.
Raised next to the audit event it mirrors, so a bell line and an audit line cannot disagree."""

from __future__ import annotations

import threading
import time
import uuid
from typing import Any

from conxa_core.db import db_get, db_set

_MAX = 200
_lock = threading.Lock()


def _ns(workspace_id: str) -> str:
    return f"notices/{workspace_id}"


def _rows(workspace_id: str) -> list[dict[str, Any]]:
    data = db_get(_ns(workspace_id), "admin")
    return [r for r in data if isinstance(r, dict)] if isinstance(data, list) else []


def add(workspace_id: str, kind: str, text: str, route: str, dedupe_key: str = "") -> dict[str, Any] | None:
    """A new admin line, newest first. None when an unread one with the same ``dedupe_key`` already waits,
    or when it could not be kept: a bell is never worth failing a publish."""
    try:
        return _add(workspace_id, kind, text, route, dedupe_key)
    except Exception:  # noqa: BLE001
        return None


def _add(workspace_id: str, kind: str, text: str, route: str, dedupe_key: str) -> dict[str, Any] | None:
    with _lock:
        rows = _rows(workspace_id)
        if dedupe_key and any(r.get("dedupe_key") == dedupe_key and not r.get("read_by") for r in rows):
            return None
        row = {"id": uuid.uuid4().hex[:16], "kind": kind[:40], "text": " ".join(text.split())[:200], "route": route,
               "created_at": int(time.time() * 1000), "read_by": [], "dedupe_key": dedupe_key}
        db_set(_ns(workspace_id), "admin", [row, *rows][:_MAX])
    return row


def listing(workspace_id: str, user_id: str) -> dict[str, Any]:
    rows = _rows(workspace_id)
    out = [{"id": r["id"], "kind": r.get("kind"), "text": r.get("text"), "route": r.get("route"),
            "created_at": r.get("created_at"), "read": user_id in (r.get("read_by") or [])} for r in rows if r.get("id")]
    return {"notices": out, "unread": sum(1 for r in out if not r["read"])}


def mark_read(workspace_id: str, user_id: str, ids: list[str] | None) -> dict[str, Any]:
    """Mark these read for this admin, or every line when ``ids`` is None."""
    with _lock:
        rows = _rows(workspace_id)
        for r in rows:
            if (ids is None or r.get("id") in ids) and user_id not in (r.get("read_by") or []):
                r["read_by"] = [*(r.get("read_by") or []), user_id]
        db_set(_ns(workspace_id), "admin", rows)
    return listing(workspace_id, user_id)
