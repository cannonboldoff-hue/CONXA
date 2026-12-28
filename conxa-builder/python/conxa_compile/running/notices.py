"""The bell: short plain notes for this person, kept on this computer (``shell/notifications.json``, never synced).

Text is written by the caller in fixed words with at most a workflow name; a run's own message never goes in."""

from __future__ import annotations

import json
import os
import re
import threading
import time
import uuid
from urllib.parse import quote
from typing import Any

from conxa_core.config import settings

ROUTE = re.compile(r"^/[A-Za-z0-9/_.~%-]*$")
_MAX = 200
_lock = threading.Lock()


def _path():
    return settings.data_dir / "shell" / "notifications.json"


def _read() -> list[dict[str, Any]]:
    try:
        rows = json.loads(_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [r for r in rows if isinstance(r, dict) and r.get("id")] if isinstance(rows, list) else []


def _write(rows: list[dict[str, Any]]) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(rows[:_MAX], ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def add(kind: str, text: str, route: str, dedupe_key: str = "", source: str = "local") -> dict[str, Any] | None:
    """A new note, newest first. None when an unread one with the same ``dedupe_key`` already waits."""
    if not ROUTE.match(route or ""):
        raise ValueError("route must be an in-app path")
    with _lock:
        rows = _read()
        if dedupe_key and any(r.get("dedupe_key") == dedupe_key and r.get("read_at") is None for r in rows):
            return None
        row = {"id": uuid.uuid4().hex[:16], "kind": str(kind)[:40], "text": " ".join(str(text).split())[:_MAX],
               "route": route, "created_at": int(time.time() * 1000), "read_at": None, "source": source,
               "dedupe_key": dedupe_key}
        _write([row, *rows])
    return row


def public(row: dict[str, Any]) -> dict[str, Any]:
    return {k: row.get(k) for k in ("id", "kind", "text", "route", "created_at", "read_at", "source")}


def list_() -> dict[str, Any]:
    rows = _read()
    return {"notices": [public(r) for r in rows], "unread": sum(1 for r in rows if r.get("read_at") is None)}


def mark_read(ids: list[str] | None = None) -> dict[str, Any]:
    """Mark these read, or every note when ``ids`` is None."""
    with _lock:
        rows = _read()
        now = int(time.time() * 1000)
        for r in rows:
            if r.get("read_at") is None and (ids is None or r["id"] in ids):
                r["read_at"] = now
        _write(rows)
    return list_()


def _seen_path():
    return settings.data_dir / "shell" / "seen_workflows.json"


def seen_before() -> bool:
    return _seen_path().is_file()


def note_arrivals(flows: list[dict[str, Any]]) -> None:
    """Bell lines for what the company released to this person: a new workflow, or a new version of one they have.
    The first look only remembers what is there (nothing is "new" on a fresh install). Names only, never contents."""
    path = _seen_path()
    now = {f"{f['workspace_id']}/{f['skill']}": (f.get("version") or "", f.get("name") or f["skill"], f["workspace_id"], f["skill"])
           for f in flows}
    try:
        seen = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        seen = None
    if isinstance(seen, dict):
        for key, (version, name, ws, skill) in now.items():
            route = f"/my-workflows/{quote(ws, safe='')}/{quote(skill, safe='')}"
            if key not in seen:
                add("workflow_released", f"{name} is ready to run.", route, f"released:{key}", source="cloud")
            elif version and seen[key] and seen[key] != version:
                add("workflow_updated", f"{name} has a new version.", route, f"updated:{key}:{version}", source="cloud")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps({k: v[0] for k, v in now.items()}), encoding="utf-8")
