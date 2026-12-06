"""Approved workflows whose send to the admin has not gone through yet (``shell/submit_pending.json``, this computer only).

Kept on disk so closing the app before the retry does not lose the approval's send."""

from __future__ import annotations

import json
import os
import threading

from conxa_core.config import settings

_lock = threading.Lock()


def _path():
    return settings.data_dir / "shell" / "submit_pending.json"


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


def mark(workflow_id: str, pending: bool) -> None:
    with _lock:
        ids = _read()
        if pending == (workflow_id in ids):
            return
        ids.add(workflow_id) if pending else ids.discard(workflow_id)
        _write(ids)


def is_pending(workflow_id: str) -> bool:
    with _lock:
        return workflow_id in _read()
