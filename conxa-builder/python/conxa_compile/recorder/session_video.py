"""The embedded run page and the recording's video files."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any

from conxa_compile.sign_in import signin_names
from conxa_compile.sign_in.saved_session import read_state
from conxa_compile.recorder import host_view
from conxa_compile.recorder.dialog_server import DIALOG_OVERRIDE_SCRIPT_TEMPLATE, DialogSyncServer
from conxa_compile.recorder.frame_utils import _load_bridge_script
from conxa_compile.recorder.screencast_video import ScreencastVideo


class _VideoMixin:
    """The embedded run page and the recording's video files."""

    def _finalize_video_file_sync(self) -> None:
        """Rename each tab's auto-generated .webm to a stable name and record the mapping.

        Frame extraction no longer happens here — it runs at compile time
        (see handlers/compile.py), so it can be retried per-event on
        recompile instead of being a one-shot, all-or-nothing step tied to
        the lifetime of this recorder thread. Auth-mode sessions are exempt
        (they don't record video).

        Multi-tab: every tab records its own video (Playwright writes one file per page in a
        video-enabled context). tab_0 keeps the pre-existing "recording.webm" name so single-tab
        recordings and every reader of that name (old sessions) are
        unaffected; every other tab is written as "recording-<tab_id>.webm".
        A videos.json alongside them maps tab_id -> {file, start_wall_ms} for video/prepare.py
        to pick the right video per event (see RecordedEvent.tab.id).
        """
        if self.auth_mode or (self._discard and not self.embedded):
            return
        session_dir = self.data_root / "sessions" / self.session_id
        if not session_dir.is_dir():
            raise RuntimeError(f"session_dir missing at finalize: {session_dir}")
        if self.embedded:
            self._finalize_screencasts_sync(session_dir)
            return

        target = session_dir / "recording.webm"
        webm_files = [
            p for p in session_dir.iterdir()
            if p.suffix == ".webm" and p.name != "recording.webm" and not p.name.startswith("recording-tab_")
        ]

        # Primary path: match each source .webm to its tab by the exact path Playwright reported
        # at page-creation time (video.path() is deterministic from context creation, not just
        # after close — see _register_new_pages_sync). Any tab whose path didn't resolve (or
        # whose file doesn't actually exist — a very short-lived tab can be closed before
        # Playwright ever flushes anything) falls through to the mtime-order fallback below.
        by_path = {p.resolve(): p for p in webm_files}
        matched: dict[str, Path] = {}
        for tab_id, meta in self._tab_meta.items():
            raw_path = meta.get("video_path")
            if not raw_path:
                continue
            candidate = Path(raw_path).resolve()
            if candidate in by_path:
                matched[tab_id] = by_path.pop(candidate)

        # Fallback for any tab not resolved above: assign remaining files by mtime order to
        # remaining tabs in discovery order — the same heuristic this function always used when
        # there was exactly one tab.
        unmatched_tabs = [t for t in sorted(self._tab_meta, key=lambda t: self._tab_meta[t]["index"]) if t not in matched]
        remaining_files = sorted(by_path.values(), key=lambda p: p.stat().st_mtime)
        # A session whose tabs were never registered via the pump loop (e.g. auth-mode-adjacent
        # edge cases, or this exact shape constructed directly in tests) can still have a real
        # .webm file needing a name. Synthesize tab ids for any leftover file with no real tab
        # to pair with, so a single video always becomes "tab_0" -> recording.webm — the
        # original, tab-tracking-free behavior this function always had for one video.
        used_ids = set(matched) | set(unmatched_tabs)
        synth_index = 0
        while len(unmatched_tabs) < len(remaining_files):
            candidate = f"tab_{synth_index}"
            synth_index += 1
            if candidate in used_ids:
                continue
            used_ids.add(candidate)
            unmatched_tabs.append(candidate)
        for tab_id, path in zip(unmatched_tabs, remaining_files):
            matched[tab_id] = path

        if not matched and not target.is_file():
            raise RuntimeError(
                f"recording.webm not produced by Playwright in {session_dir}. "
                "Check that the browser context was launched with record_video_dir and the "
                "session closed cleanly via context.close()."
            )

        videos: dict[str, dict[str, Any]] = {}
        for tab_id, src in matched.items():
            dest = target if tab_id == "tab_0" else session_dir / f"recording-{tab_id}.webm"
            if src.resolve() != dest.resolve():
                src.replace(dest)
            videos[tab_id] = {
                "file": dest.name,
                "start_wall_ms": self._tab_meta.get(tab_id, {}).get("video_start_wall_ms", self._video_session_start_wall_ms),
            }
        if "tab_0" not in videos and target.is_file():
            videos["tab_0"] = {"file": target.name, "start_wall_ms": self._video_session_start_wall_ms}

        if videos:
            (session_dir / "videos.json").write_text(json.dumps(videos, indent=2), encoding="utf-8")

    def _finalize_screencasts_sync(self, session_dir: Path) -> None:
        """Embedded counterpart of the rename above: each tab's screencast already wrote its file
        under its final name (recording.webm for tab_0, recording-<tab>.webm otherwise), so this
        only stops them and writes the same videos.json contract video/prepare.py reads."""
        videos: dict[str, dict[str, Any]] = {}
        errors: list[str] = []
        for key, rec in list(self._screencasts.items()):
            try:
                info = rec.stop() or {}
            except Exception as exc:  # noqa: BLE001
                errors.append(f"{rec.out_path.name}: {exc!s}")
                continue
            tab_id = self._tab_ids.get(key) or ("tab_0" if rec.out_path.name == "recording.webm" else None)
            if tab_id and rec.out_path.is_file():
                videos[tab_id] = {"file": rec.out_path.name, "start_wall_ms": rec.start_wall_ms}
                # The video's own pixel size: the page's height follows the pane, so compile can't assume 720.
                if info.get("width") and info.get("height"):
                    videos[tab_id].update(width=int(info["width"]), height=int(info["height"]))
        self._screencasts.clear()
        if videos:
            (session_dir / "videos.json").write_text(json.dumps(videos, indent=2), encoding="utf-8")
        if errors or not videos:
            raise RuntimeError("; ".join(errors) or f"no recording video produced in {session_dir}")

    def _start_screencast_sync(self, page: Any, file_name: str) -> ScreencastVideo:
        from conxa_compile.video.ffmpeg import find_ffmpeg as _find_ffmpeg

        ffmpeg = _find_ffmpeg()
        if not ffmpeg:
            raise RuntimeError("ffmpeg not available — install Playwright's browsers (it ships ffmpeg)")
        target = self._page_target_ids.get(id(page)) or host_view.target_id(self._context, page)
        self._page_target_ids[id(page)] = target
        session_dir = self.data_root / "sessions" / self.session_id
        session_dir.mkdir(parents=True, exist_ok=True)
        rec = ScreencastVideo(
            host_view.page_ws_url(target),
            session_dir / file_name,
            ffmpeg,
            scale_fn=lambda: host_view.control("scale", timeout_s=1.0, runId=self.session_id)["scale"],
        )
        rec.start()
        self._screencasts[id(page)] = rec
        return rec

    def _adopt_run_page_sync(self, page: Any) -> None:
        """Make `page` one of the recording's pages: the bridge's binding and scripts go on THIS
        page only (context-wide ones would also reach Studio's own window and other runs' views),
        plus the listeners _on_context_page attaches in the launched path. A page adopted after
        its first document loaded gets the binding at once (expose_binding reaches existing
        frames) and the bridge from _ensure_bridge_installed_sync's backstop — the same path a
        launched popup's first document takes."""
        key = id(page)
        self._run_page_ids.add(key)
        self._run_pages_open.add(key)
        page.on("close", lambda _p: self._on_run_page_closed(key))
        if self.auth_mode:
            # A sign-in records nothing; it only notes the user name typed, as hashes (signin_names.py).
            page.expose_binding(signin_names.BINDING, self._on_sign_in_name_sync)
            page.add_init_script(signin_names.SCRIPT)
            self._attach_dialog_listener(page)
            return
        page.expose_binding("__skillReport", self._binding_sink_sync)
        page.add_init_script(self._bridge_script)
        page.add_init_script(self._dialog_script)
        self._attach_page_listeners(page)

    def _on_run_page_closed(self, key: int) -> None:
        # The panel closes a run whose last tab closed (the person closed it, or Studio did):
        # that is this recording's "browser closed", seen at once rather than after the
        # no-pages grace period.
        self._run_pages_open.discard(key)
        if not self._run_pages_open:
            self._on_browser_disconnected()

    def _classify_pages_sync(self, pages: list[Any]) -> list[Any]:
        """The subset of Electron's pages that belong to this recording. A page is looked up once
        (its devtools target id against the panel's list for this run) and remembered either way;
        a lookup that fails leaves it unknown for the next call to retry."""
        unknown = [p for p in pages if id(p) not in self._run_page_ids and id(p) not in self._foreign_page_ids]
        if unknown:
            try:
                ours = host_view.run_target_ids(self.session_id)
            except Exception as exc:  # noqa: BLE001
                self.binding_errors.append(f"panel_targets_error: {exc!s}")
                ours = None
            for page in unknown if ours is not None else []:
                try:
                    target = host_view.target_id(self._context, page)
                except Exception:  # noqa: BLE001 — closing or not yet attached: retry next time
                    continue
                if target not in ours:
                    self._foreign_page_ids.add(id(page))
                    continue
                self._page_target_ids[id(page)] = target
                try:
                    self._adopt_run_page_sync(page)
                    self._page = page  # a newly opened tab becomes the active one, as in _on_context_page
                except Exception as exc:  # noqa: BLE001
                    self.binding_errors.append(f"adopt_page_error: {exc!s}")
        return [p for p in pages if id(p) in self._run_page_ids]

    def _start_embedded_sync(self) -> None:
        """Embedded counterpart of the launch + new_context + new_page block in
        _run_sync_recorder: attach to a panel view and set it up the way that block sets up a
        launched context. Video starts here, before the first navigation, as record_video_dir's
        does from context creation. A sign-in (auth_mode) gets a panel view at the panel's own
        size and nothing else — no bridge, dialog override or video, as in the launched path."""
        if self.adopt:
            # Re-recording from a step: the panel run already holds the replayed page (session_id is
            # that run's id), so attach to it as it stands instead of opening a fresh view.
            browser, context, page, _tab = host_view.adopt(
                self._playwright, self.session_id, viewport=host_view.RECORD_VIEWPORT_FIT)
        else:
            browser, context, page, _tab = host_view.acquire(
                self._playwright,
                self.session_id,
                kind="signin" if self.auth_mode else "record",
                label=self.label,
                viewport=None if self.auth_mode else host_view.RECORD_VIEWPORT_FIT,
            )
        self._browser, self._context, self._page = browser, context, page
        self._browser.on("disconnected", lambda _: self._on_browser_disconnected())
        self.browser_open = True
        try:
            if not self.auth_mode:
                context.on("response", self._on_page_answer)
            self._page_target_ids[id(page)] = host_view.target_id(context, page)
            if not self.adopt and self.storage_state_path and Path(self.storage_state_path).is_file():
                state = read_state(self.storage_state_path)
                host_view.seed_storage_state(context, page, state)
            if self.auth_mode:
                self._adopt_run_page_sync(page)
                return
            self._video_session_start = time.monotonic()
            self._bridge_script = _load_bridge_script(self.capture_hover)
            self._dialog_server = DialogSyncServer(
                on_opened=self._on_dialog_server_opened,
                on_answered=self._on_dialog_server_answered,
                on_timed_out=self._on_dialog_server_timed_out,
            )
            self._dialog_script = DIALOG_OVERRIDE_SCRIPT_TEMPLATE.replace("{PORT}", str(self._dialog_server.port))
            self._adopt_run_page_sync(page)
            rec = self._start_screencast_sync(page, "recording.webm")
            self._video_session_start_wall_ms = rec.start_wall_ms
        except Exception:
            host_view.release(self.session_id)
            raise
