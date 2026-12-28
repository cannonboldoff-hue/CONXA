"""The builder bucket (spec A.6): one saved-sign-in file per computer for recording and testing, holding every app's
cookies, so Google signed in once serves every app and every group. Each group app still has its own bookkeeping
(when it was signed in, whether it is still good); only where the cookies live is shared.

A sign-in saves into a pending file, and only a finished one is merged here, so a cancelled or half-done sign-in never
changes the bucket (the same rule the per-app files had)."""

from __future__ import annotations

import logging
import threading
from pathlib import Path
from typing import Any

from conxa_core.storage.group_store import builder_bucket_path, get_group, list_groups, save_group
from conxa_core.storage.storage_state import merge_storage_states

from conxa_compile.sign_in.saved_session import read_state, write_state

log = logging.getLogger(__name__)

# Held around every read-then-write of the bucket: commands and the sign-in write-back thread run side by side.
BUCKET_LOCK = threading.Lock()

# What a "Sign in with Google" button needs. Seeded into another app's sign-in so it is one click, never into
# Google's own (a Google re-sign-in must start clean, or it could not tell signed in from signed out).
_GOOGLE_HOSTS = ("google.com", "youtube.com", "gstatic.com", "googleusercontent.com", "google.co.in")


def _is_google(domain: str) -> bool:
    d = str(domain or "").lstrip(".").lower()
    return any(d == h or d.endswith("." + h) for h in _GOOGLE_HOSTS)


def google_seed() -> dict[str, Any] | None:
    """Only the Google part of the bucket, or None when Google is not signed in here (or the bucket cannot be read)."""
    bucket = builder_bucket_path()
    if not bucket.is_file():
        return None
    try:
        state = read_state(bucket)
    except (OSError, ValueError):
        return None
    cookies = [c for c in state.get("cookies") or [] if _is_google(c.get("domain"))]
    origins = [o for o in state.get("origins") or [] if _is_google(str(o.get("origin") or "").split("://")[-1].split("/")[0])]
    return {"cookies": cookies, "origins": origins} if cookies else None


def merge_into_bucket(pending: Path) -> Path:
    """Add a finished sign-in (`pending`, a storageState file) to the bucket, newest cookies first, and delete `pending`.
    A bucket that cannot be read here (made on another computer, damaged) is never overwritten: ValueError."""
    bucket = builder_bucket_path()
    states = [read_state(pending)]
    with BUCKET_LOCK:
        if bucket.is_file():
            states.append(read_state(bucket))
        write_state(bucket, merge_storage_states(states))
    pending.unlink(missing_ok=True)
    return bucket


def migrate_group_sign_ins() -> int:
    """One-time move from a saved sign-in per group app (``groups/*/auth/{app}.json``) into the bucket. Merges them newest
    first, saves the bucket, points every app at it, and deletes the old files only once all of that worked. Returns the
    number of old files moved. Keeps everything as it was on any failure."""
    bucket = builder_bucket_path()
    old: list[tuple[Path, Any]] = []
    groups = list_groups()
    for group in groups:
        for app in group.apps:
            path = Path(str(app.storage_state_path or ""))
            if app.storage_state_path and path.is_file() and path.resolve() != bucket.resolve():
                old.append((path, app))
    if not old:
        return 0
    try:
        files = {p.resolve(): p for p, _ in old}
        ordered = sorted(files.values(), key=lambda p: p.stat().st_mtime, reverse=True)
        states = [read_state(p) for p in ordered]
        with BUCKET_LOCK:
            if bucket.is_file():
                states.append(read_state(bucket))
            write_state(bucket, merge_storage_states(states))
        for group in groups:
            fresh = get_group(group.id) or group
            changed = False
            for app in fresh.apps:
                if Path(str(app.storage_state_path or "")).resolve() in files:
                    app.storage_state_path = str(bucket)
                    changed = True
            if changed:
                save_group(fresh)
        for p in files.values():
            p.unlink(missing_ok=True)
        return len(files)
    except (OSError, ValueError) as exc:
        log.warning("Saved sign-ins could not be moved into the builder bucket, so they stay as they were: %s", exc)
        return 0
