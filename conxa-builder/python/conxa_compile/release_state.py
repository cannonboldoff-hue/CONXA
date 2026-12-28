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


def read_ids(path) -> set[str]:
    try:
        rows = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return set()
    return {str(r) for r in rows} if isinstance(rows, list) else set()


def write_ids(path, ids: set[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(sorted(ids)), encoding="utf-8")
    os.replace(tmp, path)


def replace(ids: set[str]) -> None:
    """The set the cloud just reported, in full: a workflow sent again since drops out until it is released again."""
    with _lock:
        if ids != read_ids(_path()):
            write_ids(_path(), ids)


def discard(workflow_id: str) -> None:
    with _lock:
        ids = read_ids(_path())
        if workflow_id in ids:
            ids.discard(workflow_id)
            write_ids(_path(), ids)


def is_released(workflow_id: str) -> bool:
    with _lock:
        return workflow_id in read_ids(_path())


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


def _sent_path():
    return settings.data_dir / "shell" / "sent_to_admin.json"


def replace_sent(ids: set[str]) -> None:
    """Workflows the admin's side holds a submitted version of, as the cloud just reported them (this computer only)."""
    with _lock:
        path = _sent_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(sorted(ids)), encoding="utf-8")


def note_sent(workflow_id: str) -> None:
    """A send that just went through, so the sidebar does not call it unsent before the next sync says so."""
    with _lock:
        path = _sent_path()
        try:
            have = {str(r) for r in json.loads(path.read_text(encoding="utf-8"))}
        except (OSError, ValueError, TypeError):
            return  # no sync has answered yet: nothing is called unsent, so nothing needs the note
        if workflow_id not in have:
            path.write_text(json.dumps(sorted(have | {workflow_id})), encoding="utf-8")


def is_unsent(workflow_id: str) -> bool:
    """True only when a sync has answered and the admin's side holds no version of this workflow (BUG-15)."""
    with _lock:
        try:
            return workflow_id not in {str(r) for r in json.loads(_sent_path().read_text(encoding="utf-8"))}
        except (OSError, ValueError, TypeError):
            return False


def sent_from_submissions(reply: dict, local: list[tuple[str, str]]) -> set[str] | None:
    """Which local workflows have a submitted version in ``/me/submissions``. None when the reply is not a real answer."""
    rows = reply.get("workflows") if isinstance(reply, dict) else None
    if not isinstance(rows, dict):
        return None
    return {wf_id for wf_id, slug in local
            if isinstance(row := rows.get(wf_id) or rows.get(slug), dict) and row.get("latest_version")}


def _rejected_path():
    return settings.data_dir / "shell" / "rejected_by_admin.json"


def rejected_from_submissions(reply: dict, local: list[tuple[str, str]]) -> dict[str, str]:
    """``{workflow_id: the admin's reason}`` for every workflow whose latest sent version the admin sent back."""
    rows = reply.get("workflows") if isinstance(reply, dict) else None
    return {wf_id: str(row.get("reason") or "") for wf_id, slug in local
            if isinstance(row := (rows or {}).get(wf_id) or (rows or {}).get(slug), dict) and row.get("latest_status") == "rejected"}


def _read_rejected() -> dict[str, str]:
    try:
        rows = json.loads(_rejected_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {str(k): str(v) for k, v in rows.items()} if isinstance(rows, dict) else {}


def replace_rejected(rows: dict[str, str]) -> set[str]:
    """Keep the cloud's answer; returns the workflows newly sent back since the last one."""
    with _lock:
        before = _read_rejected()
        if rows != before:
            path = _rejected_path()
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(rows), encoding="utf-8")
        return set(rows) - set(before)


def rejected_reason(workflow_id: str) -> str | None:
    """None when the admin has not sent it back."""
    with _lock:
        return _read_rejected().get(workflow_id)
