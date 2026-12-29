"""A search engine is only a way to reach a site, never part of a workflow.

New workflows start on the Google page (``docs/archive/design/Simple-Workflow-Creation.md``). The person searches, clicks a result and
carries on. Here the search (typing, the results page) is dropped and the click's landing address becomes the first
step: an address the person reached, so it still comes from something they did. Found by what the page is (Google's
search pages), never by the site the person was looking for."""

from __future__ import annotations

import copy
import json
import re
from typing import Any
from urllib.parse import urlsplit

# shortcut: Google only; add another engine's host here when people use one, in this one place.
_GOOGLE_HOST = re.compile(r"^(www\.)?google\.[a-z]{2,3}(\.[a-z]{2})?$")
_SEARCH_PATHS = frozenset({"", "/", "/search", "/webhp"})


def is_search_page(url: str) -> bool:
    """Google's home or results page (not accounts.google.com, mail, drive…)."""
    try:
        parts = urlsplit(str(url or ""))
    except ValueError:
        return False
    return parts.scheme in ("http", "https") and bool(_GOOGLE_HOST.match((parts.hostname or "").lower())) \
        and parts.path.rstrip("/") in {p.rstrip("/") for p in _SEARCH_PATHS}


def _nav(ev: dict[str, Any]) -> dict[str, Any]:
    if str((ev.get("action") or {}).get("action") or "") != "manual_navigate":
        return {}
    try:
        v = json.loads(str((ev.get("action") or {}).get("value") or ""))
    except (ValueError, TypeError):
        return {}
    return v if isinstance(v, dict) else {}


def _on_engine(ev: dict[str, Any]) -> bool:
    nav = _nav(ev)
    if nav:  # arriving on the engine, or leaving it
        return is_search_page(str(nav.get("from_url") or "")) or is_search_page(str(nav.get("to_url") or ""))
    return is_search_page(str((ev.get("page") or {}).get("url") or ""))


def _tab(ev: dict[str, Any]) -> dict[str, Any]:
    return ev.get("tab") or {}


def _landing_from_next(events: list[dict[str, Any]], at: int) -> tuple[str, bool]:
    """(where the result clicked at ``at`` led, whether it opened its own tab), read from the person's next action when
    the recorder saved no landing for the click (the page had gone before it could say). ("", False) when that action
    cannot show it: another tab, or a result in its own tab while the search tab is used again later."""
    if at + 1 >= len(events):
        return "", False
    click_tab, after = _tab(events[at]).get("id"), events[at + 1]
    if not click_tab or _nav(after):
        return "", False
    own_tab = _tab(after).get("id") != click_tab
    if own_tab and (_tab(after).get("opened_by") != "site" or _tab(after).get("opener_tab") != click_tab
                    or any(_tab(e).get("id") in (None, "", click_tab) for e in events[at + 1:])):
        return "", False
    # Inside a frame (a cookie notice) the event's page is the frame's own document; the tab has the site's address.
    in_frame = bool((after.get("frame") or {}).get("chain"))
    url = str((_tab(after) if in_frame else after.get("page") or {}).get("url") or "")
    return (url, own_tab) if url.startswith(("http://", "https://")) else ("", False)


def drop_search_hop(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The recording's leading search-engine events are dropped when a result was clicked: the navigation that click
    caused stays, marked as the person's own, and compiles to the first step ("open this address").
    A click with no saved landing takes it from the person's next action (``_landing_from_next``).
    No clicked result, or the recording does not start on the engine: nothing changes."""
    end = 0
    while end < len(events) and _on_engine(events[end]):
        end += 1
    for i in range(end):
        ev = events[i]
        nav = _nav(ev)
        delta = (ev.get("post_condition") or {}).get("url_delta") or {}
        is_click = str((ev.get("action") or {}).get("action") or "") == "click"
        # A result opened in this tab: either the navigation event, or (as recorded today) the click that carries it.
        if nav:
            before, after = str(nav.get("from_url") or ""), str(nav.get("to_url") or "")
        elif is_click:
            before, after = str(delta.get("before") or ""), str(delta.get("after") or "")
        else:
            continue
        rest, own_tab = events[i + 1:], False
        if is_click and not after and i == end - 1:
            before = str((ev.get("page") or {}).get("url") or "")
            after, own_tab = _landing_from_next(events, i)
        if after and not is_search_page(after):
            first = copy.deepcopy(ev)
            # The navigation's own facts stay (the typed address, MD-31): only where it came from and why are restated.
            first["action"] = {**first["action"], "action": "manual_navigate",
                               "value": json.dumps({**nav, "from_url": before, "to_url": after, "cause": "user", "cause_source": "search_hop"})}
            first["target"] = {}
            first.pop("post_condition", None)
            first["page"] = {**(first.get("page") or {}), "url": after}
            if own_tab:
                # The click that opened this tab is gone, so the run opens the tab itself, as for one the person opened.
                tab_id = _tab(rest[0])["id"]
                rest = [{**e, "tab": {**_tab(e), "opened_by": "user", "opener_tab": None}} if _tab(e).get("id") == tab_id else e
                        for e in rest]
                first["tab"] = {**rest[0]["tab"], "url": after}
            return [first, *rest]
    return events
