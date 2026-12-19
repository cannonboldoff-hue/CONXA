"""Leaving out what was recorded before the task itself starts: finding the site, signing up, signing in.

The model that understood the recording names the row where the task starts (``task_starts_at``), code checks that
nothing the task needs would be lost (``refusal``) and it is then left out without asking: every run starts signed in
(owner, 2026-12-19). The person is told how many clicks went. The recorder's own sign-in drop only knows a sign-in page by its address,
so a sign-in on an address like ``/signup/crm?step=…`` was kept as steps (HubSpot, 2026-12-19)."""

from __future__ import annotations

import copy
import json
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from conxa_compile.recorder.frame_utils import looks_like_login_page
from conxa_compile.search_hop import is_search_page
from conxa_core.site import site_of

# Actions that put data into a page. Left out only on a search page or a sign-in page.
_ENTRY_ACTIONS = frozenset({"type", "fill", "select", "select_option", "set_checkbox", "set_radio", "date_pick",
                            "upload", "upload_intent"})
def _action(e: dict[str, Any]) -> str:
    return str((e.get("action") or {}).get("action") or "")


def _seq(e: dict[str, Any]) -> Any:
    return (e.get("extras") or {}).get("sequence")


def _address(e: dict[str, Any]) -> str:
    """The address of the tab the event happened on (inside a frame the page is the frame's own)."""
    if (e.get("frame") or {}).get("chain"):
        return str((e.get("tab") or {}).get("url") or "")
    return str((e.get("page") or {}).get("url") or "")


def _page_key(e: dict[str, Any]) -> tuple[str, str]:
    parts = urlsplit(_address(e))
    return parts.netloc, parts.path


def _came_from(before: list[dict[str, Any]], url: str) -> str | None:
    """The address the recording last saw lead to ``url``: a navigation's ``from_url``, or the page a step left for it
    (its ``url_delta``). None when the recording does not say how the page was reached."""
    for e in reversed(before):
        if _action(e) == "manual_navigate":
            try:
                nav = json.loads(str((e.get("action") or {}).get("value") or ""))
            except ValueError:
                nav = None
            if isinstance(nav, dict) and nav.get("to_url") == url:
                return str(nav.get("from_url") or "")
        delta = (e.get("post_condition") or {}).get("url_delta") or {}
        if isinstance(delta, dict) and delta.get("after") == url:
            return str(delta.get("before") or "")
    return None


def _handed_over(before: list[dict[str, Any]], url: str) -> bool:
    """Whether ``url`` carries something another site handed over as the person signed in (a sign-in provider's code,
    an emailed link's pass): it has a query and was reached from another site or from nowhere. Such an address may
    only work once. Decided by where the page came from, never by the names in its query."""
    if not urlsplit(url).query:
        return False
    came = _came_from(before, url)
    return came is not None and site_of(urlsplit(came).hostname or "") != site_of(urlsplit(url).hostname or "")


def _start_index(events: list[dict[str, Any]], start_seq: Any) -> int | None:
    return next((i for i, e in enumerate(events) if _seq(e) == start_seq), None)


def refusal(events: list[dict[str, Any]], start_seq: Any) -> str:
    """Why the task cannot start at ``start_seq``; '' when everything before it can safely be left out."""
    at = _start_index(events, start_seq)
    if not at:
        return "no earlier action to leave out"
    start = events[at]
    if (start.get("tab") or {}).get("opener_tab"):
        return "the task would start in a popup"
    url = _address(start)
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https"):
        return "the start has no web address"
    if looks_like_login_page(url):
        return "the start is a sign-in page"
    before = events[:at]
    if _handed_over(before, url):
        return "the start address came from another site and may only work once"
    password_pages = {_page_key(e) for e in before
                      if str((e.get("semantic") or {}).get("input_type") or "").lower() == "password"}
    for e in before:
        if _action(e) not in _ENTRY_ACTIONS:
            continue
        address = _address(e)
        if not (is_search_page(address) or looks_like_login_page(address) or _page_key(e) in password_pages):
            return "something was entered before it"
    if not any(_action(e) == "click" and not is_search_page(_address(e)) for e in before):
        return "only the search came before it"   # search_hop already leaves that out
    return ""


def drop_before_task(events: list[dict[str, Any]], start_seq: Any) -> list[dict[str, Any]]:
    """``events`` from the task's start on, opened by going straight to the address the person was on there."""
    if refusal(events, start_seq):
        return events
    at = _start_index(events, start_seq)
    start, before = events[at], events[at - 1]
    url = _address(start)
    opening = copy.deepcopy(before)   # keeps its place in time and its recorder number
    opening["action"] = {**opening["action"], "action": "manual_navigate",
                         "value": json.dumps({"from_url": _address(before), "to_url": url, "cause": "user",
                                              "cause_source": "before_task"})}
    opening["target"] = {}
    for key in ("post_condition", "frame"):
        opening.pop(key, None)
    opening["page"] = {**(start.get("page") or {}), "url": url}
    opening["tab"] = {**(start.get("tab") or {}), "url": url}
    return [opening, *events[at:]]


def start_of(events: list[dict[str, Any]], merged: list[dict[str, Any]], row_ref: str) -> tuple[Any, int] | None:
    """(the recorded action the task starts at, how many clicks come before it) for the model's row; None when there
    is no such row or code refuses the cut."""
    row = next((r for r in merged if r.get("row_ref") == row_ref and r.get("event_id") is not None), None)
    if row is None or refusal(events, row["event_id"]):
        return None
    before = events[:_start_index(events, row["event_id"])]
    return row["event_id"], sum(1 for e in before if _action(e) == "click" and not is_search_page(_address(e)))


def remember_start(session_dir: Path, event_id: Any) -> None:
    """Keep where the task starts beside the recording, for this build and any rebuild; None forgets it."""
    from conxa_compile.conversation import decisions  # noqa: PLC0415

    kept = [d for d in decisions.load(session_dir) if d.get("kind") != "task_start"]
    if event_id is not None:
        kept.append({"qid": "task_start", "kind": "task_start", "choice": "cut", "event_ids": [event_id]})
    (Path(session_dir) / decisions.FILE).write_text(json.dumps(kept), encoding="utf-8")


def chosen_start(session_dir: Path) -> Any:
    """The recorded action the task starts at; None when the recording starts on it."""
    from conxa_compile.conversation import decisions  # noqa: PLC0415

    for d in decisions.load(session_dir):
        if d.get("kind") == "task_start" and d.get("choice") == "cut" and d.get("event_ids"):
            return d["event_ids"][0]
    return None
