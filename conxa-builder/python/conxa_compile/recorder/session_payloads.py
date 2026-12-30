"""From what the page bridge sends to recorded events on disk."""

from __future__ import annotations

import copy
import json
import time
from pathlib import Path
from queue import Empty
from typing import Any

from conxa_core.config import settings
from conxa_core.metrics.store import metrics
from conxa_core.models.events import RecordedEvent, SnapshotRef
from conxa_core.redact import scrub_urls
from conxa_compile.policy.bundle import get_policy_bundle
from conxa_compile.policy.timing import resolve_event_timing
from conxa_core.sanitize import scrub_surrogates as _sanitize_surrogates
from conxa_core.storage import snapshots as snapshot_store
from conxa_compile.recorder.frame_utils import (
    _frame_context_and_offset_sync,
    _frame_element_attrs_and_rect,
    _frame_parent,
    _frame_url,
    _typing_target_key,
    _viewport_string_from_page,
    looks_like_login_page,
)
from conxa_compile.recorder.session_common import _event_time
from conxa_compile.recorder.session_probe import _mark_sign_in_arrival


class _PayloadsMixin:
    """From what the page bridge sends to recorded events on disk."""

    def _next_payload_sync(self, *, final: bool = False) -> tuple[dict[str, Any], Any, Any]:
        """The next queued event, or ``Empty``. A popup event names its page by ``_tab_key`` before the
        pump has registered that page as a tab; draining it now would stamp it with the OPENER's tab and
        the new tab would never appear in order. So it is held at the head of the queue (everything behind
        it waits too, which keeps the order) for up to ``POPUP_TAB_WAIT_S``, then goes with the opener's
        tab as before. ``final`` (shutdown) never waits."""
        item = self._held_payload
        if item is not None:
            self._held_payload = None
        else:
            item = self._pending_payloads.get_nowait()
        payload = item[0]
        key = payload.get("_tab_key") if isinstance(payload, dict) else None
        if not final and key is not None and key not in self._tab_ids:
            born = payload.setdefault("_held_since", time.monotonic())
            if time.monotonic() - born < self.POPUP_TAB_WAIT_S:
                self._held_payload = item
                raise Empty
        if isinstance(payload, dict):
            payload.pop("_held_since", None)
        return item

    def _consume_payload_safe_sync(
        self, payload: dict[str, Any], src_page: Any | None = None, src_frame: Any | None = None
    ) -> None:
        # The bridge's capture mode is one-shot: it switched itself off with this event, so stop
        # re-arming frames (see _on_frame_ready).
        act = payload.get("action") if isinstance(payload, dict) else None
        if isinstance(act, dict) and act.get("action") == "extract":
            self._capture_on = False
        try:
            self._consume_payload_sync(payload, src_page, src_frame)
        except Exception as exc:  # noqa: BLE001
            raw_action = payload.get("action") if isinstance(payload, dict) else {}
            action = str((raw_action or {}).get("action") or "")
            suffix = f":{action}" if action else ""
            self.binding_errors.append(f"event_capture_error{suffix}: {exc!s}")
            if len(self._capture_gaps) < 200:
                self._capture_gaps.append({"kind": "capture_error", "action": action})

    def _binding_sink_sync(self, source: Any, payload: dict[str, Any]) -> None:
        try:
            if isinstance(payload, dict) and payload.get("_bridge_ready"):
                # The page says its bridge is installed in THIS frame. Bookkeeping only: no
                # Playwright call here, same rule as below.
                announcing = source.get("frame") if isinstance(source, dict) else None
                if announcing is not None:
                    self._bridge_ready_at[id(announcing)] = time.monotonic()
                return
            payload_copy = copy.deepcopy(payload)
            # Trace payloads go to the diagnostics list, not the event queue.
            if payload_copy.get("_trace"):
                if len(self._traces) < 5000:
                    self._traces.append(payload_copy)
                return
            # A real click the page could not turn into a step: counted, never queued as an event.
            if isinstance(payload_copy.get("_secret"), str):
                self._secret_hashes.add(payload_copy["_secret"][:128])
                return
            gap = payload_copy.get("_gap")
            if isinstance(gap, dict):
                if len(self._capture_gaps) < 200:
                    self._capture_gaps.append({"kind": "unrecorded_click", **{k: str(v)[:40] for k, v in gap.items()}})
                return
            src_page = source.get("page") if isinstance(source, dict) else None
            src_frame = source.get("frame") if isinstance(source, dict) else None
            if payload_copy.get("_no_tab"):
                # The page cancelled that new-tab press (bridge.js recordNewTabPress): no tab is coming for it.
                self._new_tab_presses = [x for x in self._new_tab_presses if x[1] is not src_page]
                return
            # Do NOT call _frame_context_and_offset_sync (or any other Playwright sync-API
            # call) here — this callback is invoked by Playwright's dispatcher while
            # delivering an expose_binding call, and a nested blocking call to the same
            # dispatcher from inside that delivery is a reentrancy hazard that can deadlock
            # forever with no exception raised (confirmed: every captured iframe-sourced
            # event across many real HubSpot recordings silently vanished right here, since
            # this was the only extra Playwright call in the path from browser to
            # events.jsonl for any event with a non-top-level source frame — top-level
            # clicks, which skip this call entirely, always worked fine). Deferred to
            # _consume_payload_sync, which runs from the plain pump-loop drain, not from
            # inside a callback the dispatcher is still in the middle of delivering.
            if self._paused:
                payload_copy["_paused"] = True
            self._pending_payloads.put((payload_copy, src_page, src_frame))
            self._last_enqueue_at = time.monotonic()
            if payload_copy.get("new_tab") and src_page is not None and not payload_copy.get("_paused"):
                self._new_tab_presses.append((self._last_enqueue_at, src_page))
            if src_page is not None and str((payload_copy.get("action") or {}).get("action") or "") in self._INTERACTION_ACTIONS:
                self._last_interaction_at[id(src_page)] = self._last_enqueue_at
        except Exception as exc:  # noqa: BLE001 — recorder must never crash from page callback
            self.binding_errors.append(f"binding_error: {exc!s}")

    def _delete_visual_assets(self, session_dir: Path, event: RecordedEvent) -> None:
        visual = event.visual
        for rel in (visual.full_screenshot, visual.element_snapshot):
            if not rel:
                continue
            try:
                p = (session_dir / rel).resolve()
                p.unlink(missing_ok=True)
            except Exception:
                # Best effort cleanup; recorder should never fail due to file deletion.
                continue

    def _write_diagnostics_sync(self, session_dir: Path) -> None:
        """Write binding_errors, traces, a frame tree snapshot, and the event-driven frame
        lifecycle log to recorder_diag.json."""
        frame_tree: list[dict] = []
        try:
            page = self._active_page_sync()
            if page is not None and not page.is_closed():
                for fr in list(getattr(page, "frames", []) or []):
                    entry: dict = {"url": _frame_url(fr)}
                    parent = _frame_parent(fr)
                    entry["parent_url"] = _frame_url(parent) if parent else None
                    try:
                        info = fr.evaluate(
                            "() => ({ bridge: !!window.__SKILL_BRIDGE_V1__, binding: typeof window.__skillReport === 'function', isTop: window === window.top })"
                        )
                        entry.update(info if isinstance(info, dict) else {})
                    except Exception:
                        entry["eval_error"] = True
                    if parent is not None:
                        try:
                            attrs, rect = _frame_element_attrs_and_rect(fr)
                            entry["iframe_attrs"] = {
                                k: attrs.get(k) for k in ("id", "data-test-id", "data-selenium-test", "name", "sandbox", "src")
                            }
                            entry["iframe_rect"] = rect
                        except Exception:
                            pass
                    frame_tree.append(entry)
        except Exception:  # noqa: BLE001
            pass
        out = session_dir / "recorder_diag.json"
        diag = {
            "binding_errors": self.binding_errors,
            "traces": self._traces,
            "frame_tree": frame_tree,
            "frame_snapshots": self._frame_snapshots,
            "frame_lifecycle": self._frame_lifecycle,
            "slowest_frame_probes": self._slow_frame_probes,
            "tabs": self._tab_meta,
            "capture_gaps": self.capture_gaps(),
        }
        try:
            out.write_text(json.dumps(scrub_urls(diag, self._secret_hashes), indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:  # noqa: BLE001
            pass

    def _write_environment_sync(self, session_dir: Path, page: Any) -> None:
        """EXEC-36: capture the recording environment (locale, timezone, viewport, device pixel
        ratio, a locale-formatted date sample, platform) once, at session start, so the runtime
        can WARN — never block — when a replay happens in a materially different environment
        (docs/TRD.md §10.7). Best-effort and swallowed on failure, same discipline as
        _write_diagnostics_sync; a missing sidecar (old session, or a page that never finished
        loading) compiles cleanly — build.py treats an absent environment.json as "unknown."
        Role/permissions are deliberately NOT captured here: there is no generic, reliable way to
        read the recording user's permissions from a page, and guessing would produce false
        warnings — left to PROD-1's first-run calibration instead.
        """
        try:
            env = page.evaluate(
                "() => {"
                "  const d = new Intl.DateTimeFormat().resolvedOptions();"
                "  return {"
                "    locale: navigator.language || '',"
                "    timezone: d.timeZone || '',"
                "    utc_offset_minutes: -new Date().getTimezoneOffset(),"
                # shortcut: the page height at session start. The pane may be resized later, which this
                # does not follow; a replay gets this height (runtime viewportHeight), upgrade if it matters.
                "    viewport: { w: window.innerWidth, h: window.innerHeight },"
                "    device_pixel_ratio: window.devicePixelRatio || 1,"
                "    date_format_sample: new Date(2026, 0, 31).toLocaleDateString(),"
                "    platform: navigator.platform || '',"
                "  };"
                "}"
            )
        except Exception:  # noqa: BLE001
            return
        if not isinstance(env, dict):
            return
        out = session_dir / "environment.json"
        try:
            out.write_text(json.dumps(env, indent=2, ensure_ascii=False), encoding="utf-8")
        except Exception:  # noqa: BLE001
            pass

    def _rewrite_events_jsonl(self, session_dir: Path) -> None:
        out = session_dir / "events.jsonl"
        with out.open("w", encoding="utf-8") as f:
            for ev in self._materialized:
                f.write(json.dumps(scrub_urls(ev.model_dump(mode="json"), self._secret_hashes), ensure_ascii=False) + "\n")
        if self._login_drops:
            try:
                (session_dir / "login_drops.json").write_text(json.dumps(self._login_drops), encoding="utf-8")
            except OSError:
                pass
        if not self.auth_mode:
            from conxa_compile.practice import replay

            # The practice site sends nothing of its own, so any POST seen there is the page's own background traffic
            # (a sign-in refreshing). Counted, it became "the app accepted the request" and the test failed.
            sent = [] if replay.demo_for(self.start_url) else self._mutating_requests
            try:
                (session_dir / "requests.json").write_text(
                    json.dumps(scrub_urls({"mutating": sent}, self._secret_hashes)), encoding="utf-8")
            except OSError:
                pass
        self._write_diagnostics_sync(session_dir)

    def _should_merge_typing(self, prev: RecordedEvent, curr: RecordedEvent) -> bool:
        # A date box reports each half-typed year (0002, 0020, 0202, 2026): the last one is the date (MD-05).
        if prev.action.action != curr.action.action or curr.action.action not in ("type", "date_pick"):
            return False
        # A page's own event never takes a person's place: the compiler drops it, and the value would go with it.
        if prev.tab.id != curr.tab.id or prev.origin != curr.origin:
            return False
        return _typing_target_key(prev) == _typing_target_key(curr)

    def _consume_payload_sync(
        self, payload: dict[str, Any], src_page: Any | None = None, src_frame: Any | None = None
    ) -> None:
        # BUILD-80: facts about a step that is already saved (what the page did afterwards). Handled before the
        # pause and login drops below: the step is already in, so its details must never be dropped with a later
        # state of the recorder.
        if payload.get("_amend"):
            self._apply_amend_sync(payload)
            return
        if isinstance(payload.get("_landing"), dict):
            self._apply_landing_sync(payload["_landing"], self._tab_id_for_page(src_page))
            return
        if isinstance(payload.get("_doc_copy"), dict):
            self._apply_doc_copy_sync(payload["_doc_copy"])
            return
        if isinstance(payload.get("_arrival"), dict):
            tab_id = self._tab_id_for_page(src_page) or ""
            self._pending_arrivals[tab_id] = payload["_arrival"]
            self._apply_arrival_sync(tab_id)
            return
        # Counted on arrival, before any drop below, so a step dropped on purpose (paused, a login page) is not
        # mistaken for one that was lost on the way.
        if payload.get("bridge") and isinstance(payload.get("seq"), int):
            self._seen_seqs.setdefault(str(payload["bridge"]), set()).add(payload["seq"])
        # BUILD-38: a payload that arrived while paused is dropped, not recorded — and not
        # replayed on resume, which is why the flag is stamped at enqueue time.
        if payload.pop("_paused", False):
            return
        # Signing in is never part of a workflow (auth lives in the saved session): drop whatever
        # happens on a login page, e.g. a session that expired mid-recording.
        if not self.auth_mode:
            if str((payload.get("semantic") or {}).get("input_type") or "").lower() == "password":
                self._login_flow.arm()
            if self._login_flow.is_login_step(str((payload.get("page") or {}).get("url") or "")):
                # Except the arrival a person's own click caused ("Log out" landing on the sign-in page): it is
                # that click's result, not something done on the sign-in page. Kept only for the compiler to fold
                # onto the click (navigation_effects.py), which drops it otherwise (WF-1 Leg B, 2026-11-16).
                if len(self._login_sites) < 50:
                    self._login_sites.append({"url": str((payload.get("page") or {}).get("url") or "").split("?")[0].split("#")[0]})
                if not _mark_sign_in_arrival(payload):
                    if len(self._login_drops) < 200:
                        self._login_drops.append({
                            "pass": "login_page",
                            "action": str((payload.get("action") or {}).get("action") or ""),
                        })
                    return
        # Frame-chain/geometry extraction needs Playwright sync-API calls (walking the
        # ancestor chain via frame.evaluate()); safe here since this runs from the plain
        # pump-loop drain, never from inside the expose_binding callback that first received
        # this payload (see _binding_sink_sync for why it can't be done there).
        if src_frame is not None:
            frame_context, frame_offset = _frame_context_and_offset_sync(src_frame)
            if frame_context:
                payload["frame"] = frame_context
                payload["_frame_offset"] = frame_offset
        session_dir = self.data_root / "sessions" / self.session_id
        session_dir.mkdir(parents=True, exist_ok=True)
        page_for_visuals = src_page or self._active_page_sync()
        # _tab_key (see _enqueue_synthetic) names a page the recorder could not resolve to a tab
        # id when the event fired. It is resolvable now — the pump loop registers new pages
        # before draining this queue. src_page stays the visuals/URL source either way: for a
        # popup that is deliberately the tab that CLICKED the link, not the tab that opened.
        tab_key = payload.pop("_tab_key", None)
        deferred_tab_id = self._tab_ids.get(tab_key) if tab_key is not None else None
        payload["tab"] = (
            self._tab_context_for_tab_id(deferred_tab_id)
            if deferred_tab_id
            else self._tab_context_for_page(page_for_visuals)
        )
        event = self._finalize_payload_sync(page_for_visuals, session_dir, payload)
        event = RecordedEvent.model_validate(scrub_urls(event.model_dump(mode="json"), self._secret_hashes))
        with self._lock:
            if self._materialized and self._should_merge_typing(self._materialized[-1], event):
                prev = self._materialized[-1]
                self._delete_visual_assets(session_dir, prev)
                # The same typing, further along: it keeps its number, so Studio's live list updates that row instead
                # of adding one (the live count said 5 where the saved recording had 4, BUILD-91).
                if event.extras.get("sequence") == self._seq:
                    self._seq -= 1  # and its new number goes back, so the live list never skips one (BUILD-117 (7))
                event.extras["sequence"] = prev.extras.get("sequence", event.extras.get("sequence"))
                self._materialized[-1] = event
            else:
                index = len(self._materialized)
                if event.action.action == "download_observed":
                    # It is queued once the file is saved, which can be after later actions. The compiler reads "the
                    # step after this click is a download" as "this click downloads", so it goes where it started.
                    started = _event_time(event)
                    while index and _event_time(self._materialized[index - 1]) > started:
                        index -= 1
                self._materialized.insert(index, event)
        self._rewrite_events_jsonl(session_dir)
        metrics.inc("events_captured")
        hook = self.event_hook
        if hook is not None:
            try:
                hook(event)
            except Exception:  # noqa: BLE001 — a UI callback must never break recording
                pass

    def _apply_landing_sync(self, landing: dict[str, Any], tab_id: str | None) -> None:
        """Where the person's last action on this tab sent the page, written onto that step as a navigation effect
        (the same shape navigation_effects.py folds a tagged navigation into). Only fills a step that has no landing
        and no stronger effect, and only the step taken on the page that was left. Never raises."""
        from conxa_compile.compiler.navigation_effects import _INTERACTION_ACTIONS, _STRONGER_EFFECTS

        from_url, to_url = str(landing.get("from_url") or ""), str(landing.get("to_url") or "")
        try:
            with self._lock:
                for idx in range(len(self._materialized) - 1, -1, -1):
                    data = self._materialized[idx].model_dump(mode="json")
                    if tab_id and str((data.get("tab") or {}).get("id") or "") not in ("", tab_id):
                        continue
                    if str((data.get("action") or {}).get("action") or "").lower() not in _INTERACTION_ACTIONS:
                        continue
                    if str((data.get("page") or {}).get("url") or "") != from_url:
                        return  # the last action here was on another page: not the one that navigated
                    pc = data.get("post_condition") if isinstance(data.get("post_condition"), dict) else {}
                    if (pc.get("url_delta") or {}).get("after") or str(pc.get("classified_effect") or "") in _STRONGER_EFFECTS:
                        return
                    data["post_condition"] = {**pc, "classified_effect": "navigation",
                                              "url_delta": {"before": from_url, "after": to_url}}
                    self._materialized[idx] = RecordedEvent.model_validate(data)
                    break
                else:
                    return
            self._rewrite_events_jsonl(self.data_root / "sessions" / self.session_id)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"landing_error: {exc!s}")
            return
        self._apply_arrival_sync(tab_id or "")  # the next page may have settled before its landing was known

    def _apply_doc_copy_sync(self, doc_copy: dict[str, Any]) -> None:
        """BUILD-99: the copy of a page its bridge sent as the page was left. A step taken on that page whose own copy
        is missing (the page had gone when the recorder looked) or shows another document gets this one, so its
        uniqueness checks no longer run blind. The page's words are kept in memory only (_apply_arrival_sync).
        Never raises."""
        doc_id = str(doc_copy.get("doc_id") or "")
        if not doc_id:
            return
        self._doc_results[doc_id] = [str(x) for x in (doc_copy.get("results") or []) if isinstance(x, str)][:150]
        while len(self._doc_results) > 20:
            self._doc_results.pop(next(iter(self._doc_results)))
        html = doc_copy.get("html")
        if not settings.snapshot_dedup_enabled or not isinstance(html, str) or not html:
            return
        try:
            with self._lock:
                blind = [ev for ev in self._materialized
                         if ev.doc_id == doc_id and (not ev.snapshot.dom_hash or ev.snapshot.doc_id != doc_id)]
                if not blind:
                    return
                h, _ = snapshot_store.save_dom_snapshot(self.session_id, html)
                ms = doc_copy.get("ms")
                fixed = SnapshotRef(
                    ref=snapshot_store.new_snapshot_ref(), dom_hash=h,
                    dom_path=snapshot_store.relative_blob_path(self.session_id, h, "html.gz"),
                    captured_ms=ms if isinstance(ms, int) else int(time.time() * 1000), doc_id=doc_id,
                )
                for ev in blind:
                    ev.snapshot = fixed.model_copy()
                # The reuse cache may hold the other document's copy under this page's signature: look afresh next time.
                self._last_dom_sig_short = ""  # type: ignore[attr-defined]
            self._rewrite_events_jsonl(self.data_root / "sessions" / self.session_id)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"doc_copy_error: {exc!s}")

    def _apply_arrival_sync(self, tab_id: str) -> None:
        """BUILD-95: the words a page showed once it settled after a step sent the tab there ("Thank you for your
        order!"), kept on that step as its result. Only the words the page it left did not show, only for the step whose
        landing is this page, and only the first page it reached. Never raises."""
        arrival = self._pending_arrivals.get(tab_id)
        if not arrival:
            return
        bare = lambda u: str(u or "").split("#", 1)[0]  # noqa: E731
        try:
            with self._lock:
                ev = next((e for e in reversed(self._materialized) if not tab_id or (e.tab.id or "") in ("", tab_id)), None)
                if ev is None or not ev.doc_id or ev.doc_id == str(arrival.get("doc_id") or ""):
                    return
                after = ((ev.post_condition.url_delta if ev.post_condition else None) or {}).get("after")
                if not after or bare(after) != bare(arrival.get("url")):
                    return  # not (yet) known to be where this step went
                self._pending_arrivals.pop(tab_id, None)
                left = self._doc_results.get(ev.doc_id)
                if left is None or (ev.state_change.result_diff or {}).get("next_page"):
                    return
                seen = set(left)
                added = [x for x in (arrival.get("results") or []) if isinstance(x, str) and x not in seen][:20]
                if not added:
                    return
                ev.state_change.result_diff = {"added": added, "removed": [], "next_page": True}
            self._rewrite_events_jsonl(self.data_root / "sessions" / self.session_id)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"arrival_error: {exc!s}")

    def _apply_amend_sync(self, payload: dict[str, Any]) -> None:
        """BUILD-80: merge what the page did after a saved step (state change, post condition, the app's words,
        the progress watch) into that step. A step is found by its uid; one that is gone (merged typing, a dropped
        login-page step) simply has nothing to amend. Never raises: a bad amendment leaves the step as it was."""
        uid = str(payload.get("_amend") or "")
        fields = {
            k: payload[k]
            for k in ("state_change", "post_condition", "surface_context", "post_watch")
            if payload.get(k) is not None
        }
        date_after = payload.get("date_field_after")
        late_label = payload.get("target_label_text")
        try:
            with self._lock:
                idx = next(
                    (i for i in range(len(self._materialized) - 1, -1, -1)
                     if self._materialized[i].extras.get("uid") == uid),
                    None,
                )
                if idx is None:
                    return
                data = self._materialized[idx].model_dump(mode="json")
                # A landing the recorder already wrote (_apply_landing_sync) outlives the old page's own "after" sample.
                had = data.get("post_condition") if isinstance(data.get("post_condition"), dict) else {}
                new_pc = fields.get("post_condition")
                if (had.get("url_delta") or {}).get("after") and isinstance(new_pc, dict) and not (new_pc.get("url_delta") or {}).get("after"):
                    fields["post_condition"] = {**new_pc, "classified_effect": had.get("classified_effect"), "url_delta": had["url_delta"]}
                data.update(fields)
                # A caption the page drew late: only ever fills an empty one, never replaces what was captured.
                if isinstance(late_label, str) and late_label.strip() and isinstance(data.get("target"), dict)                         and not (data["target"].get("label_text") or "").strip():
                    data["target"]["label_text"] = late_label.strip()[:80]
                if date_after is not None and isinstance(data.get("date_context"), dict):
                    data["date_context"]["field_display_value_after"] = date_after
                self._materialized[idx] = RecordedEvent.model_validate(data)
            self._rewrite_events_jsonl(self.data_root / "sessions" / self.session_id)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"amend_error: {exc!s}")

    def _capture_a11y_snapshot(self, page: Any) -> dict[str, Any] | None:
        """Capture an a11y snapshot, bounded by Playwright's own timeout.

        `Page.accessibility` was removed from Playwright (this repo pins 1.58.0, which has
        no such attribute) — `Locator.aria_snapshot()` is the replacement, returning a YAML
        string rather than a tree dict. Wrapped as {"aria_snapshot": <yaml>} so on-disk blob
        shape and read_a11y_snapshot's return type stay dict-shaped for callers.
        Returns the wrapper dict, or None on failure/timeout.

        MUST run on the thread that owns the Playwright session. The sync API is greenlet-based
        and bound to its creating thread, so calling it from a worker thread raises
        "Cannot switch to a different thread" — which is exactly what the previous
        threading.Thread wrapper did, on every event of every recording, making a11y capture
        dead-on-arrival since it was written. The blast radius was silent and wide: with no
        a11y tree on disk, identity_bundle.py's resolves_to_nothing() could not verify that a
        role+name selector actually resolves in the page it came from, so fabricated accessible
        names (a react-select input "named" after the nearest heading, e.g.) shipped as the
        bundle's highest-durability signal and matched nothing at replay.

        The thread only ever existed to bound the call; aria_snapshot takes a native `timeout`,
        so the bound is kept without leaving the session's thread.
        """
        if not settings.snapshot_capture_a11y:
            return None
        result: dict[str, Any] = {"snapshot": None, "elapsed": 0.0, "error": None}
        start = time.time()
        try:
            result["snapshot"] = page.locator("body").aria_snapshot(
                timeout=self.A11Y_CAPTURE_TIMEOUT_MS
            )
        except Exception as exc:  # noqa: BLE001 — reported below, not swallowed silently
            result["error"] = str(exc)
        finally:
            result["elapsed"] = time.time() - start
        snapshot = result.get("snapshot")
        elapsed = result.get("elapsed", 0.0)
        self._last_a11y_capture_time = elapsed
        if elapsed > 0.5:
            self._a11y_skip_count = 3
        if not isinstance(snapshot, str) or not snapshot.strip():
            if not self._a11y_capture_error_logged:
                self._a11y_capture_error_logged = True
                self.binding_errors.append(f"a11y_capture_error: {result.get('error') or 'empty snapshot'}")
            return None
        return {"aria_snapshot": snapshot}

    def _save_final_page_sync(self) -> None:
        """The page as it is at Finish. The last step's own copy is taken a moment after it, often while the result is
        still loading (HubSpot's new contact, 2026-12-19), so what the person saw before Finish was never kept. Held
        beside the steps, never on one: it only answers "did these words show up?". Never raises."""
        if self.auth_mode or not settings.snapshot_dedup_enabled:
            return
        try:
            page = self._active_page_sync()
            if page is None or page.is_closed() or looks_like_login_page(page.url):
                return
            h, _ = snapshot_store.save_dom_snapshot(self.session_id, page.content() or "")
            folder = self.data_root / "sessions" / self.session_id
            (folder / "final_page.json").write_text(json.dumps({"dom_hash": h}), encoding="utf-8")
        except Exception as exc:  # noqa: BLE001 — a page that is gone or busy: the steps' own copies stand
            self.binding_errors.append(f"final_page_error: {exc!s}")

    def _capture_dom_snapshot_sync(self, page: Any, dom_sig_short: str) -> dict[str, Any]:
        """Capture (and dedupe) the full DOM + a11y tree for the current page.

        Returns dict with keys: ref, dom_hash, dom_path, a11y_path. Empty on failure.
        Skips capture if the short bridge signature matches the previous one (dedup).
        """
        if not settings.snapshot_dedup_enabled:
            return {}
        if page is None:
            return {}
        try:
            if page.is_closed():
                return {}
        except Exception:  # noqa: BLE001
            return {}

        # Dedup fast path: same short signature as last action → reuse ref.
        if dom_sig_short and dom_sig_short == getattr(self, "_last_dom_sig_short", ""):
            return {
                "captured_ms": int(time.time() * 1000),
                "doc_id": getattr(self, "_last_snapshot_doc_id", ""),
                "ref": self._last_snapshot_ref,
                "dom_hash": self._last_snapshot_hash,
                "dom_path": snapshot_store.relative_blob_path(self.session_id, self._last_snapshot_hash, "html.gz") if self._last_snapshot_hash else None,
                "a11y_path": snapshot_store.relative_blob_path(self.session_id, self._last_snapshot_hash, "a11y.json") if self._last_snapshot_hash else None,
            }

        # Capture full HTML.
        captured_ms = int(time.time() * 1000)
        try:
            html = page.content()
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"dom_snapshot_error: {exc!s}")
            return {}
        try:
            doc_id = str(page.evaluate("() => window.__SKILL_DOC_ID__ || ''") or "")
        except Exception:  # noqa: BLE001 — a page that cannot be asked: the copy simply carries no document id
            doc_id = ""
        self._last_snapshot_doc_id = doc_id

        h, _ = snapshot_store.save_dom_snapshot(self.session_id, html or "")

        # Capture a11y tree (best-effort, may be unavailable on some pages).
        a11y_path_str: str | None = None
        if settings.snapshot_capture_a11y and self._a11y_skip_count == 0:
            tree = self._capture_a11y_snapshot(page)
            if tree is not None:
                try:
                    if snapshot_store.save_a11y_snapshot(self.session_id, tree, h):
                        a11y_path_str = snapshot_store.relative_blob_path(self.session_id, h, "a11y.json")
                except Exception as exc:  # noqa: BLE001
                    self.binding_errors.append(f"a11y_snapshot_error: {exc!s}")
        if self._a11y_skip_count > 0:
            self._a11y_skip_count -= 1

        # Assign ref (UUID) per unique hash so events can join back to a snapshot.
        if h == self._last_snapshot_hash and self._last_snapshot_ref:
            ref = self._last_snapshot_ref
        else:
            ref = snapshot_store.new_snapshot_ref()
        self._last_snapshot_hash = h
        self._last_snapshot_ref = ref
        if dom_sig_short:
            self._last_dom_sig_short = dom_sig_short  # type: ignore[attr-defined]

        return {
            "captured_ms": captured_ms,
            "doc_id": doc_id,
            "ref": ref,
            "dom_hash": h,
            "dom_path": snapshot_store.relative_blob_path(self.session_id, h, "html.gz"),
            "a11y_path": a11y_path_str,
        }

    def _finalize_payload_sync(self, page, session_dir: Path, payload: dict[str, Any]) -> RecordedEvent:
        payload = _sanitize_surrogates(payload)
        self._seq += 1
        seq = self._seq
        vph = dict(payload.get("visual_placeholder") or {})
        bbox = dict(vph.get("bbox") or {"x": 0, "y": 0, "w": 0, "h": 0})
        frame_offset = payload.get("_frame_offset") if isinstance(payload.get("_frame_offset"), dict) else {}
        if frame_offset:
            try:
                bbox["x"] = int(round(float(bbox.get("x") or 0) + float(frame_offset.get("x") or 0)))
                bbox["y"] = int(round(float(bbox.get("y") or 0) + float(frame_offset.get("y") or 0)))
                if page is not None and not page.is_closed():
                    viewport = _viewport_string_from_page(page)
                    if viewport:
                        vph["viewport"] = viewport
            except (TypeError, ValueError):
                pass
        action = payload["action"]
        action_name = str((action or {}).get("action") or "")
        # Screenshots are no longer captured synchronously during recording.
        # full_screenshot and element_snapshot stay empty: no frames are cut from the video.
        full_rel: str | None = None
        el_rel: str | None = None
        pol = get_policy_bundle().data
        timing = resolve_event_timing(action_name, pol)

        # Phase 2: capture full DOM + a11y snapshot (deduped by hash).
        dom_sig_short = str(payload.get("dom_signature_short") or "")
        snapshot_info: dict[str, Any] = {}
        try:
            snapshot_info = self._capture_dom_snapshot_sync(page, dom_sig_short)
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"snapshot_capture_error:{action_name}: {exc!s}")

        timestamp_ms: int | None = None
        if not self.auth_mode:
            if not self._video_session_start_wall_ms:
                raise RuntimeError(
                    "video session start time not initialized; non-auth sessions must record video"
                )
            timestamp_ms = self._compute_event_timestamp_ms(action, tab_id=(payload.get("tab") or {}).get("id"))
        extras: dict[str, Any] = {"sequence": seq, "session_id": self.session_id}
        if action_name == "extract" and isinstance(payload.get("extract"), dict):
            # What to read off the element (text / an input's value); compile turns it into an extract step.
            extras["extract"] = {k: payload["extract"][k] for k in ("source", "attribute", "pattern", "caption") if payload["extract"].get(k)}
            if payload["extract"].get("shape") == "rows":
                # "Capture a table or list": the compiler reads every row. Dropped here, the capture became one value read and
                # the whole list was lumped into one row (EZ-49).
                extras["extract"]["shape"] = "rows"
                extras["extract"]["label"] = str(payload["extract"].get("label") or "")[:60]
                if isinstance(payload["extract"].get("button_classes"), list):
                    extras["extract"]["button_classes"] = payload["extract"]["button_classes"]   # EZ-53: cleaned at compile
                if isinstance(payload["extract"].get("recorded_rows"), int):
                    extras["extract"]["recorded_rows"] = payload["extract"]["recorded_rows"]   # EZ-51: rows seen at the pick
        # EZ-87: the pickers a dialog's form showed when it was submitted (bridge.js buildDialogPickers). Kept in extras,
        # the one open field, so RecordedEvent keeps it.
        if isinstance(payload.get("dialog_pickers"), list) and payload["dialog_pickers"]:
            extras["dialog_pickers"] = payload["dialog_pickers"]
        if payload.get("dialog_ref"):
            extras["dialog_ref"] = str(payload["dialog_ref"])[:40]
        if action_name == "upload_intent" and self._pending_file_pick:
            extras["file_pick"] = self._pending_file_pick
            self._pending_file_pick = None
        # BUILD-80: names this step so the page's later amendment (see _apply_amend_sync) finds it.
        if payload.get("element_ref"):
            extras["element_ref"] = str(payload["element_ref"])  # the same DOM node, however the page changed it
        if payload.get("new_tab") is True:
            extras["new_tab"] = True  # a Ctrl/Cmd or middle click on a link (bridge.js recordNewTabPress)
        if payload.get("options_open"):
            extras["options_open"] = True  # an option list was open when Enter was pressed (bridge.js keydown)
        if payload.get("stands_in_for"):
            extras["stands_in_for"] = str(payload["stands_in_for"])  # the clicked text box this one replaced
        if payload.get("pasted_from"):
            extras["pasted_from"] = str(payload["pasted_from"])  # BUILD-110 (2): this box's text was pasted from that box
        if payload.get("cleared"):
            extras["cleared"] = True  # BUILD-117 (7): the box held text and the person emptied it (bridge.js)
        # Where the element sits: the shadow hosts it is inside, and its section's heading (bridge.js). The event model
        # has no field for either, so they ride in extras; shadow_path used to be computed and then dropped here.
        if isinstance(payload.get("shadow_path"), list) and payload["shadow_path"]:
            extras["shadow_path"] = [h for h in payload["shadow_path"] if isinstance(h, dict)][:10]
        if payload.get("section_heading"):
            extras["section_heading"] = str(payload["section_heading"])[:80]
        if payload.get("form_method") in ("get", "post"):
            extras["form_method"] = payload["form_method"]  # a submit control's form: a GET search only changes the address
        for key in ("link_get", "opens_popup", "private_box"):
            if payload.get(key) is True:
                extras[key] = True
        if payload.get("capture_preview"):
            extras["capture_preview"] = str(payload["capture_preview"])[:100]  # for the live list only
        if payload.get("column_header"):
            extras["column_header"] = str(payload["column_header"])[:60]  # the table column a cell is in (names a value read from it)
        if payload.get("uid"):
            extras["uid"] = str(payload["uid"])
            extras["bridge"] = str(payload.get("bridge") or "")
            extras["seq"] = payload.get("seq")
        body = {
            "action": action,
            "target": payload["target"],
            "selectors": payload["selectors"],
            "context": payload["context"],
            "semantic": payload["semantic"],
            "anchors": payload.get("anchors") or [],
            "visual": {
                "full_screenshot": full_rel,
                "element_snapshot": el_rel,
                "bbox": bbox,
                "viewport": vph.get("viewport") or "",
                "scroll_position": vph.get("scroll_position") or "0,0",
                "timestamp_ms": timestamp_ms,
                "frames": {},
            },
            "page": payload["page"],
            "state_change": payload.get("state_change") or {"before": "", "after": ""},
            "timing": timing,
            "extras": extras,
            "frame": payload.get("frame") if isinstance(payload.get("frame"), dict) else {},
            "tab": payload.get("tab") if isinstance(payload.get("tab"), dict) else {},
            # Phase 2 signals.
            "ancestors": payload.get("ancestors") or [],
            "surrounding_text": str(payload.get("surrounding_text") or ""),
            "snapshot": {
                "ref": str(snapshot_info.get("ref") or ""),
                "dom_hash": str(snapshot_info.get("dom_hash") or ""),
                "dom_path": snapshot_info.get("dom_path"),
                "a11y_path": snapshot_info.get("a11y_path"),
                "captured_ms": snapshot_info.get("captured_ms"),
                "doc_id": str(snapshot_info.get("doc_id") or ""),
            },
            "doc_id": str(payload.get("doc_id") or ""),
        }
        # bridge.js's optional observations. `body` is an explicit allow-list, so anything not
        # named here is silently replaced by RecordedEvent's None default — which is exactly what
        # happened to all five of these: the bridge computed them correctly on every event and
        # the finalizer dropped them on the floor, leaving date_context/choice_context/branch_hint
        # null in every recording ever made. That made the date-picker and multiple-choice
        # features dead on arrival end-to-end (the compiler had nothing to collapse or derive a
        # choice payload from) despite both being implemented and unit-tested on either side of
        # this line. Copy through only when present, so an older bridge that does not send them
        # still validates.
        for observation in ("branch_hint", "date_context", "choice_context",
                            "optionality", "post_condition", "dialog_context", "popup_seen", "surface_context", "post_watch", "origin"):
            value = payload.get(observation)
            if value is not None:
                body[observation] = value
        return RecordedEvent.model_validate(body)

    def _make_synthetic_payload(self, kind: str, value_str: str, src_page: Any | None = None) -> dict[str, Any]:
        """Build a minimal bridge-compatible payload dict for Playwright-side events.

        `src_page`, when given, is the actual page whose listener fired this event (see
        _attach_page_listeners) — using it instead of always falling back to
        _active_page_sync() is what makes _consume_payload_sync's tab stamping correct for a
        download/dialog/popup that fires on a background tab while a different tab is active."""
        page_url = ""
        try:
            page = src_page if src_page is not None else self._active_page_sync()
            if page is not None and not page.is_closed():
                page_url = page.url
        except Exception:  # noqa: BLE001
            pass
        payload = {
            "action": {
                "action": kind,
                "timestamp": __import__("datetime").datetime.utcnow().isoformat() + "Z",
                "value": value_str,
            },
            "target": {"tag": "", "id": None, "classes": [], "inner_text": "", "role": None, "aria_label": None, "name": None},
            "selectors": {"css": "", "xpath": "", "text_based": "", "aria": ""},
            "context": {"parent": "", "siblings": [], "index_in_parent": 0, "form_context": None},
            "semantic": {"normalized_text": "", "role": "", "input_type": None, "intent_hint": ""},
            "anchors": [],
            "visual_placeholder": {"bbox": {"x": 0, "y": 0, "w": 0, "h": 0}, "viewport": "", "scroll_position": "0,0"},
            "page": {"url": page_url, "title": ""},
            "state_change": {"before": "", "after": ""},
            # Phase 2 defaults (synthetic events have no bridge signals).
            "ancestors": [],
            "surrounding_text": "",
            "dom_signature_short": "",
        }
        if kind in ("dialog_accept", "dialog_dismiss"):
            ctx = self._native_dialog_context(kind, value_str)
            if ctx:
                payload["dialog_context"] = ctx
        return payload

    @staticmethod
    def _native_dialog_context(kind: str, value_str: str) -> dict[str, Any] | None:
        """DialogContext for a native alert/confirm/prompt. Its message is carried inside the
        event's JSON value; the two possible buttons are OK and Cancel, with the answer given
        marked as chosen."""
        try:
            data = __import__("json").loads(value_str or "{}")
        except ValueError:
            return None
        if not isinstance(data, dict):
            return None
        accepted = kind == "dialog_accept"
        dtype = str(data.get("type") or "")

        def _btn(name: str, chosen: bool) -> dict[str, Any]:
            return {"tag": "button", "role": "button", "name": name, "text": name, "chosen": chosen}

        buttons = [_btn("OK", accepted)]
        if dtype in ("confirm", "prompt"):
            buttons.append(_btn("Cancel", not accepted))
        return {
            "kind": "native",
            "role": "alertdialog",
            "title": dtype,
            "message": str(data.get("message") or "")[:300],
            "has_fields": dtype == "prompt",
            "buttons": buttons,
        }

    def _enqueue_synthetic(
        self, kind: str, value_str: str, src_page: Any | None = None, tab_key: int | None = None, at: str = ""
    ) -> None:
        """`tab_key` is id(page) for a page whose tab id is NOT yet assigned at enqueue time —
        a popup, which Playwright reports from inside its own event callback, a tick before
        _register_new_pages_sync gets to name it. Stashing the raw object key (no Playwright
        call, so it is safe from inside that callback) defers the lookup to the pump-loop
        drain, which runs after registration. Without it the event is stamped with the OPENER's
        tab and the new tab never appears in the event stream at all.

        `at` replaces the event's time with an earlier one the caller knows better (a download's start)."""
        if self.auth_mode:
            return  # a sign-in records nothing
        try:
            payload = self._make_synthetic_payload(kind, value_str, src_page)
            if at:
                payload["action"]["timestamp"] = at
            if tab_key is not None:
                payload["_tab_key"] = tab_key
            if self._paused:
                payload["_paused"] = True
            self._pending_payloads.put((payload, src_page, None))
            self._last_enqueue_at = time.monotonic()
        except Exception as exc:  # noqa: BLE001
            self.binding_errors.append(f"synthetic_event_error:{kind}: {exc!s}")

    def _materialized_or_queued(self) -> bool:
        """Whether recording had begun capturing anything (so a drain after an error has something to rescue)."""
        try:
            return bool(self._materialized) or not self._pending_payloads.empty()
        except Exception:  # noqa: BLE001
            return False

    def _final_drain_sync(self) -> None:
        """Hand over every step still on its way when recording ends, then write the diagnostics. Run on a normal
        Stop AND after an unexpected error in the pump loop (a page that closes itself, such as Gmail's compose window
        after Send, raises there): steps are saved the moment they happen, but they only reach the recording when
        something consumes the queue, so skipping this loses everything not yet consumed."""
        if self.auth_mode:
            return
        # Stop waits for a short "idle queue" condition so delayed
        # Playwright binding callbacks can still be consumed.
        shutdown_start = time.monotonic()
        # BUILD-80: ask every frame to hand over what it holds (open watches are cut, typing is sent) and
        # keep waiting until every step number a frame issued has arrived and no watch is open, so Stop
        # can never close the browser on steps that are still on their way.
        bridge_states = self._bridge_states_sync(flush=True)
        barrier_ok = self._bridges_settled(bridge_states)
        barrier_polled_at = time.monotonic()
        while not self._discard:
            for page in self._open_pages_sync():
                try:
                    self._ensure_bridge_installed_sync(page)
                    self._pump_ping_sync(page)
                except Exception:
                    pass
            self._save_opened_files_sync()
            self._drain_dialog_server_events_sync()
            drained = 0
            try:
                while True:
                    payload, src_page, src_frame = self._next_payload_sync(final=True)
                    drained += 1
                    self._consume_payload_safe_sync(payload, src_page, src_frame)
            except Empty:
                pass
            elapsed = time.monotonic() - shutdown_start
            if not barrier_ok and elapsed < self._STOP_BARRIER_MAX_S and time.monotonic() - barrier_polled_at >= 0.25:
                barrier_polled_at = time.monotonic()
                barrier_ok = self._bridges_settled(self._bridge_states_sync(flush=False))
            idle_for = time.monotonic() - self._last_enqueue_at if self._last_enqueue_at else elapsed
            if elapsed >= 5.0 and idle_for >= 1.0 and drained == 0 and (barrier_ok or elapsed >= self._STOP_BARRIER_MAX_S):
                break
            if elapsed >= self._STOP_DRAIN_MAX_S:
                break
            time.sleep(0.05)
        # Final diagnostics snapshot after all events are drained.
        session_dir = self.data_root / "sessions" / self.session_id
        session_dir.mkdir(parents=True, exist_ok=True)
        self._write_diagnostics_sync(session_dir)
