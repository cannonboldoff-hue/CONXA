"""Getting the page bridge into every frame and keeping it there."""

from __future__ import annotations

import time
from typing import Any

from conxa_compile.recorder.frame_utils import _frame_parent, _frame_url


class _BridgeMixin:
    """Getting the page bridge into every frame and keeping it there."""

    def _remember_bridge_install_error(self, message: str) -> None:
        key = str(message or "").strip()[:240]
        if not key or key in self._bridge_install_error_keys:
            return
        self._bridge_install_error_keys.add(key)
        self.binding_errors.append(f"bridge_frame_install_error: {key}")

    def _ensure_bridge_installed_sync(self, page: Any) -> None:
        if self.auth_mode or not self._bridge_script or page is None:
            return
        try:
            if page.is_closed():
                return
        except Exception:  # noqa: BLE001
            return
        frames = []
        try:
            frames = list(getattr(page, "frames", []) or [])
        except Exception as exc:  # noqa: BLE001
            self._remember_bridge_install_error(str(exc))
            return
        for frame in frames:
            self._ensure_bridge_installed_in_frame_sync(frame)

    def _log_bridge_attempt(self, url: str, outcome: str) -> None:
        # Deliberately NOT deduplicated (unlike _remember_bridge_install_error) — only logged for
        # frames that need install/reinstall or fail, so it stays small for well-behaved frames
        # while capturing the full timing/repeat-count pattern for a frame that keeps failing.
        if len(self._frame_lifecycle) >= 2000:
            return
        self._frame_lifecycle.append({
            "kind": "bridge_attempt",
            "url": url,
            "parent_url": None,
            "ts": int(time.time() * 1000),
            "outcome": outcome,
        })

    def _ensure_bridge_installed_in_frame_sync(self, frame: Any) -> None:
        if self.auth_mode or not self._bridge_script or frame is None:
            return
        key = id(frame)
        now = time.monotonic()
        last_transition = self._frame_last_transition_ts.get(key)
        if last_transition is not None and (now - last_transition) < self._BRIDGE_INSTALL_SETTLE_S:
            return
        ready_at = self._bridge_ready_at.get(key)
        if (ready_at is not None and (last_transition is None or ready_at >= last_transition)
                and (now - ready_at) < self._BRIDGE_RECHECK_S):
            return
        failures, retry_at = self._bridge_probe_state.get(key, (0, 0.0))
        if now < retry_at:
            return
        started = time.monotonic()
        healthy = self._probe_frame_bridge_sync(frame)
        elapsed = time.monotonic() - started
        if healthy:
            self._bridge_ready_at[key] = time.monotonic()
            self._bridge_probe_state.pop(key, None)
        else:
            delay = min(self._BRIDGE_BACKOFF_BASE_S * (2 ** failures), self._BRIDGE_BACKOFF_CAP_S)
            self._bridge_probe_state[key] = (failures + 1, time.monotonic() + delay)
        self._note_slow_probe(frame, elapsed)

    def _note_slow_probe(self, frame: Any, elapsed_s: float) -> None:
        ms = int(elapsed_s * 1000)
        if ms < 250:
            return
        try:
            url = _frame_url(frame)
        except Exception:  # noqa: BLE001
            url = ""
        self._slow_frame_probes.append({"ms": ms, "url": url})
        self._slow_frame_probes.sort(key=lambda e: -e["ms"])
        del self._slow_frame_probes[5:]

    def _probe_frame_bridge_sync(self, frame: Any) -> bool:
        """Check one frame's bridge and install or reinstall it if needed. True when the frame ends
        healthy, False when every attempt failed."""
        try:
            frame_url_for_log = _frame_url(frame)
        except Exception:  # noqa: BLE001
            frame_url_for_log = ""
        last_exc: Exception | None = None
        for attempt in range(self._BRIDGE_INSTALL_MAX_ATTEMPTS):
            try:
                # Check both window flag AND document flag. The window flag persists across
                # document.open() (HubSpot micro-frontend pattern) but the document flag does
                # not always — bridge.js's own Document.prototype.open/write/writeln patch is
                # the primary defense against that swap (re-attaches listeners synchronously,
                # in-page, the moment it happens), so this check is now just a backstop for the
                # rare frame where that patch didn't take.
                state = frame.evaluate("""
                    () => ({
                        hasWin: !!window.__SKILL_BRIDGE_V1__,
                        hasDoc: !!(document && document.__SKILL_BRIDGE_DOC_V1__),
                    })
                """)
                bridge_action_taken = False
                if not state.get("hasWin"):
                    frame.evaluate(self._bridge_script)
                    self._log_bridge_attempt(frame_url_for_log, "installed_fresh")
                    bridge_action_taken = True
                elif not state.get("hasDoc"):
                    # Bridge already installed once in this realm — reinstall via the exposed
                    # hook (reuses the persisted closures from the original install) rather than
                    # re-running the whole script, which would recreate fresh closures and
                    # duplicate listeners instead of replacing the stale ones. The hook's return
                    # value (listener count) confirms real listeners were actually attached, not
                    # just that the call didn't throw.
                    listener_count = frame.evaluate(
                        "() => (typeof window.__SKILL_REINSTALL_DOC__ === 'function')"
                        " ? window.__SKILL_REINSTALL_DOC__() : -1"
                    )
                    self._log_bridge_attempt(
                        frame_url_for_log, f"reinstalled_doc (listener_count={listener_count})"
                    )
                    bridge_action_taken = True
                # Emit one diagnostic per unique frame URL so failures are visible. Deferred to a
                # tick where the frame is already stable (no install/reinstall just happened this
                # call) — two more evaluate() calls immediately after reinstalling into a frame
                # that's still mid-churn (e.g. HubSpot's object-builder-ui) is exactly the
                # highest-risk moment for a call that never returns rather than raising.
                if not bridge_action_taken:
                    frame_url = _frame_url(frame)
                    if frame_url and frame_url not in self._frame_diag_seen:
                        self._frame_diag_seen.add(frame_url)
                        try:
                            bridge_ok = frame.evaluate("() => !!window.__SKILL_BRIDGE_V1__")
                            binding_ok = frame.evaluate("() => typeof window.__skillReport === 'function'")
                            if not bridge_ok:
                                self.binding_errors.append(f"frame_bridge_missing:{frame_url}")
                            if not binding_ok:
                                self.binding_errors.append(f"frame_binding_missing:{frame_url}")
                        except Exception:  # noqa: BLE001
                            self.binding_errors.append(f"frame_diag_error:{frame_url}")
                return True
            except Exception as exc:  # noqa: BLE001
                last_exc = exc
                self._log_bridge_attempt(
                    frame_url_for_log,
                    f"attempt {attempt + 1}/{self._BRIDGE_INSTALL_MAX_ATTEMPTS} failed: {exc!s}"[:200],
                )
                msg = str(exc).lower()
                transient = "detached" in msg or "destroyed" in msg or "navigation" in msg
                if not transient or attempt == self._BRIDGE_INSTALL_MAX_ATTEMPTS - 1:
                    break
                time.sleep(self._BRIDGE_INSTALL_RETRY_DELAY_S)
        if last_exc is not None:
            self._remember_bridge_install_error(str(last_exc))
        return False

    def _log_frame_lifecycle(self, kind: str, frame: Any) -> None:
        # A frame mid-detach can raise on nearly any access (this is the exact "Frame was
        # detached"/"Execution context was destroyed" failure mode this log exists to catch) —
        # guard each lookup individually so the event itself is still recorded even when its
        # url/parent can't be resolved, rather than dropping the whole entry.
        if len(self._frame_lifecycle) >= 2000:
            return
        try:
            url = _frame_url(frame)
        except Exception:  # noqa: BLE001
            url = ""
        try:
            parent = _frame_parent(frame)
            parent_url = _frame_url(parent) if parent else None
        except Exception:  # noqa: BLE001
            parent_url = None
        self._frame_lifecycle.append({
            "kind": kind,
            "url": url,
            "parent_url": parent_url,
            "ts": int(time.time() * 1000),
        })

    def _on_frame_ready(self, frame: Any) -> None:
        self._ensure_bridge_installed_in_frame_sync(frame)
        # Capture mode was switched on before this frame existed (or before it navigated): re-queue
        # it so the pump arms this frame too, instead of the person's next click acting normally.
        if self._capture_on:
            self._capture_pending = True

    def _on_frame_attached(self, frame: Any) -> None:
        self._frame_last_transition_ts[id(frame)] = time.monotonic()
        self._log_frame_lifecycle("attached", frame)
        self._on_frame_ready(frame)

    def _on_frame_navigated(self, frame: Any) -> None:
        try:
            self._nav_requests.pop(frame.url, None)  # it loaded a page, so it was not a download
        except Exception:  # noqa: BLE001
            pass
        self._frame_last_transition_ts[id(frame)] = time.monotonic()
        self._log_frame_lifecycle("navigated", frame)
        self._on_frame_ready(frame)

    def _on_frame_detached(self, frame: Any) -> None:
        self._log_frame_lifecycle("detached", frame)
        # Keyed by id(frame): drop the entries so a recycled id can never inherit a dead frame's state.
        key = id(frame)
        self._frame_last_transition_ts.pop(key, None)
        self._bridge_ready_at.pop(key, None)
        self._bridge_probe_state.pop(key, None)

    def capture_gaps(self) -> list[dict[str, Any]]:
        """Steps the person took that did not reach the recording: a number missing from a bridge's 1..N run, or a
        number the bridge said it issued at Stop that never arrived. Plus the diagnostics-only notes (a click on
        something that is not a control; a step that failed to save). Value-free."""
        gaps = list(self._capture_gaps)
        for bridge in set(self._seen_seqs) | set(self._flush_last_seq):
            seen = self._seen_seqs.get(bridge, set())
            top = max(max(seen, default=0), self._flush_last_seq.get(bridge, 0))
            missing = [n for n in range(1, top + 1) if n not in seen]
            if missing:
                gaps.append({"kind": "lost_step", "bridge": bridge, "count": len(missing), "missing": missing[:20]})
        return gaps

    def capture_gap_count(self) -> int:
        """How many steps were lost or failed to save. A click on a non-control is not a loss and is not counted."""
        return sum(int(g.get("count") or 1) for g in self.capture_gaps() if g.get("kind") in ("lost_step", "capture_error"))

    def ignored_click_count(self) -> int:
        """Clicks on something that is not a control (a heading, empty space). They are not steps and not a loss, but
        the person did them, so the recording's summary says they were left out."""
        return sum(int(g.get("count") or 1) for g in self.capture_gaps() if g.get("kind") == "unrecorded_click")

    def _bridge_states_sync(self, flush: bool) -> list[dict[str, Any]]:
        """Ask every frame of every open page where its bridge stands. ``flush`` also cuts open watches and sends
        pending typing (window.__skillFlush); without it the call only reads (window.__skillState)."""
        call = "__skillFlush" if flush else "__skillState"
        out: list[dict[str, Any]] = []
        for page in self._open_pages_sync():
            try:
                frames = list(page.frames)
            except Exception:  # noqa: BLE001
                continue
            for fr in frames:
                try:
                    st = fr.evaluate(f"() => (typeof window.{call} === 'function' ? window.{call}() : null)")
                except Exception:  # noqa: BLE001 — a frame that is gone has nothing to hand over
                    continue
                if isinstance(st, dict) and st.get("bridge"):
                    out.append(st)
                    last = st.get("last_seq")
                    if isinstance(last, int):
                        self._flush_last_seq[str(st["bridge"])] = max(last, self._flush_last_seq.get(str(st["bridge"]), 0))
        return out

    def _bridges_settled(self, states: list[dict[str, Any]]) -> bool:
        """True when no watch is still open and every step number a bridge issued has arrived here."""
        for st in states:
            if int(st.get("open") or 0) > 0:
                return False
            seen = self._seen_seqs.get(str(st["bridge"]), set())
            if any(n not in seen for n in range(1, int(st.get("last_seq") or 0) + 1)):
                return False
        return True
