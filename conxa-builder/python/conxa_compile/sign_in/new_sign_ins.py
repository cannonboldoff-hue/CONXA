"""After a recording stops, before any AI call: did the person sign in to an app the group does not list?

Only names and addresses (no query, no fragment) are read, never a cookie, a password or page text."""

from __future__ import annotations

from typing import Any
from urllib.parse import urlsplit

_GOOGLE = ("google.com", "gstatic.com")


def _host(url: str) -> str:
    try:
        return (urlsplit(url).hostname or "").lower()
    except ValueError:
        return ""


def _same_site(a: str, b: str) -> bool:
    """Same registrable domain (Public Suffix List): a GST sign-in never covers the Income Tax portal."""
    from conxa_core.site import site_of

    return bool(a) and bool(b) and site_of(a) == site_of(b)


def new_sign_ins(drops: list[dict[str, Any]], group_apps: list[Any]) -> list[dict[str, str]]:
    """One row per site the person signed in to during the recording that is not an app of the group.
    The name is the site's host without ``www.``; the person can rename it on the group page.
    A sign-in that led to another website (``landed``, before_task.signed_in_sites) is one app covering both. Its address
    is the page it led to: that is where the workflows are, and a signed-out visitor is sent to the sign-in from there."""
    known = [_host(str(getattr(a, "login_url", "") or "")) for a in group_apps]
    out: list[dict[str, str]] = []
    for d in drops:
        url = str(d.get("url") or "")
        host = _host(url)
        landed = _host(str(d.get("landed") or ""))
        if not host or any(host.endswith(g) for g in _GOOGLE):
            continue
        covered = any(_same_site(h, k) for h in (host, landed) for k in known)
        known += [host, landed]  # one site is one app, however many of its hosts the sign-in passed through
        if covered:
            continue
        elsewhere = landed and not _same_site(host, landed)
        out.append({"name": host.removeprefix("www."), "login_url": str(d["landed"]) if elsewhere else url})
    return out
