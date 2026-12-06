"""Events waiting to be told to the cloud's audit trail (a workflow built, a run started or stopped...), kept in
``shell/outbox.jsonl`` until the cloud accepts them. What may be said is the shared list in
``conxa_core.audit_events``: codes, counts and ids; never a value, a page's text or a run's own message.

``emit`` queues an event and, when the cloud can be reached, sends the queue at once in the background; ``flush`` is
also called at the end of every sync, so an event made offline goes at the next one. The cloud ignores an
``event_id`` it has already seen."""

from __future__ import annotations

import json
import os
import threading
import time
import uuid
from typing import Any, Callable

from conxa_core.audit_events import KIND_AREA, clean_fields
from conxa_core.config import settings

_lock = threading.Lock()


def _path():
    return settings.data_dir / "shell" / "outbox.jsonl"


def add(event: str, /, **fields: Any) -> dict[str, Any] | None:
    if event not in KIND_AREA:
        return None
    row = {"event_id": uuid.uuid4().hex, "kind": event, "at": int(time.time() * 1000), "fields": clean_fields(fields)}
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
    """Send what is waiting; drop only what the cloud accepted. Returns how many were accepted.
    The network call runs outside the lock, so a new event is never made to wait for it."""
    with _lock:
        rows = pending()
    if not rows:
        return 0
    reply = cloud_json("/api/v1/events", method="POST", body={"events": rows[:100]}) or {}
    accepted = set(reply.get("accepted") or [])
    if not accepted:
        return 0
    with _lock:
        kept = [r for r in pending() if r["event_id"] not in accepted]
        tmp = _path().with_suffix(".tmp")
        tmp.write_text("".join(json.dumps(r) + "\n" for r in kept), encoding="utf-8")
        os.replace(tmp, _path())
    return len(accepted)


def emit(cloud_json: Callable[..., dict[str, Any]] | None, event: str, /, **fields: Any) -> dict[str, Any] | None:
    """Queue an event, then try to send the queue without making the caller wait. A failed send keeps the queue."""
    row = add(event, **fields)
    if row and cloud_json is not None:
        def send() -> None:
            try:
                flush(cloud_json)
            except Exception:  # noqa: BLE001 — offline or signed out: the next sync sends it
                pass

        threading.Thread(target=send, daemon=True).start()
    return row
