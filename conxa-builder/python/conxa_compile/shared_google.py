"""Google is the one sign-in every group needs (spec A.6): signed in once on this computer, then reused by every
group's Google row. Also the group app lists shared through the cloud (spec B.6.4): names and addresses only."""

from __future__ import annotations

import shutil
from pathlib import Path
from typing import Any

from conxa_core.models.workflow import GroupApp
from conxa_core.storage.group_store import (
    get_group, group_auth_dir, list_groups, save_group, set_group_app_auth,
)

GOOGLE_ID = "google"
GOOGLE_LOGIN = "https://accounts.google.com/"
GOOGLE_HOME = "https://myaccount.google.com/"


def _captured(app: Any) -> bool:
    return bool(app and app.captured_at and app.storage_state_path and Path(app.storage_state_path).is_file())


def ensure_google(group_id: str):
    """Give the group its Google row (first in the list), reusing a Google sign-in another group already has."""
    group = get_group(group_id)
    if group is None:
        return None
    app = next((a for a in group.apps if a.id == GOOGLE_ID), None)
    if app is None:
        group.apps.insert(0, GroupApp(id=GOOGLE_ID, name="Google", login_url=GOOGLE_LOGIN, success_url=GOOGLE_HOME))
        group = save_group(group)
        app = next(a for a in group.apps if a.id == GOOGLE_ID)
    if not _captured(app):
        for other in list_groups(group.workspace_id):
            src = next((a for a in other.apps if a.id == GOOGLE_ID), None) if other.id != group_id else None
            if _captured(src):
                group = _copy_to(src, group_id) or group
                break
    return group


def _copy_to(src: Any, group_id: str):
    dest = group_auth_dir(group_id) / f"{GOOGLE_ID}.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src.storage_state_path, dest)
    return set_group_app_auth(group_id, GOOGLE_ID, str(dest))


def share_google(from_group_id: str, workspace_id: str = "") -> None:
    """After a Google sign-in in one group, every other group gets the same one."""
    src_group = get_group(from_group_id)
    src = next((a for a in src_group.apps if a.id == GOOGLE_ID), None) if src_group else None
    if not _captured(src):
        return
    for other in list_groups(workspace_id or src_group.workspace_id):
        if other.id != from_group_id and any(a.id == GOOGLE_ID for a in other.apps):
            _copy_to(src, other.id)


def pull_group_apps(cloud_json) -> int:
    """Add to each local group the apps the company's list has and this computer lacks. Returns how many were added."""
    added = 0
    for group_id, apps in (cloud_json("/api/v1/groups/apps").get("groups") or {}).items():
        group = get_group(group_id)
        if group is None:
            continue
        have = {a.id for a in group.apps}
        for app in apps:
            if app.get("id") and app["id"] not in have and app.get("login_url"):
                group.apps.append(GroupApp(id=app["id"], name=app.get("name") or app["id"], login_url=app["login_url"]))
                added += 1
        if added:
            save_group(group)
    return added


def push_group_apps(cloud_json) -> None:
    """Send each group's app names and addresses (never a session) so a new computer starts with the same list."""
    for group in list_groups():
        apps = [{"id": a.id, "name": a.name, "login_url": a.login_url} for a in group.apps]
        try:
            cloud_json(f"/api/v1/groups/{group.id}/apps", method="PUT", body={"apps": apps})
        except Exception:  # noqa: BLE001 — a group the person cannot edit, or a flaky moment; the next sync retries
            continue
