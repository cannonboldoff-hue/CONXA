"""Checking saved sign-ins in a hidden browser, and watching a page to learn how an app shows it is signed in."""

from __future__ import annotations

import json
import os
import sys
import threading
import time
from pathlib import Path
from typing import Any, Literal
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright

from conxa_compile.sign_in import auth_learning
from conxa_compile.sign_in.saved_session import read_state
from conxa_core.models.workflow import GroupApp
from conxa_core.storage.storage_state import merge_storage_states

# Same as recorder/session.py: this module can be the first to start Playwright.
if os.environ.get("SKILL_ENVIRONMENT") == "production" or os.environ.get("RENDER"):
    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "0")


def _gather_page_observation_sync(page: Any, context: Any, responses: list[dict]) -> dict:
    """The Playwright-touching half of an auth_learning observation — reads exactly what
    evaluate()/learn() consume (see auth_learning.py's module docstring) and nothing else.
    `responses` is filled by the caller via a page.on("response") listener attached BEFORE
    navigating; this only reads the page/cookies once navigation has settled."""
    try:
        probe = page.evaluate(auth_learning.PROBE_SCRIPT)
    except Exception:  # noqa: BLE001
        probe = {"passwordBox": False, "otpLike": False, "markers": []}
    try:
        cookie_names = [c["name"] for c in context.cookies()]
    except Exception:  # noqa: BLE001
        cookie_names = []
    return {
        "final_url": page.url,
        "password_box": bool(probe.get("passwordBox")),
        "otp_like": bool(probe.get("otpLike")),
        "markers": probe.get("markers") or [],
        "responses": responses,
        "cookie_names": cookie_names,
    }


def _response_recorder(responses: list[dict]) -> Any:
    """A page.on("response") callback that appends method/path/status of up to 30 XHR/fetch responses."""

    def _on_response(resp: Any) -> None:
        try:
            if len(responses) >= 30:
                return
            if resp.request.resource_type not in ("xhr", "fetch"):
                return
            responses.append({
                "method": resp.request.method,
                "path": urlsplit(resp.url).path or "/",
                "status": resp.status,
            })
        except Exception:  # noqa: BLE001
            pass

    return _on_response


def _navigate_and_observe_sync(page: Any, context: Any, url: str, *, timeout_ms: int = 8000) -> dict:
    """Navigate `page` to `url`, capturing same-origin XHR/fetch responses along the way, then
    gather one auth_learning observation. Used for all three of learn_auth's LIVE/OUT/RELOAD
    captures — same probe, different browser context each time."""
    responses: list[dict] = []
    _on_response = _response_recorder(responses)
    page.on("response", _on_response)
    doc_status: int | None = None
    try:
        nav = page.goto(url, wait_until="load", timeout=timeout_ms)
        doc_status = nav.status if nav is not None else None  # the final document, after redirects
        page.wait_for_timeout(1500)  # let SPA XHRs fired on load settle before reading responses
    except Exception:  # noqa: BLE001
        pass
    finally:
        try:
            page.remove_listener("response", _on_response)
        except Exception:  # noqa: BLE001
            pass
    obs = _gather_page_observation_sync(page, context, responses)
    obs["doc_status"] = doc_status
    return obs


SessionProbe = Literal["ready", "expired", "unverified"]
# The check must look like the browser a run uses, so a site cannot answer one differently from the
# other. Mirrors runtime/app/browser/contexts.js::STEALTH_CONTEXT_OPTIONS and ::_maskAutomation.
_STEALTH_CONTEXT_OPTIONS: dict[str, Any] = {
    # Follows the real computer, exactly as the runtime does (a Windows string on a Mac is a bot-detection tell).
    "user_agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
        if sys.platform == "darwin"
        else "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "viewport": {"width": 1280, "height": 720},
    # Unlike the runtime's windows, kept here: this hidden browser sends no language at all without it.
    "locale": "en-US",
    "timezone_id": "America/New_York",
}
_MASK_AUTOMATION_SCRIPT = (
    "Object.defineProperty(navigator, 'webdriver', { get: () => undefined });"
    "Object.defineProperty(navigator, 'plugins', { get: () => [1, 2, 3] });"
)
_PROBE_NAV_TIMEOUT_MS = 15000
_PROBE_SETTLE_MS = 1500  # let SPA XHRs fired on load finish before reading responses
_PROBE_LOGIN_SETTLE_S = 3.0


def _settle_off_login(page: Any, observation: dict) -> None:
    """A page that still looks like a sign-in page may be mid client-side redirect: re-read it every
    200 ms for up to 3 s. Updates `observation` in place; the markers are re-read too, since the ones
    gathered on the login page would otherwise mark the page it redirected to as signed out.
    Twin of runtime/app/browser/signed_in.js::_settleOffLogin."""
    deadline = time.monotonic() + _PROBE_LOGIN_SETTLE_S
    while auth_learning.looks_like_session_login(observation) and time.monotonic() < deadline:
        page.wait_for_timeout(200)
        try:
            probe = page.evaluate(auth_learning.PROBE_SCRIPT)
        except Exception:  # noqa: BLE001
            probe = {}
        observation["final_url"] = page.url
        observation["password_box"] = bool(probe.get("passwordBox"))
        observation["markers"] = probe.get("markers") or []


def _start_tab(context: Any, url: str) -> tuple[Any, list[dict], Any]:
    """Open a tab and start loading `url`. Returns once the response commits, so every tab of a
    group loads at the same time even though the sync API makes one call at a time."""
    page = context.new_page()
    responses: list[dict] = []
    on_response = _response_recorder(responses)
    page.on("response", on_response)
    try:
        page.goto(url, wait_until="commit", timeout=_PROBE_NAV_TIMEOUT_MS)
    except Exception:  # noqa: BLE001 — an unreachable page shows up as an unreadable observation
        pass
    return page, responses, on_response


def _mark_sign_in_arrival(payload: dict[str, Any]) -> bool:
    """For a navigation the recorder tagged as caused by the person's own action (the `cause` tagging in the
    navigation sweep), marks it `to_sign_in` and returns True: arriving on a sign-in page, not doing anything there."""
    action = payload.get("action") or {}
    if str(action.get("action") or "") != "manual_navigate":
        return False
    try:
        nav = json.loads(str(action.get("value") or ""))
    except (ValueError, TypeError):
        return False
    if not isinstance(nav, dict) or nav.get("cause") != "action":
        return False
    nav["to_sign_in"] = True
    action["value"] = json.dumps(nav)
    return True


def _probe_group_sessions_sync(targets: list[GroupApp], seed_apps: list[GroupApp]) -> dict[str, SessionProbe]:
    """Is each of `targets` still signed in? The same browser a run uses: ONE Chromium seeded with
    the merged saved sessions of every app in `seed_apps` (newest file first, so a stale shared SSO
    cookie cannot beat a fresh one), one tab per target, stealth options on. A second, cookie-less
    context fetches each login address as a genuinely signed-out visitor sees it (the baseline).
    The verdict is auth_learning.classify_session, the rule runtime/app/sign_in/login_signals.js::
    classifySession shares through runtime/test/fixtures/session_check_cases.json.

    Only a positive confirmation returns "ready". Anything that could not be read (navigation
    failed, the driver errored, the page is neither clearly signed in nor clearly signed out)
    returns "unverified" for that app, never "ready"."""
    results: dict[str, SessionProbe] = {a.id: "unverified" for a in targets}

    seed_files = [Path(a.storage_state_path) for a in seed_apps if a.storage_state_path and Path(a.storage_state_path).is_file()]
    seed_files.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    states: list[dict[str, Any]] = []
    for path in seed_files:
        try:
            states.append(read_state(path))
        except (OSError, ValueError):
            continue

    try:
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            try:
                session_ctx = browser.new_context(storage_state=merge_storage_states(states), **_STEALTH_CONTEXT_OPTIONS)
                session_ctx.add_init_script(_MASK_AUTOMATION_SCRIPT)
                baseline_ctx = browser.new_context(**_STEALTH_CONTEXT_OPTIONS)  # no storage_state: signed out

                tabs: dict[str, tuple[Any, list[dict], Any]] = {}
                for app in targets:
                    probe_url = (app.auth_definition or {}).get("probe_url") or app.login_url
                    try:
                        tabs[app.id] = _start_tab(session_ctx, probe_url)
                    except Exception:  # noqa: BLE001 — this app stays "unverified"
                        pass
                baseline_tabs: dict[str, tuple[Any, list[dict], Any]] = {}
                for url in {a.login_url for a in targets if not a.auth_definition}:  # a learned rule needs none
                    try:
                        baseline_tabs[url] = _start_tab(baseline_ctx, url)
                    except Exception:  # noqa: BLE001 — no baseline: such an app stays "unverified"
                        pass

                pages = [t[0] for t in [*tabs.values(), *baseline_tabs.values()]]
                for page in pages:
                    try:
                        page.wait_for_load_state("domcontentloaded", timeout=_PROBE_NAV_TIMEOUT_MS)
                    except Exception:  # noqa: BLE001
                        pass
                if pages:
                    try:
                        # One wait serves every tab: the sync API pumps all pages during any call.
                        pages[0].wait_for_timeout(_PROBE_SETTLE_MS)
                    except Exception:  # noqa: BLE001
                        pass

                baselines: dict[str, dict] = {}
                for url, (page, _responses, on_response) in baseline_tabs.items():
                    try:
                        page.remove_listener("response", on_response)
                        probe = page.evaluate(auth_learning.PROBE_SCRIPT)
                        baselines[url] = {"url": page.url, "hasPasswordBox": bool(probe.get("passwordBox"))}
                    except Exception:  # noqa: BLE001
                        pass

                for app in targets:
                    if app.id not in tabs:
                        continue
                    page, responses, on_response = tabs[app.id]
                    try:
                        page.remove_listener("response", on_response)
                        observation = _gather_page_observation_sync(page, session_ctx, responses)
                        if not app.auth_definition:  # a learned rule decides alone
                            _settle_off_login(page, observation)
                        results[app.id] = auth_learning.classify_session(
                            observation,
                            baselines.get(app.login_url),
                            {"success_url": app.success_url, "auth_definition": app.auth_definition},
                        )
                    except Exception:  # noqa: BLE001 — this app stays "unverified"
                        pass
            finally:
                browser.close()
    except Exception:  # noqa: BLE001 — a probe failure is inconclusive, not a verdict
        pass
    return results


def check_group_sessions_sync(
    targets: list[GroupApp], group_apps: list[GroupApp], *, timeout_s: float = 30.0
) -> dict[str, SessionProbe]:
    """Headless probe: is each of `targets` (apps of one group) still authenticated?

    Loads every captured session of `group_apps` into one throwaway headless browser, checks each
    target in its own tab and reads what it lands on — see _probe_group_sessions_sync. Backs
    "Check now", "Check all" and the recording gate; the runtime's pre-flight applies the same rule.

    Three outcomes per app, and the middle one is the point:
      "ready"      — positively confirmed signed in.
      "expired"    — a missing/corrupt saved session, or the app showed a sign-in page.
      "unverified" — could not tell (timeout, network error, a wedged driver, an unrecognised
                     page). Callers must NOT show this as signed in; the recording gate also holds
                     the app back and asks for a fresh sign-in, never trusting a saved file alone.

    The probe's own timeouts cover page loads only; launching the driver, opening a context, and
    closing the browser are unbounded, so a wedged Playwright driver can hang forever and take its
    caller down with it (this happened — see FIX.md). Run the whole probe on a daemon thread with a
    hard deadline instead: on timeout every app that needed the browser is "unverified".
    """
    results: dict[str, SessionProbe] = {}
    probeable: list[GroupApp] = []
    for app in targets:
        if not app.storage_state_path or not Path(app.storage_state_path).is_file():
            results[app.id] = "expired"
            continue
        try:
            read_state(app.storage_state_path)
        except (OSError, ValueError):  # a locked file this machine cannot open is "sign in again" too
            results[app.id] = "expired"
            continue
        probeable.append(app)

    if probeable:
        probed: dict[str, SessionProbe] = {}
        # ponytail: a timed-out probe thread (and its Playwright driver/browser)
        # keeps running in the background until it finishes or the backend exits
        # — daemon=True only stops it from blocking process shutdown. Kill-able
        # subprocess isolation if that leak shows up in practice; sys.executable
        # is the backend exe in frozen builds, so it's not a one-liner.
        thread = threading.Thread(
            target=lambda: probed.update(_probe_group_sessions_sync(probeable, group_apps)), daemon=True
        )
        thread.start()
        thread.join(timeout_s)
        for app in probeable:
            results[app.id] = probed.get(app.id, "unverified")
    return results
