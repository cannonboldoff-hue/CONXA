"""Downloads, opened files and file picks during a recording."""

from __future__ import annotations

import base64
import json
import os
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from conxa_compile.recorder import host_view
from conxa_compile.recorder.session_common import _DOWNLOAD_CLICK_GRACE_S, _SAVE_OPEN_FILE_JS


class _FilesMixin:
    """Downloads, opened files and file picks during a recording."""

    @staticmethod
    def _unique_download_name(fname: str, taken: set[str]) -> str:
        # Two downloads in one recording can suggest the same filename — reserve a distinct
        # name so the second doesn't silently overwrite the first, same idea already shipped
        # on the runtime replay side (page/uploads.js::uniqueDownloadName, EXEC-11).
        base, ext = os.path.splitext(fname)
        candidate, n = fname, 2
        while candidate in taken:
            candidate = f"{base} ({n}){ext}"
            n += 1
        taken.add(candidate)
        return candidate

    @staticmethod
    def _fsync_path(path: Path) -> None:
        """Flush a file or directory to disk so the OS picker sees it immediately."""
        import sys as _sys

        if not path.exists():
            return
        if path.is_file():
            try:
                with open(path, "rb") as f:
                    os.fsync(f.fileno())
            except OSError:
                pass
            dir_to_sync = path.parent
        elif path.is_dir():
            dir_to_sync = path
        else:
            return
        # ponytail: no portable directory-fsync on Windows; file fsync above is enough
        if _sys.platform == "win32":
            return
        try:
            fd = os.open(str(dir_to_sync), os.O_RDONLY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        except OSError:
            pass

    @staticmethod
    def _notify_dir_changed(dir_path: Path) -> None:
        """Tell Windows Explorer a folder changed so the file picker lists new files."""
        import sys as _sys

        if _sys.platform != "win32":
            return
        try:
            import ctypes

            SHCNE_UPDATEDIR = 0x00001000
            SHCNF_PATHW = 0x0005
            ctypes.windll.shell32.SHChangeNotify(
                SHCNE_UPDATEDIR, SHCNF_PATHW, str(dir_path), None
            )
        except Exception:
            pass

    def _pump_until_grace(self, started: float, src_page: Any | None) -> None:
        """Keep Playwright's dispatcher turning until ``_DOWNLOAD_CLICK_GRACE_S`` after ``started``.

        The click that started a download is reported by bridge.js only after the DOM settles
        (up to click_settle_max_ms), but ``download_observed`` is queued the moment the file is
        saved. For a small file the launched path saved it first, so the download landed after the
        NEXT click and the compiler attached it to the wrong one (BUILD-47). Pumping delivers the
        click's report before the download event is queued, which is the order the compiler reads."""
        pump = src_page or self._page
        while time.monotonic() - started < _DOWNLOAD_CLICK_GRACE_S:
            try:
                pump.wait_for_timeout(50)
            except Exception:  # noqa: BLE001 — the page closed: just wait
                time.sleep(0.05)

    def _download_started_at(self, url: str) -> str:
        """When the person's action asked for this file, in the bridge's timestamp form. The download event arrives
        only when the server starts answering, which can be after later clicks (BUILD-47), so the page request's own
        start time is used.

        shortcut: a link with the `download` attribute and a blob: file make no page request, so they get the time
        the event arrived; a slow server there can still put the download after a later click."""
        stamp = datetime.now(timezone.utc)
        request = self._nav_requests.pop(url, None)
        try:
            while request is not None and request.redirected_from is not None:
                request = request.redirected_from
            started_ms = float(request.timing["startTime"]) if request is not None else 0.0
            if started_ms > 0:
                stamp = datetime.fromtimestamp(started_ms / 1000, timezone.utc)
        except Exception:  # noqa: BLE001 -- the page went away: the event's time stands
            pass
        return stamp.isoformat().replace("+00:00", "Z")

    def _save_opened_files_sync(self) -> None:
        """A page that turns out to be a file (a .txt report the link opened in a tab) is saved like a download, so the
        recording has the file and a run repeats it (PG-02). Pump-loop only, and only on a page whose bridge just
        answered: evaluate() has no timeout, and a page blocked by its own dialog would never answer."""
        for key, (page, at) in list(self._maybe_files.items()):
            try:
                age = (datetime.now(timezone.utc) - at).total_seconds()
                if page.is_closed() or age > 60:
                    self._maybe_files.pop(key, None)
                    continue
                frame = id(page.main_frame)
                if self._bridge_ready_at.get(frame, -1.0) < self._frame_last_transition_ts.get(frame, 0.0):
                    continue
                url = page.url
                if (self._opened_files.get(key) or {}).get("url") == url:
                    self._maybe_files.pop(key, None)
                    continue  # the same file reloaded
                answer = self._answer_shown(page, url)
                first = asked = answer.request if answer is not None else None
                while first is not None and first.redirected_from is not None:
                    first = first.redirected_from
                ask = {"url": url, "get": asked is not None and asked.method == "GET", "headers": answer.headers if answer is not None else {}}
                self._opened_files[key] = {"url": url, "at": at.isoformat().replace("+00:00", "Z"), "saved": False,
                                           "posted": first is None or first.method != "GET"}
                shown = page.evaluate(_SAVE_OPEN_FILE_JS, ask)
                if shown == "unreadable" and answer is not None:
                    shown = page.evaluate(_SAVE_OPEN_FILE_JS, {**ask, "body": base64.b64encode(answer.body()).decode()})
                if shown != "saving":
                    self._opened_files.pop(key, None)
                if shown in ("saving", "page", "unreadable") or (shown == "reading" and age > 15):
                    self._maybe_files.pop(key, None)  # "blank" and "reading" may still be loading: looked at again
            except Exception as exc:  # noqa: BLE001
                self._maybe_files.pop(key, None)
                self._opened_files.pop(key, None)
                self.binding_errors.append(f"opened_file_error: {exc!s}")

    def _on_page_answer(self, response: Any) -> None:
        try:
            if response.request.is_navigation_request():
                self._page_answers = [*self._page_answers[-49:], response]
        except Exception:  # noqa: BLE001
            pass

    def _answer_shown(self, page: Any, url: str) -> Any | None:
        """The answer the site gave for what `page` shows now (tabs.js::shownAnswer reads it the same way at replay)."""
        for response in reversed(self._page_answers):
            try:
                if response.url.split("#")[0] == url.split("#")[0] and response.frame == page.main_frame:
                    return response
            except Exception:  # noqa: BLE001 -- its page has gone
                continue
        return None

    def _on_download(self, download: Any, src_page: Any | None = None) -> None:
        started_at = ""
        opened = self._opened_files.get(id(src_page))
        # The copy saveOpenFile made comes from an address inside the browser; the person's own Save asks for the file's.
        if opened is not None and not download.url.startswith("blob:") and opened["url"] != download.url:
            opened = None
        try:
            if opened is not None and opened["saved"]:
                return  # the person pressed Save on a file that is already a step
            began = time.monotonic()
            started_at = opened["at"] if opened else self._download_started_at(download.url)
            zip_members: list[str] | None = None
            if self._downloads_dir is not None:
                name = self._unique_download_name(
                    download.suggested_filename or f"download_{int(time.time())}",
                    self._taken_download_names,
                )
                dest = self._downloads_dir / name
                if self.embedded:
                    self._save_panel_download_sync(download.url, dest, src_page)
                else:
                    download.save_as(str(dest))
                if not dest.exists():
                    raise FileNotFoundError(f"download did not land on disk: {dest}")
                self._fsync_path(dest)
                if name.lower().endswith(".zip"):
                    extract_dir = self._zip_extract_dir(dest)
                    for entry in extract_dir.iterdir():
                        if entry.is_file():
                            self._fsync_path(entry)
                    self._fsync_path(extract_dir)
                    zip_members = self._extract_zip_once(dest)
                    self._last_download_dir = extract_dir
                    self._zip_downloads[name] = {
                        "zip_path": dest,
                        "extract_dir": extract_dir,
                        "members": zip_members,
                    }
                else:
                    self._last_download_dir = self._downloads_dir
            payload: dict[str, Any] = {"url": download.url, "suggested_filename": download.suggested_filename}
            if zip_members is not None:
                payload["zip_members"] = zip_members
            if opened is not None:
                payload.update(url=opened["url"], opened_in_tab=True)
                if opened["posted"]:
                    payload["posted"] = True  # the press sent something: whether it can be undone is judged, not assumed
                opened["saved"] = True
            self._pump_until_grace(began, src_page)
            self._enqueue_synthetic("download_observed", json.dumps(payload), src_page=src_page, at=started_at)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"download_event_error: {exc!s}")
            if opened is not None:
                return  # it was opened, and nobody pressed a download
            # A download that did not land is still a download the author triggered: record it with
            # its reason so the compiler flags the step instead of reading a plain click, and the
            # replay fails with the same reason instead of carrying on without a file.
            try:
                code = str(exc).split(":", 1)[0].strip()
                status = code if code in ("cancelled", "interrupted", "timeout", "empty") else "failed"
                self._enqueue_synthetic(
                    "download_observed",
                    json.dumps({
                        "url": download.url,
                        "suggested_filename": download.suggested_filename,
                        "status": status,
                        "reason": str(exc)[:300],
                    }),
                    src_page=src_page,
                    at=started_at,
                )
            except Exception as exc2:  # noqa: BLE001
                self.binding_errors.append(f"download_failure_event_error: {exc2!s}")

    def _save_panel_download_sync(self, url: str, dest: Path, src_page: Any | None) -> None:
        """A panel run's download is saved by Electron, never by Playwright: the panel hands over
        the finished file (same as the runtime's EXEC-46 path).

        The click that started the download must be recorded BEFORE download_observed — the
        compiler reads "the next step is download_observed" as "this click downloads". bridge.js
        holds a click's report until the DOM settles (click_settle_max_ms, 250 ms by default), and
        Electron announces a download sooner than a launched Chromium does, so the report is often
        still in flight here. Waiting keeps Playwright's dispatcher turning (as download.save_as()
        does) for at least _DOWNLOAD_CLICK_GRACE_S after the download began, which delivers it."""
        started = time.monotonic()
        done = threading.Event()
        errors: list[Exception] = []

        def _save() -> None:
            try:
                host_view.control(
                    "save_download", timeout_s=125.0,
                    runId=self.session_id, url=url, dest=str(dest), timeoutMs=120000,
                )
            except Exception as exc:  # noqa: BLE001
                errors.append(exc)
            finally:
                done.set()

        threading.Thread(target=_save, daemon=True, name="panel-download").start()
        pump = src_page or self._page
        while not done.is_set() or time.monotonic() - started < _DOWNLOAD_CLICK_GRACE_S:
            try:
                pump.wait_for_timeout(50)
            except Exception:  # noqa: BLE001 — the page closed: just wait
                done.wait(0.05)
        if errors:
            raise errors[0]

    def _on_file_chooser(self, chooser: Any) -> None:
        """Suppresses the native OS file picker and asks the Studio to show its own,
        pre-pointed at the most recent download's folder. Never blocks — the user's pick can
        take minutes; resolve_file_pick() delivers the answer back via the pump loop."""
        try:
            request_id = str(uuid.uuid4())
            self._pending_file_chooser = (request_id, chooser)
            default_dir = self._last_download_dir or self._downloads_dir or (Path.home() / "Downloads")
            self._notify_dir_changed(default_dir)
            if self.on_file_picker_request is not None:
                self.on_file_picker_request(
                    request_id, str(default_dir), bool(getattr(chooser, "is_multiple", False))
                )
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"file_chooser_event_error: {exc!s}")

    def request_capture(self, on: bool = True, shape: str = "value") -> None:
        """Ask the recorder to switch "capture a value" mode on (the next click reads the element
        instead of acting on it) or off. Queued, not applied here: evaluating in a page is a
        Playwright sync call and belongs to the recorder's own thread (see _apply_capture_mode_sync)."""
        self._capture_shape = "rows" if shape == "rows" else "value"
        self._capture_pending = self._capture_on = bool(on)

    def _apply_capture_mode_sync(self) -> None:
        pending = self._capture_pending
        if pending is None or self._context is None:
            return
        self._capture_pending = None
        for page in list(self._context.pages):
            for frame in list(page.frames):
                try:
                    frame.evaluate("([on, shape]) => typeof window.__conxaCapture === 'function' && window.__conxaCapture(on, shape)",
                                   [pending, self._capture_shape])
                except Exception:  # noqa: BLE001 -- a frame that navigated away just misses the toggle
                    pass

    def _apply_file_pick(self, chooser: Any, paths: list[str]) -> None:
        """Give the picked files to the page. Runs on the recorder's own driver thread (see resolve_file_pick)."""
        from conxa_compile.compiler.upload_binding import classify_file_pick, remember_picked_paths

        try:
            self._pending_file_pick = classify_file_pick(paths, self._downloads_dir, self._zip_downloads)
            # The page only ever tells a file's name; where it is, is known here alone (PG-20). A note that cannot be
            # written must not stop the file from reaching the page.
            try:
                self._pending_file_pick["pick_id"] = remember_picked_paths(self.data_root / "sessions" / self.session_id, paths)
            except Exception as exc:  # noqa: BLE001
                self.binding_errors.append(f"remember_picked_paths_error: {exc!s}")
            chooser.set_files(paths)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"file_chooser_set_files_error: {exc!s}")

    def resolve_file_pick(self, request_id: str, paths: list[str] | None) -> None:
        """Called from any thread with the Studio dialog's result. Queued, not applied
        directly: FileChooser.set_files() is a Playwright sync-API call and must run on the
        recorder's own driver thread — see the pump loop that drains this."""
        self._file_pick_results.put((request_id, paths))
