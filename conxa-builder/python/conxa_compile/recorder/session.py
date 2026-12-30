"""Playwright-backed recording session (Phase 1 — capture only, no execution)."""

from __future__ import annotations

import asyncio
import json
import os
import threading
import time
import uuid
import zipfile
from dataclasses import dataclass, field
from datetime import datetime
from pathlib import Path
from queue import Empty, SimpleQueue
from typing import Any

if os.environ.get("SKILL_ENVIRONMENT") == "production" or os.environ.get("RENDER"):
    os.environ.setdefault("PLAYWRIGHT_BROWSERS_PATH", "0")

from playwright.sync_api import sync_playwright

from conxa_core.config import settings
from conxa_core.models.events import RecordedEvent
from conxa_compile.sign_in import signin_names
from conxa_compile.sign_in.saved_session import read_state


from conxa_compile.recorder import host_view
from conxa_compile.recorder.dialog_server import DIALOG_OVERRIDE_SCRIPT_TEMPLATE, DialogSyncServer
from conxa_compile.recorder.frame_utils import (
    _frame_parent,
    _frame_url,
    _load_bridge_script,
    format_startup_error,
    is_blank_url,
    LoginFlowTracker,
)
from conxa_compile.recorder.screencast_video import ScreencastVideo
from conxa_compile.recorder.session_common import (
    _NO_PAGES_GRACE_TICKS, _add_journey_host, _quiet_target_closed_exception_handler,
)
from conxa_compile.recorder.session_video import _VideoMixin
from conxa_compile.recorder.session_auth import _AuthMixin
from conxa_compile.recorder.session_pages import _PagesMixin
from conxa_compile.recorder.session_bridge import _BridgeMixin
from conxa_compile.recorder.session_payloads import _PayloadsMixin
from conxa_compile.recorder.session_files import _FilesMixin
from conxa_compile.recorder.session_dialogs import _DialogsMixin


@dataclass
class RecordingSession(
    _VideoMixin,
    _AuthMixin,
    _PagesMixin,
    _BridgeMixin,
    _PayloadsMixin,
    _FilesMixin,
    _DialogsMixin,
):
    """
    Owns one browser context + page, drains in-page events into structured JSON.

    Threading: Playwright calls `expose_binding` from the driver thread; we forward
    payloads into an asyncio.Queue via call_soon_threadsafe for a single consumer.
    """

    session_id: str
    start_url: str = "about:blank"
    data_root: Path = field(default_factory=lambda: settings.data_dir)
    storage_state_path: str = ""  # if set, browser context is restored from this Playwright storage_state file
    storage_state_autosave_path: str = ""  # if set, periodically persist context storage_state while open
    # Video recording is MANDATORY for non-auth sessions; no flag to disable.
    # auth_mode sessions are exempt (no video, no bridge, no events — see auth_mode field).
    _video_session_start: float = 0.0  # monotonic time when recording started; events.timestamp_ms is relative to this
    _video_session_start_wall_ms: int = 0  # wall-clock ms-since-epoch at video start (for ISO timestamp → relative ms conversion)
    _playwright: Any = None
    _browser: Any = None
    _context: Any = None
    _page: Any = None
    _thread: threading.Thread | None = None
    _lock: threading.Lock = field(default_factory=threading.Lock)
    _stop_requested: threading.Event = field(default_factory=threading.Event)
    _discard: bool = False  # stop(discard=True): nothing of this recording is kept
    _startup_done: threading.Event = field(default_factory=threading.Event)
    _startup_error: str = ""
    _seq: int = 0
    _materialized: list[RecordedEvent] = field(default_factory=list)
    _pending_payloads: SimpleQueue = field(default_factory=SimpleQueue)
    # BUILD-80: every step the page sends carries (bridge, seq). A number missing from 1..N for a bridge, or a
    # flush that names a number never received, is a step that was lost on the way; `_capture_gaps` lists them
    # (value-free) for recorder_diag.json and for the plain-words notice after the recording is saved.
    _seen_seqs: dict[str, set[int]] = field(default_factory=dict)
    _flush_last_seq: dict[str, int] = field(default_factory=dict)  # highest step number a bridge said it issued at Stop
    _capture_gaps: list[dict] = field(default_factory=list)
    # Hashes of what the person typed into password-like boxes (bridge.js reports only the hash). Kept in memory, never
    # written: every address this session saves has a query value equal to one of them redacted (conxa_core.redact).
    _secret_hashes: set[str] = field(default_factory=set)
    # True: attach to the panel run whose id is session_id and which already holds a replayed page
    # (re-record from a step), instead of creating a view. See host_view.adopt.
    adopt: bool = False
    _held_payload: Any = None  # a popup event waiting for its tab to be registered (see _next_payload_sync)
    # BUILD-38: pause/resume. While paused, payloads are stamped at enqueue time (not at drain
    # time — the queue can lag behind the page by a few ticks, and a resume must not replay what
    # happened during the pause) and dropped by _consume_payload_sync.
    _paused: bool = False
    # Optional callback(event: RecordedEvent) fired after each event is materialized, so the
    # Studio can show a live "captured so far" list. Never raises into the recorder.
    event_hook: Any = None
    _last_enqueue_at: float = 0.0
    _last_storage_state_save_at: float = 0.0
    _last_url_sweep_at: float = 0.0
    _last_connectivity_check_at: float = 0.0
    _bridge_script: str = ""
    _bridge_install_error_keys: set[str] = field(default_factory=set)
    _frame_diag_seen: set[str] = field(default_factory=set)
    _traces: list[dict] = field(default_factory=list)
    _frame_snapshots: list[dict] = field(default_factory=list)
    # Event-driven (not sampled) frame attach/navigate/detach log — complements the periodic
    # _frame_snapshots, which only sees a frame if it's still around at the ~1s sample tick.
    # This catches a frame that attaches and detaches faster than any polling interval.
    _frame_lifecycle: list[dict] = field(default_factory=list)
    # When each data-changing request (POST/PUT/PATCH/DELETE) left a recorded page: {"t": epoch ms, "method"}, plus, for
    # one sent to the page's own site, "route" ("/files/:id": the path with every per-run part replaced; no host, query or
    # body) and "status" once answered. Written as requests.json; the compiler reads which step sent work to the app
    # (an upload whose file pick sent nothing and whose Upload button did, compiler/effects.py::choose_file_presses) and
    # which address the app answered on (effects.py::sent_routes).
    _mutating_requests: list[dict] = field(default_factory=list)
    _unanswered_mutations: dict[Any, dict] = field(default_factory=dict)
    # Page-load requests not yet answered with a page, by URL: one of them may turn out to be a download
    # (see _download_started_at).
    _nav_requests: dict[str, Any] = field(default_factory=dict)
    # Pages to look at once loaded: a link can open a file in a tab instead of downloading it (_save_opened_files_sync).
    # id(page) -> (page, when it arrived). And the file each page is showing: id(page) -> {"url", "at", "saved", "posted"}.
    # _page_answers: the latest answers to page loads, newest last.
    _maybe_files: dict[int, tuple[Any, datetime]] = field(default_factory=dict)
    _opened_files: dict[int, dict[str, Any]] = field(default_factory=dict)
    _page_answers: list[Any] = field(default_factory=list)
    # Wall-clock (monotonic) of each frame's most recent attach/navigate event, keyed by Python
    # object identity (stable for the frame's lifetime, unlike its URL which is empty mid-
    # transition). Used to defer bridge-install checks away from the exact instant a frame is
    # least stable — see _BRIDGE_INSTALL_SETTLE_S.
    _frame_last_transition_ts: dict[int, float] = field(default_factory=dict)
    # Per frame (by object identity): when the page itself last said "bridge installed" (bridge.js
    # announces over the binding), and the install check's (failures so far, do-not-retry-before).
    _bridge_ready_at: dict[int, float] = field(default_factory=dict)
    _bridge_probe_state: dict[int, tuple[int, float]] = field(default_factory=dict)
    # The slowest install checks seen (ms, frame url), kept for recorder_diag.json: the sync API has
    # no timeout, so a check that takes long is the early sign of one that will never return.
    _slow_frame_probes: list[dict[str, Any]] = field(default_factory=list)
    _pump_tick: int = 0
    _no_pages_streak: int = 0
    # Sign-in state for the recording drop (see frame_utils.LoginFlowTracker) and what it dropped,
    # written to login_drops.json so the compile report can say so. Never holds a typed value.
    _login_flow: LoginFlowTracker = field(default_factory=LoginFlowTracker)
    _login_drops: list[dict[str, Any]] = field(default_factory=list)
    # Where the person signed in (address only, no query), so the app can ask to add the site to the group. Never in the compile ledger.
    _login_sites: list[dict[str, str]] = field(default_factory=list)
    binding_errors: list[str] = field(default_factory=list)
    browser_open: bool = False
    ended_by_user: bool = False
    wait_for_url: str = ""
    reached_wait_url: bool = False
    auth_mode: bool = False  # skip bridge/events — only capture storage state
    capture_hover: bool = False  # opt-in per recording — hover signals are noisy, off by default
    # auth_mode only: screen rect {x, y, width, height} (DIPs) to open the login window at, so
    # Studio can dock it beside the Applications column. None = the browser's own default placement.
    window_rect: dict | None = None
    # What the browser panel titles this run's view (the app's name for a sign-in).
    label: str = ""
    # Record inside Build Studio's browser panel (host_view.py) instead of launching Chromium.
    # Decided once, in SessionRegistry.create. What changes when True, all in this file:
    #   - the page is a panel view found by marker; the context is Electron's one shared CDP
    #     context, so only the run's own pages (_run_page_ids, from the panel's `targets`) are
    #     recorded, and the binding + scripts are installed per run page, never context-wide;
    #   - video is our own screencast per tab (screencast_video.py), not record_video_dir;
    #   - storage state is seeded/captured through the run's pages (host_view), not the context;
    #   - teardown disconnects and asks the panel to close the run instead of closing a browser;
    #   - a sign-in (auth_mode) is a `signin` run at the pane's own size, and learn_auth's LIVE
    #     capture uses a background tab of the run (_embedded_live_observation_sync).
    embedded: bool = False
    _run_page_ids: set[int] = field(default_factory=set)
    _foreign_page_ids: set[int] = field(default_factory=set)
    _page_target_ids: dict[int, str] = field(default_factory=dict)
    _run_pages_open: set[int] = field(default_factory=set)
    _screencasts: dict[int, ScreencastVideo] = field(default_factory=dict)
    _dialog_script: str = ""
    # auth_mode only: set the moment a storage-state save actually succeeds, so the
    # caller can tell "browser closed after a session was saved" from "closed with
    # nothing captured" (see cmd_finish_group_app_auth). Distinct from reached_wait_url,
    # which requires a configured success_url match — this fires on any successful save.
    auth_captured: bool = False
    # auth_mode only: the last URL an off-start-page autosave fired for, so the ~1s URL
    # sweep below saves once per post-login navigation rather than repeatedly.
    _auth_saved_url: str = ""
    current_url: str = ""
    # website -> the first page reached on it after its sign-in page; a recording learns that site's check there.
    signed_in_pages: dict[str, str] = field(default_factory=dict)
    _login_urls: set[str] = field(default_factory=set)
    # auth_mode only: every distinct host the login tab's own page visited, each once in first-visit
    # order, at most _JOURNEY_HOSTS_MAX (e.g. ["app.acme.com", "accounts.google.com"]) — stored on the
    # learned definition (auth_learning.learn's journey_hosts) but never consulted by evaluate();
    # handlers/groups.py::_learned_success_url reads it to accept a signed-in page on another host. ponytail: main-tab host list only, not a full per-tab/per-popup graph — good
    # enough to explain a cross-host SSO hop; widen if a real multi-tab flow needs more detail.
    journey_hosts: list[str] = field(default_factory=list)
    _journey_last_url: str = ""
    # Cross-thread bridge for learn_auth() (see its own docstring below) — same polling-flag
    # pattern as _stop_requested/_startup_done above: the recorder THREAD (not the caller's
    # asyncio loop) is the only thread allowed to touch self._context/self._playwright, so a
    # request/result pair plus an Event is how the async method hands work to that thread and
    # waits for it.
    _learn_auth_pending: dict | None = None
    _learn_auth_done: threading.Event = field(default_factory=threading.Event)
    _learn_auth_result: tuple = (None, "")
    # Phase 2: dedup state for DOM snapshots. Maps short bridge signature -> snapshot_ref.
    _snapshot_refs_by_sig: dict[str, str] = field(default_factory=dict)
    _last_snapshot_hash: str = ""
    # Per-session workspace downloads land in during recording — mirrors the runtime's
    # runs/{runId}/ (see _run_sync_recorder). None for auth_mode sessions, which never record.
    _downloads_dir: Path | None = None
    _taken_download_names: set[str] = field(default_factory=set)
    # Folder to default the Studio's file-pick dialog to — the most recent download's folder
    # (or its zip-extract folder), falling back to _downloads_dir. See _on_download/_on_file_chooser.
    _last_download_dir: Path | None = None
    # Set by the caller (handlers/session.py) before start(): (request_id, default_dir, multiple) -> None.
    # Invoked from the Playwright driver thread when a native file-chooser dialog would otherwise
    # open — see _on_file_chooser. None means no interception request is dispatched anywhere.
    on_file_picker_request: Any = None
    _pending_file_chooser: Any = None  # (request_id, chooser) for the one outstanding pick
    _file_pick_results: SimpleQueue = field(default_factory=SimpleQueue)
    # Set from any thread by request_capture(); applied by the pump loop, the only thread allowed
    # to touch Playwright pages. None = nothing pending.
    _capture_pending: bool | None = None
    _capture_on: bool = False
    _capture_shape: str = "value"   # "rows": the click picks a whole table or list
    _zip_downloads: dict[str, dict[str, Any]] = field(default_factory=dict)
    _pending_file_pick: dict[str, Any] | None = None
    # Set by the caller (handlers/session.py) before start(): (request_id, dialog_type, message,
    # default_value) -> None. Invoked from the Playwright driver thread when a native JS dialog
    # (alert/confirm/prompt) opens — see _on_dialog. None means no interception request is
    # dispatched anywhere (auto-accept with no captured text, the old behavior).
    on_js_dialog_request: Any = None
    # Set by the caller before start(): (request_id) -> None. Fired when a dialog left
    # unanswered too long is auto-accepted by _drain_js_dialog_sync's timeout fallback, so the
    # Studio can close a modal that would otherwise sit there forever.
    on_js_dialog_cancelled: Any = None
    # Set by the caller before start(): (request_id) -> None. Fired once a human-answered dialog
    # has actually been accepted/dismissed AND _bring_dialog_page_to_front_sync has run — not
    # when resolve_js_dialog() is merely called. The Studio RPC handler acks resolve_js_dialog
    # the instant the answer is queued, well before this pump-loop tick processes it; if the
    # Studio dropped its own always-on-top pin on that early ack, neither window would hold real
    # OS focus and the human's next click would land on nothing. Waiting for this event before
    # unpinning is what actually hands focus back to the recording browser.
    on_js_dialog_resolved: Any = None
    # (request_id, dialog, type, message, opened_at_monotonic, src_page) for the one outstanding
    # dialog. A JS dialog blocks the page's renderer thread until accept()/dismiss() is called,
    # so only one can ever be pending at a time.
    _pending_dialog: Any = None
    _dialog_results: SimpleQueue = field(default_factory=SimpleQueue)
    # Local HTTP server that answers window.alert/confirm/prompt via the page-side override
    # injected in _run_sync_recorder — see dialog_server.py's module docstring for why: the
    # CDP-based path above still exists (for beforeunload, which isn't overridable this way),
    # but a slow-answered alert/confirm/prompt held open via CDP could be resolved by Chromium
    # itself before our own accept() call reached it. None outside a non-auth_mode recording.
    _dialog_server: DialogSyncServer | None = None
    # (accepted, dialog_type, message, text, href) tuples queued by the dialog-server callbacks
    # (foreign thread) for _drain_dialog_server_events_sync (driver thread) to turn into
    # recorded dialog_accept/dialog_dismiss steps.
    _dialog_server_events: SimpleQueue = field(default_factory=SimpleQueue)
    _last_snapshot_ref: str = ""
    # What each recently left document said as it was left (bridge.js resultSignature lines), by its doc id. Memory
    # only, never saved: it tells which words on the next page are new (_apply_arrival_sync).
    _doc_results: dict[str, list[str]] = field(default_factory=dict)
    # The settled words of the last document that arrived on each tab, until the step that led there can take them.
    _pending_arrivals: dict[str, dict[str, Any]] = field(default_factory=dict)
    # A11y capture: one-strike degradation if slow (> 500ms).
    _last_a11y_capture_time: float = 0.0
    _a11y_skip_count: int = 0
    _a11y_capture_error_logged: bool = False
    # Multi-tab identity: Page (by object identity) -> "tab_0", "tab_1", ... in discovery order.
    # Populated only from the pump loop (Playwright calls are unsafe inside expose_binding
    # callbacks — see _binding_sink_sync). tab_0 is always the initial page, so single-tab
    # recordings are unaffected.
    _tab_ids: dict[int, str] = field(default_factory=dict)
    _tab_pages: dict[str, Any] = field(default_factory=dict)
    _tab_meta: dict[str, dict[str, Any]] = field(default_factory=dict)
    _tab_seq: int = 0
    # (when, page) of each new-tab press on a link not yet matched to the tab it opened (bridge.js recordNewTabPress).
    _new_tab_presses: list[tuple[float, Any]] = field(default_factory=list)
    # Pages seen via context "page" event but not yet registered by the pump loop
    # (Playwright calls on them must wait for the pump thread).
    _unregistered_pages: list[Any] = field(default_factory=list)
    # Browser Back/Forward capture. The injected bridge only sees in-page DOM events —
    # pressing the browser Back button produces none, so history navigations used to be
    # invisible to recordings (replay then guessed URLs instead of reproducing what the
    # user did). Each page gets its own CDP session; after every main-frame navigation we
    # compare Page.getNavigationHistory against that page's previous snapshot:
    #   currentIndex decreased                          -> browser_back
    #   moved forward into an entry that already existed -> browser_forward (URL at the new
    #                                                      index must equal the stale entry,
    #                                                      so a fresh link click that merely
    #                                                      truncated forward entries is NOT
    #                                                      misread as a forward)
    #   anything else, renderer-initiated                 -> normal navigation (a click/submit/
    #                                                      script the recording already captured
    #                                                      as its own step), no event
    #   anything else, NOT renderer-initiated              -> manual_navigate (user typed a new
    #                                                      URL / used a bookmark — nothing else
    #                                                      in the recording would ever reproduce
    #                                                      it), see _nav_pending_renderer_initiated
    # Checks are deferred to the pump loop via _nav_check_pages (CDP calls are unsafe inside
    # Playwright event callbacks — same reentrancy rule as _binding_sink_sync). Strictness
    # principle: a missed Back degrades to the old behavior; a false positive corrupts replay.
    _nav_cdp_sessions: dict[int, Any] = field(default_factory=dict)
    _nav_history_state: dict[int, dict[str, Any]] = field(default_factory=dict)
    _nav_check_pages: list[Any] = field(default_factory=list)
    # Set to the request's monotonic timestamp by the CDP "Page.frameRequestedNavigation"
    # event, which CDP only fires for navigations the *page itself* initiates (link click,
    # form submit, script) — never for ones the browser initiates (address bar edit,
    # bookmark, our own goto()). Consumed and cleared the next time this page's navigation
    # is classified in _drain_nav_history_checks_sync. A requested navigation that never
    # commits (e.g. a submit button whose handler calls preventDefault) leaves this stale
    # until some later, unrelated navigation is classified — the timestamp lets that check
    # tell "this request just committed" apart from "this request was abandoned ages ago."
    _nav_pending_renderer_initiated: dict[int, float] = field(default_factory=dict)
    # A requested navigation must commit within this long to count as the cause of the
    # next observed navigation; real link/form/script navigations commit far faster.
    _NAV_RENDERER_INITIATED_TTL_S = 10.0
    # When each page's last main-frame navigation COMMITTED (stamped in _on_page_navigated), so the
    # TTL above is judged against the commit, not against whenever the pump loop gets around to
    # draining the check (a slow server or a busy pump used to push a real click past the old 2 s).
    _nav_committed_at: dict[int, float] = field(default_factory=dict)
    # Pages that saw a same-document navigation (pushState/replaceState/hash) since the last
    # check. CDP never fires frameRequestedNavigation for those, so without this a SPA router
    # redirect after a click was indistinguishable from the user retyping the address bar.
    # ponytail: a user typing a hash-only URL by hand also lands here; rare, accepted.
    _nav_same_document: set[int] = field(default_factory=set)
    # CDP's navigationType for that same-document change: "historyApi" (pushState/replaceState, the
    # page's own doing), "fragment" (a #hash, which a person can also type) or "other".
    _nav_same_document_type: dict[int, str] = field(default_factory=dict)
    # When the page last reported a user interaction (click, submit, typing, ...) through the
    # bridge — a navigation committing shortly after one is the interaction's effect.
    _last_interaction_at: dict[int, float] = field(default_factory=dict)
    # Navigation transition types that mean the person reached the page through the browser's own UI.
    _BROWSER_UI_TRANSITIONS = frozenset({"typed", "address_bar", "auto_bookmark", "generated", "keyword", "keyword_generated"})
    _NAV_INTERACTION_WINDOW_S = 5.0
    _NAV_SCRIPT_HISTORY_S = 1.5
    # Where each page's last emitted manual_navigate landed and when it committed. A browser-made
    # navigation that starts there, on the same site, with nothing done since, is the site moving
    # on by itself (cause="redirect"), not an address the person typed.
    _nav_last_manual: dict[int, tuple[str, float]] = field(default_factory=dict)
    _INTERACTION_ACTIONS = frozenset({
        "click", "dblclick", "right_click", "type", "fill", "select", "select_option",
        "set_checkbox", "set_radio", "date_pick", "keyboard_shortcut", "submit", "drag_drop",
        "upload", "upload_intent", "extract",
    })

    def _shutdown_playwright_sync(self) -> None:
        if self._dialog_server is not None:
            self._dialog_server.stop()
            self._dialog_server = None
        if self.embedded:
            # The views are the panel's: stop the videos while their pages still exist, then
            # disconnect (browser.close() on a CDP connection only disconnects, and drops the
            # run pages' scripts with it) and ask the panel to close the run.
            try:
                self._finalize_video_file_sync()
            except Exception as exc:  # noqa: BLE001
                self.binding_errors.append(f"video_finalize_error: {exc!s}")
            self._context = None
            if self._browser is not None:
                try:
                    self._browser.close()
                except Exception:  # noqa: BLE001
                    pass
                self._browser = None
            if self._playwright is not None:
                self._playwright.stop()
                self._playwright = None
            host_view.release(self.session_id)
            self._page = None
            self._nav_cdp_sessions.clear()
            self._nav_history_state.clear()
            self._nav_check_pages.clear()
            self._nav_committed_at.clear()
            self._nav_same_document.clear()
            self._last_interaction_at.clear()
            self._nav_last_manual.clear()
            return
        if self._context is not None:
            self._context.close()
            self._context = None
        if self._browser is not None:
            self._browser.close()
            self._browser = None
        if self._playwright is not None:
            self._playwright.stop()
            self._playwright = None
        self._page = None
        self._nav_cdp_sessions.clear()
        self._nav_history_state.clear()
        self._nav_check_pages.clear()
        self._nav_committed_at.clear()
        self._nav_same_document.clear()
        self._last_interaction_at.clear()
        self._nav_last_manual.clear()
        try:
            self._finalize_video_file_sync()
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"video_finalize_error: {exc!s}")

    # ── Embedded (browser panel) recording ─────────────────────────────────────────────────────

    def _compute_event_timestamp_ms(self, action: dict[str, Any], tab_id: str | None = None) -> int | None:
        """Convert ISO 8601 action.timestamp to ms offset from that tab's own video start.

        Each tab's video starts at a different wall-clock moment (whenever that page opened),
        so the offset must be relative to the tab that produced the event, not the session's
        first tab — otherwise a second tab's frame extraction cuts at the wrong timestamp
        entirely. Falls back to the session-wide start (tab_0's start, identical value) when
        tab_id is unknown, which keeps single-tab recordings byte-identical to before.
        """
        ts_iso = str((action or {}).get("timestamp") or "")
        if not ts_iso:
            return None
        try:
            from datetime import datetime, timezone
            # Bridge.js produces e.g. "2025-02-15T14:32:10.123Z" — replace Z with +00:00 for fromisoformat
            iso_clean = ts_iso.replace("Z", "+00:00")
            dt = datetime.fromisoformat(iso_clean)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            wall_ms = int(dt.timestamp() * 1000)
            tab_meta = self._tab_meta.get(tab_id or "") if tab_id else None
            start_wall_ms = (
                tab_meta.get("video_start_wall_ms") if tab_meta else None
            ) or self._video_session_start_wall_ms
            offset = wall_ms - start_wall_ms
            return max(0, offset)
        except (ValueError, TypeError):
            return None

    def _idle_sync(self, seconds: float) -> None:
        """The pump loop's pause between ticks. Playwright's sync API only takes in the browser's
        events (a navigation, a new page) while this thread is inside a Playwright call; a recording
        makes plenty each tick, but a sign-in makes none, so its page.url stayed on the login page
        forever — nothing saved on leaving it, success_url never matched, and the conversation could
        never notice the person had signed in. Waiting through the page keeps the events flowing."""
        if self.auth_mode and self._page is not None:
            try:
                self._page.wait_for_timeout(seconds * 1000)
                return
            except Exception:  # noqa: BLE001 — the page closed under us: a plain pause
                pass
        time.sleep(seconds)

    # HubSpot-style embedded panels (e.g. the "Create Contact" object-builder-ui iframe) can
    # churn through several attach/navigate/detach cycles before settling — confirmed via
    # recorder_diag.json's bridge_attempt log across several real recordings: the same frame
    # fails every single check ("Frame was detached"/"Execution context was destroyed") for its
    # entire practical interactive lifetime, only happening to stabilize right as the session
    # ends, too late for anything typed earlier to have been captured. A single check racing
    # that churn has no better than a coin-flip's chance of landing inside a stable window; a
    # short in-place retry loop does, since the churn cycle itself is typically tens of
    # milliseconds — much shorter than the ~200ms gap between external pump ticks/frame events.
    _BRIDGE_INSTALL_MAX_ATTEMPTS = 5
    _BRIDGE_INSTALL_RETRY_DELAY_S = 0.05
    # How long to stay away from a frame after it attaches/navigates before calling
    # frame.evaluate() into it at all. Playwright's sync-API evaluate() has no timeout and is
    # thread-affine (no safe cross-thread watchdog is possible), so a call that lands on a frame
    # mid-churn can hang the recorder's single pump thread forever with no exception raised —
    # confirmed across multiple real HubSpot recordings where the whole recorder went silent the
    # instant a check landed right on/near an attach event for a heavy, rapidly re-parenting
    # iframe. bridge.js's own add_init_script + in-page Document.prototype reinstall patch already
    # handle injection with zero Python round-trip, so this polling check is only a backstop —
    # there's no real cost to letting a freshly-transitioned frame settle first.
    #
    # 0.3s was tried first and wasn't enough — real recordings show HubSpot's object-builder-ui
    # panel can keep re-navigating/re-parenting for several seconds before settling (one session's
    # bridge_attempt log showed ~38 failed attempts before it ever stabilized), and even a
    # deliberately slow, ~52s-paced recording attempt never recovered on its own afterward. Widened
    # to 2.5s to clear that window; _on_frame_navigated refreshes the timestamp on every further
    # navigation, so a frame still actively churning keeps deferring rather than getting checked
    # exactly once at a fixed offset from its first attach.
    _BRIDGE_INSTALL_SETTLE_S = 2.5

    # How the pump decides whether a frame needs an install check at all. The sync Playwright API
    # cannot bound a call that lands on a churning frame, so the policy is to make fewer of them:
    #  * a frame whose page announced "bridge installed" (bridge.js, over the binding) since its last
    #    transition is not touched, and is re-checked only every _BRIDGE_RECHECK_S as a backstop;
    #  * a check that finds the bridge healthy counts as an announcement;
    #  * a check that fails backs off (0.5s, 1s, 2s, then every 4s) instead of retrying every tick.
    _BRIDGE_RECHECK_S = 15.0
    _BRIDGE_BACKOFF_BASE_S = 0.5
    _BRIDGE_BACKOFF_CAP_S = 4.0

    POPUP_TAB_WAIT_S = 0.5

    async def start(self) -> None:
        self._stop_requested.clear()
        self._startup_done.clear()
        self._startup_error = ""
        self.browser_open = False
        self.ended_by_user = False
        self._thread = threading.Thread(target=self._run_sync_recorder, daemon=True)
        self._thread.start()

        while not self._startup_done.is_set():
            await asyncio.sleep(0.05)

        if self._startup_error:
            raise RuntimeError(self._startup_error)

    def _on_browser_disconnected(self) -> None:
        self.browser_open = False
        self.ended_by_user = True
        self._stop_requested.set()

    _STOP_BARRIER_MAX_S = 10.0  # the longest Stop waits for frames to hand over their steps
    # The longest the final drain runs at all. A page that keeps sending messages never lets the queue go idle, and
    # an endless drain left the pane open and the video unwritten until the pane was closed (BUILD-93 (20)).
    _STOP_DRAIN_MAX_S = 20.0
    # How long Stop waits for teardown (drain, video, closing the pane). Past it, Stop fails instead of
    # letting the recording be reported saved while its video is still being written.
    _STOP_JOIN_MAX_S = 300.0

    A11Y_CAPTURE_TIMEOUT_MS = 2000

    @staticmethod
    def _zip_extract_dir(zip_path: Path) -> Path:
        """Return the folder containing extracted files (unwrap one wrapping dir).

        Mirrors page/uploads.js::extractZipOnce so record and replay behave identically.
        """
        dest = zip_path.with_suffix("")
        if not dest.exists():
            with zipfile.ZipFile(zip_path) as zf:
                zf.extractall(dest)
            dest.mkdir(parents=True, exist_ok=True)
        entries = list(dest.iterdir())
        if len(entries) == 1 and entries[0].is_dir():
            return entries[0]
        return dest

    @staticmethod
    def _extract_zip_once(zip_path: Path) -> list[str]:
        """Extract a downloaded zip into a sibling folder and return its top-level filenames.

        Mirrors page/uploads.js::extractZipOnce so record and replay behave identically: same
        stem-named sibling folder, idempotent (a second download of the same name is a no-op
        here since the caller already gave it a unique name), and a single top-level wrapping
        folder inside the zip is unwrapped once so the returned names are the real files, not
        one subdirectory. Recorded here (not read from the zip at compile time) because compile
        can run in a different session/machine that no longer has this file on disk.
        """
        dest = RecordingSession._zip_extract_dir(zip_path)
        return sorted(p.name for p in dest.iterdir() if p.is_file())

    # ─── DialogSyncServer callbacks — run on the server's own per-request thread, NOT the ───
    # recorder's driver thread. Only Studio-notification calls (on_js_dialog_request/
    # _resolved/_cancelled — plain stdio JSON broadcasts, no Playwright involved) are safe to
    # make directly from here. Anything that touches a Playwright page object is queued onto
    # _dialog_server_events instead and drained on the driver thread by
    # _drain_dialog_server_events_sync, exactly like resolve_file_pick/_file_pick_results do
    # for the same reason elsewhere in this file.

    _MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})

    def _run_sync_recorder(self) -> None:
        try:
            import sys as _sys
            playwright_cm = sync_playwright()
            self._playwright = playwright_cm.start()
            # expose_binding's internal delivery of a __skillReport result back to the page
            # (asyncio.create_task(binding_call.call(...)) inside playwright's own dispatcher,
            # never awaited by our code) races the user closing the tab/browser mid-recording.
            # Losing that race raises TargetClosedError on an orphaned task, which asyncio logs
            # as "Task exception was never retrieved" — cosmetic, since our handler already ran;
            # only the result delivery back to the already-gone page failed. Silence just that.
            playwright_cm._loop.set_exception_handler(_quiet_target_closed_exception_handler)
            # Isolated per-session workspace, mirroring the runtime's runs/{runId}/ — downloads
            # taken during recording land here instead of nowhere durable.
            if not self.auth_mode:
                self._downloads_dir = self.data_root / "sessions" / self.session_id / "downloads"
                self._downloads_dir.mkdir(parents=True, exist_ok=True)
            if self.embedded:
                # Build Studio's own browser panel instead of a Chromium window (host_view.py).
                self._start_embedded_sync()
            else:
                launch_args = [
                    "--disable-blink-features=AutomationControlled",
                    "--disable-dev-shm-usage",
                    "--disable-session-crashed-bubble",
                    "--disable-infobars",
                    "--no-first-run",
                ]
                has_storage_state = bool(self.storage_state_path and Path(self.storage_state_path).is_file())
                ctx_kwargs: dict[str, Any] = {}
                if has_storage_state:
                    ctx_kwargs["storage_state"] = read_state(self.storage_state_path)  # opened in memory, never a plain file
                if self.auth_mode and self.window_rect:
                    r = self.window_rect
                    launch_args += [
                        f"--window-position={int(r['x'])},{int(r['y'])}",
                        f"--window-size={int(r['width'])},{int(r['height'])}",
                    ]
                    # Let the page fill the window instead of Playwright's fixed 1280x720 emulation.
                    ctx_kwargs["no_viewport"] = True
                if not self.auth_mode:
                    # Video recording is mandatory for non-auth sessions. Confirmed not the (sole)
                    # cause of recording-window flicker — disabling it during investigation did not
                    # eliminate the flicker, which came from the periodic storage_state autosave
                    # instead (see the pump-loop comment further down). Safe to keep enabled.
                    session_dir = self.data_root / "sessions" / self.session_id
                    session_dir.mkdir(parents=True, exist_ok=True)
                    ctx_kwargs["record_video_dir"] = str(session_dir)
                    ctx_kwargs["record_video_size"] = {"width": 1280, "height": 720}
                self._browser = self._playwright.chromium.launch(headless=False, args=launch_args)
                self._context = self._browser.new_context(**ctx_kwargs)
                self._browser.on("disconnected", lambda _: self._on_browser_disconnected())
                self.browser_open = True
                # Allow Chromium to steal the foreground on Windows despite focus-lock
                if _sys.platform == "win32":
                    try:
                        import ctypes
                        ctypes.windll.user32.AllowSetForegroundWindow(-1)
                    except Exception:
                        pass
                if not self.auth_mode:
                    import time as _time
                    self._video_session_start = _time.monotonic()
                    self._video_session_start_wall_ms = int(_time.time() * 1000)
                    self._bridge_script = _load_bridge_script(self.capture_hover)
                    self._context.expose_binding("__skillReport", self._binding_sink_sync)
                    self._context.add_init_script(self._bridge_script)
                    dialog_server = DialogSyncServer(
                        on_opened=self._on_dialog_server_opened,
                        on_answered=self._on_dialog_server_answered,
                        on_timed_out=self._on_dialog_server_timed_out,
                    )
                    self._dialog_server = dialog_server
                    self._context.add_init_script(
                        DIALOG_OVERRIDE_SCRIPT_TEMPLATE.replace("{PORT}", str(dialog_server.port))
                    )
                    self._context.on("page", self._on_context_page)
                    self._context.on("response", self._on_page_answer)
                    self._page = self._context.new_page()
                else:
                    # A sign-in only notes the user name typed, as hashes (signin_names.py).
                    self._context.expose_binding(signin_names.BINDING, self._on_sign_in_name_sync)
                    self._context.add_init_script(signin_names.SCRIPT)
                    self._context.on("page", self._attach_dialog_listener)  # every tab, sign-in popups included
                    self._page = self._context.new_page()
            try:
                if not self.adopt:  # an adopted page is already where the recording picks up
                    self._page.goto(self.start_url, wait_until="load", timeout=30000)
                self._remember_page_url_sync(self._page)
            except Exception as goto_err:
                self.binding_errors.append(f"navigation_error: {goto_err!s}")
            try:
                if not self.embedded:
                    self._page.bring_to_front()
            except Exception:
                pass
            if not self.auth_mode:
                page = self._active_page_sync()
                if page is not None:
                    self._ensure_bridge_installed_sync(page)
                    bridge_ok = page.evaluate("() => !!window.__SKILL_BRIDGE_V1__")
                    binding_ok = page.evaluate("() => typeof window.__skillReport === 'function'")
                    if not bridge_ok:
                        self.binding_errors.append("bridge_not_loaded_on_start_page")
                    if not binding_ok:
                        self.binding_errors.append("binding_not_available_on_start_page")
                    # Recomputed rather than reusing the `session_dir` local from the context-setup
                    # block above (same value; avoids depending on both `if not self.auth_mode:`
                    # blocks staying in lockstep across a method this long).
                    self._write_environment_sync(self.data_root / "sessions" / self.session_id, page)
                else:
                    self.binding_errors.append("start_page_closed")
            self._startup_done.set()

            while not self._stop_requested.is_set():
                # A held JS dialog blocks its page's renderer thread. Every other per-tick
                # Playwright call below (page.evaluate, bridge install, url reads, ...) would
                # hang against that blocked page and wedge this whole pump loop — which is the
                # only thing that can ever resolve the dialog. So while one is pending, do
                # nothing else this tick except try to resolve it.
                if self._pending_dialog is not None:
                    self._drain_js_dialog_sync()
                    time.sleep(0.2)
                    continue
                # Assign tab ids to any page not yet registered (new tab, popup, Ctrl+T) —
                # must happen before anything below reads self._tab_ids/_tab_meta.
                self._register_new_pages_sync()
                if not self.auth_mode:
                    # Independent of the CDP _pending_dialog machinery above — the dialog
                    # server (alert/confirm/prompt) resolves itself on its own thread the
                    # instant a human answers, unrelated to this loop's cadence; this just
                    # turns whatever landed in the queue since the last tick into recorded
                    # steps. See _drain_dialog_server_events_sync's docstring for why this
                    # can't be done directly from the dialog-server thread instead.
                    self._drain_dialog_server_events_sync()
                # Pump the Playwright sync driver so binding callbacks are delivered
                # continuously while recording (not only around teardown calls).
                # Skip in auth_mode — no bridge callbacks to pump.
                if not self.auth_mode:
                    for page in self._open_pages_sync():
                        if self._pending_dialog is not None and self._pending_dialog[5] is page:
                            # A dialog opened on exactly this page since the top-of-loop check
                            # a few lines up — skip every renderer-touching call against it this
                            # tick (bridge install, pump ping) so we don't reproduce the
                            # reentrancy deadlock that guard exists to prevent. See
                            # _pump_ping_sync's docstring for why the guard above alone isn't
                            # enough: this closes the same race for the page it just landed on.
                            continue
                        try:
                            self._log_bridge_attempt("<pump>", "tick_frame_check_begin")
                            self._ensure_bridge_installed_sync(page)
                            self._log_bridge_attempt("<pump>", "tick_page_eval_begin")
                            self._pump_ping_sync(page)
                            self._log_bridge_attempt("<pump>", "tick_page_eval_done")
                        except Exception as exc:  # noqa: BLE001
                            self.binding_errors.append(f"pump_error: {exc!s}")
                    # Take a lightweight frame topology snapshot every 5th tick (~1 s)
                    # so recorder_diag.json captures which iframes exist during recording,
                    # not just at session end when transient iframes may be gone.
                    self._pump_tick += 1
                    if self._pump_tick % 5 == 0 and len(self._frame_snapshots) < 300:
                        try:
                            page = self._active_page_sync()
                            if page is not None and not page.is_closed():
                                self._frame_snapshots.append({
                                    "ts": int(time.time() * 1000),
                                    "frames": [
                                        {
                                            "url": _frame_url(fr),
                                            "parent_url": _frame_url(_frame_parent(fr)) if _frame_parent(fr) else None,
                                        }
                                        for fr in list(getattr(page, "frames", []) or [])
                                    ],
                                })
                        except Exception:  # noqa: BLE001
                            pass
                # No periodic autosave here on purpose. context.storage_state() is a heavy,
                # all-at-once CDP call (every cookie + every page's localStorage), and calling
                # it repeatedly on a timer — even throttled to every 6s — was a confirmed source
                # of visible recording-window flicker (originally diagnosed in auth_mode, later
                # found to affect ordinary workflow recording too once autosave got wired on for
                # it). Authentication is pre-flight-only now: recording only needs to capture the
                # session state once, which happens at the two real signals that matter — reaching
                # the wait_for_url target (below) and session teardown (force=True at the end of
                # this method) — never on a blind timer.
                # Throttled to ~1s (like the connectivity check below) instead of every 0.2s
                # tick — reading page.url for every open page every tick is more CDP traffic
                # than this cheap bookkeeping needs, and it stacks with the other per-tick
                # checks to contribute to visible recording-window flicker.
                now_for_url_sweep = time.monotonic()
                if now_for_url_sweep - self._last_url_sweep_at >= 1.0:
                    self._last_url_sweep_at = now_for_url_sweep
                    self._log_bridge_attempt("<pump>", "tick_page_url_sweep_begin")
                    for page in self._open_pages_sync():
                        self._remember_page_url_sync(page)
                    self._log_bridge_attempt("<pump>", "tick_page_url_sweep_done")
                if self.wait_for_url and not self.reached_wait_url and self._pending_dialog is None:
                    try:
                        for page in self._open_pages_sync():
                            current_url = page.url
                            self._remember_current_url(current_url)
                            if self._url_matches_wait_target(current_url):
                                self._autosave_storage_state_sync(force=True)
                                # reached_wait_url is a passive hint only, never an auto-stop
                                # trigger — only cmd_finish_group_app_auth's confirmation ends an
                                # auth-mode session (asked for by Done, or by the conversation's
                                # watcher, which treats this as a cue to check), so a
                                # transient page that merely LOOKS like success_url (a redirect
                                # hop, an MFA interstitial that briefly matches) can't close the
                                # window out from under a login the human hasn't finished yet.
                                self.reached_wait_url = True
                                break
                    except Exception:  # noqa: BLE001
                        pass
                # auth_mode only: breadcrumb the hosts the login tab's own page visits, in
                # order — see journey_hosts's field comment. Cheap: reuses the page/url already
                # read for the auth-mode autosave check just below, no extra Playwright call.
                if self.auth_mode:
                    try:
                        from urllib.parse import urlparse as _urlparse

                        pages = self._open_pages_sync()
                        if pages:
                            url_now = pages[0].url
                            if url_now and not is_blank_url(url_now) and url_now != self._journey_last_url:
                                self._journey_last_url = url_now
                                host = _urlparse(url_now).hostname or ""
                                _add_journey_host(self.journey_hosts, host)
                    except Exception:  # noqa: BLE001
                        pass
                # auth_mode only: save the session the moment the browser navigates away
                # from the login page, even when no success_url is configured (or it never
                # matches) — teardown's force=True save at the end of this method is a
                # no-op once browser_open is already False (see _autosave_storage_state_sync),
                # which is exactly the state when the user closes Chromium after signing in.
                # Capturing here, while the browser is still open, is what makes "sign in,
                # then close the window" a reliable success path instead of a silent loss.
                # Guarded to at most one save per distinct URL so a page that keeps
                # navigating post-login doesn't reintroduce timer-like autosave flicker.
                if self.auth_mode and not self.reached_wait_url and self._pending_dialog is None:
                    try:
                        start_base = self.start_url.split("?")[0].split("#")[0]
                        for page in self._open_pages_sync():
                            current_url = page.url
                            if (
                                current_url
                                and not is_blank_url(current_url)
                                and not current_url.startswith(start_base)
                                and current_url != self._auth_saved_url
                            ):
                                self._auth_saved_url = current_url
                                self._autosave_storage_state_sync(force=True)
                            break
                    except Exception:  # noqa: BLE001
                        pass
                # learn_auth()'s cross-thread request, if one is pending — see that method's
                # docstring for why this can only run here, on the recorder's own thread.
                if self._learn_auth_pending is not None and not self._learn_auth_done.is_set():
                    login_url = self._learn_auth_pending.get("login_url", "")
                    existing = self._learn_auth_pending.get("existing")
                    try:
                        self._learn_auth_result = self._perform_learn_auth_sync(
                            login_url, existing, self._learn_auth_pending.get("success_url", "")
                        )
                    except Exception as exc:  # noqa: BLE001
                        self._learn_auth_result = (None, f"Couldn't learn sign-in signals: {exc}")
                    finally:
                        self._learn_auth_done.set()
                if not self.auth_mode:
                    try:
                        payload, src_page, src_frame = self._next_payload_sync()
                        self._consume_payload_safe_sync(payload, src_page, src_frame)
                    except Empty:
                        pass
                    # Event-driven: only pages that just navigated get checked (one CDP
                    # round-trip each), so this adds no per-tick traffic.
                    try:
                        self._drain_nav_history_checks_sync()
                    except Exception as exc:  # noqa: BLE001
                        self.binding_errors.append(f"nav_history_drain_error: {exc!s}")
                    self._save_opened_files_sync()
                    try:
                        self._apply_capture_mode_sync()
                    except Exception as exc:  # noqa: BLE001
                        self.binding_errors.append(f"capture_mode_error: {exc!s}")
                    try:
                        request_id, paths = self._file_pick_results.get_nowait()
                        pending = self._pending_file_chooser
                        if pending is not None and pending[0] == request_id:
                            self._pending_file_chooser = None
                            if paths:
                                self._apply_file_pick(pending[1], paths)
                    except Empty:
                        pass
                # Throttled to ~1s instead of every 0.2s tick — context.pages is itself a CDP
                # round-trip, and running it 5x/second was a source of visible recording-window
                # flicker (see _NO_PAGES_GRACE_TICKS comment above). browser_open is a plain flag
                # (set False by the browser/context "disconnected"/"close" event) so it costs
                # nothing to check every tick, unlike a live is_connected() round-trip.
                # The gate timestamp is updated unconditionally whenever it opens (not only on
                # the bad-path branch below) so the throttle keeps engaging once the browser is
                # healthy — updating it only on the bad path would leave it at 0 forever in the
                # common case and defeat the throttle entirely. When the gate is closed this
                # tick, skip the check outright and leave _no_pages_streak untouched.
                now_for_connectivity_check = time.monotonic()
                if now_for_connectivity_check - self._last_connectivity_check_at >= 1.0:
                    self._last_connectivity_check_at = now_for_connectivity_check
                    if not self.browser_open or not self._open_pages_sync():
                        # A heavy same-page iframe load (e.g. HubSpot's "Create new" object
                        # panel) can make both of these read "gone" for several real seconds
                        # while the browser is still open and busy — the page list has been
                        # observed to flicker under CDP/network pressure. Debounce under one
                        # streak so neither ends the recording on a single bad check; a real
                        # close/crash still confirms well within the grace window.
                        self._no_pages_streak += 1
                        # Log the streak's shape (not just its eventual give-up) — on the first
                        # check and then every ~10th check while it continues — so
                        # recorder_diag.json shows how long a "pages look gone" stretch actually
                        # lasted even when it resolves on its own well under the give-up
                        # threshold, instead of being invisible.
                        if self._no_pages_streak == 1 or self._no_pages_streak % 10 == 0:
                            connected = self.browser_open
                            if len(self._frame_lifecycle) < 2000:
                                self._frame_lifecycle.append({
                                    "kind": "no_pages_tick",
                                    "url": self.current_url,
                                    "parent_url": None,
                                    "ts": int(time.time() * 1000),
                                    "streak": self._no_pages_streak,
                                    "browser_connected": connected,
                                })
                        if self._no_pages_streak >= _NO_PAGES_GRACE_TICKS:
                            still_connected = self.browser_open
                            self.binding_errors.append(
                                f"recorder_gave_up: streak={self._no_pages_streak} "
                                f"browser_connected={still_connected} current_url={self.current_url!r}"
                            )
                            self.ended_by_user = True
                            break
                    else:
                        if self._no_pages_streak > 0 and len(self._frame_lifecycle) < 2000:
                            self._frame_lifecycle.append({
                                "kind": "no_pages_resolved",
                                "url": self.current_url,
                                "parent_url": None,
                                "ts": int(time.time() * 1000),
                                "streak": self._no_pages_streak,
                            })
                        self._no_pages_streak = 0
                self._idle_sync(0.2)

            if self._pending_dialog is not None:
                # Recording was stopped (browser closed, Save clicked, etc.) while a dialog sat
                # unanswered. The shutdown drain below calls page.evaluate on every open page
                # unconditionally, which would hang forever against this page's blocked
                # renderer — force it closed now rather than waiting out _JS_DIALOG_TIMEOUT_S.
                _, dialog, dtype, message, _opened_at, src_page = self._pending_dialog
                self._pending_dialog = None
                try:
                    self._close_unanswered_dialog(dialog)
                except Exception:  # noqa: BLE001
                    pass
                self._enqueue_synthetic(
                    "dialog_accept",
                    json.dumps({"type": dtype, "message": message, "value": ""}),
                    src_page=src_page,
                )

            if not self._discard:
                self._final_drain_sync()
                self._save_final_page_sync()
                self._autosave_storage_state_sync(force=True)
        except Exception as exc:  # noqa: BLE001
            self._startup_error = format_startup_error(exc)
            self.binding_errors.append(f"start_error: {exc!s}")
            self._startup_done.set()
            if self.browser_open and not self._discard and self._materialized_or_queued():
                try:
                    self._final_drain_sync()   # the error must not cost the steps already taken
                except Exception as drain_exc:  # noqa: BLE001
                    self.binding_errors.append(f"final_drain_error: {drain_exc!s}")
        finally:
            self.browser_open = False
            self._shutdown_playwright_sync()

    async def stop(self, *, discard: bool = False) -> None:
        """``discard``: the recording is thrown away, so its last steps and its video are not waited for or written."""
        if discard:
            self._discard = True
            for rec in list(self._screencasts.values()):
                rec.discard()
        self._stop_requested.set()
        if self._thread and self._thread.is_alive():
            # Teardown flushes every tab's video and writes videos.json; the understand step reads
            # it as soon as this returns, so a short timeout races it (a long recording took >60s).
            self._thread.join(timeout=self._STOP_JOIN_MAX_S)
        if self._thread and self._thread.is_alive():
            # Returning now would let the caller say "Recording saved" and start watching a video not yet written.
            raise RuntimeError("Studio is still finishing this recording and saving its video. Wait a moment, then try again.")
        self._thread = None
        self.browser_open = False

    def status(self) -> dict[str, Any]:
        with self._lock:
            event_count = len(self._materialized)
        return {
            "session_id": self.session_id,
            "browser_open": self.browser_open,
            "event_count": event_count,
            "paused": self._paused,
            "ended_by_user": self.ended_by_user,
            "binding_errors": self.binding_errors,
            "reached_wait_url": self.reached_wait_url,
            "auth_captured": self.auth_captured,
            "current_url": self.current_url,
        }

    def pause(self) -> None:
        """Stop recording what the person does in the browser. Nothing is captured while paused,
        and nothing captured before is touched. The video keeps running."""
        self._paused = True

    def resume(self) -> None:
        self._paused = False

    def snapshot_events(self) -> list[dict[str, Any]]:
        with self._lock:
            return [e.model_dump(mode="json") for e in self._materialized]


class SessionRegistry:
    """In-memory MVP registry (swap for Redis/DB in production)."""

    def __init__(self) -> None:
        self._sessions: dict[str, RecordingSession] = {}

    def create(
        self,
        start_url: str = "about:blank",
        storage_state_path: str = "",
        storage_state_autosave_path: str = "",
        wait_for_url: str = "",
        auth_mode: bool = False,
        capture_hover: bool = False,
        window_rect: dict | None = None,
        label: str = "",
        in_panel: bool = True,
        adopt_run_id: str = "",
    ) -> RecordingSession:
        # Adopting reuses the panel run's id as the session id: the panel, the recording card and the
        # renderer all key a run by it, so no id has to be translated between them.
        sid = adopt_run_id or str(uuid.uuid4())
        sess = RecordingSession(
            session_id=sid,
            start_url=start_url,
            storage_state_path=storage_state_path,
            storage_state_autosave_path=storage_state_autosave_path,
            wait_for_url=wait_for_url,
            auth_mode=auth_mode,
            capture_hover=capture_hover,
            window_rect=window_rect,
            label=label,
            embedded=bool(in_panel and settings.record_in_panel and host_view.available()),
            adopt=bool(adopt_run_id),
        )
        self._sessions[sid] = sess
        return sess

    def get(self, session_id: str) -> RecordingSession | None:
        return self._sessions.get(session_id)

    def all(self) -> list[RecordingSession]:
        return list(self._sessions.values())

    def pop(self, session_id: str) -> RecordingSession | None:
        """Remove a session without stopping the browser (used on failed start)."""
        return self._sessions.pop(session_id, None)

    async def remove(self, session_id: str) -> bool:
        sess = self._sessions.get(session_id)
        if not sess:
            return False
        await sess.stop()
        return True


registry = SessionRegistry()
