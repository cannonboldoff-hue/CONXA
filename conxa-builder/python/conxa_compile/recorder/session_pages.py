"""The recorded tabs: which pages are open, their addresses and navigation history."""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

from conxa_core.redact import scrub_url
from conxa_core.site import same_host, site_of
from conxa_compile.recorder.frame_utils import is_blank_url, looks_like_login_page
from conxa_compile.recorder.session_common import url_matches_pattern


class _PagesMixin:
    """The recorded tabs: which pages are open, their addresses and navigation history."""

    def _remember_current_url(self, url: str) -> None:
        value = str(url or "").strip()
        if not value or is_blank_url(value):
            return
        self.current_url = value
        host = urlsplit(value).hostname if value.startswith(("http://", "https://")) else ""
        if not host:
            return
        if not looks_like_login_page(value):
            self.signed_in_pages.setdefault(site_of(host), value)
        elif value not in self._login_urls:  # once: a tab left on the sign-in page is swept every second
            self._login_urls.add(value)
            self.signed_in_pages.pop(site_of(host), None)

    def _remember_page_url_sync(self, page: Any | None) -> None:
        if page is None:
            return
        try:
            if page.is_closed():
                return
            url = page.url
            self._remember_current_url(url)
            tab_id = self._tab_id_for_page(page)
            if tab_id and tab_id in self._tab_meta:
                value = str(url or "").strip()
                if value and not is_blank_url(value):
                    self._tab_meta[tab_id]["last_url"] = value
        except Exception:  # noqa: BLE001
            pass

    def _url_matches_wait_target(self, url: str) -> bool:
        # Exclude start URL and any query-param/fragment/sub-path variant of it
        # (e.g. login pages that append ?returnUrl=... before auth completes)
        start_base = self.start_url.split("?")[0].split("#")[0]
        return url_matches_pattern(url, self.wait_for_url, exclude_prefix=start_base)

    def _open_pages_sync(self) -> list[Any]:
        if self._context is None:
            return []
        try:
            pages = [page for page in self._context.pages if not page.is_closed()]
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"page_list_error: {exc!s}")
            return []
        return self._classify_pages_sync(pages) if self.embedded else pages

    def _active_page_sync(self) -> Any | None:
        if self._page is not None:
            try:
                if not self._page.is_closed():
                    self._remember_page_url_sync(self._page)
                    return self._page
            except Exception:  # noqa: BLE001
                pass
        pages = self._open_pages_sync()
        if pages:
            self._page = pages[-1]
            self._remember_page_url_sync(self._page)
            return self._page
        return None

    def _register_new_pages_sync(self) -> None:
        """Assign a stable tab id to every page not yet registered.

        Pump-loop only — resolves page.opener()/page.video via real Playwright calls, which
        are unsafe from inside the expose_binding dispatch (see _binding_sink_sync). Called
        every tick, so a newly opened tab gets an id within one tick (~0.2s) even before its
        first recorded event arrives.
        """
        if self.auth_mode:
            return
        for page in self._open_pages_sync():
            key = id(page)
            if key in self._tab_ids:
                continue
            tab_id = f"tab_{self._tab_seq}"
            self._tab_seq += 1
            self._tab_ids[key] = tab_id
            self._tab_pages[tab_id] = page
            opened_by = "initial"
            opener_tab: str | None = None
            if self._tab_seq > 1:  # not the first page ever seen
                try:
                    opener = page.opener()
                except Exception:  # noqa: BLE001
                    opener = None
                # The app's browser panel makes a Ctrl+click tab itself, with no opener: the press on the link says
                # it was opened by the page, not by hand. A press that opened nothing is forgotten after 10 s.
                now = time.monotonic()
                self._new_tab_presses = [x for x in self._new_tab_presses if now - x[0] <= self._NAV_RENDERER_INITIATED_TTL_S]
                if self._new_tab_presses:
                    pressed_on = self._new_tab_presses.pop(0)[1]
                    opener = opener or pressed_on
                if opener is not None:
                    opened_by = "site"
                    opener_tab = self._tab_ids.get(id(opener))
                else:
                    opened_by = "user"
            video_path: str | None = None
            video_start_wall_ms = int(time.time() * 1000)
            if self.embedded:
                # tab_0's video started before its first navigation (_start_embedded_sync).
                rec = self._screencasts.get(key)
                try:
                    if rec is None:
                        rec = self._start_screencast_sync(page, f"recording-{tab_id}.webm")
                    video_path = str(rec.out_path)
                    video_start_wall_ms = rec.start_wall_ms
                except Exception as exc:  # noqa: BLE001
                    self.binding_errors.append(f"screencast_start_error:{tab_id}: {exc!s}")
            else:
                try:
                    video_path = page.video.path() if page.video else None
                except Exception:  # noqa: BLE001
                    video_path = None
            try:
                page_url = page.url
            except Exception:  # noqa: BLE001
                page_url = ""
            self._tab_meta[tab_id] = {
                "index": self._tab_seq - 1,
                "opened_by": opened_by,
                "opener_tab": opener_tab,
                "last_url": str(page_url or "").strip(),
                "video_start_wall_ms": video_start_wall_ms,
                "video_path": video_path,
            }
            self._ensure_nav_history_session_sync(page)
            self._maybe_files.setdefault(key, (page, datetime.now(timezone.utc)))

    def _tab_id_for_page(self, page: Any | None) -> str | None:
        if page is None:
            return None
        return self._tab_ids.get(id(page))

    def _ensure_nav_history_session_sync(self, page: Any) -> None:
        """Create the per-page CDP session used for Back/Forward detection and take the
        baseline history snapshot. Pump-loop only (new_cdp_session is a real Playwright
        call). The baseline is taken at registration time — for tab_0 that is right after
        the recording's own start goto(), so the start navigation itself is never misread.
        A page whose baseline could not be taken simply skips its first check (no event),
        which covers a popup/user tab that navigated before its first pump tick."""
        key = id(page)
        if key in self._nav_cdp_sessions:
            return
        try:
            session = self._context.new_cdp_session(page)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"nav_history_cdp_error: {exc!s}")
            return
        self._nav_cdp_sessions[key] = session
        state = self._read_nav_history_sync(session)
        if state is not None:
            self._nav_history_state[key] = state
        try:
            session.send("Page.enable")
            # Only the page's own frame asking to navigate counts. An ad frame reloading itself (automationexercise.com
            # does it every few seconds) made the address the person then typed look like the page's doing, and the
            # step to the next site was never recorded (WF-4 Leg C). The main frame keeps its id across navigations.
            try:
                main_frame = str(session.send("Page.getFrameTree")["frameTree"]["frame"]["id"])
            except Exception:  # noqa: BLE001 — unknown: count every frame, as before
                main_frame = ""
            session.on(
                "Page.frameRequestedNavigation",
                lambda evt, k=key, m=main_frame: (
                    self._nav_pending_renderer_initiated.__setitem__(k, time.monotonic())
                    if not m or str((evt or {}).get("frameId") or m) == m else None
                ),
            )
            session.on(
                "Page.navigatedWithinDocument",
                lambda evt, k=key: (self._nav_same_document.add(k),
                                    self._nav_same_document_type.__setitem__(k, str((evt or {}).get("navigationType") or ""))),
            )
        except Exception as exc:  # noqa: BLE001
            # Non-fatal: worst case, every navigation on this page is treated as
            # browser-initiated (over-reports manual_navigate instead of under-reporting).
            self.binding_errors.append(f"nav_renderer_flag_setup_error: {exc!s}")

    def _read_nav_history_sync(self, session: Any) -> dict[str, Any] | None:
        try:
            hist = session.send("Page.getNavigationHistory")
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"nav_history_read_error: {exc!s}")
            return None
        try:
            raw = hist.get("entries") or []
            entries = [str(e.get("url") or "") for e in raw]
            index = int(hist.get("currentIndex") or 0)
            # How the browser says the current entry was reached ("typed", "link", "form_submit", "reload", ...).
            now = raw[index] if 0 <= index < len(raw) else {}
            return {"index": index, "entries": entries, "transition": str(now.get("transitionType") or ""),
                    "typed_url": str(now.get("userTypedURL") or "")}
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"nav_history_parse_error: {exc!s}")
            return None

    def _pump_ping_sync(self, page: Any) -> None:
        """Forces a Playwright round-trip so its sync-API dispatcher keeps servicing incoming
        messages (bridge/binding callbacks, dialog and nav events) between recorded actions —
        called once per open page, every pump tick. The return value is never used; only the
        round-trip matters.

        Deliberately NOT page.evaluate()/frame.evaluate(): those execute inside the page's own
        renderer, which a native JS dialog blocks with no way back — Playwright's evaluate() has
        no timeout parameter at all (see the note on _BRIDGE_INSTALL_SETTLE_S for the same
        constraint elsewhere in this file). If a dialog opened in the instant this ping was
        in flight, that call would simply never return, wedging this exact loop — which is the
        only thing that can ever resolve the dialog it's now stuck behind. That reentrancy
        deadlock was the actual root cause of a real bug: Studio's own dialog modal would get
        answered but never close, and the still-unacknowledged native dialog would eventually
        surface in Chromium and need answering a second time.

        Page.getNavigationHistory is a browser/target-level CDP command — it never touches
        Runtime.evaluate, so it cannot be blocked by an open dialog. Reusing the per-page CDP
        session _ensure_nav_history_session_sync already keeps for Back/Forward tracking avoids
        creating a second one just for this."""
        session = self._nav_cdp_sessions.get(id(page))
        if session is not None:
            try:
                session.send("Page.getNavigationHistory")
                return
            except Exception:  # noqa: BLE001
                pass  # fall through to the evaluate() fallback below
        # No CDP session available for this page (creation failed earlier, or it hasn't been
        # through _register_new_pages_sync yet this tick) — evaluate() is a fallback for that
        # rarer case, not the routine path, so the dialog-hang risk it carries is bounded by how
        # rarely it's actually reached.
        page.evaluate("() => 0")

    def _queue_nav_history_check(self, page: Any) -> None:
        if self.auth_mode or page is None:
            return
        if any(p is page for p in self._nav_check_pages):
            return
        self._nav_check_pages.append(page)

    def _drain_nav_history_checks_sync(self) -> None:
        """Classify queued navigations against each page's last known history snapshot.
        Pump-loop only. Multiple navigations between checks coalesce into one comparison —
        acceptable degradation, see the strictness note on the field comment."""
        while self._nav_check_pages:
            page = self._nav_check_pages.pop(0)
            key = id(page)
            session = self._nav_cdp_sessions.get(key)
            try:
                closed = page.is_closed()
            except Exception:  # noqa: BLE001
                closed = True
            if closed:
                self._nav_cdp_sessions.pop(key, None)
                self._nav_history_state.pop(key, None)
                self._nav_pending_renderer_initiated.pop(key, None)
                self._nav_committed_at.pop(key, None)
                self._nav_same_document.discard(key)
                self._last_interaction_at.pop(key, None)
                self._nav_last_manual.pop(key, None)
                continue
            if session is None:
                continue
            cur = self._read_nav_history_sync(session)
            if cur is None:
                continue
            prev = self._nav_history_state.get(key)
            self._nav_history_state[key] = cur
            if prev is None:
                # No earlier snapshot — first navigation observed on this page.
                continue
            prev_index = int(prev["index"])
            cur_index = int(cur["index"])
            kind = ""
            if cur_index < prev_index:
                kind = "browser_back"
            elif (
                cur_index > prev_index
                and 0 <= cur_index < len(prev["entries"])
                and cur_index < len(cur["entries"])
                and str(prev["entries"][cur_index]) == str(cur["entries"][cur_index])
            ):
                # Moved forward into a slot the previous snapshot already occupied with the
                # same URL — a real history forward. A fresh link click truncates forward
                # entries and lands on a NEW url, so it fails this equality test.
                kind = "browser_forward"
            to_url = str(cur["entries"][cur_index]) if 0 <= cur_index < len(cur["entries"]) else ""
            from_url = str(prev["entries"][prev_index]) if 0 <= prev_index < len(prev["entries"]) else ""
            if from_url and is_blank_url(from_url):
                # A panel tab starts on its internal marker page (about:blank?conxa_run=...); the
                # recording should say what a browser would — the tab was blank.
                from_url = "about:blank"
            if not kind:
                # Not a Back/Forward. If the page itself never asked to navigate (no
                # Page.frameRequestedNavigation since the last check), the browser did this on
                # its own — the user retyped the address bar, used a bookmark, etc. Nothing else
                # in the recording will ever reproduce that, so it needs its own explicit step.
                requested_at = self._nav_pending_renderer_initiated.pop(key, None)
                committed_at = self._nav_committed_at.pop(key, None) or time.monotonic()
                renderer_initiated = (
                    requested_at is not None
                    and 0 <= (committed_at - requested_at) <= self._NAV_RENDERER_INITIATED_TTL_S
                )
                same_document = key in self._nav_same_document
                same_document_type = self._nav_same_document_type.pop(key, "")
                self._nav_same_document.discard(key)
                interacted_at = self._last_interaction_at.get(key)
                after_interaction = (
                    interacted_at is not None
                    and -1.0 <= (committed_at - interacted_at) <= self._NAV_INTERACTION_WINDOW_S
                )
                if not to_url or to_url == from_url or is_blank_url(to_url):
                    continue
                if renderer_initiated:
                    # The page's own navigation right after the person's action (a link, "Log out"): that action
                    # is already a step, but the page it unloaded can no longer report where it landed (bridge.js
                    # samples "after" from the old document). Tell that step here, queued behind it.
                    if after_interaction and not same_document:
                        self._pending_payloads.put(({"_landing": {"from_url": from_url, "to_url": to_url}}, page, None))
                    continue
                # Not requested by the page through CDP, but a SPA route change or a navigation
                # right after a click/submit is still that action's EFFECT, not something the
                # user did on their own. Kept as evidence (cause="action") so the compiler can
                # fold it into the action's post-condition instead of replaying the URL.
                payload = {"from_url": from_url, "to_url": to_url}
                last_manual = self._nav_last_manual.get(key)
                # cause_source says how the tag was decided: "browser" = the browser reported it (a
                # history-API route change is by definition the page's doing); "clock" = a time window
                # (_NAV_INTERACTION_WINDOW_S), the fallback until the browser can tell us. The compile
                # ledger repeats it so a clock-decided drop is visible and countable.
                payload["cause_source"] = "clock"
                transition = str(cur.get("transition") or "")
                if same_document and same_document_type == "historyApi":
                    payload["cause"] = "action"
                    payload["cause_source"] = "browser"
                elif transition in self._BROWSER_UI_TRANSITIONS and not same_document:
                    # The browser itself says the person typed this address (or picked a bookmark): it is theirs,
                    # however soon after a click it came. A click's own redirect keeps the click's transition
                    # ("link", "form_submit"), so it never lands here. The clock below is only for when the
                    # browser does not say.
                    payload["cause"] = "user"
                    payload["cause_source"] = "browser"
                elif same_document or after_interaction:
                    payload["cause"] = "action"
                elif (
                    last_manual is not None
                    and last_manual[0] == from_url
                    and 0 <= (committed_at - last_manual[1]) <= self._NAV_INTERACTION_WINDOW_S
                    and (interacted_at is None or interacted_at < last_manual[1])
                    and same_host(from_url, to_url)
                ):
                    payload["cause"] = "redirect"
                else:
                    payload["cause"] = "user"
                typed_url = str(cur.get("typed_url") or "")
                typed_parts = urlsplit(typed_url)
                if (
                    payload["cause"] == "user" and transition in self._BROWSER_UI_TRANSITIONS
                    and typed_url != to_url and typed_parts.scheme in ("http", "https")
                    and not (typed_parts.username or typed_parts.password)
                    and scrub_url(to_url, self._secret_hashes) != to_url
                ):
                    # The site answered the address the person typed with one holding a hidden value (MD-30). Kept only
                    # then, as the compiler opens it only then: the recording syncs.
                    payload["typed_url"] = typed_url
                self._nav_last_manual[key] = (to_url, committed_at)
                self._enqueue_synthetic("manual_navigate", json.dumps(payload), src_page=page)
                continue
            self._nav_pending_renderer_initiated.pop(key, None)
            committed_at = self._nav_committed_at.pop(key, None) or time.monotonic()
            same_document = key in self._nav_same_document
            self._nav_same_document.discard(key)
            # A page's own script going back and forward as it closes a notice or a panel (T-BUG-29): the same
            # document, right after the person's click. A step comes only from what the person did.
            # shortcut: a Back pressed within 1.5 s of a click inside one single-page app is dropped too.
            interacted_at = self._last_interaction_at.get(key)
            if same_document and interacted_at is not None and -1.0 <= committed_at - interacted_at <= self._NAV_SCRIPT_HISTORY_S:
                continue
            self._enqueue_synthetic(
                kind,
                json.dumps({"from_url": from_url, "to_url": to_url}),
                src_page=page,
            )

    def _tab_context_for_page(self, page: Any | None) -> dict[str, Any]:
        return self._tab_context_for_tab_id(self._tab_id_for_page(page))

    def _tab_context_for_tab_id(self, tab_id: str | None) -> dict[str, Any]:
        tab_id = tab_id or "tab_0"
        meta = self._tab_meta.get(tab_id, {})
        return {
            "id": tab_id,
            "index": meta.get("index", 0),
            "opened_by": meta.get("opened_by", "initial"),
            "opener_tab": meta.get("opener_tab"),
            # This tab's own last-known URL — not the session-wide current_url, which is
            # shared across every open tab and gets clobbered by whichever page navigated
            # most recently (e.g. a popup on another tab), mislabeling this tab's steps.
            "url": meta.get("last_url") or self.current_url,
        }
