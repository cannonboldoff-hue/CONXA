"""Sign-ins the person did while recording become apps of the workflow's group (docs/Simple-Workflow-Creation.md §4.3, §4.4).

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


def slice_state(state: dict[str, Any], host: str) -> dict[str, Any]:
    """Only the cookies and local storage that belong to ``host``'s site."""
    from urllib.parse import urlsplit

    want = _site(host)
    return {
        "cookies": [c for c in state.get("cookies") or [] if _site(str(c.get("domain") or "")) == want],
        "origins": [o for o in state.get("origins") or [] if _site(urlsplit(str(o.get("origin") or "")).hostname or "") == want],
    }


def add_and_learn(group_id: str, drops: list[dict[str, Any]], sess: Any, run: Callable[[Any], Any]) -> list[dict[str, Any]]:
    """Add each new signed-in site to the group and learn its check while the browser is open. An app the group already
    lists but never connected (or whose sign-in expired) is returned too, so this sign-in connects it (``existing``).
    ``run`` runs a coroutine to its end (the backend's loop). One site failing never stops the others."""
    from urllib.parse import urlsplit

    from conxa_compile.new_sign_ins import new_sign_ins
    from conxa_core.storage.group_store import add_app, get_group

    group = get_group(group_id)
    if group is None:
        return []
    # Google is left out, as in new_sign_ins: a "Sign in with Google" step is not the person connecting that app.
    signed_in = {_site(urlsplit(s["login_url"]).hostname or "") for s in new_sign_ins(drops, [])}
    apps = [(a, True) for a in group.apps
            if (not a.captured_at or not a.storage_state_path or a.last_error)
            and _site(urlsplit(a.login_url or "").hostname or "") in signed_in]
    for site in new_sign_ins(drops, group.apps):
        made = add_app(group_id, site["name"], site["login_url"])
        if made is None:
            break
        apps.append((made.apps[-1], False))
    out: list[dict[str, Any]] = []
    for app, existing in apps:
        definition = app.auth_definition
        if definition is None and getattr(sess, "browser_open", False):
            try:
                definition, _why = run(sess.learn_auth(app.login_url, None, app.success_url))
            except Exception as exc:  # noqa: BLE001 -- no check learned: the person's own sign-in stands in below
                log.warning("sign-in check not learned for %s: %s", app.name, exc)
        out.append({"app_id": app.id, "name": app.name, "host": urlsplit(app.login_url).hostname or "", "definition": definition,
                    "existing": existing})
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
    from conxa_compile.builder_bucket import merge_into_bucket
    from conxa_compile.saved_session import read_state, write_state
    from conxa_core.storage.group_store import (
        group_auth_dir,
        set_group_app_auth,
        set_group_app_auth_definition,
        set_group_app_person_confirmed,
    )

    if not learned or not merged_path.is_file():
        return
    try:
        state = read_state(merged_path)
    except (OSError, ValueError):
        return
    for item in learned:
        part = slice_state(state, item["host"])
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
        if item["definition"] is not None:
            set_group_app_auth_definition(group_id, item["app_id"], item["definition"])
        else:  # nothing the check could tell apart: the person signed in themselves while recording, their word counts
            set_group_app_person_confirmed(group_id, item["app_id"])
