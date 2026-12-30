"""Sign-in state during a recording: names typed, autosave and learning how an app shows it is signed in."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path
from typing import Any

from conxa_compile.sign_in import auth_learning, signin_names
from conxa_compile.sign_in.saved_session import read_state, write_state
from conxa_compile.recorder import host_view
from conxa_compile.recorder.session_probe import _navigate_and_observe_sync


class _AuthMixin:
    """Sign-in state during a recording: names typed, autosave and learning how an app shows it is signed in."""

    def _on_sign_in_name_sync(self, _source: Any, value: Any) -> None:
        """The sign-in window's user-name box (signin_names.SCRIPT): hashes saved beside the pending sign-in, in the
        group's private folder. The value itself is never stored or logged, not even in an error."""
        if not self.storage_state_autosave_path or not isinstance(value, str):
            return
        try:
            signin_names.remember(Path(self.storage_state_autosave_path).parent, value)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"sign_in_name_error: {type(exc).__name__}")

    def _autosave_storage_state_sync(self, *, force: bool = False) -> None:
        if not self.storage_state_autosave_path or self._context is None:
            return
        # context.storage_state() is a live CDP round-trip. If the browser has already
        # disconnected (e.g. the user just closed the only window and the process is
        # mid-teardown), this call can block indefinitely waiting for a response that
        # will never arrive — freezing this thread forever and leaving browser_open
        # stuck True, since the finally block that clears it never gets reached.
        # Skip rather than risk that hang; the last successful periodic save (or lack
        # of one) is the best we can do once the connection is already gone.
        if not self.browser_open:
            return
        now = time.monotonic()
        if not force and now - self._last_storage_state_save_at < 6.0:
            return
        try:
            path = Path(self.storage_state_autosave_path)
            path.parent.mkdir(parents=True, exist_ok=True)
            if self.embedded:
                # context.storage_state() would read Electron's default session, not the run's.
                previous = None
                if path.is_file():
                    try:
                        previous = read_state(path)
                    except (OSError, ValueError):
                        previous = None
                state = host_view.capture_state(self._context, self._open_pages_sync(), previous)
                write_state(path, state)
            else:
                write_state(path, self._context.storage_state())
            self._last_storage_state_save_at = now
            if self.auth_mode:
                self.auth_captured = True
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"storage_state_autosave_error: {exc!s}")

    def _standalone_probe_observation_sync(self, url: str, *, storage_state: str | None) -> dict | None:
        """A throwaway headless browser, launched from this session's already-running
        sync_playwright driver (self._playwright) without disturbing the live login browser —
        same pattern check_group_sessions_sync/_probe_group_sessions_sync use standalone. `storage_state`
        is a path to load (the RELOAD capture) or None for a genuinely fresh, cookie-less context
        (the OUT capture)."""
        if self._playwright is None:
            return None
        try:
            browser = self._playwright.chromium.launch(headless=True)
            try:
                context = (
                    browser.new_context(storage_state=read_state(storage_state)) if storage_state else browser.new_context()
                )
                page = context.new_page()
                return _navigate_and_observe_sync(page, context, url)
            finally:
                browser.close()
        except Exception:  # noqa: BLE001
            return None

    def _perform_learn_auth_sync(
        self, login_url: str, existing: dict | None = None, success_url: str = ""
    ) -> tuple[dict | None, str]:
        """Learns at the app's sign-in address; when that learns nothing that survives the self-test, tries the
        success address too (AUTH-23: on some sites the sign-in page tells signed-in and signed-out apart no better
        than a coin flip, while the page behind it answers an error or redirects). A definition the app already has
        is tried first at the address it was learned at, so a still-valid one comes back unchanged."""
        # The check tabs open the login address, which can show a plain sign-in page while the person's own window
        # is still on a sign-in step (a code, a robot check, terms, a redirect loop). Their page must agree first:
        # read twice, a second apart, it must have settled and look like an opened app (auth_learning.still_signing_in).
        page = self._active_page_sync()
        if page is not None:
            try:
                before = self._own_page_probe_sync(page)
                self._idle_sync(1.0)
                if auth_learning.still_signing_in(before, self._own_page_probe_sync(page)):
                    return None, auth_learning.SIGN_IN_STEP_REASON
            except Exception:  # noqa: BLE001 — a page that is gone is no evidence; the check tabs still decide
                pass
        wait_prefix = (success_url or "").split("{}", 1)[0].strip()
        urls: list[str] = []
        for u in ((existing or {}).get("probe_url"), login_url, wait_prefix):
            if isinstance(u, str) and u.lower().startswith(("http://", "https://")) and u not in urls:
                urls.append(u)
        first_reason = ""
        # Pressed right after signing in, the page may still be writing its session: the first look can read as
        # signed out although the person is signed in (BUILD-98 (4)). One more full look after a short settle, with
        # the same checks; nothing about what counts as signed in is loosened.
        for attempt in range(2):
            if attempt:
                self._idle_sync(2.5)
            retryable = False
            for probe_url in (urls or [login_url]):
                definition, reason, retryable = self._learn_auth_at_sync(probe_url, existing)
                if definition is not None:
                    return definition, ""
                first_reason = first_reason or reason
                if not retryable:
                    break
            if not retryable:
                break
        return None, first_reason

    @staticmethod
    def _own_page_probe_sync(page: Any) -> dict:
        """The probe on the person's own page, plus its address. A page mid-navigation cannot run the probe; its
        address is still read, so a page that keeps moving shows as not settled."""
        try:
            probe = page.evaluate(auth_learning.PROBE_SCRIPT) or {}
        except Exception:  # noqa: BLE001
            probe = {}
        return {**probe, "url": page.url}

    def _learn_auth_at_sync(self, login_url: str, existing: dict | None = None) -> tuple[dict | None, str, bool]:
        """Runs on the recorder's OWN thread (called from the pump loop — see the
        _learn_auth_pending check above) because it touches self._context, which only that
        thread may touch. See learn_auth() below for the public, cross-thread-safe entry point.

        Observes the SAME probe url (login_url — the existing "login entry" concept the runtime
        already keys off, see runtime/app/browser/sites.js::_loginEntryUrl) three ways — LIVE (a new
        tab in the just-authenticated context), OUT (a fresh, cookie-less context) and RELOAD (a
        fresh context restored from the just-saved session) — and only returns a definition that
        passes auth_learning.self_test. See auth_learning.py's module docstring for why.

        `existing` is the app's currently-saved definition (Reconnect, not a first-time Connect).
        If it still passes self_test against these three fresh observations, it's returned
        UNCHANGED rather than replaced by a freshly-learned one: the site's sign-in setup hasn't
        actually changed just because the session was refreshed, and a byte-identical definition
        keeps the built pack's `_sign_in_setup_drift` check from firing a false "rebuild" demand
        (AUTH-15) on plain re-logins."""
        if self._context is None or not self.browser_open:
            return None, "The login window closed before this could be confirmed.", False

        self._autosave_storage_state_sync(force=True)
        if not self.storage_state_autosave_path or not Path(self.storage_state_autosave_path).is_file():
            return None, "Nothing was captured to learn from yet.", False

        try:
            if self.embedded:
                live_obs = self._embedded_live_observation_sync(login_url)
            else:
                live_page = self._context.new_page()
                try:
                    live_obs = _navigate_and_observe_sync(live_page, self._context, login_url)
                finally:
                    live_page.close()
        except Exception as exc:  # noqa: BLE001
            import sys as _sys

            print(f"learn_auth: signed-in page check failed: {exc}", file=_sys.stderr)  # details layer: backend log
            return None, "Couldn't check your sign-in just now. Click Done again.", False

        out_obs = self._standalone_probe_observation_sync(login_url, storage_state=None)
        if out_obs is None:
            return None, "Couldn't open a private check of the sign-in page.", False

        reload_obs = self._standalone_probe_observation_sync(
            login_url, storage_state=self.storage_state_autosave_path
        )
        if reload_obs is None:
            return None, "Couldn't confirm the saved session on its own.", False

        if existing and auth_learning.self_test(existing, live_obs, out_obs, reload_obs)[0]:
            return existing, "", False  # site's setup hasn't changed — keep it byte-identical

        definition = auth_learning.learn(
            live_obs, out_obs, journey_hosts=list(self.journey_hosts), probe_url=login_url
        )
        ok, reason = auth_learning.self_test(definition, live_obs, out_obs, reload_obs)
        if not ok:
            return None, reason, True  # the observations were fine; this address just does not tell them apart
        return definition, "", False

    def _embedded_live_observation_sync(self, login_url: str) -> dict:
        """The LIVE capture in the panel: Electron can't open a page over CDP, so the panel adds
        a background tab to the sign-in run (same partition, same session) and this observes it.
        Its cookie names come from that partition, not context.cookies() (Electron's default
        session — see host_view.py)."""
        created = host_view.control("new_tab", runId=self.session_id, label="Checking sign-in", focus=False)
        try:
            page = host_view.find_page_by_marker(self._context, created["markerUrl"])
            obs = _navigate_and_observe_sync(page, self._context, login_url)
            obs["cookie_names"] = [c["name"] for c in host_view.page_cookies(self._context, page)]
            return obs
        finally:
            try:
                host_view.control("close_view", runId=self.session_id, tabId=created["tabId"])
            except Exception:  # noqa: BLE001 — the run may already be closing
                pass

    async def learn_auth(self, login_url: str, existing: dict | None = None, success_url: str = "") -> tuple[dict | None, str]:
        """Cross-thread entry point for cmd_finish_group_app_auth (handlers/groups.py), called
        from the Backend's own asyncio loop while the login browser is still open — same
        request/poll bridge start()/stop() use to reach across into the recorder thread. Returns
        (definition, "") on success, or (None, human-readable reason) when the self-test failed
        or the browser was in no state to check.

        `existing` is the app's currently-saved definition, passed through on a Reconnect so a
        still-valid definition comes back unchanged instead of a freshly re-learned one — see
        _perform_learn_auth_sync's docstring."""
        if self._context is None or not self.browser_open:
            return None, "The login window closed before this could be confirmed."
        self._learn_auth_done.clear()
        self._learn_auth_pending = {"login_url": login_url, "existing": existing, "success_url": success_url}
        while not self._learn_auth_done.is_set():
            # The recorder thread is the only one that answers: once it has ended, Done must not wait forever.
            if self._thread is None or not self._thread.is_alive():
                self._learn_auth_pending = None
                return None, "The login window closed before this could be confirmed."
            await asyncio.sleep(0.05)
        self._learn_auth_pending = None
        return self._learn_auth_result
