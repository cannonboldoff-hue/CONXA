"""Who may do what: the people roster and per-group permissions.

One row per person per workspace, keyed by email (an invitation exists before a
Clerk user id does). Group permissions are one row per group. Nothing here is
kept in the shared ``saas/metadata`` document.

Rules:
* The admin is an org admin/owner **signed in through the dashboard**. A Build
  desktop-app token is never admin, whatever the org role says.
* "Build workflows" is the person's ``builder`` role; "run workflows" is ``runner``. Group
  permissions say which groups.
* ``create``, ``edit`` and ``submit`` imply ``view``.
* Local development (no sign-in) may do everything.
"""

from __future__ import annotations

import logging
import time
from typing import Any
from urllib.parse import urlencode

from conxa_core.config import settings
from conxa_core.db import db_delete, db_get, db_list, db_set
from conxa_core.workspace import workspace_dir_slug

from app.services import clerk_api, mailer
from app.services.entitlements import (
    EntitlementError,
    _limits_from_billing,
    _locked_store,
)
from app.services.saas import Principal, add_audit_event, billing_for_workspace, record_audit

logger = logging.getLogger(__name__)

PERMS = ("view", "create", "edit", "submit", "run")
RUN_PERMS = ["view", "run"]
BUILD_PERMS = ["view", "create", "edit", "submit", "run"]
ROLES = ("builder", "runner")
_NEEDS_BUILDER = ("create", "edit", "submit")
# Studio's per-machine "Default" group has a different local id on every computer; the cloud keys
# them all as this one, which every Builder may use.
DEFAULT_GROUP_ID = "_default"
_DEFAULT_BUILDER_PERMS = ("view", "create", "edit", "submit")

_PEOPLE = "org_people"
_BY_USER = "org_person_by_user"
_ACCESS = "group_access"
_SETTINGS = "org_settings"
_EMAIL_INDEX = "person_email_index"   # email -> {"workspaces": {workspace_id: {"admin", "live", "at"}}}


def _ns(base: str, workspace_id: str) -> str:
    return f"{base}__{workspace_dir_slug(workspace_id)}"


def normalize_email(email: str) -> str:
    return str(email or "").strip().lower()


def _now() -> float:
    return time.time()


# ── settings ────────────────────────────────────────────────────────────────


def get_settings(workspace_id: str) -> dict[str, Any]:
    row = db_get(_SETTINGS, workspace_dir_slug(workspace_id))
    return dict(row) if isinstance(row, dict) else {}


def save_settings(workspace_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    with _locked_store(f"access-settings:{workspace_id}") as store:
        key = workspace_dir_slug(workspace_id)
        row = store.get(_SETTINGS, key)
        merged = {**(row if isinstance(row, dict) else {}), **patch, "workspace_id": workspace_id}
        store.set(_SETTINGS, key, merged)
    return merged


# ── roster ──────────────────────────────────────────────────────────────────


def list_people(workspace_id: str) -> list[dict[str, Any]]:
    rows = [r for r in db_list(_ns(_PEOPLE, workspace_id)) if isinstance(r, dict) and r.get("email")]
    return sorted(rows, key=lambda r: str(r.get("email")))


def get_person(workspace_id: str, email: str) -> dict[str, Any] | None:
    row = db_get(_ns(_PEOPLE, workspace_id), normalize_email(email))
    return dict(row) if isinstance(row, dict) else None


def _save_person(workspace_id: str, row: dict[str, Any]) -> dict[str, Any]:
    row["workspace_id"] = workspace_id
    row["updated_at"] = _now()
    db_set(_ns(_PEOPLE, workspace_id), row["email"], row)
    if row.get("user_id"):
        db_set(_ns(_BY_USER, workspace_id), row["user_id"], {"email": row["email"]})
    _index(workspace_id, row["email"], admin=bool(row.get("org_admin")), live=row.get("status") in ("invited", "active"))
    return row


# ── email index: one email is an admin or an employee, never both ───────────


def _index(workspace_id: str, email: str, *, admin: bool, live: bool) -> None:
    with _locked_store(f"email-index:{email}") as store:
        entry = store.get(_EMAIL_INDEX, email)
        workspaces = dict((entry or {}).get("workspaces") or {}) if isinstance(entry, dict) else {}
        if workspace_id in workspaces and workspaces[workspace_id].get("admin") == admin and workspaces[workspace_id].get("live") == live:
            return
        workspaces[workspace_id] = {"admin": admin, "live": live, "at": _now()}
        store.set(_EMAIL_INDEX, email, {"workspaces": workspaces})


def _ensure_index() -> None:
    if db_get(_EMAIL_INDEX, "_built"):
        return
    from app.services import saas

    # shortcut: scans every roster once per deployment; fine for hundreds of companies.
    for ws in saas.all_workspace_ids():
        for row in list_people(ws):
            _index(ws, row["email"], admin=bool(row.get("org_admin")), live=row.get("status") in ("invited", "active"))
    db_set(_EMAIL_INDEX, "_built", {"at": _now()})


def _memberships(email: str) -> dict[str, dict[str, Any]]:
    _ensure_index()
    entry = db_get(_EMAIL_INDEX, normalize_email(email))
    return dict(entry.get("workspaces") or {}) if isinstance(entry, dict) else {}


def is_admin_email(email: str) -> bool:
    return any(m.get("admin") and m.get("live") for m in _memberships(email).values())


def is_employee_email(email: str) -> bool:
    """A live, non-admin person on some company's roster, and nobody's admin."""
    if not email:
        return False
    rows = _memberships(email).values()
    return any(m.get("live") and not m.get("admin") for m in rows) and not any(m.get("admin") and m.get("live") for m in rows)


def memberships(email: str) -> int:
    return sum(1 for m in _memberships(email).values() if m.get("live"))


def home_workspace(email: str) -> tuple[str, bool] | None:
    """(workspace_id, is_admin): the workspace where this email is admin, else the one they were added to last."""
    rows = [(ws, m) for ws, m in _memberships(email).items() if m.get("live")]
    if not rows:
        return None
    admins = [r for r in rows if r[1].get("admin")]
    ws, m = max(admins or rows, key=lambda r: float(r[1].get("at") or 0))
    return ws, bool(m.get("admin"))


def with_home_workspace(principal: Principal) -> Principal:
    """An app token with no company (a run-only person has no organisation) is put in the company its verified email belongs to."""
    import dataclasses

    from app.services import saas

    home = home_workspace(email_for(principal))
    if home is None:
        return principal
    ws, admin = home
    return dataclasses.replace(
        principal, workspace_id=ws, workspace_slug=workspace_dir_slug(ws), workspace_name=saas.workspace_name_for(ws),
        role="admin" if admin else "basic_member",
    )


def note_admin(principal: Principal) -> None:
    """A signed-in dashboard admin counts as an admin email even before they have a roster row."""
    email = email_for(principal)
    if email and not (_memberships(email).get(principal.workspace_id) or {}).get("admin"):
        _index(principal.workspace_id, email, admin=True, live=True)


def _new_person(email: str, *, name: str = "", roles: dict[str, bool] | None = None, **extra: Any) -> dict[str, Any]:
    return {
        "email": normalize_email(email),
        "user_id": "",
        "name": name,
        "roles": {r: bool((roles or {}).get(r)) for r in ROLES},
        "status": "invited",
        "ai_monthly_limit": None,
        "channel_limits": {},
        "invited_by": "",
        "invited_at": _now(),
        "clerk_invitation_id": "",
        "org_admin": False,
        **extra,
    }


def email_for(principal: Principal) -> str:
    """The caller's email. OAuth tokens carry none, so ask Clerk once and remember it."""
    if principal.email:
        return normalize_email(principal.email)
    row = db_get(_ns(_BY_USER, principal.workspace_id), principal.user_id)
    if isinstance(row, dict) and row.get("email"):
        return str(row["email"])
    email = normalize_email(clerk_api.primary_email(principal.user_id) or "")
    if email:
        db_set(_ns(_BY_USER, principal.workspace_id), principal.user_id, {"email": email})
    return email


def person_by_user(workspace_id: str, user_id: str) -> dict[str, Any] | None:
    """The roster row of whoever has this sign-in id (an audit line carries the id, never the email)."""
    row = db_get(_ns(_BY_USER, workspace_id), user_id) if user_id else None
    return get_person(workspace_id, row["email"]) if isinstance(row, dict) and row.get("email") else None


def person_for(principal: Principal) -> dict[str, Any] | None:
    """The caller's roster row. First sign-in of an invited person binds their user id."""
    ensure_migrated(principal.workspace_id, principal)
    email = email_for(principal)
    if not email:
        return None
    row = get_person(principal.workspace_id, email)
    if row is None:
        return None
    if row.get("user_id") != principal.user_id or row.get("status") == "invited":
        row["user_id"] = principal.user_id
        if row.get("status") == "invited":
            row["status"] = "active"
        _save_person(principal.workspace_id, row)
    return row


# ── who is who ──────────────────────────────────────────────────────────────


def is_local(principal: Principal) -> bool:
    return principal.auth_provider != "clerk"


def is_org_admin(principal: Principal) -> bool:
    return principal.role in ("admin", "owner")


def is_admin(principal: Principal) -> bool:
    return is_local(principal) or (is_org_admin(principal) and principal.client == "dashboard")


def is_revoked(principal: Principal) -> bool:
    if is_local(principal) or is_admin(principal):
        return False
    row = person_for(principal)
    return bool(row and row.get("status") == "revoked")


# ── limits ───────────────────────────────────────────────────────────────────


def limits_for(workspace_id: str) -> dict[str, Any]:
    return _limits_from_billing(billing_for_workspace(workspace_id))


def _live(row: dict[str, Any]) -> bool:
    return row.get("status") != "revoked"


# ── group permissions ───────────────────────────────────────────────────────


def clean_perms(perms: Any) -> list[str]:
    picked = {p for p in (perms or []) if p in PERMS}
    if picked & set(_NEEDS_BUILDER):
        picked.add("view")
    return [p for p in PERMS if p in picked]


def get_group_access(workspace_id: str, group_id: str) -> dict[str, list[str]]:
    row = db_get(_ns(_ACCESS, workspace_id), group_id)
    return dict(row.get("members") or {}) if isinstance(row, dict) else {}


def set_group_access(workspace_id: str, group_id: str, members: dict[str, Any]) -> dict[str, list[str]]:
    cleaned = {normalize_email(e): clean_perms(p) for e, p in members.items() if normalize_email(e)}
    cleaned = {e: p for e, p in cleaned.items() if p}
    db_set(_ns(_ACCESS, workspace_id), group_id, {"group_id": group_id, "members": cleaned})
    return cleaned


def grant(workspace_id: str, group_id: str, email: str, perms: Any) -> None:
    with _locked_store(f"access-group:{workspace_id}:{group_id}") as store:
        ns = _ns(_ACCESS, workspace_id)
        row = store.get(ns, group_id)
        members = dict(row.get("members") or {}) if isinstance(row, dict) else {}
        email = normalize_email(email)
        members[email] = clean_perms([*members.get(email, []), *perms])
        store.set(ns, group_id, {"group_id": group_id, "members": members})


def _all_group_access(workspace_id: str) -> dict[str, dict[str, list[str]]]:
    return {
        r["group_id"]: dict(r.get("members") or {})
        for r in db_list(_ns(_ACCESS, workspace_id))
        if isinstance(r, dict) and r.get("group_id")
    }


def groups_for_email(workspace_id: str, email: str) -> dict[str, list[str]]:
    """``{group_id: perms}`` for one roster person (not for admins). Empty when revoked."""
    row = get_person(workspace_id, email)
    if row is None or not _live(row):
        return {}
    email = row["email"]
    if row.get("org_admin"):
        # Owner decision (BUG-033): an organisation admin holds every permission in every group. This is their
        # roster entry only; a desktop token is still never an admin.
        from app.api.skillpack_storage import group_status, list_known_groups

        known = {g["group_id"] for g in list_known_groups(workspace_dir_slug(workspace_id)) if group_status(g) != "deleted"}
        return {g: list(PERMS) for g in {*_all_group_access(workspace_id), *known, DEFAULT_GROUP_ID}}
    builder = bool(row["roles"].get("builder"))
    out: dict[str, set[str]] = {}
    for group_id, members in _all_group_access(workspace_id).items():
        out[group_id] = set(members.get(email, []))
    if builder:
        out.setdefault(DEFAULT_GROUP_ID, set()).update(_DEFAULT_BUILDER_PERMS)
    else:
        out = {g: p - set(_NEEDS_BUILDER) for g, p in out.items()}
    return {g: [p for p in PERMS if p in perms] for g, perms in out.items() if perms}


def group_perms(principal: Principal, group_id: str) -> set[str]:
    if is_admin(principal):
        return set(PERMS)
    row = person_for(principal)
    if row is None:
        return set()
    return set(groups_for_email(principal.workspace_id, row["email"]).get(group_id or DEFAULT_GROUP_ID, []))


def visible_group_ids(principal: Principal, perm: str = "view") -> set[str] | None:
    """Group ids the caller holds ``perm`` on; ``None`` means every group."""
    if is_admin(principal):
        return None
    row = person_for(principal)
    if row is None:
        return set()
    return {g for g, p in groups_for_email(principal.workspace_id, row["email"]).items() if perm in p}


def require_builder(principal: Principal) -> dict[str, Any] | None:
    """The builder role, or the dashboard admin. Returns the roster row (None for the admin)."""
    if is_admin(principal) or not settings.entitlements_enforce_access:
        return None
    row = person_for(principal)
    if row is not None and row.get("status") == "revoked":
        raise EntitlementError("account_revoked", 401)
    if is_org_admin(principal) and (row is None or not row["roles"].get("builder")):
        row = _seat_admin(principal, row)
    if row is None or not row["roles"].get("builder"):
        raise EntitlementError("builder_seat_required", 403)
    return row


def _seat_admin(principal: Principal, row: dict[str, Any] | None) -> dict[str, Any] | None:
    """The workspace's own admin gets the builder role the first time they open Studio."""
    email = email_for(principal)
    if not email:
        return row
    row = row or _new_person(email, name=principal.name or "", user_id=principal.user_id, org_admin=True)
    roles = {**row["roles"], "builder": True}
    row.update(roles=roles, status="active", user_id=principal.user_id, org_admin=True)
    saved = _save_person(principal.workspace_id, row)
    if principal.workspace_id.startswith("personal_"):
        # Nobody else exists to assign this person their own earlier groups.
        from app.api.skillpack_storage import list_known_groups

        for known in list_known_groups(workspace_dir_slug(principal.workspace_id)):
            grant(principal.workspace_id, known["group_id"], email, _DEFAULT_BUILDER_PERMS)
    return saved


def require_group_perm(principal: Principal, group_id: str, perm: str) -> None:
    if is_admin(principal) or not settings.entitlements_enforce_access:
        return
    if perm in _NEEDS_BUILDER:
        require_builder(principal)
    if perm not in group_perms(principal, group_id):
        raise EntitlementError("group_permission_denied", 403)


def may_run(principal: Principal, workspace_id: str) -> bool:
    """False for a person the admin revoked there, or a member who is neither a Builder nor a
    runner once that workspace has started assigning them."""
    if is_local(principal) or workspace_id.startswith("personal_"):
        return True
    ensure_migrated(workspace_id)
    email = email_for(principal)
    row = get_person(workspace_id, email) if email else None
    if row is not None:
        return _live(row) and bool(row["roles"].get("runner") or row["roles"].get("builder"))
    if workspace_id == principal.workspace_id and is_org_admin(principal):
        return True
    return not list_people(workspace_id)


def _profile_for_admin(principal: Principal) -> dict[str, Any] | None:
    p = get_settings(principal.workspace_id).get("profile")
    return {"phone": p.get("phone", ""), "position": p.get("position", "")} if isinstance(p, dict) else None


POSITIONS = ("owner", "director", "finance_head", "manager", "it_ops", "other")


def profile_complete(workspace_id: str) -> bool:
    return bool(get_settings(workspace_id).get("profile"))


def person_groups(workspace_id: str, email: str) -> tuple[list[str], list[str]]:
    """(run_groups, build_groups): approved groups where the person may run / create. The private default group is never listed."""
    from app.api.skillpack_storage import group_status, list_known_groups

    known = {g["group_id"] for g in list_known_groups(workspace_dir_slug(workspace_id)) if group_status(g) == "approved"}
    run, build = [], []
    for gid, members in _all_group_access(workspace_id).items():   # the raw rows: roles follow these, not the other way round
        perms = members.get(normalize_email(email), [])
        if gid in known:
            if "run" in perms:
                run.append(gid)
            if "create" in perms:
                build.append(gid)
    return sorted(run), sorted(build)


def create_company(principal: Principal, body: dict[str, Any]) -> dict[str, Any]:
    """The sign-up form. A new company is made in Clerk once per person; an existing company without a profile only saves it."""
    email = email_for(principal)
    if is_employee_email(email):
        raise EntitlementError("employee_email", 403)
    profile = {k: body[k] for k in ("first_name", "last_name", "phone", "position", "position_other", "company_name")}
    profile["at"] = _now()
    if principal.workspace_id.startswith("org_"):
        if not is_org_admin(principal):
            raise EntitlementError("admin_role_required", 403)
        org_id = principal.workspace_id
        if profile_complete(org_id):
            return {"org_id": org_id, "workspace_id": org_id}   # the profile is never edited through this route
    else:
        done = db_get("onboarding_by_user", principal.user_id)
        if isinstance(done, dict) and done.get("org_id"):
            return {"org_id": done["org_id"], "workspace_id": done["org_id"]}
        org_id = clerk_api.create_organization(body["company_name"], principal.user_id) or ""
        if not org_id:
            raise EntitlementError("clerk_unavailable", 503)
        db_set("onboarding_by_user", principal.user_id, {"org_id": org_id})
    save_settings(org_id, {"profile": profile})
    if get_person(org_id, email) is None and email:
        row = _new_person(email, name=f"{body['first_name']} {body['last_name']}", roles={"builder": True, "runner": True},
                          user_id=principal.user_id, org_admin=True, first_name=body["first_name"], last_name=body["last_name"])
        row["status"] = "active"
        _save_person(org_id, row)
    record_audit(org_id, "company_created", resource_type="workspace", user_id=principal.user_id)
    return {"org_id": org_id, "workspace_id": org_id}


def me(principal: Principal) -> dict[str, Any]:
    ensure_migrated(principal.workspace_id, principal)
    row = None if is_local(principal) else person_for(principal)
    if row is None and not is_local(principal) and principal.client == "studio" and is_org_admin(principal):
        try:
            row = _seat_admin(principal, None)
        except EntitlementError:
            row = None
    admin = is_admin(principal)
    if is_local(principal):
        status, roles = "active", {r: True for r in ROLES}
    elif row is None:
        status, roles = "none", {r: False for r in ROLES}
    else:
        status, roles = row["status"], row["roles"]
    groups = groups_for_email(principal.workspace_id, row["email"]) if row else {}
    live = status == "active" or admin
    run_groups, build_groups = person_groups(principal.workspace_id, row["email"]) if row and not is_local(principal) else ([], [])
    return {
        "workspace_id": principal.workspace_id,
        # App tokens carry no company name, so the one given at sign-up comes first.
        "workspace_name": (get_settings(principal.workspace_id).get("profile") or {}).get("company_name") or principal.workspace_name,
        "user_id": principal.user_id,
        "email": row["email"] if row else principal.email,
        "status": status,
        "roles": roles,
        "is_admin": admin,
        "all_groups": admin,
        "groups": groups,
        # Shell tabs (Chat / Builder), worked out here so the app never guesses.
        "can_chat": live and (admin or bool(roles.get("runner")) or bool(row and row.get("org_admin"))),
        "can_build": live and (admin or bool(roles.get("builder"))),
        "build_group_ids": sorted(g for g, p in groups.items() if "create" in p) if live else [],
        "run_groups": run_groups,
        "build_groups": build_groups,
        "first_name": (row or {}).get("first_name", ""),
        "last_name": (row or {}).get("last_name", ""),
        "memberships": memberships(row["email"]) if row else 0,
        "profile_complete": profile_complete(principal.workspace_id),
        "profile": _profile_for_admin(principal) if admin else None,
    }


# ── admin actions ───────────────────────────────────────────────────────────


_LINK_DAYS = 7


def _kill_link(row: dict[str, Any]) -> None:
    if row.get("clerk_sign_in_token_id"):
        clerk_api.revoke_sign_in_token(row.pop("clerk_sign_in_token_id"))


def _send_invite(principal: Principal, row: dict[str, Any]) -> bool:
    """Email a one-time sign-in link. An admin lands on the dashboard, everyone else on "Open / Download Conxa"."""
    if row.get("status") == "active":
        return False  # already joined
    ws, email, admin = principal.workspace_id, row["email"], bool(row.get("org_admin"))
    user_id = clerk_api.find_user_id(email) or clerk_api.create_user(email, row.get("first_name", ""), row.get("last_name", ""))
    if not user_id:
        return False
    if ws.startswith("org_") and (admin or row["roles"].get("builder")):
        if not clerk_api.set_org_role(ws, user_id, "org:admin" if admin else "org:member"):
            return False
    _kill_link(row)   # only the newest email works
    made = clerk_api.create_sign_in_token(user_id, _LINK_DAYS * 86400)
    if not made:
        return False
    row["clerk_sign_in_token_id"] = made["id"]
    # After "#", so the ticket never reaches a server log.
    link = f"{settings.app_url.rstrip('/')}/welcome#" + urlencode(
        {"ticket": made["token"], "u": user_id, **({"org": ws} if admin else {})})
    return mailer.sign_in_link(email, row.get("first_name", ""), link, admin=admin, days=_LINK_DAYS)


def check_groups(workspace_id: str, ids: Any) -> None:
    """404 group_not_found unless every id is a known group the admin made and has not deleted."""
    from app.api.skillpack_storage import group_status, list_known_groups

    known = {g["group_id"] for g in list_known_groups(workspace_dir_slug(workspace_id)) if group_status(g) == "approved"}
    if any(i not in known for i in ids):
        raise EntitlementError("group_not_found", 404)


def _put_member(workspace_id: str, group_id: str, email: str, perms: list[str] | None) -> None:
    with _locked_store(f"access-group:{workspace_id}:{group_id}") as store:
        ns = _ns(_ACCESS, workspace_id)
        row = store.get(ns, group_id)
        members = dict(row.get("members") or {}) if isinstance(row, dict) else {}
        if perms:
            members[email] = clean_perms(perms)
        else:
            members.pop(email, None)
        store.set(ns, group_id, {"group_id": group_id, "members": members})


def sync_roles(workspace_id: str, email: str) -> None:
    """Builder / runner follow the group rows, so every older check keeps working unchanged."""
    row = get_person(workspace_id, email)
    if row is None or row.get("org_admin"):
        return
    run, build = person_groups(workspace_id, row["email"])
    roles = {"builder": bool(build), "runner": bool(run)}
    if roles != row["roles"]:
        row["roles"] = roles
        _save_person(workspace_id, row)


def set_person_groups(principal: Principal, email: str, run_groups: list[str], build_groups: list[str]) -> None:
    """Replace what a person may do: build -> build+run, run -> run, any other group -> nothing. The private default group is never touched."""
    from app.api.skillpack_storage import group_status, list_known_groups

    ws, email = principal.workspace_id, normalize_email(email)
    run_groups = sorted(set(run_groups) | set(build_groups))
    check_groups(ws, run_groups)
    every = {g["group_id"] for g in list_known_groups(workspace_dir_slug(ws)) if group_status(g) != "deleted"} | set(_all_group_access(ws))
    for gid in every - {DEFAULT_GROUP_ID}:
        _put_member(ws, gid, email, BUILD_PERMS if gid in build_groups else RUN_PERMS if gid in run_groups else None)
    sync_roles(ws, email)


def set_member_role(principal: Principal, group_id: str, email: str, role: str) -> None:
    row = _require_person(principal, email)
    if row.get("org_admin"):
        raise EntitlementError("cannot_change_admin", 409)
    check_groups(principal.workspace_id, [group_id])
    _put_member(principal.workspace_id, group_id, row["email"], {"build": BUILD_PERMS, "run": RUN_PERMS}.get(role))
    sync_roles(principal.workspace_id, row["email"])


def person_view(workspace_id: str, row: dict[str, Any]) -> dict[str, Any]:
    from app.api.skillpack_storage import group_status, list_known_groups
    from app.services import agent_auth

    if row.get("org_admin"):
        run = build = sorted(g["group_id"] for g in list_known_groups(workspace_dir_slug(workspace_id)) if group_status(g) == "approved")
    else:
        run, build = person_groups(workspace_id, row["email"])
    devices = agent_auth.list_devices(workspace_id, row["email"])
    seen = max((float(d.get("last_seen") or 0) for d in devices), default=0)
    first, last = row.get("first_name", ""), row.get("last_name", "")
    return {
        "email": row["email"], "first_name": first, "last_name": last, "name": row.get("name") or f"{first} {last}".strip(),
        "status": row["status"], "is_admin": bool(row.get("org_admin")), "run_groups": run, "build_groups": build,
        "last_seen": int(seen * 1000) or None, "invited_at": int(float(row.get("invited_at") or 0) * 1000) or None,
        "devices": len(devices), "ai_monthly_limit": row.get("ai_monthly_limit"), "channel_limits": row.get("channel_limits") or {},
    }


def invite(
    principal: Principal, email: str, *, first_name: str, last_name: str, run_groups: list[str], build_groups: list[str],
    reason: str = "", admin: bool = False,
) -> dict[str, Any]:
    """Add a person with a name and the groups they run or build in. A revoked person is re-opened.

    ``admin`` invites a co-admin instead: no groups (an admin holds every group), and Clerk gets ``org:admin``."""
    ensure_migrated(principal.workspace_id, principal)
    email = normalize_email(email)
    if "@" not in email:
        raise EntitlementError("invalid_email", 400)
    if is_admin_email(email) or email == email_for(principal):
        raise EntitlementError("email_is_admin", 409)
    if not is_local(principal) and principal.workspace_id.startswith("personal_"):
        raise EntitlementError("organization_required", 409)
    run_groups = sorted(set(run_groups) | set(build_groups))
    if not admin:
        if not run_groups:
            raise EntitlementError("role_required", 400)
        check_groups(principal.workspace_id, run_groups)
    with _locked_store(f"access-people:{principal.workspace_id}") as _store:
        existing = get_person(principal.workspace_id, email)
        if existing is not None and existing.get("status") != "revoked":
            raise EntitlementError("email_exists", 409)
        if admin and is_employee_email(email):
            raise EntitlementError("email_is_employee", 409)
        row = existing or _new_person(email, invited_by=principal.user_id)
        row.update(first_name=first_name, last_name=last_name, name=f"{first_name} {last_name}".strip(), org_admin=admin)
        if admin:
            row["roles"] = {"builder": True, "runner": True}
        if existing is not None:
            row.update(status="invited", invited_at=_now(), user_id="")
        _save_person(principal.workspace_id, row)
    if not admin:
        set_person_groups(principal, email, run_groups, build_groups)
    row = get_person(principal.workspace_id, email) or row
    sent = _send_invite(principal, row)
    _save_person(principal.workspace_id, row)
    add_audit_event(principal, "person_invite", resource_type="person", resource_id=email,
                    metadata={"run_groups": run_groups, "build_groups": sorted(build_groups), "reason": reason, "admin": admin})
    return {**person_view(principal.workspace_id, row), "invite_sent": sent}


def _require_person(principal: Principal, email: str) -> dict[str, Any]:
    ensure_migrated(principal.workspace_id, principal)
    row = get_person(principal.workspace_id, email)
    if row is None:
        raise EntitlementError("person_not_found", 404)
    return row


def update_person(principal: Principal, email: str, patch: dict[str, Any]) -> dict[str, Any]:
    row = _require_person(principal, email)
    reason = str(patch.pop("confirm_text", "") or "")
    if "run_groups" in patch or "build_groups" in patch:
        if row.get("org_admin"):
            raise EntitlementError("cannot_change_admin", 409)
        run, build = patch.pop("run_groups", None), patch.pop("build_groups", None)
        if run is None or build is None:
            raise EntitlementError("role_required", 400)
        if not set(run) | set(build):
            raise EntitlementError("role_required", 400)
        set_person_groups(principal, row["email"], run, build)
        row = get_person(principal.workspace_id, row["email"]) or row
        patch = {**patch, "run_groups": sorted(set(run) | set(build)), "build_groups": sorted(build)}
    for key in ("name", "ai_monthly_limit", "channel_limits"):
        if key in patch:
            row[key] = patch[key]
    _save_person(principal.workspace_id, row)
    add_audit_event(principal, "person_update", resource_type="person", resource_id=row["email"], metadata={**patch, "reason": reason})
    return person_view(principal.workspace_id, row)


def _require_not_last_admin(workspace_id: str, row: dict[str, Any]) -> None:
    """A company always keeps one admin who has joined."""
    if row.get("status") == "active" and sum(
        1 for r in list_people(workspace_id) if r.get("org_admin") and r.get("status") == "active"
    ) <= 1:
        raise EntitlementError("last_admin", 409)


def make_admin(principal: Principal, email: str, reason: str = "") -> dict[str, Any]:
    """Promote a person who has joined to admin: Clerk first (the real gate), then the roster."""
    ws = principal.workspace_id
    row = _require_person(principal, email)
    if row.get("org_admin"):
        raise EntitlementError("already_admin", 409)
    if not ws.startswith("org_"):
        raise EntitlementError("organization_required", 409)
    if row.get("status") != "active" or not row.get("user_id"):
        raise EntitlementError("person_not_joined", 409)
    if memberships(row["email"]) > 1:
        raise EntitlementError("in_other_company", 409)   # admin wins over any roster row elsewhere, which would cut them off there
    if not clerk_api.set_org_role(ws, row["user_id"], "org:admin"):
        raise EntitlementError("clerk_unavailable", 503)
    row.update(org_admin=True, roles={"builder": True, "runner": True})
    _save_person(ws, row)
    add_audit_event(principal, "person_make_admin", resource_type="person", resource_id=row["email"], metadata={"reason": reason})
    return person_view(ws, row)


def remove_admin(
    principal: Principal, email: str, run_groups: list[str], build_groups: list[str], reason: str = ""
) -> dict[str, Any]:
    """Turn an admin back into an employee with the groups given. Their sign-ins end now, not when the token expires."""
    ws = principal.workspace_id
    row = _require_person(principal, email)
    if not row.get("org_admin"):
        raise EntitlementError("not_admin", 409)
    if row.get("user_id") == principal.user_id or row["email"] == email_for(principal):
        raise EntitlementError("cannot_demote_self", 409)
    _require_not_last_admin(ws, row)
    run_groups = sorted(set(run_groups) | set(build_groups))
    if not run_groups:
        raise EntitlementError("role_required", 400)
    check_groups(ws, run_groups)
    joined = row.get("user_id") or ""
    if not joined and row.get("clerk_invitation_id"):
        clerk_api.revoke_org_invitation(ws, row["clerk_invitation_id"])   # it would still make them an admin
    user_id = joined or clerk_api.find_user_id(row["email"]) or ""   # an invited admin already has the Clerk role
    if user_id:
        if not clerk_api.set_org_role(ws, user_id, "org:member"):
            raise EntitlementError("clerk_unavailable", 503)
        clerk_api.revoke_sessions(user_id)
    row["org_admin"] = False
    _save_person(ws, row)
    set_person_groups(principal, row["email"], run_groups, build_groups)
    row = get_person(ws, row["email"]) or row
    if not joined:
        _send_invite(principal, row)   # a fresh link, as a member
        _save_person(ws, row)
    add_audit_event(principal, "person_remove_admin", resource_type="person", resource_id=row["email"],
                    metadata={"run_groups": run_groups, "build_groups": sorted(build_groups), "reason": reason})
    return person_view(ws, row)


def revoke(principal: Principal, email: str, reason: str = "") -> dict[str, Any]:
    """Set the status first (the real gate, checked on every request), then tell Clerk."""
    row = _require_person(principal, email)
    if row.get("user_id") == principal.user_id or row["email"] == email_for(principal):
        raise EntitlementError("cannot_revoke_self", 409)
    if row.get("org_admin"):
        _require_not_last_admin(principal.workspace_id, row)
        if not row.get("user_id") and row.get("clerk_invitation_id"):
            clerk_api.revoke_org_invitation(principal.workspace_id, row["clerk_invitation_id"])   # or they could still join as admin
    _kill_link(row)
    row.update(status="revoked", revoked_at=_now(), org_admin=False)
    _save_person(principal.workspace_id, row)
    user_id = row.get("user_id") or clerk_api.find_user_id(row["email"]) or ""
    if user_id:
        clerk_api.revoke_sessions(user_id)
        if principal.workspace_id.startswith("org_"):
            clerk_api.remove_org_member(principal.workspace_id, user_id)
    from app.services.agent_auth import revoke_for_email

    revoke_for_email(principal.workspace_id, row["email"])
    add_audit_event(principal, "person_revoke", resource_type="person", resource_id=row["email"], metadata={"reason": reason})
    return row


def reinvite(principal: Principal, email: str) -> dict[str, Any]:
    row = _require_person(principal, email)
    if row.get("status") == "revoked":
        row.update(status="invited", user_id="")
    row["invited_at"] = _now()
    sent = _send_invite(principal, row)
    _save_person(principal.workspace_id, row)
    return {**row, "invite_sent": sent}


def reassign(principal: Principal, email: str, to_email: str) -> dict[str, Any]:
    """Move one person's seat and group permissions to someone else."""
    old = _require_person(principal, email)
    to_email = normalize_email(to_email)
    if to_email == old["email"]:
        raise EntitlementError("invalid_email", 400)
    run, build = person_groups(principal.workspace_id, old["email"])
    revoke(principal, old["email"])
    return invite(principal, to_email, first_name=old.get("first_name", ""), last_name=old.get("last_name", ""),
                  run_groups=run, build_groups=build)


def forget(workspace_id: str, email: str) -> None:
    db_delete(_ns(_PEOPLE, workspace_id), normalize_email(email))
    _index(workspace_id, normalize_email(email), admin=False, live=False)


# ── one-time migration ──────────────────────────────────────────────────────


def ensure_migrated(workspace_id: str, principal: Principal | None = None) -> None:
    """Seed the roster once, so nobody who could work yesterday is locked out today."""
    if get_settings(workspace_id).get("migrated_at"):
        return
    from app.api.skillpack_storage import list_known_groups, list_known_skills

    slug = workspace_dir_slug(workspace_id)
    groups = [g["group_id"] for g in list_known_groups(slug) if g.get("group_id")]
    existing = bool(groups or list_known_skills(slug))

    members: list[dict[str, str]] | None = []
    if workspace_id.startswith("org_") and clerk_api.configured():
        members = clerk_api.org_members(workspace_id)
        if members is None:
            return  # could not read Clerk: try again on the next request rather than lock people out

    for m in members or []:
        if get_person(workspace_id, m["email"]) is None:
            row = _new_person(
                m["email"], name=m["name"], roles={"builder": True},
                user_id=m["user_id"], org_admin="admin" in m["role"],
            )
            row["status"] = "active"
            _save_person(workspace_id, row)
        for group_id in groups:
            grant(workspace_id, group_id, m["email"], _DEFAULT_BUILDER_PERMS)

    billing = billing_for_workspace(workspace_id)
    overrides = dict(billing.get("entitlement_overrides") or {})
    if existing and billing.get("plan") == "enterprise" and "compile_credits" not in overrides:
        from app.services.saas import upsert_billing

        # Contracts signed when Enterprise compiles were unlimited keep that.
        upsert_billing(workspace_id, {"entitlement_overrides": {**overrides, "compile_credits": "unlimited"}})

    save_settings(workspace_id, {"migrated_at": _now()})
