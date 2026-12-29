"""Browser dialogs, popups and the listeners attached to each page."""

from __future__ import annotations

import json
import time
import uuid
from datetime import datetime, timezone
from queue import Empty
from typing import Any
from urllib.parse import unquote

from conxa_core.redact import scrub_urls
from conxa_core.site import same_host
from conxa_compile.compiler.navigation_effects import route_template
from conxa_compile.recorder.session_common import _JS_DIALOG_TIMEOUT_S


class _DialogsMixin:
    """Browser dialogs, popups and the listeners attached to each page."""

    def _on_dialog(self, dialog: Any, src_page: Any | None = None) -> None:
        # Deliberately NOT accepted/dismissed here. Merely registering this
        # listener already stops Chromium from rendering the native alert/confirm/prompt box at
        # all (Playwright intercepts Page.javascriptDialogOpening over CDP) — so auto-accepting
        # immediately, as this used to do unconditionally, made every dialog vanish before a
        # human could ever see or answer it, and a prompt() was always accepted with empty text.
        # Instead: stash it and ask the Studio; the pump loop (_drain_js_dialog_sync) resolves it
        # once the human answers. A sign-in window's box goes the same way (EXEC-26).
        try:
            if self._pending_dialog is not None:
                # A second dialog can only fire once the first is resolved (the renderer is
                # blocked until then) — but guard anyway rather than leaking the older one.
                try:
                    self._pending_dialog[1].accept()
                except Exception:  # noqa: BLE001
                    pass
                self.binding_errors.append("dialog_event_overlap: auto-accepted stale pending dialog")
            request_id = str(uuid.uuid4())
            default_value = ""
            try:
                default_value = dialog.default_value or ""
            except Exception:  # noqa: BLE001
                pass
            self._pending_dialog = (
                request_id, dialog, dialog.type, dialog.message, time.monotonic(), src_page,
            )
            if self.on_js_dialog_request is not None:
                self.on_js_dialog_request(request_id, dialog.type, dialog.message, default_value)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"dialog_event_error: {exc!s}")

    def resolve_js_dialog(self, request_id: str, accepted: bool, text: str | None) -> None:
        """Called from any thread with the Studio dialog's answer. request_id belongs to
        exactly one of two mechanisms: the local dialog server (alert/confirm/prompt, the
        common case — resolving it there simply unblocks the page-side synchronous XHR
        directly, nothing further to do) or, if that doesn't recognize it, the older CDP path
        (beforeunload only) — queued there, not applied directly, since Dialog.accept()/
        dismiss() are sync-API calls that must run on the recorder's own driver thread. See
        _drain_js_dialog_sync in the pump loop."""
        if self._dialog_server is not None and self._dialog_server.resolve(
            request_id, accepted, text or ""
        ):
            return
        self._dialog_results.put((request_id, accepted, text or ""))

    def _on_dialog_server_opened(
        self, request_id: str, dialog_type: str, message: str, default_value: str
    ) -> None:
        if self.on_js_dialog_request is not None:
            try:
                self.on_js_dialog_request(request_id, dialog_type, message, default_value)
            except Exception:  # noqa: BLE001
                pass

    def _on_dialog_server_answered(
        self,
        request_id: str,
        dialog_type: str,
        message: str,
        accepted: bool,
        text: str,
        href: str,
    ) -> None:
        self._dialog_server_events.put((accepted, dialog_type, message, text, href))
        if self.on_js_dialog_resolved is not None:
            try:
                self.on_js_dialog_resolved(request_id)
            except Exception:  # noqa: BLE001
                pass

    def _on_dialog_server_timed_out(
        self, request_id: str, dialog_type: str, message: str, href: str
    ) -> None:
        # Mirrors the old CDP path's timeout fallback exactly: forced accept with empty text,
        # rather than a dismiss, so a workflow depending on "something" being entered doesn't
        # additionally have to handle a forgotten-dialog dismiss as a distinct outcome.
        self.binding_errors.append("dialog_timeout_autoaccept")
        self._dialog_server_events.put((True, dialog_type, message, "", href))
        if self.on_js_dialog_cancelled is not None:
            try:
                self.on_js_dialog_cancelled(request_id)
            except Exception:  # noqa: BLE001
                pass

    def _page_by_href_sync(self, href: str) -> Any | None:
        """Best-effort page lookup by URL — dialog-server events carry only the page's
        location.href at the moment of the call, not a direct Playwright page reference (the
        override runs as in-page JS talking to an HTTP server, not a Playwright event with a
        page already attached). Falls back to the active page if no exact match is found (e.g.
        the page navigated between the call and this lookup); a same-URL multi-tab race is a
        rare, accepted degradation — this file already tolerates comparable edge cases
        elsewhere (see e.g. _ensure_nav_history_session_sync's docstring)."""
        if href:
            for page in self._open_pages_sync():
                try:
                    if page.url == href:
                        return page
                except Exception:  # noqa: BLE001
                    continue
        return self._active_page_sync()

    def _drain_dialog_server_events_sync(self) -> None:
        """Pump-loop only, every tick. Turns queued dialog-server answers/timeouts into
        recorded dialog_accept/dialog_dismiss steps — deferred here (rather than done directly
        in the _on_dialog_server_* callbacks above) because resolving a page by URL and
        building the synthetic payload both touch Playwright objects, unsafe outside the driver
        thread."""
        while True:
            try:
                accepted, dialog_type, message, text, href = self._dialog_server_events.get_nowait()
            except Empty:
                return
            src_page = self._page_by_href_sync(href)
            self._enqueue_synthetic(
                "dialog_accept" if accepted else "dialog_dismiss",
                json.dumps({"type": dialog_type, "message": message, "value": text}),
                src_page=src_page,
            )

    def _bring_dialog_page_to_front_sync(self, src_page: Any | None) -> None:
        """Accepting/dismissing a dialog closes it at the CDP level immediately, but the
        window sat behind the Studio modal (which we pin on top while asking) while it closed,
        and Windows can leave the now-dead dialog's pixels on screen until that window repaints.
        Activating the tab forces Chromium to redraw, clearing the stale image — no minimizing,
        the human lands back in the same browser window they were using.

        Windows' foreground-lock restriction blocks a background process from stealing focus
        unless it holds a one-shot grant from AllowSetForegroundWindow — _run_sync_recorder
        takes that grant once at browser launch so the *first* bring_to_front() (right after
        goto()) succeeds, but that grant is consumed by that single use. Every later call here
        (i.e. every dialog answered during the recording) needs its own fresh grant, or Windows
        silently no-ops the activation with no error anywhere, and Studio is left looking
        permanently pinned on top of the recording browser."""
        if self.embedded:
            return  # the page is a view inside Studio's own window — nothing to raise
        import sys as _sys
        if _sys.platform == "win32":
            try:
                import ctypes
                ctypes.windll.user32.AllowSetForegroundWindow(-1)
            except Exception:  # noqa: BLE001
                pass
        try:
            page = src_page if src_page is not None else self._active_page_sync()
            if page is not None and not page.is_closed():
                page.bring_to_front()
        except Exception:  # noqa: BLE001
            pass

    def _close_unanswered_dialog(self, dialog: Any) -> None:
        """A box nobody answered is closed so nothing stays blocked: OK in a recording (the step it belongs to must
        not turn into a refusal), Cancel in a sign-in, where OK could confirm something such as "sign out my other
        sessions"."""
        if self.auth_mode:
            dialog.dismiss()
        else:
            dialog.accept("")

    def _drain_js_dialog_sync(self) -> None:
        """Runs once per pump tick while a dialog is pending. Resolves it from the Studio's
        answer if one has arrived, otherwise auto-accepts past _JS_DIALOG_TIMEOUT_S so a
        forgotten dialog can never wedge the recording — see the pump loop's stall guard,
        which skips every other per-tick Playwright call (they'd hang against the blocked
        renderer) while this is the only thing draining."""
        pending = self._pending_dialog
        if pending is None:
            return
        request_id, dialog, dtype, message, opened_at, src_page = pending
        answer = None
        try:
            answer = self._dialog_results.get_nowait()
        except Empty:
            pass
        if answer is not None:
            ans_request_id, accepted, text = answer
            if ans_request_id != request_id:
                # Was live when the Studio was asked but no longer matches the currently
                # pending dialog (e.g. a second dialog fired and overwrote _pending_dialog
                # before this answer was drained — see the overlap guard in _on_dialog). The
                # human's answer is lost; previously this returned with no trace at all, which
                # made a stuck recording undiagnosable. The Studio never hears back for this
                # request either way, so it's left showing a dialog that can no longer be
                # resolved — the real dialog stays open until the human answers it natively or
                # the timeout below auto-accepts it.
                self.binding_errors.append(
                    f"dialog_answer_dropped: expected {request_id}, got {ans_request_id}"
                )
                return
            self._pending_dialog = None
            resolved = False
            try:
                if accepted:
                    dialog.accept(text)
                else:
                    dialog.dismiss()
                resolved = True
            except Exception as exc:  # noqa: BLE001
                self.binding_errors.append(f"dialog_resolve_error: {exc!s}")
            self._bring_dialog_page_to_front_sync(src_page)
            self._enqueue_synthetic(
                "dialog_accept" if accepted else "dialog_dismiss",
                json.dumps({"type": dtype, "message": message, "value": text}),
                src_page=src_page,
            )
            if resolved and self.on_js_dialog_resolved is not None:
                try:
                    self.on_js_dialog_resolved(request_id)
                except Exception:  # noqa: BLE001
                    pass
            elif not resolved and self.on_js_dialog_cancelled is not None:
                # accept()/dismiss() actually failed (dialog_resolve_error above) — the Studio
                # otherwise has no way to know its answer didn't take, and would stay pinned on
                # top forever waiting for a "resolved" event that will never come.
                try:
                    self.on_js_dialog_cancelled(request_id)
                except Exception:  # noqa: BLE001
                    pass
            return
        if time.monotonic() - opened_at > _JS_DIALOG_TIMEOUT_S:
            self._pending_dialog = None
            try:
                self._close_unanswered_dialog(dialog)
            except Exception as exc:  # noqa: BLE001
                self.binding_errors.append(f"dialog_timeout_error: {exc!s}")
            self._bring_dialog_page_to_front_sync(src_page)
            self.binding_errors.append("dialog_timeout_autoaccept")
            self._enqueue_synthetic(
                "dialog_accept",
                json.dumps({"type": dtype, "message": message, "value": ""}),
                src_page=src_page,
            )
            if self.on_js_dialog_cancelled is not None:
                try:
                    self.on_js_dialog_cancelled(request_id)
                except Exception:  # noqa: BLE001
                    pass

    def _on_popup(self, popup: Any, src_page: Any | None = None) -> None:
        try:
            url = ""
            try:
                url = popup.url
                self._remember_current_url(url)
            except Exception:  # noqa: BLE001
                pass
            # Best-effort dict lookup only — no Playwright call here (same reentrancy hazard
            # documented at _binding_sink_sync). The popup page is almost always still
            # unregistered at this instant, so this is usually None; id(popup) below is what
            # actually resolves it, one pump tick later.
            tab_id = self._tab_id_for_page(popup)
            # src_page is the page whose "popup" listener fired — the tab that actually clicked
            # the link, not whatever tab happens to be _active_page_sync() at this instant. Without
            # this, a popup opened from a background tab gets stamped with the wrong tab (usually
            # tab_0), and the compiler inserts a spurious tab_switch back to it before the real
            # tab_open for the new tab — see _insert_tab_markers.
            #
            # tab_key stamps the event with the POPUP's own tab instead of the opener's. That is
            # what makes the new tab exist in the event stream: _insert_tab_markers derives
            # tab_open/tab_switch purely from a tab-id transition between consecutive events, so
            # a popup stamped with its opener produces no transition, no markers, and a compiled
            # skill that never mentions the second tab — the replay then drives the original tab
            # from the background for the rest of the run. src_page is untouched and still owns
            # visuals and page.url.
            self._enqueue_synthetic(
                "popup",
                json.dumps({"url": url, "tab_id": tab_id}),
                src_page=src_page,
                tab_key=id(popup),
            )
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"popup_event_error: {exc!s}")

    def _on_page_navigated(self, page: Any, frame: Any) -> None:
        try:
            parent = getattr(frame, "parent_frame", None)
            parent = parent() if callable(parent) else parent
            if parent is not None:
                return
        except Exception:  # noqa: BLE001
            return
        self._page = page
        self._nav_committed_at[id(page)] = time.monotonic()
        self._remember_page_url_sync(page)
        # Main-frame navigation happened — defer the Back/Forward history comparison to the
        # pump loop (CDP round-trips are unsafe inside Playwright event callbacks).
        self._queue_nav_history_check(page)
        if not self.auth_mode:
            self._maybe_files[id(page)] = (page, datetime.now(timezone.utc))

    def _attach_dialog_listener(self, page: Any) -> None:
        page.on("dialog", lambda dialog: self._on_dialog(dialog, page))

    def _attach_page_listeners(self, page: Any) -> None:
        # Bind `page` — the tab this listener is attached to — into each handler, so the event
        # is stamped with the tab that actually fired it rather than whatever tab happens to be
        # _active_page_sync() when the pump loop later drains it (see _make_synthetic_payload).
        page.on("download", lambda download: self._on_download(download, page))
        self._attach_dialog_listener(page)
        page.on("popup", lambda popup: self._on_popup(popup, page))
        # Intercepts the native OS file picker (see _on_file_chooser) so the Studio can show
        # its own dialog pre-pointed at the download folder instead. set_files() on the
        # resulting FileChooser still dispatches the input's change event via CDP, so
        # bridge.js's upload_intent capture is unaffected.
        page.on("filechooser", lambda chooser: self._on_file_chooser(chooser))
        page.on("framenavigated", lambda frame: self._on_page_navigated(page, frame))
        if not self.auth_mode:
            page.on("request", self._on_request)
            page.on("response", self._on_mutation_response)
            page.on("frameattached", self._on_frame_attached)
            page.on("framenavigated", self._on_frame_navigated)
            page.on("framedetached", self._on_frame_detached)

    def _on_request(self, request: Any) -> None:
        try:
            method = str(request.method or "").upper()
        except Exception:  # noqa: BLE001
            return
        try:
            if request.is_navigation_request():
                self._nav_requests.pop(request.url, None)  # newest last
                self._nav_requests[request.url] = request
                if len(self._nav_requests) > 100:
                    self._nav_requests.pop(next(iter(self._nav_requests)))
        except Exception:  # noqa: BLE001
            pass
        if method in self._MUTATING_METHODS and len(self._mutating_requests) < 5000:
            entry = {"t": int(time.time() * 1000), "method": method}
            self._mutating_requests.append(entry)
            try:
                if same_host(request.url, request.frame.url):
                    entry["route"] = route_template(unquote(scrub_urls(request.url, self._secret_hashes)))
                    self._unanswered_mutations[request] = entry
            except Exception:  # noqa: BLE001 — no frame to compare with: the time and method are still kept
                pass

    def _on_mutation_response(self, response: Any) -> None:
        try:
            entry = self._unanswered_mutations.pop(response.request, None)
            if entry is not None:
                entry["status"] = int(response.status)
        except Exception:  # noqa: BLE001
            pass

    def _on_context_page(self, page: Any) -> None:
        self._page = page
        self._attach_page_listeners(page)
