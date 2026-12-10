"""Each group's list of apps (spec B.6.4): what a person signs in to before the first recording or run.

Only the shape of an app: its name, where it signs in, where to create an account, and how to tell a person is signed
in. Never a cookie value, a password or page text. Authors add apps (it happens as they sign in to a new site); the
admin can also remove them or set the sign-up page."""

from __future__ import annotations

import json
import re
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.db import db_get, db_list, db_set
from conxa_core.workspace import workspace_dir_slug

from app.api.deps import check_builder, check_group_perm, current_principal
from app.services import access

router = APIRouter(tags=["group-apps"])
_NS = "group_apps__{}"
_ID = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")
MAX_APPS = 60
MAX_SIGNAL_CHARS = 2000


class AppBody(BaseModel):
    id: str = Field(max_length=64)
    name: str = Field(max_length=80)
    login_url: str = Field(default="", max_length=500)
    signup_url: str = Field(default="", max_length=500)
    success_signal: dict[str, Any] = Field(default_factory=dict)  # the learned way to tell a person is signed in


class AppsBody(BaseModel):
    apps: list[AppBody] = Field(max_length=MAX_APPS)


def _ns(workspace_id: str) -> str:
    return _NS.format(workspace_dir_slug(workspace_id))


def _plain_url(raw: str) -> str:
    """An https address without query or fragment (those can carry tokens); empty when it is not one."""
    parts = urlsplit(raw.strip())
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return ""
    return urlunsplit((parts.scheme, parts.netloc, parts.path, "", ""))


def _clean(app: AppBody) -> dict[str, Any]:
    if not _ID.match(app.id):
        raise HTTPException(status_code=400, detail="invalid_app")
    signal = app.success_signal if len(json.dumps(app.success_signal)) <= MAX_SIGNAL_CHARS else {}
    return {"id": app.id, "name": app.name.strip()[:80], "login_url": _plain_url(app.login_url),
            "signup_url": _plain_url(app.signup_url), "success_signal": signal}


def apps_by_group(workspace_id: str, allowed: set[str] | None) -> dict[str, list[dict[str, str]]]:
    """Each group's apps (name and addresses only) for the computer sync; ``allowed`` None means every group."""
    out: dict[str, list[dict[str, str]]] = {}
    for row in db_list(_ns(workspace_id)):
        if isinstance(row, dict) and row.get("group_id") and (allowed is None or row["group_id"] in allowed):
            out[row["group_id"]] = [{k: str(a.get(k) or "") for k in ("id", "name", "login_url", "signup_url")}
                                    for a in row.get("apps") or [] if isinstance(a, dict)]
    return out


@router.get("/groups/apps")
def get_group_apps(request: Request) -> dict[str, Any]:
    """The app lists of every group the caller can see, for the start-up sync."""
    principal = current_principal(request)
    allowed = access.visible_group_ids(principal, "view")
    out: dict[str, list[dict[str, Any]]] = {}
    for row in db_list(_ns(principal.workspace_id)):
        if isinstance(row, dict) and row.get("group_id") and (allowed is None or row["group_id"] in allowed):
            out[row["group_id"]] = row.get("apps") or []
    return {"groups": out}


@router.put("/groups/{group_id}/apps")
def put_group_apps(group_id: str, body: AppsBody, request: Request) -> dict[str, Any]:
    """Replace one group's list. An author may only add; the admin may also remove."""
    principal = current_principal(request)
    check_builder(principal)
    check_group_perm(principal, group_id, "edit")
    ns = _ns(principal.workspace_id)
    current = db_get(ns, group_id)
    have = {a["id"]: a for a in (current or {}).get("apps", []) if isinstance(a, dict)}
    wanted = {a["id"]: a for a in (_clean(app) for app in body.apps)}
    if not access.is_admin(principal):
        if set(have) - set(wanted):
            raise HTTPException(status_code=403, detail="admin_only_remove")
        for app_id, app in wanted.items():  # an author does not overwrite what the admin set
            if app_id in have and have[app_id].get("signup_url") and not app["signup_url"]:
                app["signup_url"] = have[app_id]["signup_url"]
    apps = list(wanted.values())
    db_set(ns, group_id, {"group_id": group_id, "apps": apps})
    return {"apps": apps}
