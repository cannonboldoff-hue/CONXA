"""Approved workflows whose send to the admin has not gone through yet (``shell/submit_pending.json``, this computer only).

Kept on disk so closing the app before the retry does not lose the approval's send."""

from __future__ import annotations

import threading

from conxa_compile.packaging.release_state import read_ids, write_ids
from conxa_core.config import settings

_lock = threading.Lock()


def _path():
    return settings.data_dir / "shell" / "submit_pending.json"


def mark(workflow_id: str, pending: bool) -> None:
    with _lock:
        ids = read_ids(_path())
        if pending == (workflow_id in ids):
            return
        ids.add(workflow_id) if pending else ids.discard(workflow_id)
        write_ids(_path(), ids)


def is_pending(workflow_id: str) -> bool:
    with _lock:
        return workflow_id in read_ids(_path())
