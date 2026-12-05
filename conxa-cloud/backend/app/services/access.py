"""Who may do what: the people roster, per-group permissions and seat counts.

One row per person per workspace, keyed by email (an invitation exists before a
Clerk user id does). Group permissions are one row per group. Nothing here is
kept in the shared ``saas/metadata`` document.

Rules:
* The admin is an org admin/owner **signed in through the dashboard**. A Build
  Studio or Execute token is never admin, whatever the org role says.
* "Use Build Studio" is the person's ``builder`` role (a seat). Group
  permissions say which groups.
* ``create``, ``edit`` and ``submit`` imply ``view``.
* Local development (no sign-in) may do everything.
"""

from __future__ import annotations

import logging
import time
from typing import Any

from conxa_core.config import settings
from conxa_core.db import db_delete, db_get, db_list, db_set
from conxa_core.workspace import workspace_dir_slug

from app.services import clerk_api
from app.services.entitlements import (
    EntitlementError,
    _limits_from_billing,
    _locked_store,
    list_execute_grants,
    revoke_execute_grant,
)
from app.services.saas import Principal, add_audit_event, billing_for_workspace

logger = logging.getLogger(__name__)

PERMS = ("view", "create", "edit", "submit", "run")
ROLES = ("builder", "execute", "agent")
_NEEDS_BUILDER = ("create", "edit", "submit")
# Studio's per-machine "Default" group has a different local id on every computer; the cloud keys
# them all as this one, which every Builder may use.
DEFAULT_GROUP_ID = "_default"
_DEFAULT_BUILDER_PERMS = ("view", "create", "edit", "submit")

_PEOPLE = "org_people"
_BY_USER = "org_person_by_user"
_ACCESS = "group_access"
_SETTINGS = "org_settings"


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
    return row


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


# ── seats ───────────────────────────────────────────────────────────────────


def limits_for(workspace_id: str) -> dict[str, Any]:
    return _limits_from_billing(billing_for_workspace(workspace_id))


def _live(row: dict[str, Any]) -> bool:
    return row.get("status") != "revoked"


def builder_count(workspace_id: str, *, excluding: str = "") -> int:
    return sum(
        1 for r in list_people(workspace_id)
        if _live(r) and r["roles"].get("builder") and r["email"] != excluding
    )


def execute_license_count(workspace_id: str, *, excluding: str = "") -> int:
    """Execute licences in use. Builders use Execute free, so they are never counted."""
    people = {r["email"]: r for r in list_people(workspace_id)}
    used = {e for e, r in people.items() if _live(r) and r["roles"].get("execute") and not r["roles"].get("builder")}
    # Grants made before the roster existed.
    for grant in list_execute_grants(workspace_id):
        email = normalize_email(grant.get("email", ""))
        if grant.get("status") in ("pending", "claimed") and email not in people:
            used.add(email)
    used.discard(excluding)
    return len(used)


def _check_seats(workspace_id: str, email: str, roles: dict[str, bool]) -> None:
    limits = limits_for(workspace_id)
    if roles.get("builder"):
        limit = limits.get("seats")
        if (settings.entitlements_enforce_seats and limit is not None
                and builder_count(workspace_id, excluding=email) >= int(limit)):
            raise EntitlementError("seat_limit_exceeded", 402)
    elif roles.get("execute"):
        limit = limits.get("execute_seats")
        if (settings.entitlements_enforce_execute_seats and limit is not None
                and execute_license_count(workspace_id, excluding=email) >= int(limit)):
            raise EntitlementError("execute_seat_limit_exceeded", 402)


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

        known = {g["group_id"] for g in list_known_groups(workspace_id) if group_status(g) != "deleted"}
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
    """A Builder seat, or the dashboard admin. Returns the roster row (None for the admin)."""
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
    """The workspace's own admin gets a Builder seat the first time they open Studio."""
    email = email_for(principal)
    if not email:
        return row
    row = row or _new_person(email, name=principal.name or "", user_id=principal.user_id, org_admin=True)
    roles = {**row["roles"], "builder": True}
    _check_seats(principal.workspace_id, email, roles)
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


def may_use_execute(principal: Principal, workspace_id: str, kind: str = "member") -> bool:
    """False for a person the admin revoked there, or a member who holds neither a Builder
    seat nor an Execute licence once that workspace has started assigning them."""
    if is_local(principal) or workspace_id.startswith("personal_"):
        return True
    ensure_migrated(workspace_id)
    email = email_for(principal)
    row = get_person(workspace_id, email) if email else None
    if row is not None:
        return _live(row) and bool(row["roles"].get("execute") or row["roles"].get("builder"))
    if kind == "grant":
        return True
    if workspace_id == principal.workspace_id and is_org_admin(principal):
        return True
    return not list_people(workspace_id)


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
    return {
        "workspace_id": principal.workspace_id,
        "workspace_name": principal.workspace_name,
        "user_id": principal.user_id,
        "email": row["email"] if row else principal.email,
        "status": status,
        "roles": roles,
        "is_admin": admin,
        "all_groups": admin,
        "groups": groups,
    }


# ── admin actions ───────────────────────────────────────────────────────────


def _sync_execute_grant(principal: Principal, row: dict[str, Any]) -> None:
    """The grant rows are the cross-workspace "who invited this email to Execute" index."""
    wants = _live(row) and row["roles"].get("execute") and not row["roles"].get("builder")
    active = [
        g for g in list_execute_grants(principal.workspace_id)
        if normalize_email(g.get("email", "")) == row["email"] and g.get("status") in ("pending", "claimed")
    ]
    if wants and not active:
        from app.services.entitlements import create_execute_grant

        create_execute_grant(principal, row["email"], check_limit=False)
    elif not wants:
        for grant_row in active:
            revoke_execute_grant(principal, grant_row["grant_id"])


def _send_invite(principal: Principal, row: dict[str, Any]) -> bool:
    redirect = f"{settings.app_url.rstrip('/')}/welcome"
    if row["roles"].get("builder") and principal.workspace_id.startswith("org_"):
        if row.get("user_id") and row.get("status") == "active":
            return False  # already a member
        invitation = clerk_api.invite_org_member(principal.workspace_id, row["email"], principal.user_id, redirect)
    else:
        if clerk_api.find_user_id(row["email"]):
            return False  # has a login already
        invitation = clerk_api.invite_instance_user(row["email"], redirect)
    if invitation:
        row["clerk_invitation_id"] = invitation
    return bool(invitation)


def invite(
    principal: Principal, email: str, *, name: str = "", roles: dict[str, bool] | None = None,
    groups: dict[str, list[str]] | None = None,
) -> dict[str, Any]:
    """Add a person (or add roles to one). Idempotent per email."""
    ensure_migrated(principal.workspace_id, principal)
    email = normalize_email(email)
    if "@" not in email:
        raise EntitlementError("invalid_email", 400)
    if not is_local(principal) and principal.workspace_id.startswith("personal_"):
        raise EntitlementError("organization_required", 409)
    wanted = {r: bool((roles or {}).get(r)) for r in ROLES}
    if not any(wanted.values()):
        raise EntitlementError("role_required", 400)
    with _locked_store(f"access-people:{principal.workspace_id}") as _store:
        existing = get_person(principal.workspace_id, email)
        merged = {r: wanted[r] or bool(existing and existing["roles"].get(r)) for r in ROLES}
        _check_seats(principal.workspace_id, email, merged)
        row = existing or _new_person(email, name=name, invited_by=principal.user_id)
        was_builder = bool(row["roles"].get("builder"))
        row["roles"] = merged
        if name:
            row["name"] = name
        if row.get("status") == "revoked":
            row.update(status="invited", invited_at=_now())
        _save_person(principal.workspace_id, row)
    needs_email = existing is None or row["status"] == "invited" or (merged["builder"] and not was_builder)
    sent = _send_invite(principal, row) if needs_email else False
    _save_person(principal.workspace_id, row)
    _sync_execute_grant(principal, row)
    for group_id, perms in (groups or {}).items():
        grant(principal.workspace_id, group_id, email, perms)
    add_audit_event(principal, "person_invite", resource_type="person", resource_id=email, metadata={"roles": merged})
    return {**row, "invite_sent": sent}


def _require_person(principal: Principal, email: str) -> dict[str, Any]:
    ensure_migrated(principal.workspace_id, principal)
    row = get_person(principal.workspace_id, email)
    if row is None:
        raise EntitlementError("person_not_found", 404)
    return row


def update_person(principal: Principal, email: str, patch: dict[str, Any]) -> dict[str, Any]:
    row = _require_person(principal, email)
    if "roles" in patch and patch["roles"] is not None:
        roles = {r: bool(patch["roles"].get(r, row["roles"].get(r))) for r in ROLES}
        if _live(row):
            _check_seats(principal.workspace_id, row["email"], roles)
        newly_builder = roles["builder"] and not row["roles"].get("builder")
        row["roles"] = roles
        if newly_builder:
            _send_invite(principal, row)
    for key in ("name", "ai_monthly_limit", "channel_limits"):
        if key in patch:
            row[key] = patch[key]
    _save_person(principal.workspace_id, row)
    _sync_execute_grant(principal, row)
    add_audit_event(principal, "person_update", resource_type="person", resource_id=row["email"], metadata=patch)
    return row


def revoke(principal: Principal, email: str) -> dict[str, Any]:
    """Set the status first (the real gate, checked on every request), then tell Clerk."""
    row = _require_person(principal, email)
    if row.get("user_id") == principal.user_id or row["email"] == email_for(principal):
        raise EntitlementError("cannot_revoke_self", 409)
    if row.get("org_admin"):
        raise EntitlementError("cannot_revoke_admin", 409)
    row.update(status="revoked", revoked_at=_now())
    _save_person(principal.workspace_id, row)
    _sync_execute_grant(principal, row)
    user_id = row.get("user_id") or clerk_api.find_user_id(row["email"]) or ""
    if user_id:
        clerk_api.revoke_sessions(user_id)
        if principal.workspace_id.startswith("org_"):
            clerk_api.remove_org_member(principal.workspace_id, user_id)
    from app.services.agent_auth import revoke_for_email

    revoke_for_email(principal.workspace_id, row["email"])
    add_audit_event(principal, "person_revoke", resource_type="person", resource_id=row["email"])
    return row


def reinvite(principal: Principal, email: str) -> dict[str, Any]:
    row = _require_person(principal, email)
    if row.get("status") == "revoked":
        _check_seats(principal.workspace_id, row["email"], row["roles"])
        row.update(status="invited", user_id="")
    row["invited_at"] = _now()
    sent = _send_invite(principal, row)
    _save_person(principal.workspace_id, row)
    _sync_execute_grant(principal, row)
    return {**row, "invite_sent": sent}


def reassign(principal: Principal, email: str, to_email: str) -> dict[str, Any]:
    """Move one person's seat and group permissions to someone else."""
    old = _require_person(principal, email)
    to_email = normalize_email(to_email)
    if to_email == old["email"]:
        raise EntitlementError("invalid_email", 400)
    held = {g: m[old["email"]] for g, m in _all_group_access(principal.workspace_id).items() if old["email"] in m}
    roles = dict(old["roles"])
    revoke(principal, old["email"])
    return invite(principal, to_email, roles=roles, groups=held)


def forget(workspace_id: str, email: str) -> None:
    db_delete(_ns(_PEOPLE, workspace_id), normalize_email(email))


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

    for g in list_execute_grants(workspace_id):
        email = normalize_email(g.get("email", ""))
        if g.get("status") not in ("pending", "claimed") or not email:
            continue
        row = get_person(workspace_id, email) or _new_person(email, roles={"execute": True})
        row["roles"]["execute"] = True
        if g.get("status") == "claimed":
            row.update(status="active", user_id=g.get("claimed_user_id") or "")
        _save_person(workspace_id, row)
        for group_id in [*groups, DEFAULT_GROUP_ID]:
            grant(workspace_id, group_id, email, ["run"])

    billing = billing_for_workspace(workspace_id)
    overrides = dict(billing.get("entitlement_overrides") or {})
    if existing and billing.get("plan") == "enterprise" and "compile_credits" not in overrides:
        from app.services.saas import upsert_billing

        # Contracts signed when Enterprise compiles were unlimited keep that.
        upsert_billing(workspace_id, {"entitlement_overrides": {**overrides, "compile_credits": "unlimited"}})

    save_settings(workspace_id, {
        "migrated_at": _now(),
        # Only a brand-new organization starts with per-person sign-in on: installers already
        # in the field cannot sign in, and local development has nobody to sign in as.
        "require_agent_sign_in": not existing and workspace_id.startswith("org_"),
    })
