"""Which workflows this person pinned or archived. Kept on this computer only (``shell/``, not a synced path)."""

from __future__ import annotations

import json
import os
import threading

from conxa_core.config import settings

_lock = threading.Lock()


def _path():
    return settings.data_dir / "shell" / "workflow_marks.json"


def read() -> dict[str, list[str]]:
    try:
        data = json.loads(_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        data = {}
    return {k: [str(i) for i in (data.get(k) or [])] if isinstance(data, dict) else [] for k in ("pinned", "archived")}


def set_mark(field: str, workflow_id: str, on: bool) -> dict[str, list[str]]:
    if field not in ("pinned", "archived"):
        raise ValueError(field)
    with _lock:
        marks = read()
        ids = [i for i in marks[field] if i != workflow_id]
        marks[field] = [*ids, workflow_id] if on else ids
        path = _path()
        path.parent.mkdir(parents=True, exist_ok=True)
        tmp = path.with_suffix(".tmp")
        tmp.write_text(json.dumps(marks), encoding="utf-8")
        os.replace(tmp, path)
    return marks
