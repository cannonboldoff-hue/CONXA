"""Leaving out what was recorded before the task itself starts: finding the site, signing up, signing in.

The model that understood the recording names the row where the task starts (``task_starts_at``), code checks that
nothing the task needs would be lost (``refusal``) and it is then left out without asking: every run starts signed in
(owner, 2026-12-19). The person is told how many clicks went. The recorder's own sign-in drop only knows a sign-in page by its address,
so a sign-in on an address like ``/signup/crm?step=…`` was kept as steps (HubSpot, 2026-12-19). A sign-in spread over
an email page, a password page and a code page is recognised from its password box (``_typed_to_sign_in``), and the
same rule tells which site was signed in to (``signed_in_sites``; Salesforce, 2026-12-28)."""

from __future__ import annotations

import copy
import json
import re
from itertools import groupby
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

from conxa_compile.recorder.frame_utils import looks_like_login_page
from conxa_compile.search_hop import is_search_page
from conxa_core.login_paths import SIGN_IN_STEP
from conxa_core.site import site_of

# Actions that put data into a page. Left out only on a search page or a sign-in page.
_ENTRY_ACTIONS = frozenset({"type", "fill", "select", "select_option", "set_checkbox", "set_radio", "date_pick",
                            "upload", "upload_intent"})
_NONE_EARLIER = "no earlier action to leave out"
_ONLY_SEARCH = "only the search came before it"
NOTHING_TO_LEAVE_OUT = frozenset({_NONE_EARLIER, _ONLY_SEARCH})   # refusals the person need not hear about
_TICKS = frozenset({"set_checkbox", "set_radio"})   # "Remember me" beside the box
_ACCOUNT_BOX = re.compile(r"user|e-?mail|log-?in|identifier", re.IGNORECASE)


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


def _is_password(e: dict[str, Any]) -> bool:
    return str((e.get("semantic") or {}).get("input_type") or "").lower() == "password"


def _boxes(run: list[dict[str, Any]]) -> set[str]:
    """The boxes filled in; one without a name or an id is told apart by its place on the page."""
    out = set()
    for e in run:
        if _action(e) not in _TICKS:
            target = e.get("target") or {}
            out.add(str(target.get("name") or target.get("id") or (e.get("selectors") or {}).get("css") or ""))
    return out


def _asks_who(run: list[dict[str, Any]]) -> bool:
    """A page with one box, for the email or user name: the page before the password."""
    if len(_boxes(run)) != 1:
        return False
    box = next(e for e in run if _action(e) not in _TICKS)
    target = box.get("target") or {}
    words = " ".join(str(target.get(k) or "") for k in ("name", "id", "label_text", "aria_label", "placeholder"))
    return str((box.get("semantic") or {}).get("input_type") or "").lower() == "email" or bool(_ACCOUNT_BOX.search(words))


def _asks_code(run: list[dict[str, Any]]) -> bool:
    """A page with one box, for a one-time code: the page after the password."""
    if len(_boxes(run)) != 1:
        return False
    words = set(re.split(r"[^a-z0-9]+", urlsplit(_address(run[0])).path.lower()))
    return bool(words & set(SIGN_IN_STEP)) or any((e.get("extras") or {}).get("private_box") for e in run)


def _typed_to_sign_in(events: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """What was entered to sign in, one list per sign-in, decided by the password box: everything on its page, the page
    just before it that asks only for the account (same tab and site), and the page just after it that asks only for a
    code, with nothing done on any other page in between. Anything else stays the person's own work, so a cut before it is refused."""
    entries = [e for e in events if _action(e) in _ENTRY_ACTIONS]
    password_pages = {_page_key(e) for e in entries if _is_password(e)}
    runs = [list(run) for _, run in groupby(entries, key=lambda e: ((e.get("tab") or {}).get("id"), *_page_key(e)))]

    def tab(run: list[dict[str, Any]]) -> Any:
        return (run[0].get("tab") or {}).get("id")

    def straight_on(run: list[dict[str, Any]], after: list[dict[str, Any]]) -> bool:
        first, last = (next(i for i, e in enumerate(events) if e is x) for x in (run[-1], after[0]))
        pages = {_page_key(run[0]), _page_key(after[0])}
        return all(_action(e) == "manual_navigate" or _page_key(e) in pages for e in events[first + 1:last])

    def site(run: list[dict[str, Any]]) -> str:
        return site_of(urlsplit(_address(run[0])).hostname or "")

    out = []
    for i, run in enumerate(runs):
        if _page_key(run[0]) not in password_pages:
            continue
        before = runs[i - 1] if i else None
        after = runs[i + 1] if i + 1 < len(runs) else None
        asked_first = before if before and tab(before) == tab(run) and site(before) == site(run) and _asks_who(before) else []
        out.append([*asked_first, *run, *(after if after and tab(after) == tab(run) and _asks_code(after) and straight_on(run, after) else [])])
    return out


def _bare(url: str) -> str:
    parts = urlsplit(url)
    return f"{parts.scheme}://{parts.netloc}{parts.path.split(';', 1)[0]}"


def signed_in_sites(events: list[dict[str, Any]]) -> list[dict[str, str]]:
    """Each sign-in that got somewhere: the page it started on (``url``) and the page the person was on when they next did
    something of their own (``landed``), which may be another website. Only that tab counts, the tab that opened it (a
    sign-in popup) and tabs it opened: another tab says nothing about this sign-in. Addresses only, without their queries."""
    out: list[dict[str, str]] = []
    typed = _typed_to_sign_in(events)
    pages = {_page_key(e) for run in typed for e in run}
    for run in typed:
        own = run[-1].get("tab") or {}
        for e in events[next(i for i, x in enumerate(events) if x is run[-1]) + 1:]:
            tab = e.get("tab") or {}
            if tab.get("id") not in (own.get("id"), own.get("opener_tab")) and tab.get("opener_tab") != own.get("id"):
                continue
            url, moved_on = _address(e), False
            if _action(e) == "manual_navigate":
                try:
                    nav = json.loads(str((e.get("action") or {}).get("value") or ""))
                except ValueError:
                    continue
                if not isinstance(nav, dict) or nav.get("cause") != "user":
                    continue   # the site moving on by itself
                url = str(nav.get("from_url") or "")   # they typed an address: this is where signing in had left them
                moved_on = site_of(urlsplit(str(nav.get("to_url") or "")).hostname or "") != site_of(urlsplit(url).hostname or "")
            parts = urlsplit(url)
            if parts.scheme not in ("http", "https") or (parts.netloc, parts.path) in pages or looks_like_login_page(url):
                if moved_on:
                    break   # they left for another site from a sign-in page: signing in led nowhere
                continue
            found = {"url": _bare(_address(run[0])), "landed": _bare(url)}
            if found not in out:
                out.append(found)
            break
    return out


def _start_index(events: list[dict[str, Any]], start_seq: Any) -> int | None:
    return next((i for i, e in enumerate(events) if _seq(e) == start_seq), None)


def refusal(events: list[dict[str, Any]], start_seq: Any) -> str:
    """Why the task cannot start at ``start_seq``; '' when everything before it can safely be left out."""
    at = _start_index(events, start_seq)
    if not at:
        return _NONE_EARLIER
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
    password_pages = {_page_key(e) for e in before if _is_password(e)}
    signing_in = {id(e) for run in _typed_to_sign_in(before) for e in run}
    for e in before:
        if _action(e) not in _ENTRY_ACTIONS:
            continue
        address = _address(e)
        if not (is_search_page(address) or looks_like_login_page(address) or _page_key(e) in password_pages
                or id(e) in signing_in):
            return "something was entered before it"
    if not any(_action(e) == "click" and not is_search_page(_address(e)) for e in before):
        return _ONLY_SEARCH   # search_hop already leaves that out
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
