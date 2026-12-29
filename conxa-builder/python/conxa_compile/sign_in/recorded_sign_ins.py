"""Sign-ins the person did while recording become apps of the workflow's group (docs/archive/design/Simple-Workflow-Creation.md §4.3, §4.4).

Before the recording is stopped, each site signed in to that the group does not list is added as an app and its
sign-in check is learned while the browser is still open (``learn_auth``, the same learning the group page uses).
After it is stopped, that site's own cookies are sliced out of the recording's session and kept on this computer
(the builder bucket), so the author can test straight away. Nothing here is a password; the saved sign-in never syncs."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Any, Callable

log = logging.getLogger(__name__)


def _site(host: str) -> str:
    """The registrable domain (Public Suffix List): two portals under gov.in are two sites. A cookie domain's leading dot
    is dropped first."""
    from conxa_core.site import site_of

    return site_of(str(host or "").lstrip("."))


def slice_state(state: dict[str, Any], *hosts: str) -> dict[str, Any]:
    """Only the cookies and local storage that belong to the sites of ``hosts``."""
    from urllib.parse import urlsplit

    want = {_site(h) for h in hosts}
    return {
        "cookies": [c for c in state.get("cookies") or [] if _site(str(c.get("domain") or "")) in want],
        "origins": [o for o in state.get("origins") or [] if _site(urlsplit(str(o.get("origin") or "")).hostname or "") in want],
    }


def add_and_learn(group_id: str, drops: list[dict[str, Any]], sess: Any, run: Callable[[Any], Any],
                  signed_in_page: Callable[[Any], str] = lambda app: "") -> list[dict[str, Any]]:
    """Add each new signed-in site to the group and learn its check while the browser is open. An app the group already
    lists but never connected (or whose sign-in expired) is returned too, so this sign-in connects it (``existing``).
    ``run`` runs a coroutine to its end (the backend's loop). One site failing never stops the others."""
    from urllib.parse import urlsplit

    from conxa_compile.sign_in.new_sign_ins import new_sign_ins
    from conxa_core.storage.group_store import add_app, get_group, update_app

    group = get_group(group_id)
    if group is None:
        return []
    # Google is left out, as in new_sign_ins: a "Sign in with Google" step is not the person connecting that app.
    signed_in = {_site(urlsplit(s["login_url"]).hostname or "") for s in new_sign_ins(drops, [])}
    # A sign-in on one website that opened another (login.salesforce.com, then force.com) needs the cookies of both.
    both: dict[str, list[str]] = {}
    for d in drops:
        hosts = [urlsplit(str(d.get(k) or "")).hostname or "" for k in ("url", "landed")]
        if all(hosts) and _site(hosts[0]) != _site(hosts[1]) and new_sign_ins([d], []):
            for h in hosts:
                both.setdefault(_site(h), hosts)
    signed_in |= set(both)
    apps = [(a, True) for a in group.apps
            if (not a.captured_at or not a.storage_state_path or a.last_error)
            and _site(urlsplit(a.login_url or "").hostname or "") in signed_in]
    for site in new_sign_ins(drops, group.apps):
        made = add_app(group_id, site["name"], site["login_url"])
        if made is None:
            break
        apps.append((made.apps[-1], False))
    # A connected app with no check yet learns one when this recording signed in to it, or visited it and no earlier
    # try has failed. Google's app is shared by every group and learned on its own page, so it is left alone.
    visited = {_site(urlsplit(str(getattr(sess, "current_url", "") or "")).hostname or "")}
    visited |= set(getattr(sess, "signed_in_pages", None) or {})
    listed = {a.id for a, _ in apps}
    working = {a.id for a in group.apps if a.id not in listed and a.id != "google" and a.auth_definition is None
               and (site := _site(urlsplit(a.login_url or "").hostname or ""))
               and (site in signed_in or (site in visited and not a.learn_note))}
    apps += [(a, True) for a in group.apps if a.id in working]
    out: list[dict[str, Any]] = []
    pages = getattr(sess, "signed_in_pages", None)
    for app, existing in apps:
        definition = app.auth_definition
        page = reason = ""
        if definition is None and getattr(sess, "browser_open", False):
            try:
                # The sign-in page alone often cannot tell signed in from out, so a signed-in page is tried too.
                page = app.success_url or signed_in_page(app)
                definition, why = run(sess.learn_auth(app.login_url, None, page))
                if definition is None:
                    reason = str(why or "")[:500]
                    log.warning("sign-in check not learned for %s: %s", app.name, why)
            except Exception as exc:  # noqa: BLE001 -- no check learned: the person's own sign-in stands in below
                log.warning("sign-in check not learned for %s: %s", app.name, exc)
        if definition is None and app.id in working:
            if reason:
                update_app(group_id, app.id, learn_note=reason)
            continue  # its sign-in already works: nothing else changes
        site = _site(urlsplit(app.login_url or "").hostname or "")
        # An expired app's old cookies are still in the recording's session: only getting past its sign-in page counts
        # as signing in again, never just seeing that page (a fake session has no such record and is taken as it is).
        got_in = site in signed_in and (existing is False or pages is None or site in pages)
        hosts = both.get(site) or [urlsplit(app.login_url).hostname or ""]
        out.append({"app_id": app.id, "name": app.name, "host": hosts[0], "hosts": hosts, "definition": definition,
                    "existing": existing, "success_url": page if definition is not None else "",
                    "signed_in": got_in, "why": reason})
    return out


def by_site(learned: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """``learned`` grouped by site, so one product on two hosts (app. and app-na2.) is named and asked about once.
    Two portals under gov.in stay two questions, and "No" removes only one."""
    out: dict[str, list[dict[str, Any]]] = {}
    for item in learned:
        out.setdefault(_site(item["host"]), []).append(item)
    return out


def save_sign_ins(group_id: str, learned: list[dict[str, Any]], merged_path: Path) -> None:
    """Keep each added app's cookies from the recording's saved session. An app with none stays "not signed in"."""
    from conxa_compile.sign_in.builder_bucket import merge_into_bucket
    from conxa_compile.sign_in.saved_session import read_state, write_state
    from conxa_core.storage.group_store import (
        group_auth_dir,
        set_group_app_auth,
        set_group_app_auth_definition,
        set_group_app_person_confirmed,
        update_app,
    )

    if not learned or not merged_path.is_file():
        return
    try:
        state = read_state(merged_path)
    except (OSError, ValueError):
        return
    for item in learned:
        # A learned check stands on its own: it was proven against the live browser, cookies here or not.
        if item["definition"] is not None:
            set_group_app_auth_definition(group_id, item["app_id"], item["definition"])
            if item.get("success_url"):
                update_app(group_id, item["app_id"], success_url=item["success_url"])
        if not item.get("signed_in", True):
            continue  # not signed in this time: its saved sign-in is left alone
        part = slice_state(state, *(item.get("hosts") or [item["host"]]))
        if not part["cookies"]:
            continue
        pending = group_auth_dir(group_id) / f"{item['app_id']}.pending.json"
        try:
            write_state(pending, part)
            bucket = merge_into_bucket(pending)
        except (OSError, ValueError) as exc:  # a bucket from another computer is never overwritten
            log.warning("sign-in for %s not saved: %s", item["app_id"], exc)
            pending.unlink(missing_ok=True)
            continue
        set_group_app_auth(group_id, item["app_id"], str(bucket))
        if item["definition"] is None:  # nothing the check could tell apart: they signed in themselves, their word counts
            set_group_app_person_confirmed(group_id, item["app_id"])
            if item.get("why"):
                update_app(group_id, item["app_id"], learn_note=item["why"])
