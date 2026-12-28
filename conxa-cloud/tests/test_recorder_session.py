from __future__ import annotations

import json
import threading
import time
import zipfile
from pathlib import Path

from conxa_compile.recorder import frame_utils, session as recorder_session, session_common, session_payloads, session_probe
from conxa_compile.recorder.session import RecordingSession
from conxa_compile.recorder.session_probe import check_group_sessions_sync
from conxa_compile.recorder.session_common import url_matches_pattern
from conxa_core.models.workflow import GroupApp


def _payload(action: str = "click") -> dict:
    return {
        "action": {"action": action, "timestamp": "2026-01-01T00:00:00Z", "value": None},
        "target": {"tag": "button", "id": None, "classes": [], "inner_text": "Save", "role": "button", "aria_label": None, "name": None},
        "selectors": {"css": "button", "xpath": "/button[1]", "text_based": 'text="Save"', "aria": '[role="button"][name="Save"]'},
        "context": {"parent": "body", "siblings": [], "index_in_parent": 0, "form_context": None},
        "semantic": {"normalized_text": "save", "role": "button", "input_type": None, "intent_hint": "activate_control"},
        "anchors": [],
        "visual_placeholder": {"bbox": {"x": 1, "y": 1, "w": 20, "h": 10}, "viewport": "1280x720", "scroll_position": "0,0"},
        "page": {"url": "https://example.com", "title": "Example"},
        "state_change": {"before": "", "after": ""},
    }


def test_payload_capture_error_is_recorded_without_raising(monkeypatch) -> None:
    sess = RecordingSession(session_id="safe-capture")

    def fail_capture(*_args, **_kwargs):
        raise ValueError("bad event")

    monkeypatch.setattr(sess, "_consume_payload_sync", fail_capture)

    sess._consume_payload_safe_sync({"action": {"action": "hover"}})

    assert sess.binding_errors == ["event_capture_error:hover: bad event"]


def test_url_matches_pattern_supports_curly_brace_wildcard() -> None:
    pattern = "https://vercel.com/{}"

    assert url_matches_pattern("https://vercel.com/dashboard", pattern)
    assert url_matches_pattern("https://vercel.com/team/settings", pattern)
    assert not url_matches_pattern("https://vercel.com", pattern)  # missing the trailing slash the prefix requires
    assert not url_matches_pattern("https://example.com/vercel.com/dashboard", pattern)


def test_url_matches_pattern_excludes_start_url_variants() -> None:
    pattern = "https://app.example.com/dashboard"

    assert url_matches_pattern("https://app.example.com/dashboard", pattern)
    assert not url_matches_pattern(
        "https://app.example.com/login?returnUrl=/dashboard",
        pattern,
        exclude_prefix="https://app.example.com/login",
    )


def test_status_exposes_current_url_and_ignores_blank_urls() -> None:
    sess = RecordingSession(session_id="current-url")

    sess._remember_current_url("about:blank")
    assert sess.status()["current_url"] == ""

    sess._remember_current_url("https://example.com/app?team=abc#leads")

    assert sess.status()["current_url"] == "https://example.com/app?team=abc#leads"


def test_tab_url_is_per_tab_not_shared_globally() -> None:
    sess = RecordingSession(session_id="per-tab-url")

    class FakePage:
        def __init__(self, url: str) -> None:
            self.url = url

        def is_closed(self) -> bool:
            return False

    page_a = FakePage("https://a.example.com/")
    page_b = FakePage("https://b.example.com/")
    sess._tab_ids[id(page_a)] = "tab_0"
    sess._tab_meta["tab_0"] = {"index": 0, "opened_by": "initial", "opener_tab": None, "last_url": "https://a.example.com/"}
    sess._tab_ids[id(page_b)] = "tab_1"
    sess._tab_meta["tab_1"] = {"index": 1, "opened_by": "user", "opener_tab": None, "last_url": "https://b.example.com/"}

    # tab_1 navigates elsewhere — must not bleed into tab_0's reported url (the bug this guards:
    # _tab_context_for_page used to return the session-wide current_url for every tab).
    page_b.url = "https://c.example.com/"
    sess._remember_page_url_sync(page_b)

    assert sess._tab_context_for_page(page_a)["url"] == "https://a.example.com/"
    assert sess._tab_context_for_page(page_b)["url"] == "https://c.example.com/"


def test_ensure_bridge_installs_missing_child_frame() -> None:
    sess = RecordingSession(session_id="frame-bridge")
    sess._bridge_script = "window.__SKILL_BRIDGE_V1__ = true;"

    class FakeFrame:
        def __init__(self, installed: bool) -> None:
            self.installed = installed
            self.calls: list[str] = []

        def evaluate(self, script: str) -> dict | None:
            self.calls.append(script)
            if "hasWin: !!window.__SKILL_BRIDGE_V1__" in script:
                return {"hasWin": self.installed, "hasDoc": self.installed}
            self.installed = True
            return None

    class FakePage:
        frames: list[FakeFrame]

        def __init__(self) -> None:
            self.frames = [FakeFrame(installed=True), FakeFrame(installed=False)]

        def is_closed(self) -> bool:
            return False

    page = FakePage()

    sess._ensure_bridge_installed_sync(page)

    assert len(page.frames[0].calls) == 1
    assert "hasWin: !!window.__SKILL_BRIDGE_V1__" in page.frames[0].calls[0]
    assert len(page.frames[1].calls) == 2
    assert "hasWin: !!window.__SKILL_BRIDGE_V1__" in page.frames[1].calls[0]
    assert page.frames[1].calls[1] == sess._bridge_script
    assert page.frames[1].installed is True
    assert sess.binding_errors == []


def test_ensure_bridge_reinstalls_doc_listeners_when_only_doc_flag_stale() -> None:
    """Bridge already installed once in this realm (hasWin) but the document-scoped
    listener flag is stale (hasDoc false) — e.g. bridge.js's own Document.prototype
    open/write/writeln patch didn't take for some reason. The pump-loop backstop must
    call the exposed reinstall hook, not re-run (and duplicate listeners from) the
    whole bridge script."""
    sess = RecordingSession(session_id="frame-bridge-reinstall")
    sess._bridge_script = "window.__SKILL_BRIDGE_V1__ = true;"

    class FakeFrame:
        def __init__(self) -> None:
            self.calls: list[str] = []

        def evaluate(self, script: str) -> dict | None:
            self.calls.append(script)
            if "hasWin: !!window.__SKILL_BRIDGE_V1__" in script:
                return {"hasWin": True, "hasDoc": False}
            return None

    frame = FakeFrame()
    sess._ensure_bridge_installed_in_frame_sync(frame)

    assert len(frame.calls) == 2
    assert "hasWin: !!window.__SKILL_BRIDGE_V1__" in frame.calls[0]
    assert "__SKILL_REINSTALL_DOC__" in frame.calls[1]
    assert frame.calls[1] != sess._bridge_script


def test_ensure_bridge_retries_through_transient_detach_then_succeeds() -> None:
    """HubSpot-style embedded panels (e.g. the Create Contact object-builder-ui iframe) churn
    through several attach/navigate/detach cycles before settling — a real recording's diagnostic
    log showed the same frame failing 'Frame was detached'/'Execution context was destroyed' on
    every single check for its entire practical lifetime, only stabilizing once there was no time
    left to matter. A single check has no better than a coin-flip's chance of landing inside the
    stable window between churns; the retry loop must keep trying through transient failures
    within one call instead of waiting for the next external trigger."""
    sess = RecordingSession(session_id="frame-churn-retry")
    sess._bridge_script = "window.__SKILL_BRIDGE_V1__ = true;"

    class ChurningFrame:
        def __init__(self, fail_count: int) -> None:
            self.fail_count = fail_count
            self.calls = 0
            self.installed = False

        def evaluate(self, script: str) -> dict | None:
            self.calls += 1
            if self.calls <= self.fail_count:
                raise Exception("Frame.evaluate: Frame was detached")
            if "hasWin: !!window.__SKILL_BRIDGE_V1__" in script:
                return {"hasWin": self.installed, "hasDoc": self.installed}
            self.installed = True
            return None

    frame = ChurningFrame(fail_count=3)
    sess._ensure_bridge_installed_in_frame_sync(frame)

    assert frame.installed is True
    assert sess.binding_errors == [], "should not report an error once a retry succeeds"


def test_ensure_bridge_gives_up_after_max_attempts_on_persistent_churn() -> None:
    sess = RecordingSession(session_id="frame-churn-exhausted")
    sess._bridge_script = "window.__SKILL_BRIDGE_V1__ = true;"

    class AlwaysDetachedFrame:
        def __init__(self) -> None:
            self.calls = 0

        def evaluate(self, script: str) -> dict | None:
            self.calls += 1
            raise Exception("Frame.evaluate: Frame was detached")

    frame = AlwaysDetachedFrame()
    sess._ensure_bridge_installed_in_frame_sync(frame)

    assert frame.calls == sess._BRIDGE_INSTALL_MAX_ATTEMPTS
    assert len(sess.binding_errors) == 1
    assert "Frame was detached" in sess.binding_errors[0]


def test_ensure_bridge_does_not_retry_non_transient_errors() -> None:
    sess = RecordingSession(session_id="frame-real-error")
    sess._bridge_script = "window.__SKILL_BRIDGE_V1__ = true;"

    class BrokenFrame:
        def __init__(self) -> None:
            self.calls = 0

        def evaluate(self, script: str) -> dict | None:
            self.calls += 1
            raise Exception("SyntaxError: unexpected token")

    frame = BrokenFrame()
    sess._ensure_bridge_installed_in_frame_sync(frame)

    assert frame.calls == 1, "a non-transient error should not trigger the churn retry loop"
    assert len(sess.binding_errors) == 1


def test_frame_ready_installs_bridge_immediately() -> None:
    sess = RecordingSession(session_id="frame-ready")
    sess._bridge_script = "window.__SKILL_BRIDGE_V1__ = true;"

    class FakeFrame:
        def __init__(self) -> None:
            self.installed = False
            self.calls: list[str] = []

        def evaluate(self, script: str) -> dict | None:
            self.calls.append(script)
            if "hasWin: !!window.__SKILL_BRIDGE_V1__" in script:
                return {"hasWin": self.installed, "hasDoc": self.installed}
            self.installed = True
            return None

    frame = FakeFrame()

    sess._on_frame_ready(frame)

    assert len(frame.calls) == 2
    assert "hasWin: !!window.__SKILL_BRIDGE_V1__" in frame.calls[0]
    assert frame.calls[1] == sess._bridge_script
    assert frame.installed is True


class _ProbeFrame:
    """A frame that counts the install checks (the bridge state read) the recorder makes into it."""

    def __init__(self, healthy: bool = True, error: str = "") -> None:
        self.url = "https://app.example.com/embed"
        self.parent_frame = None
        self.checks = 0
        self.healthy = healthy
        self.error = error

    def evaluate(self, script: str) -> dict | None:
        if "hasWin: !!window.__SKILL_BRIDGE_V1__" in script:
            self.checks += 1
        if self.error:
            raise Exception(self.error)
        if "hasWin: !!window.__SKILL_BRIDGE_V1__" in script:
            return {"hasWin": self.healthy, "hasDoc": self.healthy}
        self.healthy = True
        return None


def _probing_session() -> RecordingSession:
    sess = RecordingSession(session_id="frame-probe-policy")
    sess._bridge_script = "window.__SKILL_BRIDGE_V1__ = true;"
    return sess


def test_an_attach_event_does_not_probe_the_frame_but_the_pump_does_once_it_is_quiet() -> None:
    sess, frame = _probing_session(), _ProbeFrame()
    sess._on_frame_attached(frame)
    assert frame.checks == 0                      # the frame is least stable right now: leave it alone

    sess._frame_last_transition_ts[id(frame)] -= sess._BRIDGE_INSTALL_SETTLE_S + 1
    sess._ensure_bridge_installed_in_frame_sync(frame)
    assert frame.checks == 1                      # quiet for long enough: one check


def test_a_frame_whose_page_announced_its_bridge_is_not_probed() -> None:
    sess, frame = _probing_session(), _ProbeFrame(healthy=False)
    sess._on_frame_attached(frame)
    sess._frame_last_transition_ts[id(frame)] -= sess._BRIDGE_INSTALL_SETTLE_S + 1
    sess._binding_sink_sync({"frame": frame}, {"_bridge_ready": True})   # arrives after the transition

    sess._ensure_bridge_installed_in_frame_sync(frame)
    assert frame.checks == 0
    assert sess._pending_payloads.empty()        # an announcement is bookkeeping, never an event


def test_an_announced_frame_is_still_rechecked_now_and_then_as_a_backstop() -> None:
    sess, frame = _probing_session(), _ProbeFrame()
    sess._bridge_ready_at[id(frame)] = time.monotonic() - sess._BRIDGE_RECHECK_S - 1
    sess._ensure_bridge_installed_in_frame_sync(frame)
    assert frame.checks == 1


def test_an_announcement_older_than_the_last_transition_does_not_count() -> None:
    sess, frame = _probing_session(), _ProbeFrame()
    sess._bridge_ready_at[id(frame)] = time.monotonic() - 20
    sess._frame_last_transition_ts[id(frame)] = time.monotonic() - 10     # navigated since: new document
    sess._ensure_bridge_installed_in_frame_sync(frame)
    assert frame.checks == 1


def test_a_healthy_check_counts_as_an_announcement() -> None:
    sess, frame = _probing_session(), _ProbeFrame()
    sess._ensure_bridge_installed_in_frame_sync(frame)
    sess._ensure_bridge_installed_in_frame_sync(frame)
    sess._ensure_bridge_installed_in_frame_sync(frame)
    assert frame.checks == 1


def test_a_failing_check_backs_off_instead_of_retrying_every_tick() -> None:
    sess, frame = _probing_session(), _ProbeFrame(error="SyntaxError: unexpected token")
    sess._ensure_bridge_installed_in_frame_sync(frame)
    sess._ensure_bridge_installed_in_frame_sync(frame)
    assert frame.checks == 1                      # the second tick is inside the back-off window

    failures, _ = sess._bridge_probe_state[id(frame)]
    sess._bridge_probe_state[id(frame)] = (failures, time.monotonic() - 1)    # window over
    sess._ensure_bridge_installed_in_frame_sync(frame)
    assert frame.checks == 2


def test_the_back_off_grows_then_stops_at_its_cap() -> None:
    sess, frame = _probing_session(), _ProbeFrame(error="SyntaxError: unexpected token")
    waits = []
    for _ in range(6):
        before = time.monotonic()
        sess._ensure_bridge_installed_in_frame_sync(frame)
        failures, retry_at = sess._bridge_probe_state[id(frame)]
        waits.append(round(retry_at - before))
        sess._bridge_probe_state[id(frame)] = (failures, 0.0)                 # skip the wait, keep the count
    assert waits[:3] == [0, 1, 2] or waits[:3] == [1, 1, 2]                   # 0.5s rounds either way
    assert max(waits) == round(sess._BRIDGE_BACKOFF_CAP_S)


def test_a_detached_frame_leaves_no_state_behind() -> None:
    sess, frame = _probing_session(), _ProbeFrame()
    sess._on_frame_attached(frame)
    sess._bridge_ready_at[id(frame)] = time.monotonic()
    sess._bridge_probe_state[id(frame)] = (1, time.monotonic())
    sess._on_frame_detached(frame)
    assert id(frame) not in sess._frame_last_transition_ts
    assert id(frame) not in sess._bridge_ready_at and id(frame) not in sess._bridge_probe_state


def test_only_slow_checks_are_kept_for_the_diagnostics_and_only_the_five_slowest() -> None:
    sess, frame = _probing_session(), _ProbeFrame()
    sess._note_slow_probe(frame, 0.1)
    assert sess._slow_frame_probes == []
    for secs in (0.3, 0.9, 0.5, 2.0, 0.4, 0.6, 1.2):
        sess._note_slow_probe(frame, secs)
    assert [e["ms"] for e in sess._slow_frame_probes] == [2000, 1200, 900, 600, 500]


def test_frame_lifecycle_logs_attach_navigate_detach_even_when_frame_is_gone() -> None:
    """Diagnostic-only log (recorder_diag.json's frame_lifecycle) — event-driven, not sampled
    like frame_snapshots, so it catches a frame that attaches and detaches faster than any
    polling interval could observe. Must not blow up once the frame is actually gone."""
    sess = RecordingSession(session_id="frame-lifecycle")
    sess._bridge_script = "window.__SKILL_BRIDGE_V1__ = true;"

    class FakeFrame:
        def __init__(self, url: str, parent: "FakeFrame | None" = None) -> None:
            self.url = url
            self.parent_frame = parent

        def evaluate(self, script: str) -> dict | None:
            if "hasWin: !!window.__SKILL_BRIDGE_V1__" in script:
                return {"hasWin": True, "hasDoc": True}
            return None

    top = FakeFrame("https://app-na2.hubspot.com/contacts/1")
    child = FakeFrame("https://app-na2.hubspot.com/object-builder/1/embed", parent=top)

    sess._on_frame_attached(child)
    sess._on_frame_navigated(child)
    sess._on_frame_detached(child)

    kinds = [(e["kind"], e["url"], e["parent_url"]) for e in sess._frame_lifecycle]
    assert kinds == [
        ("attached", child.url, top.url),
        ("navigated", child.url, top.url),
        ("detached", child.url, top.url),
    ]
    assert all(isinstance(e["ts"], int) for e in sess._frame_lifecycle)

    # A frame that's already gone (evaluate/parent_frame raise) must not crash the logger.
    class DeadFrame:
        @property
        def url(self) -> str:
            raise RuntimeError("Frame was detached")

        @property
        def parent_frame(self) -> None:
            raise RuntimeError("Frame was detached")

    sess._on_frame_detached(DeadFrame())
    assert len(sess._frame_lifecycle) == 4
    assert sess._frame_lifecycle[-1]["kind"] == "detached"
    assert sess._frame_lifecycle[-1]["url"] == ""


def test_binding_source_child_frame_adds_frame_context() -> None:
    sess = RecordingSession(session_id="frame-context")

    class FakeElement:
        def evaluate(self, script: str) -> dict:
            if "getBoundingClientRect" in script:
                return {"x": 42, "y": 18, "w": 600, "h": 720}
            return {
                "id": "object-builder-ui",
                "data-test-id": "object-builder-ui-iframe",
                "data-selenium-test": "associate-panel-iframe",
                "name": "",
                "title": "",
                "aria-label": "",
                "src": "https://app-na2.hubspot.com/object-builder/246242636/0-1/embed?",
            }

    class FakeFrame:
        def __init__(self, parent: object | None, url: str = "") -> None:
            self.parent_frame = parent
            self.url = url

        def frame_element(self) -> FakeElement:
            return FakeElement()

    class FakePage:
        pass

    payload = _payload()
    src_frame = FakeFrame(
        object(),
        "https://app-na2.hubspot.com/object-builder/246242636/0-1/embed?",
    )
    sess._binding_sink_sync(
        {
            "page": FakePage(),
            "frame": src_frame,
        },
        payload,
    )

    # _binding_sink_sync must NOT compute frame context itself — that requires Playwright
    # sync-API calls, and this callback runs from inside Playwright's own dispatcher while
    # delivering an expose_binding call; a nested blocking call there is a reentrancy hazard
    # that can deadlock forever with no exception raised. It only passes the raw frame
    # through; extraction happens later, from the plain pump-loop drain (see
    # _consume_payload_sync), which is never invoked from inside that dispatch.
    queued_payload, _page, queued_frame = sess._pending_payloads.get_nowait()
    assert queued_frame is src_frame
    assert "frame" not in queued_payload
    assert "_frame_offset" not in queued_payload

    frame_context, frame_offset = frame_utils._frame_context_and_offset_sync(queued_frame)
    # Cutover: frame chain carries durability-ranked fingerprint signals, not a single selector.
    chain0 = frame_context["chain"][0]
    signals = chain0["fingerprint"]["signals"]
    selectors = [s["selector"] for s in signals]
    # Highest-durability frame signal is a test-id attribute selector.
    assert signals[0]["selector"].startswith("iframe[data-")
    assert 'iframe[data-test-id="object-builder-ui-iframe"]' in selectors
    assert 'iframe[id="object-builder-ui"]' in selectors
    assert frame_offset == {"x": 42.0, "y": 18.0}


def test_frame_offset_adjusts_visual_bbox_before_capture(tmp_path) -> None:
    # Screenshots are no longer taken synchronously; we verify the bbox offset adjustment
    # and viewport capture happen correctly in _finalize_payload_sync.
    sess = RecordingSession(session_id="frame-bbox", data_root=tmp_path)
    sess._video_session_start_wall_ms = 1

    class FakePage:
        viewport_size = {"width": 1280, "height": 720}

        def is_closed(self) -> bool:
            return False

    payload = _payload()
    payload["_frame_offset"] = {"x": 50, "y": 20}
    payload["frame"] = {
        "chain": [
            {
                "selector": 'iframe[id="object-builder-ui"]',
                "fallback_selectors": [],
                "url": "",
                "url_pattern": "",
            }
        ]
    }

    event = sess._finalize_payload_sync(FakePage(), tmp_path / "sessions" / sess.session_id, payload)

    assert event.visual.bbox == {"x": 51, "y": 21, "w": 20, "h": 10}
    assert event.visual.viewport == "1280x720"
    assert event.frame.chain[0]["selector"] == 'iframe[id="object-builder-ui"]'
    # full_screenshot is None during recording; frame extractor sets it at shutdown.
    assert event.visual.full_screenshot is None


def test_visual_capture_is_deferred_to_frame_extraction(tmp_path) -> None:
    # Screenshots are no longer captured synchronously during recording.
    # full_screenshot and element_snapshot are always None until frame_extractor runs at shutdown.
    sess = RecordingSession(session_id="visual-fallback", data_root=tmp_path)
    sess._video_session_start_wall_ms = 1

    class FakePage:
        def is_closed(self) -> bool:
            return False

    sess._page = FakePage()
    sess._consume_payload_sync(_payload())

    assert len(sess.snapshot_events()) == 1
    assert sess.snapshot_events()[0]["visual"]["full_screenshot"] is None
    assert sess.snapshot_events()[0]["visual"]["element_snapshot"] is None
    # No visual capture errors — capture is deferred, not attempted during recording.
    assert not any(err.startswith("visual_capture_error:") for err in sess.binding_errors)


def test_finalize_video_file_renames_webm_without_touching_events(tmp_path) -> None:
    # Frame extraction moved to compile time (see handlers/compile.py and
    # frame_extractor.py) so it can be retried per-event on recompile.
    # Finalize at recorder shutdown now only renames Playwright's raw .webm —
    # it no longer needs or touches events.jsonl at all.
    sess = RecordingSession(session_id="empty-video", data_root=tmp_path)
    session_dir = tmp_path / "sessions" / sess.session_id
    session_dir.mkdir(parents=True)
    raw_video = session_dir / "playwright-output.webm"
    raw_video.write_bytes(b"video")

    sess._finalize_video_file_sync()

    assert not raw_video.exists()
    assert (session_dir / "recording.webm").read_bytes() == b"video"
    assert not (session_dir / "events.jsonl").exists()
    assert sess.binding_errors == []


def test_check_group_sessions_sync_returns_unverified_within_deadline_when_probe_wedges(monkeypatch, tmp_path) -> None:
    """Regression guard: a wedged Playwright driver inside the probe body must
    not be able to hang the calling thread forever — see FIX.md. Bound the
    probe with a short deadline and confirm it returns (rather than blocking
    for the monkeypatched 60s sleep) at "unverified" — an inconclusive probe
    must never read as signed in."""
    state_path = tmp_path / "state.json"
    state_path.write_text("{}", encoding="utf-8")
    app = GroupApp(id="a", name="App", login_url="https://x.test/login", storage_state_path=str(state_path))

    def _wedge(_targets, _apps):
        time.sleep(60)
        return {"a": "expired"}

    monkeypatch.setattr(session_probe, "_probe_group_sessions_sync", _wedge)

    started = time.monotonic()
    result = check_group_sessions_sync([app], [app], timeout_s=0.2)
    elapsed = time.monotonic() - started

    assert result == {"a": "unverified"}
    assert elapsed < 5, f"probe should return near the 0.2s deadline, took {elapsed:.2f}s"


def test_filechooser_listener_is_registered() -> None:
    """The Studio intercepts the native OS file picker (see _on_file_chooser) so it can
    show its own dialog pre-pointed at the download folder. FileChooser.set_files() still
    dispatches the input's change event via CDP, so bridge.js's upload_intent capture is
    unaffected — unlike a bare unhandled listener, which would break it.
    """
    sess = RecordingSession(session_id="filechooser-registered")
    registered: list[str] = []

    class _FakePage:
        def on(self, event: str, _handler) -> None:
            registered.append(event)

    sess._attach_page_listeners(_FakePage())

    assert "filechooser" in registered
    # The other page-level listeners must still be wired, or this test would pass vacuously.
    assert {"download", "dialog", "popup", "framenavigated"} <= set(registered)


def test_unique_download_name_first_claim_keeps_the_suggested_name() -> None:
    taken: set[str] = set()
    assert RecordingSession._unique_download_name("report.pdf", taken) == "report.pdf"


def test_unique_download_name_collisions_get_distinct_suffixed_names() -> None:
    taken: set[str] = set()
    names = [RecordingSession._unique_download_name("invoice.pdf", taken) for _ in range(3)]
    assert names == ["invoice.pdf", "invoice (2).pdf", "invoice (3).pdf"]
    assert len(set(names)) == 3


def test_unique_download_name_suffix_goes_before_the_extension() -> None:
    taken: set[str] = set()
    RecordingSession._unique_download_name("export.csv", taken)
    assert RecordingSession._unique_download_name("export.csv", taken) == "export (2).csv"


def _make_zip_bytes(names: list[str]) -> bytes:
    import io

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        for name in names:
            zf.writestr(name, "x")
    return buf.getvalue()


class _FakeDownload:
    def __init__(self, url: str, suggested_filename: str, content: bytes) -> None:
        self.url = url
        self.suggested_filename = suggested_filename
        self._content = content

    def save_as(self, path: str) -> None:
        with open(path, "wb") as f:
            f.write(self._content)


def test_extract_zip_once_lists_top_level_files(tmp_path) -> None:
    zip_path = tmp_path / "archive.zip"
    zip_path.write_bytes(_make_zip_bytes(["b.pdf", "a.pdf", "c.pdf"]))

    members = RecordingSession._extract_zip_once(zip_path)

    assert members == ["a.pdf", "b.pdf", "c.pdf"]
    assert (tmp_path / "archive" / "a.pdf").exists()


def test_extract_zip_once_unwraps_a_single_top_level_wrapping_folder(tmp_path) -> None:
    zip_path = tmp_path / "archive.zip"
    zip_path.write_bytes(_make_zip_bytes(["export/a.pdf", "export/b.pdf"]))

    members = RecordingSession._extract_zip_once(zip_path)

    assert members == ["a.pdf", "b.pdf"]


def test_extract_zip_once_is_idempotent(tmp_path) -> None:
    zip_path = tmp_path / "archive.zip"
    zip_path.write_bytes(_make_zip_bytes(["a.pdf"]))

    first = RecordingSession._extract_zip_once(zip_path)
    second = RecordingSession._extract_zip_once(zip_path)

    assert first == second == ["a.pdf"]


def test_on_download_of_a_zip_extracts_it_and_records_zip_members(tmp_path) -> None:
    sess = RecordingSession(session_id="zip-download")
    sess._downloads_dir = tmp_path / "downloads"
    sess._downloads_dir.mkdir(parents=True)

    download = _FakeDownload(
        "https://x.test/export.zip", "export.zip", _make_zip_bytes(["a.pdf", "b.pdf"])
    )
    sess._on_download(download)

    assert sess.binding_errors == []
    payload, _page, _frame = sess._pending_payloads.get_nowait()
    value = json.loads(payload["action"]["value"])
    assert value["suggested_filename"] == "export.zip"
    assert value["zip_members"] == ["a.pdf", "b.pdf"]
    assert (sess._downloads_dir / "export.zip").exists()
    assert (sess._downloads_dir / "export" / "a.pdf").exists()
    assert sess._last_download_dir == sess._downloads_dir / "export"


def test_on_download_of_a_non_zip_file_has_no_zip_members_field(tmp_path) -> None:
    sess = RecordingSession(session_id="plain-download")
    sess._downloads_dir = tmp_path / "downloads"
    sess._downloads_dir.mkdir(parents=True)

    download = _FakeDownload("https://x.test/report.pdf", "report.pdf", b"not a zip")
    sess._on_download(download)

    assert sess.binding_errors == []
    payload, _page, _frame = sess._pending_payloads.get_nowait()
    value = json.loads(payload["action"]["value"])
    assert "zip_members" not in value


class _FakeChooser:
    def __init__(self, is_multiple: bool = False) -> None:
        self.is_multiple = is_multiple
        self.set_files_calls: list[list[str] | None] = []

    def set_files(self, paths) -> None:
        self.set_files_calls.append(paths)


def test_on_file_chooser_defaults_to_the_downloads_dir(tmp_path) -> None:
    sess = RecordingSession(session_id="chooser-default-dir")
    sess._downloads_dir = tmp_path / "downloads"
    sess._downloads_dir.mkdir(parents=True)
    requests: list[tuple[str, str, bool]] = []
    sess.on_file_picker_request = lambda request_id, default_dir, multiple: requests.append(
        (request_id, default_dir, multiple)
    )

    sess._on_file_chooser(_FakeChooser())

    assert sess.binding_errors == []
    assert len(requests) == 1
    request_id, default_dir, multiple = requests[0]
    assert default_dir == str(sess._downloads_dir)
    assert multiple is False
    assert sess._pending_file_chooser[0] == request_id


def test_on_file_chooser_prefers_the_zip_extract_dir_after_a_zip_download(tmp_path) -> None:
    sess = RecordingSession(session_id="chooser-zip-dir")
    sess._downloads_dir = tmp_path / "downloads"
    sess._downloads_dir.mkdir(parents=True)
    sess._on_download(
        _FakeDownload("https://x.test/export.zip", "export.zip", _make_zip_bytes(["a.pdf"]))
    )

    requests: list[tuple[str, str, bool]] = []
    sess.on_file_picker_request = lambda rid, default_dir, multiple: requests.append(
        (rid, default_dir, multiple)
    )
    sess._on_file_chooser(_FakeChooser(is_multiple=True))

    assert requests[0][1] == str(sess._downloads_dir / "export")
    assert requests[0][2] is True


def test_on_file_chooser_defaults_to_unwrapped_folder_for_wrapping_zip(tmp_path) -> None:
    sess = RecordingSession(session_id="chooser-wrapping-zip")
    sess._downloads_dir = tmp_path / "downloads"
    sess._downloads_dir.mkdir(parents=True)
    sess._on_download(
        _FakeDownload(
            "https://x.test/export.zip",
            "export.zip",
            _make_zip_bytes(["export/a.pdf", "export/b.pdf"]),
        )
    )

    requests: list[tuple[str, str, bool]] = []
    sess.on_file_picker_request = lambda rid, default_dir, multiple: requests.append(
        (rid, default_dir, multiple)
    )
    sess._on_file_chooser(_FakeChooser())

    assert requests[0][1] == str(sess._downloads_dir / "export" / "export")
    assert (sess._downloads_dir / "export" / "export" / "a.pdf").exists()


def test_on_file_chooser_falls_back_to_home_downloads_with_no_prior_download() -> None:
    sess = RecordingSession(session_id="chooser-no-download-yet")
    requests: list[tuple[str, str, bool]] = []
    sess.on_file_picker_request = lambda rid, default_dir, multiple: requests.append(
        (rid, default_dir, multiple)
    )

    sess._on_file_chooser(_FakeChooser())

    assert requests[0][1] == str(Path.home() / "Downloads")


def test_resolve_file_pick_is_queued_not_applied_directly() -> None:
    """set_files() is a Playwright sync-API call and must run on the recorder's own driver
    thread (the pump loop), never on whatever thread calls resolve_file_pick — see the class
    docstring's threading note."""
    sess = RecordingSession(session_id="resolve-pick-queued")
    chooser = _FakeChooser()
    sess._pending_file_chooser = ("req-1", chooser)

    sess.resolve_file_pick("req-1", ["C:\\downloads\\file.pdf"])

    assert chooser.set_files_calls == []
    request_id, paths = sess._file_pick_results.get_nowait()
    assert request_id == "req-1"
    assert paths == ["C:\\downloads\\file.pdf"]


def test_a_note_that_cannot_be_written_never_keeps_the_file_from_the_page(monkeypatch) -> None:
    sess = RecordingSession(session_id="note-fails")
    chooser = _FakeChooser()

    def fails(*_a):
        raise OSError("disk full")

    monkeypatch.setattr("conxa_compile.compiler.upload_binding.remember_picked_paths", fails)
    sess._apply_file_pick(chooser, ["C:\\docs\\a.txt"])

    assert chooser.set_files_calls == [["C:\\docs\\a.txt"]]
    assert "pick_id" not in sess._pending_file_pick and "disk full" in sess.binding_errors[0]


class _FakeDialog:
    """Mimics Playwright's Dialog just enough for _on_dialog/_drain_js_dialog_sync — records
    whether/how it was resolved instead of actually blocking anything."""

    def __init__(self, dialog_type: str, message: str, default_value: str = "") -> None:
        self.type = dialog_type
        self.message = message
        self.default_value = default_value
        self.accepted_with: list[str] = []
        self.dismissed = False

    def accept(self, prompt_text: str = "") -> None:
        self.accepted_with.append(prompt_text)

    def dismiss(self) -> None:
        self.dismissed = True


def test_on_dialog_does_not_auto_accept_it_holds_and_asks(monkeypatch) -> None:
    """The bug this whole fix addresses: the old code's synchronous dialog.accept() raced the
    human and closed the dialog almost immediately after it opened, so it vanished before
    anyone could see or answer it. _on_dialog must NOT call accept()/dismiss() itself — it
    must stash the dialog and fire the Studio callback instead."""
    sess = RecordingSession(session_id="dialog-holds-open")
    requests: list[tuple[str, str, str, str]] = []
    sess.on_js_dialog_request = lambda rid, dtype, message, default: requests.append(
        (rid, dtype, message, default)
    )
    dialog = _FakeDialog("confirm", "I am a JS Confirm")

    sess._on_dialog(dialog)

    assert dialog.accepted_with == []
    assert dialog.dismissed is False
    assert sess.binding_errors == []
    assert len(requests) == 1
    request_id, dialog_type, message, _default = requests[0]
    assert dialog_type == "confirm"
    assert message == "I am a JS Confirm"
    assert sess._pending_dialog[0] == request_id


def test_a_sign_in_box_is_held_for_the_person_and_cancelled_if_nobody_answers() -> None:
    """EXEC-26: never answered on the person's behalf. Left unanswered it is Cancelled, never OK'd, and a sign-in
    records nothing either way."""
    sess = RecordingSession(session_id="dialog-auth-mode", auth_mode=True)
    asked: list[str] = []
    sess.on_js_dialog_request = lambda request_id, dialog_type, message, default: asked.append(message)
    dialog = _FakeDialog("confirm", "Sign out your other sessions?")

    sess._on_dialog(dialog)
    assert asked == ["Sign out your other sessions?"]
    assert dialog.accepted_with == [] and dialog.dismissed is False

    sess._pending_dialog = (*sess._pending_dialog[:4], -1e9, None)  # long past the time limit
    sess._drain_js_dialog_sync()
    assert dialog.dismissed is True and dialog.accepted_with == []
    assert sess._pending_dialog is None and sess._pending_payloads.empty()


def test_resolve_js_dialog_is_queued_not_applied_directly() -> None:
    """Dialog.accept()/dismiss() are Playwright sync-API calls and must run on the recorder's
    own driver thread, never on whatever thread calls resolve_js_dialog."""
    sess = RecordingSession(session_id="dialog-resolve-queued")
    dialog = _FakeDialog("confirm", "Are you sure?")
    sess._pending_dialog = ("req-1", dialog, "confirm", "Are you sure?", 0.0, None)

    sess.resolve_js_dialog("req-1", True, "")

    assert dialog.accepted_with == []
    request_id, accepted, text = sess._dialog_results.get_nowait()
    assert (request_id, accepted, text) == ("req-1", True, "")


def test_drain_js_dialog_accepts_with_the_studio_answer_and_records_it() -> None:
    sess = RecordingSession(session_id="dialog-drain-accept")
    dialog = _FakeDialog("prompt", "I am a JS Prompt")
    sess._pending_dialog = ("req-1", dialog, "prompt", "I am a JS Prompt", 0.0, None)
    sess.resolve_js_dialog("req-1", True, "Conxa prompt")

    sess._drain_js_dialog_sync()

    assert dialog.accepted_with == ["Conxa prompt"]
    assert sess._pending_dialog is None
    payload, _src_page, _src_frame = sess._pending_payloads.get_nowait()
    assert payload["action"]["action"] == "dialog_accept"
    recorded = json.loads(payload["action"]["value"])
    assert recorded == {"type": "prompt", "message": "I am a JS Prompt", "value": "Conxa prompt"}


def test_drain_js_dialog_dismiss_records_dialog_dismiss() -> None:
    sess = RecordingSession(session_id="dialog-drain-dismiss")
    dialog = _FakeDialog("confirm", "Are you sure?")
    sess._pending_dialog = ("req-1", dialog, "confirm", "Are you sure?", 0.0, None)
    sess.resolve_js_dialog("req-1", False, "")

    sess._drain_js_dialog_sync()

    assert dialog.dismissed is True
    assert dialog.accepted_with == []
    payload, _src_page, _src_frame = sess._pending_payloads.get_nowait()
    assert payload["action"]["action"] == "dialog_dismiss"


class _FakePageForBringToFront:
    def __init__(self, closed: bool = False) -> None:
        self._closed = closed
        self.bring_to_front_calls = 0

    def is_closed(self) -> bool:
        return self._closed

    def bring_to_front(self) -> None:
        self.bring_to_front_calls += 1


def test_drain_js_dialog_brings_the_page_to_front_after_resolving() -> None:
    """The dialog is closed at the CDP level the instant accept()/dismiss() is called, but the
    window sat behind the Studio modal while that happened, and Windows can leave the now-dead
    native dialog's pixels on screen until that window repaints. Activating the tab forces a
    repaint — without minimizing anything — so the human doesn't come back to a stale ghost box.
    """
    sess = RecordingSession(session_id="dialog-drain-bring-to-front")
    dialog = _FakeDialog("alert", "I am a JS Alert")
    page = _FakePageForBringToFront()
    sess._pending_dialog = ("req-1", dialog, "alert", "I am a JS Alert", 0.0, page)
    sess.resolve_js_dialog("req-1", True, "")

    sess._drain_js_dialog_sync()

    assert dialog.accepted_with == [""]
    assert page.bring_to_front_calls == 1


def test_drain_js_dialog_timeout_also_brings_the_page_to_front() -> None:
    from conxa_compile.recorder import session_common

    sess = RecordingSession(session_id="dialog-timeout-bring-to-front")
    dialog = _FakeDialog("alert", "Forgotten alert")
    page = _FakePageForBringToFront()
    opened_at = time.monotonic() - (session_common._JS_DIALOG_TIMEOUT_S + 1)
    sess._pending_dialog = ("req-1", dialog, "alert", "Forgotten alert", opened_at, page)

    sess._drain_js_dialog_sync()

    assert dialog.accepted_with == [""]
    assert page.bring_to_front_calls == 1


def test_drain_js_dialog_ignores_a_stale_answer_for_an_already_resolved_dialog() -> None:
    """A second dialog can only open after the first resolves, but an in-flight Studio answer
    for the first must never be misapplied to whatever dialog is pending now."""
    sess = RecordingSession(session_id="dialog-drain-stale")
    dialog = _FakeDialog("alert", "Second alert")
    sess._pending_dialog = ("req-2", dialog, "alert", "Second alert", 0.0, None)
    sess.resolve_js_dialog("req-1", True, "")  # answer for a dialog that's no longer pending

    sess._drain_js_dialog_sync()

    assert dialog.accepted_with == []
    assert sess._pending_dialog is not None
    assert sess._pending_dialog[0] == "req-2"


def test_drain_js_dialog_logs_a_dropped_answer_instead_of_silently_discarding_it() -> None:
    """Previously the stale-answer branch above just `return`ed with no trace — a human's answer
    to a Studio dialog could vanish with nothing anywhere to explain why the recording seemed to
    hang. Losing the answer is still correct (see the test above); doing it silently was the bug."""
    sess = RecordingSession(session_id="dialog-drain-stale-logged")
    dialog = _FakeDialog("alert", "Second alert")
    sess._pending_dialog = ("req-2", dialog, "alert", "Second alert", 0.0, None)
    sess.resolve_js_dialog("req-1", True, "")

    sess._drain_js_dialog_sync()

    assert any(
        e.startswith("dialog_answer_dropped: expected req-2, got req-1")
        for e in sess.binding_errors
    )


def test_drain_js_dialog_fires_on_js_dialog_resolved_only_after_a_successful_answer() -> None:
    """The Studio waits for this event before releasing its always-on-top pin (see
    RecordWorkflowDialog.tsx's answerJsDialog) — it must only fire once the dialog was actually
    accepted/dismissed, not merely because an answer arrived."""
    sess = RecordingSession(session_id="dialog-drain-resolved-event")
    dialog = _FakeDialog("prompt", "I am a JS Prompt")
    sess._pending_dialog = ("req-1", dialog, "prompt", "I am a JS Prompt", 0.0, None)
    sess.resolve_js_dialog("req-1", True, "Conxa prompt")
    resolved: list[str] = []
    sess.on_js_dialog_resolved = resolved.append

    sess._drain_js_dialog_sync()

    assert resolved == ["req-1"]


def test_drain_js_dialog_notifies_cancelled_when_accept_itself_fails() -> None:
    """If dialog.accept()/dismiss() raises (e.g. the dialog handle went stale), the Studio must
    not be told "resolved" — it would otherwise stay pinned on top forever waiting for a
    confirmation that already happened wrong. Falling back to on_js_dialog_cancelled reuses the
    signal the Studio already understands as "stop waiting, close your modal"."""
    sess = RecordingSession(session_id="dialog-drain-resolve-error")

    class _ExplodingDialog(_FakeDialog):
        def accept(self, prompt_text: str = "") -> None:
            raise RuntimeError("dialog already handled")

    dialog = _ExplodingDialog("prompt", "I am a JS Prompt")
    sess._pending_dialog = ("req-1", dialog, "prompt", "I am a JS Prompt", 0.0, None)
    sess.resolve_js_dialog("req-1", True, "Conxa prompt")
    resolved: list[str] = []
    cancelled: list[str] = []
    sess.on_js_dialog_resolved = resolved.append
    sess.on_js_dialog_cancelled = cancelled.append

    sess._drain_js_dialog_sync()

    assert resolved == []
    assert cancelled == ["req-1"]
    assert any(e.startswith("dialog_resolve_error:") for e in sess.binding_errors)


def test_drain_js_dialog_auto_accepts_past_the_timeout(monkeypatch) -> None:
    """A forgotten Studio modal must not be able to wedge a recording forever — see
    _JS_DIALOG_TIMEOUT_S. The recorder must still get an explicit signal to close its UI."""
    from conxa_compile.recorder import session_common

    sess = RecordingSession(session_id="dialog-drain-timeout")
    dialog = _FakeDialog("alert", "Forgotten alert")
    opened_at = time.monotonic() - (session_common._JS_DIALOG_TIMEOUT_S + 1)
    sess._pending_dialog = ("req-1", dialog, "alert", "Forgotten alert", opened_at, None)
    cancelled: list[str] = []
    sess.on_js_dialog_cancelled = cancelled.append

    sess._drain_js_dialog_sync()

    assert dialog.accepted_with == [""]
    assert sess._pending_dialog is None
    assert cancelled == ["req-1"]
    assert "dialog_timeout_autoaccept" in sess.binding_errors
    payload, _src_page, _src_frame = sess._pending_payloads.get_nowait()
    assert payload["action"]["action"] == "dialog_accept"


class _FakeCdpSession:
    def __init__(self) -> None:
        self.sent: list[str] = []

    def send(self, method: str, params: dict | None = None) -> dict:
        self.sent.append(method)
        return {}


class _FakePageThatHangsOnEvaluate:
    """Stands in for a page whose renderer is blocked by an open native dialog: evaluate()
    never returns (here: raises instead, since a test can't actually hang) — exactly the
    reentrancy deadlock _pump_ping_sync exists to avoid touching in the first place."""

    def evaluate(self, expression: str, arg=None) -> None:
        raise AssertionError(
            "page.evaluate() was called — this is exactly the call that hangs forever "
            "against a dialog-blocked renderer with no timeout available"
        )


def test_pump_ping_uses_the_cdp_session_and_never_touches_evaluate() -> None:
    """The routine path, every pump tick: must go through Page.getNavigationHistory (a
    browser/target-level CDP command immune to a dialog blocking the renderer), never
    page.evaluate() — see _pump_ping_sync's docstring for the deadlock this replaced."""
    sess = RecordingSession(session_id="pump-ping-cdp")
    page = _FakePageThatHangsOnEvaluate()
    cdp = _FakeCdpSession()
    sess._nav_cdp_sessions[id(page)] = cdp

    sess._pump_ping_sync(page)  # would raise via the fake if it fell through to evaluate()

    assert cdp.sent == ["Page.getNavigationHistory"]


def test_pump_ping_falls_back_to_evaluate_only_without_a_cdp_session() -> None:
    """No CDP session yet for this page (creation failed, or it hasn't been registered this
    tick) — the rarer fallback path still exists, and is the only path where evaluate() is
    used at all."""
    sess = RecordingSession(session_id="pump-ping-fallback")

    class _FakePage:
        def __init__(self) -> None:
            self.evaluate_calls = 0

        def evaluate(self, expression: str, arg=None) -> int:
            self.evaluate_calls += 1
            return 0

    page = _FakePage()

    sess._pump_ping_sync(page)

    assert page.evaluate_calls == 1


# The other half of the reentrancy race — a dialog opening on a page between the pump loop's
# top-of-tick _pending_dialog check and this per-page block reaching that same page — lives
# entirely inside _run_sync_recorder's per-tick loop (real Playwright pages, real threading),
# not something this file's fixtures can drive without a live browser. It's covered by the
# guard directly above the bridge-install/pump-ping calls in that loop: skip a page the
# pending dialog names before touching either. See docs/testing/ for the live recording
# repro that exercises this end to end.


# ─── DialogSyncServer integration (session.py side) ────────────────────────────────────────
# A real recording showed alert() succeeding but confirm()/prompt() failing whenever the human
# took more than a few seconds to answer — Chromium apparently has its own patience limit for
# an unacknowledged CDP dialog that no amount of sequencing on the Python side can extend. These
# tests cover the pieces added to route alert/confirm/prompt through DialogSyncServer instead
# (a local HTTP server the page's own overridden window.alert/confirm/prompt talk to via a
# synchronous XHR, so the real native dialog never opens and there's nothing for Chromium to
# grow impatient with). beforeunload still goes through the older CDP path tested above.


class _FakeDialogServer:
    def __init__(self, owns_request_id: str | None = None) -> None:
        self.owns_request_id = owns_request_id
        self.resolve_calls: list[tuple[str, bool, str]] = []

    def resolve(self, request_id: str, accepted: bool, text: str) -> bool:
        self.resolve_calls.append((request_id, accepted, text))
        return request_id == self.owns_request_id


def test_resolve_js_dialog_routes_through_the_dialog_server_first() -> None:
    """The common case: alert/confirm/prompt answers belong to the dialog server, which
    unblocks the page's own synchronous XHR directly — must not also fall through to the
    older CDP-path queue."""
    sess = RecordingSession(session_id="resolve-routes-to-server")
    fake = _FakeDialogServer(owns_request_id="req-1")
    sess._dialog_server = fake

    sess.resolve_js_dialog("req-1", True, "conxa")

    assert fake.resolve_calls == [("req-1", True, "conxa")]
    assert sess._dialog_results.empty()


def test_resolve_js_dialog_falls_back_to_cdp_queue_for_a_request_the_server_does_not_own() -> None:
    """beforeunload answers don't belong to the dialog server (it only intercepts
    alert/confirm/prompt) — must still reach the older _dialog_results queue that
    _drain_js_dialog_sync drains."""
    sess = RecordingSession(session_id="resolve-falls-back-to-cdp")
    fake = _FakeDialogServer(owns_request_id="some-other-request")
    sess._dialog_server = fake

    sess.resolve_js_dialog("req-1", True, "")

    assert fake.resolve_calls == [("req-1", True, "")]
    request_id, accepted, text = sess._dialog_results.get_nowait()
    assert (request_id, accepted, text) == ("req-1", True, "")


class _FakePageForHref:
    def __init__(self, url: str, closed: bool = False) -> None:
        self.url = url
        self._closed = closed

    def is_closed(self) -> bool:
        return self._closed


def test_page_by_href_finds_the_matching_open_page() -> None:
    sess = RecordingSession(session_id="page-by-href-match")
    wanted = _FakePageForHref("https://example.com/checkout")
    other = _FakePageForHref("https://example.com/cart")

    class _Ctx:
        pages = [other, wanted]

    sess._context = _Ctx()

    found = sess._page_by_href_sync("https://example.com/checkout")

    assert found is wanted


def test_page_by_href_falls_back_to_active_page_when_nothing_matches() -> None:
    """A page can navigate between the dialog-server call and this lookup — matching this
    file's existing tolerance for similar edge cases (e.g. nav-history's own docstring)."""
    sess = RecordingSession(session_id="page-by-href-fallback")
    only_page = _FakePageForHref("https://example.com/somewhere-else")

    class _Ctx:
        pages = [only_page]

    sess._context = _Ctx()
    sess._page = only_page

    found = sess._page_by_href_sync("https://example.com/checkout")

    assert found is only_page


def test_dialog_server_answered_queues_a_dialog_accept_event_and_resolves_the_studio() -> None:
    sess = RecordingSession(session_id="dialog-server-answered")
    resolved: list[str] = []
    sess.on_js_dialog_resolved = resolved.append

    sess._on_dialog_server_answered("req-1", "prompt", "Enter name", True, "conxa", "https://x.test")

    assert resolved == ["req-1"]
    accepted, dialog_type, message, text, href = sess._dialog_server_events.get_nowait()
    assert (accepted, dialog_type, message, text, href) == (True, "prompt", "Enter name", "conxa", "https://x.test")


def test_dialog_server_timed_out_queues_a_forced_accept_and_logs_it() -> None:
    """Mirrors the old CDP timeout path exactly: forced accept with empty text (not a
    dismiss), so a downstream step depending on "something" being entered doesn't also have
    to handle a distinct forgotten-dialog-dismiss outcome."""
    sess = RecordingSession(session_id="dialog-server-timeout")
    cancelled: list[str] = []
    sess.on_js_dialog_cancelled = cancelled.append

    sess._on_dialog_server_timed_out("req-1", "confirm", "Are you sure?", "https://x.test")

    assert cancelled == ["req-1"]
    assert "dialog_timeout_autoaccept" in sess.binding_errors
    accepted, dialog_type, message, text, href = sess._dialog_server_events.get_nowait()
    assert (accepted, dialog_type, message, text, href) == (True, "confirm", "Are you sure?", "", "https://x.test")


def test_drain_dialog_server_events_records_a_dialog_accept_step() -> None:
    sess = RecordingSession(session_id="drain-dialog-server-events")
    page = _FakePageForHref("https://example.com/checkout")

    class _Ctx:
        pages = [page]

    sess._context = _Ctx()
    sess._dialog_server_events.put((True, "prompt", "Enter name", "conxa", "https://example.com/checkout"))

    sess._drain_dialog_server_events_sync()

    payload, src_page, _src_frame = sess._pending_payloads.get_nowait()
    assert payload["action"]["action"] == "dialog_accept"
    assert json.loads(payload["action"]["value"]) == {
        "type": "prompt",
        "message": "Enter name",
        "value": "conxa",
    }
    assert src_page is page


class _FakeGroupPage:
    """A page that lands wherever the fake web says this address lands for this kind of visitor."""

    def __init__(self, landing):
        self._landing = landing
        self.url = "about:blank"
        self._probe: dict = {}

    def on(self, *_a):
        pass

    def remove_listener(self, *_a):
        pass

    def goto(self, url, **_kw):
        self.url, self._probe = self._landing[url]

    def wait_for_load_state(self, *_a, **_kw):
        pass

    def wait_for_timeout(self, _ms):
        pass

    def evaluate(self, _script):
        return self._probe


class _FakeGroupContext:
    def __init__(self, landing, kwargs):
        self.kwargs = kwargs
        self.init_scripts: list[str] = []
        self._landing = landing

    def add_init_script(self, script):
        self.init_scripts.append(script)

    def new_page(self):
        return _FakeGroupPage(self._landing)

    def cookies(self):
        return []


class _FakeGroupBrowser:
    def __init__(self, landing_in, landing_out):
        self.contexts: list[_FakeGroupContext] = []
        self._in, self._out = landing_in, landing_out
        self.closed = False

    def new_context(self, **kwargs):
        ctx = _FakeGroupContext(self._in if "storage_state" in kwargs else self._out, kwargs)
        self.contexts.append(ctx)
        return ctx

    def close(self):
        self.closed = True


def _fake_group_playwright(monkeypatch, landing_in, landing_out):
    browser = _FakeGroupBrowser(landing_in, landing_out)
    launches: list[bool] = []

    class _Pw:
        chromium = type("C", (), {"launch": staticmethod(lambda headless=True: launches.append(headless) or browser)})()

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    monkeypatch.setattr(recorder_session, "sync_playwright", lambda: _Pw())
    monkeypatch.setattr(session_probe, "sync_playwright", lambda: _Pw())
    return browser, launches


def _saved_app(tmp_path, app_id, host, cookie, **kw):
    path = tmp_path / f"{app_id}.json"
    path.write_text(json.dumps({"cookies": [{"name": cookie, "value": "v", "domain": host, "path": "/"}], "origins": []}), encoding="utf-8")
    return GroupApp(id=app_id, name=app_id.upper(), login_url=f"https://{host}/login", storage_state_path=str(path), **kw)


_SIGNED_OUT_PAGE = {"passwordBox": True, "otpLike": False, "markers": []}
_SIGNED_IN_PAGE = {"passwordBox": False, "otpLike": False, "markers": []}


def test_group_probe_uses_one_browser_with_every_apps_session_and_stealth_options(monkeypatch, tmp_path) -> None:
    """The check runs the way a run does: ONE Chromium, one context holding the merged sessions of
    every app in the group, a tab per checked app, plus a cookie-less context for the baseline."""
    a = _saved_app(tmp_path, "a", "a.test", "ca")
    b = _saved_app(tmp_path, "b", "b.test", "cb")
    landing_in = {
        "https://a.test/login": ("https://a.test/home", _SIGNED_IN_PAGE),
        "https://b.test/login": ("https://b.test/login", _SIGNED_OUT_PAGE),
    }
    landing_out = {
        "https://a.test/login": ("https://a.test/login", _SIGNED_OUT_PAGE),
        "https://b.test/login": ("https://b.test/login", _SIGNED_OUT_PAGE),
    }
    browser, launches = _fake_group_playwright(monkeypatch, landing_in, landing_out)

    result = session_probe.check_group_sessions_sync([a, b], [a, b])

    assert result == {"a": "ready", "b": "expired"}
    assert launches == [True]  # one headless Chromium for the whole group
    session_ctx, baseline_ctx = browser.contexts
    assert {c["name"] for c in session_ctx.kwargs["storage_state"]["cookies"]} == {"ca", "cb"}
    assert "storage_state" not in baseline_ctx.kwargs  # genuinely signed out
    for ctx in (session_ctx, baseline_ctx):
        assert ctx.kwargs["user_agent"] == session_probe._STEALTH_CONTEXT_OPTIONS["user_agent"]
        assert ctx.kwargs["timezone_id"] == "America/New_York"
    assert session_ctx.init_scripts == [session_probe._MASK_AUTOMATION_SCRIPT]
    assert browser.closed


def test_checking_one_app_still_loads_the_whole_groups_sessions(monkeypatch, tmp_path) -> None:
    """"Check now" on one app sees the same cookies a run would: a shared sign-in cookie belonging
    to a sibling app is in the browser too."""
    a = _saved_app(tmp_path, "a", "a.test", "ca")
    b = _saved_app(tmp_path, "b", "b.test", "cb")
    landing = {"https://a.test/login": ("https://a.test/home", _SIGNED_IN_PAGE)}
    landing_out = {"https://a.test/login": ("https://a.test/login", _SIGNED_OUT_PAGE)}
    browser, _launches = _fake_group_playwright(monkeypatch, landing, landing_out)

    assert session_probe.check_group_sessions_sync([a], [a, b]) == {"a": "ready"}
    assert {c["name"] for c in browser.contexts[0].kwargs["storage_state"]["cookies"]} == {"ca", "cb"}


def test_group_probe_page_matching_the_signed_out_baseline_is_not_ready(monkeypatch, tmp_path) -> None:
    a = _saved_app(tmp_path, "a", "a.test", "ca")
    same = ("https://a.test/login", _SIGNED_IN_PAGE)
    _fake_group_playwright(monkeypatch, {"https://a.test/login": same}, {"https://a.test/login": same})
    # not login-shaped by password box, but /login is a sign-in address, so this reads as expired
    assert session_probe.check_group_sessions_sync([a], [a]) == {"a": "expired"}

    b = _saved_app(tmp_path, "b", "b.test", "cb")
    root = ("https://b.test/", _SIGNED_IN_PAGE)
    _fake_group_playwright(monkeypatch, {"https://b.test/login": root}, {"https://b.test/login": root})
    assert session_probe.check_group_sessions_sync([b], [b]) == {"b": "unverified"}


def test_group_probe_driver_failure_is_unverified_not_ready(monkeypatch, tmp_path) -> None:
    a = _saved_app(tmp_path, "a", "a.test", "ca")

    def _boom():
        raise RuntimeError("driver died")

    monkeypatch.setattr(recorder_session, "sync_playwright", _boom)
    monkeypatch.setattr(session_probe, "sync_playwright", _boom)
    assert session_probe.check_group_sessions_sync([a], [a]) == {"a": "unverified"}


def test_missing_or_corrupt_saved_session_is_expired_without_a_browser(monkeypatch, tmp_path) -> None:
    corrupt = tmp_path / "bad.json"
    corrupt.write_text("{not json", encoding="utf-8")
    missing = GroupApp(id="m", name="M", login_url="https://m.test/login", storage_state_path=str(tmp_path / "gone.json"))
    broken = GroupApp(id="c", name="C", login_url="https://c.test/login", storage_state_path=str(corrupt))

    def _no_browser():
        raise AssertionError("no browser should start")

    monkeypatch.setattr(recorder_session, "sync_playwright", _no_browser)
    monkeypatch.setattr(session_probe, "sync_playwright", _no_browser)
    assert session_probe.check_group_sessions_sync([missing, broken], [missing, broken]) == {"m": "expired", "c": "expired"}


def test_a_download_waits_for_its_click_report_before_it_is_queued(monkeypatch):
    """BUILD-47: the launched path saved a small file before bridge.js delivered the click that
    started it, so download_observed landed after the NEXT click. The page is pumped for the grace
    window first, so the click's report is delivered ahead of the download."""
    import time
    from types import SimpleNamespace

    from conxa_compile.recorder import session_files

    monkeypatch.setattr(session_files, "_DOWNLOAD_CLICK_GRACE_S", 0.2)
    pumped: list[int] = []
    page = SimpleNamespace(wait_for_timeout=lambda ms: (pumped.append(ms), time.sleep(ms / 1000))[0])
    fake = SimpleNamespace(_page=page)
    started = time.monotonic()
    recorder_session.RecordingSession._pump_until_grace(fake, started, None)
    # The page is pumped (at least once) and the wait lasts the whole grace window. How many 50 ms pumps fit
    # depends on how busy the machine is, so the count is not pinned.
    assert time.monotonic() - started >= 0.2 and len(pumped) >= 1

    closed = SimpleNamespace(_page=SimpleNamespace(wait_for_timeout=lambda ms: (_ for _ in ()).throw(RuntimeError("closed"))))
    t0 = time.monotonic()
    recorder_session.RecordingSession._pump_until_grace(closed, t0, None)   # a closed page still just waits
    assert time.monotonic() - t0 >= 0.2


# ── BUILD-80: a step is saved the moment it happens; what the page did afterwards is merged in later ──────────────

def _stamped(uid_seq: int, bridge: str = "b1", action: str = "click") -> dict:
    p = _payload(action)
    p.update({"uid": f"{bridge}-{uid_seq}", "bridge": bridge, "seq": uid_seq})
    return p


def _session_with_page(tmp_path, name: str) -> RecordingSession:
    sess = RecordingSession(session_id=name, data_root=tmp_path)
    sess._video_session_start_wall_ms = 1

    class FakePage:
        def is_closed(self) -> bool:
            return False

    sess._page = FakePage()
    return sess


def test_an_amendment_is_merged_into_the_step_it_names(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "amend-merge")
    sess._consume_payload_sync(_stamped(1))
    sess._consume_payload_sync(_stamped(2))

    sess._consume_payload_sync({
        "_amend": "b1-1",
        "state_change": {"before": "a", "after": "b", "dom_diff": {"added": ["dialog"], "removed": []}},
        "post_watch": {"progress_seen": True, "waited_ms": 900, "final_status": [], "progress_words": ["uploading"], "cut_by_stop": True},
    })

    first, second = sess.snapshot_events()
    assert first["state_change"]["after"] == "b"
    assert first["post_watch"]["cut_by_stop"] is True
    assert second["state_change"]["after"] == "" and second["post_watch"] is None
    assert first["extras"]["uid"] == "b1-1" and first["extras"]["seq"] == 1
    saved = [json.loads(line) for line in (tmp_path / "sessions" / "amend-merge" / "events.jsonl").read_text(encoding="utf-8").splitlines()]
    assert saved[0]["post_watch"]["progress_words"] == ["uploading"]


def test_an_amendment_is_still_applied_after_the_recording_was_paused(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "amend-paused")
    sess._consume_payload_sync(_stamped(1))
    sess.pause()

    sess._consume_payload_sync({"_amend": "b1-1", "_paused": True, "state_change": {"before": "a", "after": "b"}})

    assert sess.snapshot_events()[0]["state_change"]["after"] == "b"


def test_an_amendment_for_a_step_that_is_gone_is_ignored(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "amend-orphan")
    sess._consume_payload_sync(_stamped(1))

    sess._consume_payload_sync({"_amend": "nope-9", "state_change": {"before": "a", "after": "b"}})

    assert sess.snapshot_events()[0]["state_change"]["after"] == ""
    assert not any(e.startswith("amend_error") for e in sess.binding_errors)


def test_steps_that_all_arrive_leave_no_gap(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "gaps-none")
    for n in (1, 2, 3):
        sess._consume_payload_sync(_stamped(n))

    assert sess.capture_gaps() == [] and sess.capture_gap_count() == 0


def test_a_missing_step_number_is_reported_as_a_lost_step(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "gaps-hole")
    sess._consume_payload_sync(_stamped(1))
    sess._consume_payload_sync(_stamped(3))

    gaps = sess.capture_gaps()
    assert gaps == [{"kind": "lost_step", "bridge": "b1", "count": 1, "missing": [2]}]
    assert sess.capture_gap_count() == 1


def test_a_step_the_page_says_it_issued_at_stop_but_never_arrived_is_a_lost_step(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "gaps-tail")
    sess._consume_payload_sync(_stamped(1))
    sess._flush_last_seq["b1"] = 3     # what __skillFlush() answered at Stop

    assert sess.capture_gap_count() == 2


def test_a_step_dropped_on_purpose_is_not_a_lost_step(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "gaps-paused")
    sess._consume_payload_sync(_stamped(1))
    paused = _stamped(2)
    paused["_paused"] = True
    sess._consume_payload_sync(paused)

    assert len(sess.snapshot_events()) == 1 and sess.capture_gap_count() == 0


def test_a_click_on_something_that_is_not_a_control_is_diagnostic_only(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "gaps-click")

    sess._binding_sink_sync({"page": None, "frame": None}, {"_gap": {"reason": "no_target", "tag": "p", "role": ""}})

    assert [g["kind"] for g in sess.capture_gaps()] == ["unrecorded_click"]
    assert sess.capture_gap_count() == 0
    assert sess.ignored_click_count() == 1  # WF-9 9.3: still told to the person, but not as a lost step
    assert sess._pending_payloads.empty()


def test_the_stop_barrier_waits_for_every_step_number_and_every_open_watch(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "barrier")
    sess._consume_payload_sync(_stamped(1))
    state = {"bridge": "b1", "last_seq": 2, "open": 0}

    assert sess._bridges_settled([state]) is False                      # step 2 has not arrived
    sess._consume_payload_sync(_stamped(2))
    assert sess._bridges_settled([state]) is True
    assert sess._bridges_settled([{**state, "open": 1}]) is False       # a watch is still open
    assert sess._bridges_settled([]) is True                            # no page left to ask


def test_a_late_caption_fills_an_empty_label_but_never_replaces_one(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "amend-label")
    sess._consume_payload_sync(_stamped(1))
    sess._consume_payload_sync(_stamped(2))
    first_label = (sess.snapshot_events()[0].get("target") or {}).get("label_text") or ""
    assert first_label == ""

    sess._consume_payload_sync({"_amend": "b1-1", "target_label_text": "Username"})
    sess._consume_payload_sync({"_amend": "b1-1", "target_label_text": "Something else"})

    assert sess.snapshot_events()[0]["target"]["label_text"] == "Username"
    assert (sess.snapshot_events()[1]["target"].get("label_text") or "") == ""


def test_learning_tries_the_success_address_when_the_sign_in_address_learns_nothing(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "learn-fallback")
    asked: list[str] = []

    def fake(probe_url, existing=None):
        asked.append(probe_url)
        if probe_url.endswith("/login"):
            return None, "You don't look signed in yet. Check your details, finish signing in, then click Done again.", True
        return {"version": 1, "probe_url": probe_url}, "", False

    sess._learn_auth_at_sync = fake
    definition, reason = sess._perform_learn_auth_sync("https://app.test/login", None, "https://app.test/home/{}")
    assert definition == {"version": 1, "probe_url": "https://app.test/home/"} and reason == ""
    assert asked == ["https://app.test/login", "https://app.test/home/"]


def test_learning_does_not_retry_when_the_browser_itself_failed(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "learn-no-retry")
    asked: list[str] = []

    def fake(probe_url, existing=None):
        asked.append(probe_url)
        return None, "The login window closed before this could be confirmed.", False

    sess._learn_auth_at_sync = fake
    assert sess._perform_learn_auth_sync("https://app.test/login", None, "https://app.test/home") == (
        None, "The login window closed before this could be confirmed.")
    assert asked == ["https://app.test/login"]


def _own_page_reads(sess, reads: list[dict]) -> list[str]:
    """The person's own page answers Done's reads in turn ({"url", **probe}); the check tabs would pass."""
    asked: list[str] = []
    queue = list(reads)
    current: dict = {}

    def evaluate(script):
        current.clear()
        current.update(queue.pop(0) if queue else reads[-1])
        return {k: v for k, v in current.items() if k != "url"}

    type(sess._page).url = property(lambda _self: current.get("url", ""))
    sess._page.evaluate = evaluate
    sess._idle_sync = lambda _s: None

    def check_tabs_pass(probe_url, existing=None):
        asked.append(probe_url)
        return {"version": 1, "probe_url": probe_url}, "", False

    sess._learn_auth_at_sync = check_tabs_pass
    return asked


_OPENED_APP = {"passwordBox": False, "otpLike": False, "controls": 40, "markers": []}


def test_done_is_refused_while_the_persons_own_page_is_a_sign_in_step(tmp_path) -> None:
    """ServiceNow: the check tab opens the login address and shows a plain email page (it would pass), while the
    person's own window still asks for an emailed code in one plain box. Their page decides: refused, and the
    check tabs never run. Same for split code boxes and for a page with only a handful of controls (a robot check,
    terms, approve on your phone), in any language."""
    from conxa_compile.sign_in import auth_learning

    for name, probe in (
        ("code-box", {"passwordBox": False, "otpLike": True, "controls": 9}),
        ("one-plain-box", {"passwordBox": False, "otpLike": False, "controls": 6}),
        ("password", {"passwordBox": True, "otpLike": False, "controls": 30}),
    ):
        sess = _session_with_page(tmp_path, f"learn-step-{name}")
        asked = _own_page_reads(sess, [{**probe, "url": "https://signon.example.com/x_auth.do"}])
        assert sess._perform_learn_auth_sync("https://signon.example.com/", None, "") == (
            None, auth_learning.SIGN_IN_STEP_REASON), name
        assert asked == [], name


def test_done_is_refused_while_the_persons_page_is_still_moving(tmp_path) -> None:
    """A redirect loop between two sign-in hosts: each read finds another address, so nothing has opened yet."""
    from conxa_compile.sign_in import auth_learning

    sess = _session_with_page(tmp_path, "learn-moving")
    asked = _own_page_reads(sess, [{**_OPENED_APP, "url": "https://signon.example.com/"},
                                   {**_OPENED_APP, "url": "https://sso.example.com/sso/saml"}])
    assert sess._perform_learn_auth_sync("https://signon.example.com/", None, "") == (
        None, auth_learning.SIGN_IN_STEP_REASON)
    assert asked == []


def test_done_on_a_settled_opened_app_goes_on_to_the_check_tabs(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "learn-opened")
    asked = _own_page_reads(sess, [{**_OPENED_APP, "url": "https://org1.app.example.net/lightning/page/home"}])
    definition, reason = sess._perform_learn_auth_sync("https://login.example.com/", None, "")
    assert definition == {"version": 1, "probe_url": "https://login.example.com/"} and reason == ""
    assert asked == ["https://login.example.com/"]


def test_journey_hosts_keep_each_host_once_and_stay_small() -> None:
    """A minute-long redirect loop between two sign-in hosts once saved ~140 entries."""
    hosts: list[str] = []
    for _ in range(70):
        for host in ("signon.example.com", "ssosignon.example.com"):
            session_common._add_journey_host(hosts, host)
    session_common._add_journey_host(hosts, "org1.app.example.net")
    assert hosts == ["signon.example.com", "ssosignon.example.com", "org1.app.example.net"]
    for i in range(40):
        session_common._add_journey_host(hosts, f"h{i}.example.com")
    assert len(hosts) == session_common._JOURNEY_HOSTS_MAX
    assert hosts[0] == "signon.example.com" and hosts[-1] == "h39.example.com"


def test_a_definition_the_app_already_has_is_tried_at_its_own_address_first(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "learn-existing")
    asked: list[str] = []
    existing = {"version": 1, "probe_url": "https://app.test/home"}

    def fake(probe_url, existing_def=None):
        asked.append(probe_url)
        return existing, "", False

    sess._learn_auth_at_sync = fake
    assert sess._perform_learn_auth_sync("https://app.test/login", existing, "https://app.test/home") == (existing, "")
    assert asked == ["https://app.test/home"]


def test_typing_that_goes_on_keeps_its_number_so_the_live_list_updates_its_row(tmp_path) -> None:
    """BUILD-91 (2): the live count said 5 where the saved recording had 4; the merged typing came with a new number."""
    sess = _session_with_page(tmp_path, "merge-seq")
    rows: list[int] = []
    sess.event_hook = lambda ev: rows.append(ev.extras["sequence"])
    sess._consume_payload_sync(_payload("click"))
    for value in ("Ada", "Ada Lovelace"):
        typed = _payload("type")
        typed["action"]["value"] = value
        sess._consume_payload_sync(typed)

    saved = sess.snapshot_events()
    assert [e["action"]["value"] for e in saved] == [None, "Ada Lovelace"]
    assert rows == [1, 2, 2]                                    # one row per saved step
    assert len(set(rows)) == len(saved)


def _doc_step(uid_seq: int, doc: str, url: str = "https://shop.test/checkout") -> dict:
    p = _stamped(uid_seq)
    p["doc_id"] = doc
    p["page"] = {"url": url, "title": ""}
    return p


def test_a_step_whose_page_was_gone_gets_the_copy_its_page_sent_as_it_was_left(tmp_path, monkeypatch) -> None:
    """BUILD-99 (2): the recorder copied the page after a link had already left it, so the step had no copy."""
    saved_html: list[str] = []
    monkeypatch.setattr(session_payloads.snapshot_store, "save_dom_snapshot",
                        lambda sid, html: (saved_html.append(html), ("h-old", None))[1])
    sess = _session_with_page(tmp_path, "doc-copy")
    sess._consume_payload_sync(_doc_step(1, "docA"))            # FakePage has no content(): its own copy is lost
    assert sess.snapshot_events()[0]["snapshot"]["dom_hash"] == ""

    sess._consume_payload_sync({"_doc_copy": {"doc_id": "docOther", "html": "<html>other</html>", "ms": 5, "results": []}})
    assert sess.snapshot_events()[0]["snapshot"]["dom_hash"] == ""   # another page's copy is never used
    sess._consume_payload_sync({"_doc_copy": {"doc_id": "docA", "html": "<html>A</html>", "ms": 7, "results": []}})

    snap = sess.snapshot_events()[0]["snapshot"]
    assert (snap["dom_hash"], snap["doc_id"], snap["captured_ms"]) == ("h-old", "docA", 7)
    assert saved_html == ["<html>A</html>"]
    assert "<html>A</html>" not in (tmp_path / "sessions" / "doc-copy" / "events.jsonl").read_text(encoding="utf-8")


def test_a_step_with_its_own_copy_of_its_page_keeps_it(tmp_path, monkeypatch) -> None:
    monkeypatch.setattr(session_payloads.snapshot_store, "save_dom_snapshot", lambda sid, html: ("h-new", None))
    sess = _session_with_page(tmp_path, "doc-copy-kept")
    sess._consume_payload_sync(_doc_step(1, "docA"))
    sess._materialized[0].snapshot = sess._materialized[0].snapshot.model_copy(update={"dom_hash": "h-own", "doc_id": "docA"})
    sess._consume_payload_sync({"_doc_copy": {"doc_id": "docA", "html": "<html>A</html>", "ms": 7, "results": []}})
    assert sess.snapshot_events()[0]["snapshot"]["dom_hash"] == "h-own"


def _left_for(sess: RecordingSession, to_url: str) -> None:
    sess._consume_payload_sync({"_landing": {"from_url": "https://shop.test/checkout", "to_url": to_url}})


def test_the_next_page_words_become_the_result_of_the_step_that_led_there(tmp_path) -> None:
    """BUILD-95 (4): "Thank you for your order!" is on the page the Finish click opened, which the click never saw."""
    sess = _session_with_page(tmp_path, "arrival")
    sess._consume_payload_sync(_doc_step(1, "docA"))
    sess._consume_payload_sync({"_doc_copy": {"doc_id": "docA", "html": "", "ms": 1,
                                              "results": ["Checkout: Overview", "Sauce Labs Backpack"]}})
    arrival = {"doc_id": "docB", "url": "https://shop.test/complete#top",
               "results": ["Checkout: Complete!", "Sauce Labs Backpack", "Thank you for your order!"]}
    sess._consume_payload_sync({"_arrival": arrival})          # arrives before the landing is known: waits for it
    assert sess.snapshot_events()[0]["state_change"]["result_diff"] is None
    _left_for(sess, "https://shop.test/complete")

    diff = sess.snapshot_events()[0]["state_change"]["result_diff"]
    assert diff == {"added": ["Checkout: Complete!", "Thank you for your order!"], "removed": [], "next_page": True}
    sess._consume_payload_sync({"_arrival": {**arrival, "doc_id": "docC", "results": ["Later page"]}})
    assert sess.snapshot_events()[0]["state_change"]["result_diff"] == diff   # only the first page it reached


def test_a_page_the_step_did_not_lead_to_gives_it_no_words(tmp_path) -> None:
    sess = _session_with_page(tmp_path, "arrival-other")
    sess._consume_payload_sync(_doc_step(1, "docA"))
    sess._consume_payload_sync({"_doc_copy": {"doc_id": "docA", "html": "", "ms": 1, "results": []}})
    _left_for(sess, "https://shop.test/complete")
    sess._consume_payload_sync({"_arrival": {"doc_id": "docB", "url": "https://elsewhere.test/", "results": ["Hello"]}})
    sess._consume_payload_sync({"_arrival": {"doc_id": "docA", "url": "https://shop.test/complete", "results": ["Hi"]}})
    assert sess.snapshot_events()[0]["state_change"]["result_diff"] is None


def test_the_summary_tells_the_person_about_clicks_that_were_left_out() -> None:
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "conxa-builder" / "python"))
    from handlers.workflow_flow import ignored_click_note

    assert ignored_click_note({"ignored_clicks": 0}) == ""
    assert ignored_click_note({}) == ""
    one, two = ignored_click_note({"ignored_clicks": 1}), ignored_click_note({"ignored_clicks": 2})
    assert "1 time on parts of the page" in one and "2 times on parts of the page" in two
    assert "selector" not in one and "won't repeat them" in one


def test_final_drain_ends_by_its_time_limit_even_if_a_page_keeps_sending(tmp_path: Path) -> None:
    """BUILD-93 (20): a page that never stops sending kept Stop draining forever, so the pane stayed open and the
    video was never written until the pane was closed by hand."""
    from queue import Empty

    sess = RecordingSession(session_id="endless-drain", data_root=tmp_path)
    sess._STOP_DRAIN_MAX_S = 0.3
    sess._open_pages_sync = lambda: []
    sess._bridge_states_sync = lambda flush=False: []
    sess._drain_dialog_server_events_sync = lambda: None
    sess._consume_payload_safe_sync = lambda *a: setattr(sess, "_last_enqueue_at", time.monotonic())
    sess._write_diagnostics_sync = lambda d: None
    calls = {"n": 0}

    def _next(final: bool = False):
        calls["n"] += 1
        if calls["n"] % 2:
            return (_payload(), None, None)  # one message every loop: the queue is never idle
        raise Empty

    sess._next_payload_sync = _next
    t0 = time.monotonic()
    sess._final_drain_sync()
    assert time.monotonic() - t0 < 3.0


def test_stop_does_not_return_while_the_recorder_is_still_finishing() -> None:
    """BUILD-93 (20): Stop returning early let "Recording saved" show while the video was still being written."""
    import asyncio
    import threading

    import pytest

    sess = RecordingSession(session_id="slow-teardown")
    sess._STOP_JOIN_MAX_S = 0.2
    release = threading.Event()
    sess._thread = threading.Thread(target=release.wait, daemon=True)
    sess._thread.start()
    with pytest.raises(RuntimeError, match="still finishing"):
        asyncio.run(sess.stop())
    assert sess._thread is not None
    release.set()
    asyncio.run(sess.stop())  # teardown done: Stop returns and forgets the thread
    assert sess._thread is None and sess.browser_open is False


def test_build_117_merged_typing_gives_its_number_back_and_a_cleared_box_says_so(tmp_path) -> None:
    """The live list numbers steps by sequence: a typing report merged into the one before kept that row's number and
    used up its own, so the list went 1, 2, 3, 5. The next event now takes the freed number."""
    sess = _session_with_page(tmp_path, "typing-numbers")
    sess._consume_payload_sync(_stamped(1, action="type"))
    sess._consume_payload_sync(_stamped(2, action="type"))       # the same box, further along: merged into row 1
    cleared = _stamped(3)
    cleared["cleared"] = True
    sess._consume_payload_sync(cleared)
    events = sess.snapshot_events()
    assert [e["extras"]["sequence"] for e in events] == [1, 2]
    assert events[1]["extras"]["cleared"] is True and "cleared" not in events[0]["extras"]


def test_the_sign_in_handler_hands_a_pages_box_to_studio_marked_as_a_sign_in(monkeypatch, tmp_path):
    """EXEC-26: without these callbacks the box is held with nobody told. A sign-in has no recording card, so the
    event says `sign_in` for the renderer to show it."""
    from types import SimpleNamespace

    from conxa_core.storage import group_store
    from handlers import groups

    sent: list[dict] = []
    sess = SimpleNamespace(session_id="signin-1", embedded=False, start=lambda: None)
    app = SimpleNamespace(id="a1", name="CRM", login_url="https://x.example/login", success_url="")
    monkeypatch.setattr(group_store, "get_group", lambda _gid: SimpleNamespace(apps=[app]))
    monkeypatch.setattr(groups, "_pending_auth_path", lambda *_a: tmp_path / "state.pending")
    monkeypatch.setattr(groups, "_recorder_registry", SimpleNamespace(create=lambda **_k: sess))
    monkeypatch.setattr(groups, "_emit_event", lambda _rid, **fields: sent.append(fields))
    host = SimpleNamespace(_rec_lock=threading.Lock(), _active_recording=None, _loop=SimpleNamespace(run=lambda _c: None))
    owner = next(v for v in vars(groups).values() if isinstance(v, type) and "cmd_start_group_app_auth" in vars(v))

    owner.cmd_start_group_app_auth(host, {"group_id": "g1", "app_id": "a1"}, "rid")
    sess.on_js_dialog_request("q1", "confirm", "Continue?", "")
    sess.on_js_dialog_resolved("q1")
    sess.on_js_dialog_cancelled("q1")

    assert [e["action"] for e in sent] == ["js_dialog_request", "js_dialog_resolved", "js_dialog_cancelled"]
    assert all(e["sign_in"] is True and e["session_id"] == "signin-1" for e in sent)
    assert sent[0]["message"] == "Continue?" and sent[0]["dialog_type"] == "confirm"


def test_open_app_views_a_copy_of_the_saved_sign_in_and_saves_nothing(monkeypatch, tmp_path) -> None:
    from types import SimpleNamespace

    from conxa_compile.sign_in.saved_session import write_state
    from conxa_core.storage import group_store
    from handlers import groups

    saved = tmp_path / "a1.json"
    write_state(saved, {"cookies": [{"name": "s", "value": "1"}], "origins": []})
    made: dict = {}
    sess = SimpleNamespace(session_id="view-1", embedded=False, start=lambda: None)
    app = SimpleNamespace(id="a1", name="CRM", login_url="https://x.example/login", success_url="https://x.example/home",
                          storage_state_path=str(saved))
    monkeypatch.setattr(group_store, "get_group", lambda _gid: SimpleNamespace(apps=[app]))
    monkeypatch.setattr(groups, "_pending_auth_path", lambda *_a: tmp_path / "a1.pending.json")
    monkeypatch.setattr(groups, "_recorder_registry", SimpleNamespace(create=lambda **k: made.update(k) or sess))
    host = SimpleNamespace(_rec_lock=threading.Lock(), _active_recording=None, _loop=SimpleNamespace(run=lambda _c: None))
    owner = next(v for v in vars(groups).values() if isinstance(v, type) and "cmd_start_group_app_auth" in vars(v))

    owner.cmd_start_group_app_auth(host, {"group_id": "g1", "app_id": "a1", "view": True}, "rid")

    assert made["start_url"] == app.success_url and made["storage_state_autosave_path"] == ""
    assert made["storage_state_path"] != str(saved) and saved.is_file()


def test_a_table_or_list_capture_keeps_its_rows_shape(tmp_path) -> None:
    # EZ-49: the shape was dropped here, so the capture compiled as one value read and the list came back as one lump.
    sess = RecordingSession(session_id="rows-capture", data_root=tmp_path)
    sess._video_session_start_wall_ms = 1

    class FakePage:
        def is_closed(self) -> bool:
            return False

    sess._page = FakePage()
    payload = _payload("extract")
    payload["extract"] = {"source": "text", "shape": "rows", "label": "Results"}
    sess._consume_payload_sync(payload)
    assert sess.snapshot_events()[0]["extras"]["extract"] == {"source": "text", "shape": "rows", "label": "Results"}
