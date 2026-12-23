"""A search engine is only a way to reach a site, never part of a workflow.

New workflows start on the Google page (``docs/Simple-Workflow-Creation.md``). The person searches, clicks a result and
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


def drop_search_hop(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The recording's leading search-engine events are dropped when a result was clicked: the navigation that click
    caused stays, marked as the person's own, and compiles to the first step ("open this address").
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
        if after and not is_search_page(after):
            first = copy.deepcopy(ev)
            # The navigation's own facts stay (the typed address, MD-31): only where it came from and why are restated.
            first["action"] = {**first["action"], "action": "manual_navigate",
                               "value": json.dumps({**nav, "from_url": before, "to_url": after, "cause": "user", "cause_source": "search_hop"})}
            first["target"] = {}
            first.pop("post_condition", None)
            first["page"] = {**(first.get("page") or {}), "url": after}
            return [first, *events[i + 1:]]
    return events
