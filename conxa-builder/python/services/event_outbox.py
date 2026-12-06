"""Events waiting to be told to the cloud (a run waiting for a person, a run that failed...), kept in
``shell/outbox.jsonl`` until the cloud accepts them. Only codes, counts, ids and names; never a value, a page's text
or a run's own message.

shortcut: the cloud's events endpoint is not built yet, so ``flush`` is not called anywhere; the outbox only collects.
Call ``flush(cloud_json)`` at the end of a sync once ``POST /api/v1/events`` exists."""

from __future__ import annotations

import json
import os
import threading
import time
import uuid
from typing import Any, Callable

from conxa_core.config import settings

_ALLOWED = {
    "run_waiting": ("workflow_id", "skill", "step", "since"),
    "run_failed": ("workflow_id", "skill", "kind"),
    "run_done": ("workflow_id", "skill", "duration_ms"),
}
_lock = threading.Lock()


def _path():
    return settings.data_dir / "shell" / "outbox.jsonl"


def add(event: str, **fields: Any) -> dict[str, Any] | None:
    if event not in _ALLOWED:
        return None
    row = {"event_id": uuid.uuid4().hex, "kind": event, "at": int(time.time() * 1000),
           "fields": {k: fields[k] for k in _ALLOWED[event] if isinstance(fields.get(k), (str, int, float, bool))}}
    with _lock:
        path = _path()
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("a", encoding="utf-8") as fh:
            fh.write(json.dumps(row) + "\n")
    return row


def pending() -> list[dict[str, Any]]:
    try:
        lines = _path().read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    out = []
    for line in lines:
        try:
            out.append(json.loads(line))
        except ValueError:
            pass
    return out


def flush(cloud_json: Callable[..., dict[str, Any]]) -> int:
    """Send what is waiting; drop only what the cloud accepted. Returns how many were accepted."""
    with _lock:
        rows = pending()
        if not rows:
            return 0
        accepted = set((cloud_json("/api/v1/events", method="POST", body={"events": rows}) or {}).get("accepted") or [])
        kept = [r for r in rows if r["event_id"] not in accepted]
        tmp = _path().with_suffix(".tmp")
        tmp.write_text("".join(json.dumps(r) + "\n" for r in kept), encoding="utf-8")
        os.replace(tmp, _path())
    return len(rows) - len(kept)
