"""Steps the build adds itself: tab markers and the start-page navigation."""

from __future__ import annotations

import json
import re
from urllib.parse import urlsplit
from typing import Any

from conxa_compile.compiler.action_policy import no_recovery_block
from conxa_core.models.skill_spec import RecoveryBlock, SkillStep, ValidationBlock


def _make_tab_marker_event(action: str, tab: dict[str, Any], url: str) -> dict[str, Any]:
    """A synthetic event for a tab_open/tab_switch marker step — same shape a real recorded
    event has, but only the fields _build_step's MARKER_ACTIONS branch reads (action, frame,
    tab) are populated. Not written through RecordedEvent.model_validate (that already ran on
    the real recorded events before this function is called), so no need to fill every field
    that model requires."""
    return {
        "action": {"action": action, "timestamp": "", "value": url},
        "target": {},
        "frame": {},
        "tab": tab,
        "page": {"url": url, "title": ""},
    }


def _make_tab_navigate_event(tab: dict[str, Any], url: str) -> dict[str, Any]:
    """A synthetic `manual_navigate` event immediately following a user-opened tab's `tab_open`
    marker — _build_step's existing manual_navigate branch (not a MARKER_ACTIONS no-op) turns
    this into a real `navigate` step. Same minimal-fields shape as _make_tab_marker_event, for
    the same reason (never round-tripped through RecordedEvent.model_validate).

    Inserted here, at the EVENT level, rather than as a step spliced in after the fact
    (the old _insert_user_tab_navigate_steps): every later pass that walks `steps` and `events`
    in lockstep (hover-chain population, choice-group collapse, date-picker collapse) depends on
    steps[i] mapping 1:1 onto events[i], and a step inserted without a matching event silently
    breaks that for everything downstream. Producing the extra event here instead keeps the
    invariant true by construction all the way through the step-building loop.
    """
    return {
        "action": {"action": "manual_navigate", "timestamp": "", "value": json.dumps({"to_url": url})},
        "target": {},
        "frame": {},
        "tab": tab,
        "page": {"url": url, "title": ""},
    }


def _insert_tab_markers(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Insert a tab_open/tab_switch marker event immediately before the first event recorded
    on a different tab than the previous event — the tab-context twin of frame_enter/
    frame_exit, and compiled through the same no-op MARKER_ACTIONS path. tab_open the first
    time a tab id is seen, tab_switch when returning to one already seen (including back to
    the initial tab). The very first event never gets a marker — that's just the recording's
    starting tab, not something that "opened" mid-workflow.

    A `tab_open` for a tab the *user* opened (Ctrl+T or similar — nothing on the recorded page
    ever opens it) is immediately followed by a synthetic `manual_navigate` event to the tab's
    destination URL (see _make_tab_navigate_event). runtime/app/page/tabs.js::resolveStepPage creates a
    blank page for opened_by="user" tabs and relies on "the recorded first action on this tab"
    being a navigate; without this, a user-opened tab replays as a permanently blank page and
    every subsequent step on it fails with "Element not found". opened_by="site" tabs (a
    link/window.open) get no such event — the click that triggers them is itself replayed
    normally and the browser navigates them as a natural side effect, exactly like it did at
    record time."""
    if not events:
        return events
    out: list[dict[str, Any]] = []
    first_tab = events[0].get("tab") if isinstance(events[0].get("tab"), dict) else {}
    prev_tab_id = str(first_tab.get("id") or "tab_0")
    seen_tabs = {prev_tab_id}
    for i, ev in enumerate(events):
        tab = ev.get("tab") if isinstance(ev.get("tab"), dict) else {}
        tab_id = str(tab.get("id") or "tab_0")
        if i > 0 and tab_id != prev_tab_id:
            marker_action = "tab_switch" if tab_id in seen_tabs else "tab_open"
            url = str((ev.get("page") or {}).get("url") or "")
            out.append(_make_tab_marker_event(marker_action, tab, url))
            # A tab whose first recorded event is already a navigation needs no second one.
            if (marker_action == "tab_open" and str(tab.get("opened_by") or "") == "user" and url
                    and str((ev.get("action") or {}).get("action") or "") != "manual_navigate"):
                out.append(_make_tab_navigate_event(tab, url))
            seen_tabs.add(tab_id)
        out.append(ev)
        prev_tab_id = tab_id
    return out


def _site_of(url: str) -> str:
    """The host of an http(s) address, for a title. Host only: the path is often the very value a
    person turns into an input, and a title must not keep describing the recorded one."""

    parts = urlsplit(str(url or ""))
    return (parts.hostname or "").removeprefix("www.") if parts.scheme in ("http", "https") else ""


def _secret_values_as_inputs(url: str) -> str:
    """`url` with each address value the recording hid (`?token=REDACTED`, conxa_core.redact) turned into a run input
    (`{{token}}`, `{{secret_code}}`), so an invite or magic link can be opened with the value the person fills in. The
    input's name always reads as secret, so the test card hides it and Studio never saves it."""
    from conxa_core.redact import REDACTED, is_secret_input  # noqa: PLC0415

    def one(m: re.Match[str]) -> str:
        name = re.sub(r"[^a-z0-9]+", "_", m.group(2).lower()).strip("_") or "value"
        return f"{m.group(1)}{m.group(2)}={{{{{name if is_secret_input(name) else 'secret_' + name}}}}}"

    return re.sub(rf"([?&#])([^=&#?]+)={REDACTED}(?=$|[&#])", one, url) if REDACTED in url else url


class SecretStartAddress(ValueError):
    """The recording starts on a private link; the build stops (owner, 2026-12-23)."""


def secret_start_refusal(events: list[dict[str, Any]]) -> None:
    """Stop the build when the workflow's start address, typed or landed on, looks like a one-time private link
    (`conxa_core.redact.secret_looking_path`): it is never kept in the package (owner, 2026-12-23)."""
    from conxa_core.redact import secret_looking_path  # noqa: PLC0415

    first = next((e for e in events if str((e.get("page") or {}).get("url") or "").startswith(("http://", "https://"))), None)
    if first is None:
        return
    # A first action inside a frame starts the run on its tab's address (`_insert_start_navigate_step`).
    addresses = [str((first.get("page") or {}).get("url") or ""), str((first.get("tab") or {}).get("url") or "")]
    if str((first.get("action") or {}).get("action") or "") == "manual_navigate":
        try:
            nav = json.loads(str((first.get("action") or {}).get("value") or "")) or {}
        except ValueError:
            nav = {}
        if isinstance(nav, dict):
            addresses += [str(nav.get("to_url") or ""), str(nav.get("typed_url") or "")]
    if any(secret_looking_path(a) for a in addresses):
        raise SecretStartAddress(
            "This recording starts on a private link, like a password reset or an invitation. Conxa does not keep "
            "such an address. Please record again, starting from an ordinary page of the site."
        )


def _navigate_step(url: str, tab: dict[str, Any]) -> SkillStep:
    """A synthetic `navigate` step to `url` — used everywhere the compiler has to insert a page
    load the recording itself never performed as a user action (a tab open, the recording's own
    starting page)."""
    url = _secret_values_as_inputs(url)
    site = _site_of(url)
    return SkillStep(
        action="navigate",
        intent="navigate_to_page",
        semantic_description=f"Open {site}" if site else "",
        url=url,
        tab=dict(tab),
        recovery=RecoveryBlock(**no_recovery_block("navigate_to_page")),
        validation=ValidationBlock(
            wait_for={"type": "url_change", "target": url, "timeout": 60000},
            success_conditions={"url": url},
        ),
    )


def _insert_start_navigate_step(
    steps: list[SkillStep], cleaned_events: list[dict[str, Any]]
) -> list[SkillStep]:
    """Give the recording's own starting tab the same leading `navigate` step every
    user-opened tab already gets (via the synthetic manual_navigate event
    _insert_tab_markers inserts for it — see _make_tab_navigate_event).

    _insert_tab_markers deliberately emits no tab_open marker for the recording's initial tab —
    "that's just the recording's starting tab, not something that 'opened' mid-workflow." That's
    correct for markers, but it means tab_0 is the one tab with no recorded navigation: nothing
    in the compiled skill says where step 1 is supposed to run. The runtime used to guess (the
    group app's landing page), which fails whenever that's a different site than the recording —
    see FIX.md. This makes tab_0 consistent with every other tab: the skill's own first step is
    a `navigate` to wherever the recording actually started.

    Must run AFTER _populate_hover_chains and the choice/date-picker collapses (it prepends,
    which would desync their steps[i]-against-events[i] indexing if run first).
    """
    if not steps or not cleaned_events:
        return steps
    if steps[0].action == "navigate":
        return steps  # the recording already opens with a real navigation
    first = cleaned_events[0]
    url = str((first.get("page") or {}).get("url") or "").strip()
    # A first step inside a frame reports the frame's own document as its page; the tab is where the recording
    # started. Opening the frame's document directly drops the frame chain's whole point (WF-2 Segment D).
    if ((first.get("frame") or {}).get("chain")) and str((first.get("tab") or {}).get("url") or "").strip():
        url = str(first["tab"]["url"]).strip()
    if not url or url.split(":", 1)[0] == "about":
        return steps
    return [_navigate_step(url, steps[0].tab)] + steps
