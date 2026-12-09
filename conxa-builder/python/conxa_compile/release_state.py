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
