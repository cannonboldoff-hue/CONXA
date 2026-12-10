"""Workflows whose latest approved version the admin has released (``shell/released.json``, this computer only).

The cloud holds the truth; a sync copies it here so the sidebar can say "Released" instead of "waiting for release"."""

from __future__ import annotations

import json
import os
import threading

from conxa_core.config import settings

_lock = threading.Lock()


def _path():
    return settings.data_dir / "shell" / "released.json"


def _read() -> set[str]:
    try:
        rows = json.loads(_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    return {str(r) for r in rows} if isinstance(rows, list) else set()


def _write(ids: set[str]) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(sorted(ids)), encoding="utf-8")
    os.replace(tmp, path)


def replace(ids: set[str]) -> None:
    """The set the cloud just reported, in full: a workflow sent again since drops out until it is released again."""
    with _lock:
        if ids != _read():
            _write(ids)


def discard(workflow_id: str) -> None:
    with _lock:
        ids = _read()
        if workflow_id in ids:
            ids.discard(workflow_id)
            _write(ids)


def is_released(workflow_id: str) -> bool:
    with _lock:
        return workflow_id in _read()


def _archived_path():
    return settings.data_dir / "shell" / "archived_by_admin.json"


def replace_archived(ids: set[str]) -> None:
    """Workflows the admin has archived, as the cloud just reported them (this computer only)."""
    with _lock:
        path = _archived_path()
        try:
            have = {str(r) for r in json.loads(path.read_text(encoding="utf-8"))}
        except (OSError, ValueError, TypeError):
            have = set()
        if ids != have:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(sorted(ids)), encoding="utf-8")


def is_archived(workflow_id: str) -> bool:
    with _lock:
        try:
            return workflow_id in {str(r) for r in json.loads(_archived_path().read_text(encoding="utf-8"))}
        except (OSError, ValueError, TypeError):
            return False


def archived_from_submissions(reply: dict, local: list[tuple[str, str]]) -> set[str]:
    rows = reply.get("workflows") if isinstance(reply, dict) else None
    return {wf_id for wf_id, slug in local
            if isinstance((row := (rows or {}).get(wf_id) or (rows or {}).get(slug)), dict) and row.get("archived") is True}


def from_submissions(reply: dict, local: list[tuple[str, str]]) -> set[str]:
    """``reply`` is the cloud's ``/me/submissions``; ``local`` is ``(workflow_id, slug)`` per workflow here.
    Released means the version the admin made live is the latest one sent."""
    rows = reply.get("workflows") if isinstance(reply, dict) else None
    out: set[str] = set()
    for wf_id, slug in local:
        row = (rows or {}).get(wf_id) or (rows or {}).get(slug)
        if isinstance(row, dict) and row.get("live_version") and row.get("live_version") == row.get("latest_version"):
            out.add(wf_id)
    return out
