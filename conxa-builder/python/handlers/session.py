"""Auth/deps/onboarding and recording-session command handlers."""

from __future__ import annotations

import os
import time
from pathlib import Path
from typing import Any

from services import account_switch as _account_switch
from services import bootstrap as _bootstrap_pkg
from conxa_compile.recorder.session import registry as _recorder_registry
from conxa_core.storage.workflow_store import get_workflow as _get_workflow
from handlers.protocol import _CommandError, _emit_event, _event_sink, _safe_id


_LOGIN_CODES = frozenset({
    "login_cancelled", "login_timeout", "auth_port_unavailable",
    "auth_not_configured", "login_identity_missing", "state_mismatch",
})


def _recording_duration_seconds(events: list[dict[str, Any]]) -> float | None:
    """Wall-clock length of a recording: last event's timestamp minus the first's.

    Same ISO-parsing idiom as conxa_compile.recorder.session's per-tab video-offset
    calculation (bridge.js emits e.g. "2025-02-15T14:32:10.123Z").
    """
    from datetime import datetime, timezone

    def _timestamp_of(event: dict[str, Any]) -> str:
        action = event.get("action")
        return str(action.get("timestamp") or "") if isinstance(action, dict) else ""

    def _parse(ts: str) -> datetime | None:
        try:
            dt = datetime.fromisoformat(ts.replace("Z", "+00:00"))
        except (ValueError, TypeError):
            return None
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

    first = _parse(_timestamp_of(events[0]))
    last = _parse(_timestamp_of(events[-1]))
    if first is None or last is None:
        return None
    duration = (last - first).total_seconds()
    return duration if duration > 0 else None


def by_person(e: Any) -> bool:
    """Something the PERSON did. The recording also holds what the page did by itself (a script's own click), which
    is never a step (compiler/build.py::prepare_compile_events). Studio's own file picker is the person's choice."""
    return not (isinstance(e, dict) and e.get("origin") == "script"
                and not isinstance((e.get("extras") or {}).get("file_pick"), dict))


def _empty_reason(events: list[dict[str, Any]], login_drops: int = 0) -> str | None:
    """Why this recording has nothing to build from, in plain words; None when it has something. Drawing on a canvas
    is recorded only so it can be said: a recording of nothing else would build a workflow that draws nothing."""
    if not events:
        if login_drops:
            return ("You only signed in. Signing in is saved separately, so it isn't part of a workflow. "
                    "Sign in first, then record the steps after it.")
        return "No workflow actions were recorded."
    acts = [e for e in events if by_person(e)]
    kind = lambda e: (e.get("action") or {}).get("action") if isinstance(e.get("action"), dict) else e.get("action")  # noqa: E731
    if acts and all(isinstance(e, dict) and kind(e) == "unsupported_gesture" for e in acts):
        return ("Dragging, and drawing, clicking or pressing keys in a drawing area, can’t be recorded yet, "
                "so nothing in this recording can be repeated.")
    return None


def _action_count(events: list[dict[str, Any]]) -> int:
    """How many things the PERSON did; counting the page's own acts makes "you did 11 things" wrong."""
    return sum(1 for e in events if by_person(e))


def _capture_gap_count(sess: Any) -> int:
    """How many steps the recording lost on the way (BUILD-80). Tolerates a session object without the counter."""
    counter = getattr(sess, "capture_gap_count", None)
    try:
        return int(counter()) if callable(counter) else 0
    except Exception:  # noqa: BLE001 — a diagnostic must never fail a save
        return 0


def _ignored_click_count(sess: Any) -> int:
    """Clicks the recording left out because they were on something that is not a control. Tolerates a missing counter."""
    counter = getattr(sess, "ignored_click_count", None)
    try:
        return int(counter()) if callable(counter) else 0
    except Exception:  # noqa: BLE001 — a diagnostic must never fail a save
        return 0


def _refresh_group_app_sessions(workflow_id: str) -> None:
    """After a workflow recording ends, split its merged group session back into
    per-app updates so each app's saved session picks up whatever the site did to
    it during the recording (rotated cookies, a mid-recording re-login) — see
    cmd_start_recording above, which seeds *and* autosaves this same merged file
    instead of a plain single storageState.
    """
    from conxa_compile.saved_session import read_state
    from conxa_core.config import settings as _settings
    from conxa_core.storage.group_store import get_group
    from conxa_core.storage.storage_state import keeps_session, refresh_app_state
    from conxa_core.storage.workflow_store import get_workflow

    workflow = get_workflow(workflow_id)
    if workflow is None or not workflow.group_id:
        return
    merged_path = Path(_settings.data_dir) / "workflows" / workflow_id / "merged_group_state.json"
    if not merged_path.is_file():
        return
    group = get_group(workflow.group_id)
    if group is None:
        return
    try:
        current = read_state(merged_path)
    except (OSError, ValueError):
        return  # nothing readable to write back: every saved sign-in stays as it was
    from conxa_compile.practice import replay as _practice

    stripped = _practice.without_guide_cookie(current)   # the guide's cookie and the practice site's fake data
    if stripped != current:
        # The test run starts from this same file: it must start from fresh practice data, like the recording did.
        try:
            from conxa_compile.saved_session import write_state

            write_state(merged_path, stripped)
        except Exception:  # noqa: BLE001 -- the strip below still keeps it out of every saved sign-in
            pass
    current = stripped
    candidates = []
    for app in group.apps:
        if not app.storage_state_path or not Path(app.storage_state_path).is_file():
            continue
        state_path = Path(app.storage_state_path)
        try:
            previous = read_state(state_path)
        except (OSError, ValueError):
            continue
        refreshed = refresh_app_state(previous, current)
        if not refreshed["cookies"] and not refreshed["origins"]:
            continue  # never blank a working session
        keys = (app.auth_definition or {}).get("session_keys") or []
        if not keeps_session(previous, refreshed, keys):
            continue  # the recording ended signed out of this app — keep the saved session
        candidates.append((app, state_path, previous, refreshed))
    if candidates:
        # A recording can end signed out while every cookie keeps its name (the-internet's Logout rewrites
        # rack.session; WF-1 Leg B): adopting that state broke every workflow of the group, silently. So the
        # recording's state replaces the saved one only once the app's own sign-in check says it is signed in.
        # The check takes seconds, so it runs after "Finish and save" returns; until then the saved one stays.
        _in_background(lambda: _adopt_signed_in_sessions(group.id, candidates))


def _in_background(fn: Any) -> None:
    import threading

    threading.Thread(target=fn, daemon=True, name="group-session-writeback").start()


def _adopt_signed_in_sessions(group_id: str, candidates: list[tuple[Any, Path, dict, dict]]) -> None:
    """Each candidate app's state from the recording replaces its saved session only when the headless sign-in
    check (the one behind "Check now") answers "ready" for it. "expired" or "unverified" (a site Conxa cannot
    check) keeps the saved session: picking up a rotated cookie is not worth risking a signed-out one."""
    from conxa_compile.builder_bucket import BUCKET_LOCK
    from conxa_compile.recorder.session import check_group_sessions_sync
    from conxa_compile.saved_session import read_state, write_state
    from conxa_core.storage.group_store import get_group, set_group_app_checked
    from conxa_core.storage.storage_state import merge_storage_states

    group = get_group(group_id)
    if group is None:
        return
    for app, state_path, previous, refreshed in candidates:
        candidate = state_path.with_name(state_path.name + ".candidate")
        try:
            write_state(candidate, refreshed)
            probe_app = app.model_copy(update={"storage_state_path": str(candidate)})
            others = [a for a in group.apps if a.id != app.id]
            verdict = check_group_sessions_sync([probe_app], [probe_app, *others]).get(app.id)
            if verdict != "ready":
                continue
            write_state(state_path.with_name(state_path.name + ".bak"), previous)
            # The check took seconds: keep whatever was saved since `previous` was read (the sign-in just recorded).
            old_c = {(c.get("name"), c.get("domain"), c.get("path")) for c in previous.get("cookies") or []}
            old_o = {o.get("origin") for o in previous.get("origins") or []}
            with BUCKET_LOCK:
                now = read_state(state_path)
                added = {
                    "cookies": [c for c in now.get("cookies") or [] if (c.get("name"), c.get("domain"), c.get("path")) not in old_c],
                    "origins": [o for o in now.get("origins") or [] if o.get("origin") not in old_o],
                }
                write_state(state_path, merge_storage_states([refreshed, added]))
            set_group_app_checked(group.id, app.id, "ready")
        except Exception:  # noqa: BLE001 — a failed write-back keeps the saved session, as before
            continue
        finally:
            candidate.unlink(missing_ok=True)


_PROBE_TTL_S = 600
# A recording that lands on sign-in again within this long of the last such landing is not retried.
_LOGIN_RETRY_WINDOW_S = 600


def _app_on_login_page(group: Any, url: str) -> Any | None:
    """The group app whose host `url` is a sign-in page of, else None."""
    from urllib.parse import urlsplit

    from conxa_compile.recorder.frame_utils import looks_like_login_page

    if group is None or not looks_like_login_page(url):
        return None
    host = urlsplit(url).hostname or ""
    for app in group.apps:
        for known in (app.login_url, app.success_url):
            h = urlsplit(known or "").hostname
            if h and (host == h or host.endswith("." + h) or h.endswith("." + host)):
                return app
    return None


def group_apps_needing_sign_in(group: Any, workflow: Any) -> list[Any]:
    """The apps that must be signed in before this recording may start: the one(s) its start
    address is on, never connected or failing a check. One forgotten sign-in elsewhere in the
    group must not stop all work (owner decision 2026-12-05, BUG-034); a login page met while
    recording offers that app's sign-in.

    Apps checked within the TTL are trusted as is, so a record click doesn't relaunch a
    headless browser; the rest are probed together in one browser seeded with the whole group's
    sessions (capped at 30s, see check_group_sessions_sync), so N apps cost one wait. Returns the
    apps in group order."""
    from conxa_compile.search_hop import is_search_page
    from conxa_core.storage.group_store import apps_for_workflow

    # A workflow that starts on the search page signs in while recording; nothing is needed first.
    if is_search_page(workflow.target_url or "") and not workflow.protected_url:
        return []
    return _unready_apps(group, {a.id for a in apps_for_workflow(group.apps, workflow.target_url, workflow.protected_url)})


def recording_sign_in_needs(group: Any, workflow: Any) -> list[Any]:
    """What must be signed in before the recording browser opens. A practice demo records on the practice company only,
    with a guide that cannot walk a person through a sign-in page, so that sign-in is asked for first and Google never."""
    from conxa_compile.practice import replay

    return group_apps_needing_sign_in(group, workflow) if replay.is_demo(workflow) else google_needing_sign_in(group)


def google_needing_sign_in(group: Any) -> list[Any]:
    """What a record click needs (owner, 2026-12-22): the group's Google sign-in, and nothing else. A group with no
    Google app has no start gate. Any other app that is missing or expired is signed in to inside the recording
    browser (recorded_sign_ins.py keeps that sign-in for the app)."""
    from conxa_compile.shared_google import GOOGLE_ID

    return _unready_apps(group, {GOOGLE_ID}) if any(a.id == GOOGLE_ID for a in group.apps) else []


def _unready_apps(group: Any, wanted: set[str]) -> list[Any]:
    from conxa_core.storage.group_store import get_group, set_group_app_checked

    now = time.time()
    to_probe = [
        a for a in group.apps
        if a.id in wanted and a.captured_at and a.storage_state_path and (not a.checked_at or (now - a.checked_at) > _PROBE_TTL_S)
    ]
    if to_probe:
        from conxa_compile.recorder.session import check_group_sessions_sync

        verdicts = check_group_sessions_sync(to_probe, group.apps)
        for a in to_probe:
            set_group_app_checked(group.id, a.id, verdicts[a.id])
        group = get_group(group.id) or group  # set_group_app_checked persisted the verdicts
    # A saved session file proves nothing. Only a stamped checked_at (written on a positive probe,
    # or a just-completed login) counts as signed in; an inconclusive probe clears it, so that app
    # is held back too. last_error marks "expired now" (set_group_app_checked / a failed capture).
    return [
        a for a in group.apps
        if a.id in wanted and (not a.captured_at or not a.storage_state_path or a.last_error or not a.checked_at)
    ]


def describe_sign_in_gap(apps: list[Any]) -> str:
    """Plain-English reason `apps` block a recording: never connected, expired, or unconfirmed."""
    never = [a.name for a in apps if not a.captured_at or not a.storage_state_path]
    expired = [a.name for a in apps if a.captured_at and a.storage_state_path and a.last_error]
    unconfirmed = [a.name for a in apps if a.captured_at and a.storage_state_path and not a.last_error]
    parts = []
    if never:
        parts.append(f"sign in to {', '.join(never)}")
    if expired:
        parts.append(f"sign in again to {', '.join(expired)} (the saved sign-in has expired)")
    if unconfirmed:
        parts.append(f"sign in again to {', '.join(unconfirmed)} (the saved sign-in couldn't be confirmed)")
    return f"Before recording, {' and '.join(parts)}."


def free_recorder(backend: Any, busy: str) -> None:
    """Make room for a new recording or sign-in; call under ``backend._rec_lock``. A half-done sign-in saves into a
    pending file only and its view may be off screen with nothing to close it by (EZ-07), so it is closed. A real
    recording is the person's work: never closed, the caller is refused with ``busy``."""
    session_id = backend._active_recording
    if session_id is None:
        return
    stale = _recorder_registry.get(session_id)
    if getattr(stale, "finishing", False):
        raise _CommandError("sign_in_checking", "Conxa is still checking a sign-in. Try again in a moment.")
    if stale is not None:
        # Not open: closed, crashed, or the app reloaded before stop_recording ran, and nothing cleared the lock.
        if stale.browser_open:
            if not getattr(stale, "auth_mode", False):
                raise _CommandError("recording_in_progress", busy)
            from handlers.groups import _PENDING_SUFFIX

            backend._loop.run(stale.stop())
            pending = str(getattr(stale, "storage_state_autosave_path", "") or "")
            if pending.endswith(_PENDING_SUFFIX):
                Path(pending).unlink(missing_ok=True)
        _recorder_registry.pop(session_id)
        # Its browser view in Studio's panel is released too: a session that died without a clean stop
        # left the view behind, and the next recording silently reused it (showing the wrong site).
        try:
            from conxa_compile.recorder import host_view

            host_view.release(str(getattr(stale, "session_id", "") or session_id))
        except Exception:  # noqa: BLE001 -- a view that is already gone is the goal
            pass
    backend._active_recording = None


def _backup_previous_recording(workflow_id: str, session_id: str) -> str | None:
    """Copy a workflow's previous recording session to data/backups/recordings/
    before a re-record replaces it. Copy (not move): compiled skill packages and
    editor state may still reference blobs under the original session path, so
    the original stays in place — the backup is the safety net for "I recorded
    over the wrong thing". Returns the backup path, or None if there was nothing
    to back up (or the destination already exists)."""
    import shutil

    from conxa_core.config import settings as _settings

    src = Path(_settings.data_dir) / "sessions" / session_id
    if not src.is_dir():
        return None
    stamp = time.strftime("%Y%m%d-%H%M%S")
    dest = Path(_settings.data_dir) / "backups" / "recordings" / workflow_id / f"{stamp}-{session_id}"
    if dest.exists():
        return None
    shutil.copytree(src, dest)
    return str(dest)


class SessionMixin:
    def cmd_ping(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        return {"ok": True, "pid": os.getpid()}

    def cmd_deps_status(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Fast offline check — returns which deps are already present."""
        return _bootstrap_pkg.check_status()

    def cmd_deps_check(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Fetch the cloud manifest and return which deps are outdated.

        Pass {"force": true} to bypass the 24 h TTL cache.
        Returns {"outdated": [{"dep": str, "installed": str|None, "available": str}]}
        """
        force = bool(payload.get("force", False))
        outdated = _bootstrap_pkg.check_for_updates(self._cloud_api, force=force)
        return {"outdated": outdated}

    def cmd_deps_apply(self, _payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Apply all pending dependency updates.

        Downloads, verifies, and atomically installs each outdated dep.
        Streams progress events. Returns {"ok": true} on success.
        """
        return _bootstrap_pkg.ensure_all(self._cloud_api, on_event=_event_sink(rid))

    def cmd_bootstrap(self, _payload: dict[str, Any], rid: str) -> dict[str, Any]:
        return _bootstrap_pkg.ensure_all(self._cloud_api, on_event=_event_sink(rid))

    def cmd_login(self, _payload: dict[str, Any], rid: str) -> dict[str, Any]:
        try:
            identity = self._auth_service().login(on_event=_event_sink(rid))
            _account_switch.sync_account(identity)  # the Studio window restarts the engine on this account's folder
            return {"identity": identity}
        except RuntimeError as exc:
            text = str(exc)
            # Clerk's own "error: description" text is not a code; keep it as the message only.
            raise _CommandError(text if text in _LOGIN_CODES else "login_failed", text) from exc

    def cmd_cancel_login(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        self._auth_service().cancel_login()
        return {"ok": True}

    def cmd_logout(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        # Switching folders restarts the engine, which would cut a recording off mid-way.
        if _account_switch.enabled() and any(not getattr(s, "auth_mode", False) for s in _recorder_registry.all()):
            raise _CommandError("work_running", "A recording is still running.")
        self._stop_scheduler_for_sign_out()
        self._auth_service().logout()
        _account_switch.sync_account(None)
        return {"ok": True}

    @staticmethod
    def _stop_scheduler_for_sign_out() -> None:
        from conxa_compile import computer_runtime as cr

        home = cr.home()
        if not (home / "data" / "scheduler").is_dir():
            return
        try:
            cr.stop_scheduler(home / ".conxa", home / "data")
        except Exception:  # noqa: BLE001 - signing out must never fail because the scheduler would not stop
            pass

    def cmd_whoami(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        auth = self._auth_service()
        identity = auth.current_identity()
        # No identity can also mean "offline right now, token not refreshed": only a missing
        # saved session counts as signed out, so a bad network never hides the person's work.
        if identity or not auth._load():
            _account_switch.sync_account(identity)
        return {"identity": identity}

    def cmd_company_ai(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Whether the admin put building and running on the company's own AI. The key never reaches the window."""
        own = self._known_ai("building")
        mine = self._known_ai("running")
        return {"uses_company": own is not None, "model": own["model"] if own else "",
                "watches_video": own is None or own.get("video") == "conxa",
                "running": {"uses_company": mine is not None, "model": mine["model"] if mine else "",
                            "tested": self._ai_tested("running", mine)}}

    def _ai_tested(self, job: str, cfg: dict[str, Any] | None) -> dict[str, bool]:
        from conxa_compile import computer_runtime as cr
        from services import company_ai

        return company_ai.capabilities(cr.home() / "ai_capabilities.json", job, cfg) if cfg else {}

    def cmd_company_ai_test(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile import computer_runtime as cr
        from services import company_ai

        job = "running" if payload.get("job") == "running" else "building"
        own = self._known_ai(job)
        if own is None:
            raise _CommandError("not_company_ai", "Your company uses Conxa's AI, so there is nothing to test.")
        found = company_ai.probe(own)
        if not found["problem"]:
            company_ai.remember(cr.home() / "ai_capabilities.json", job, own, found)
        return found

    def _known_ai(self, job: str) -> dict[str, Any] | None:
        from services.llm_proxy_client import CloudUnreachable

        try:
            return self._computer_ai(job)
        except CloudUnreachable as exc:
            raise _CommandError("cloud_unreachable", str(exc)) from exc

    def cmd_cloud_ping(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Is Conxa Cloud reachable right now? Drives the offline banner and the sidebar connection dot.

        Any HTTP answer, even an error status, means the network path works; only a failure to get one
        (no route, DNS, timeout) counts as offline. Never raises — a ping that threw would itself look
        like the engine being down.
        """
        import urllib.error
        import urllib.request

        started = time.monotonic()
        try:
            req = urllib.request.Request(f"{self._cloud_api_base()}/healthz")
            req.add_header("X-Conxa-Client", os.environ.get("CONXA_PROXY_CLIENT", "build-studio"))
            with urllib.request.urlopen(req, timeout=6):
                pass
        except urllib.error.HTTPError:
            pass
        except Exception as exc:
            return {"online": False, "detail": type(exc).__name__}
        return {"online": True, "ms": int((time.monotonic() - started) * 1000)}

    def _reject_signed_out_start(self, workflow_id: str, group: Any, app: Any) -> None:
        """The recording browser landed on ``app``'s sign-in page: mark the app expired so the gate
        and the Check-all badge agree, and send the person to sign in (auth_required — the flow
        opens the sign-in card). A second landing right after a sign-in raises a plain error instead,
        so a site that never honours the session cannot loop forever."""
        from conxa_compile.conversation import runtime_state
        from conxa_core.storage.group_store import set_group_app_checked

        set_group_app_checked(group.id, app.id, "expired")
        stamp = runtime_state.get_flags(workflow_id).get("recording_login_retry") or 0
        if time.time() - stamp < _LOGIN_RETRY_WINDOW_S:
            runtime_state.set_flags(workflow_id, recording_login_retry=0)
            raise _CommandError(
                "sign_in_not_accepted",
                f"{app.name} keeps asking you to sign in, even right after signing in. Try again in a moment.",
            )
        runtime_state.set_flags(workflow_id, recording_login_retry=time.time())
        raise _CommandError(
            "auth_required",
            f"Before recording, sign in again to {app.name} (the saved sign-in was not accepted).",
        )

    def cmd_start_recording(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import re
        from pathlib import Path
        from conxa_core.config import settings as _settings

        with self._rec_lock:
            free_recorder(
                self,
                "You already have a recording in progress. Finish or close that "
                "browser window before starting a new one.",
            )

            workflow_id_raw = payload.get("workflow_id")
            workflow_id = _safe_id(workflow_id_raw, "workflow_id") if workflow_id_raw else ""
            group = None
            backup_path: str | None = None

            if workflow_id:
                # Workflow recording (auth is captured once at the group level —
                # see handlers/groups.py's cmd_start_group_app_auth — so this
                # path only ever records the workflow itself, seeded with the
                # group's merged session).
                from conxa_core.storage.group_store import get_group
                from conxa_core.storage.storage_state import merge_storage_states

                workflow = _get_workflow(workflow_id)
                if not workflow:
                    raise _CommandError("workflow_not_found", f"No workflow {workflow_id}")
                group = get_group(workflow.group_id) if workflow.group_id else None
                if group is None:
                    raise _CommandError("auth_required", "Authenticate every app in this workflow's group before recording.")

                # Only the group's Google sign-in must be ready before the browser opens (owner, 2026-12-22).
                # Any other app that is missing or expired is signed in to inside the recording.
                needs = recording_sign_in_needs(group, workflow)
                if needs:
                    raise _CommandError("auth_required", describe_sign_in_gap(needs))

                # Seed the recording from every app of the group that has a saved sign-in.
                from conxa_compile.saved_session import UNREADABLE, read_state, write_state

                states = []
                for app in group.apps:
                    if app.storage_state_path and Path(app.storage_state_path).is_file():
                        try:
                            states.append(read_state(app.storage_state_path))
                        except ValueError as exc:  # made on another computer, or damaged
                            from conxa_core.storage.group_store import set_group_app_error

                            set_group_app_error(group.id, app.id, UNREADABLE)
                            if app.id == "google":
                                raise _CommandError("auth_required", f"{app.name}: {UNREADABLE}") from exc
                            # Any other app is signed in to inside the recording; it now reads as expired.
                merged = merge_storage_states(states)
                # Practice demo: switch on the practice site's step-by-step guide for this recording only.
                from conxa_compile.practice import replay as _practice

                _demo_url = workflow.protected_url or workflow.target_url
                _demo = _practice.demo_for(_demo_url)
                if _demo:
                    merged = _practice.with_guide_cookie(_practice.without_guide_cookie(merged), _demo_url, _demo)

                workflow_dir = Path(_settings.data_dir) / "workflows" / workflow_id
                workflow_dir.mkdir(parents=True, exist_ok=True)
                merged_path = workflow_dir / "merged_group_state.json"
                write_state(merged_path, merged)
                storage_state_path = str(merged_path)
                # Autosave into the same merged file the recorder was seeded from, so
                # cmd_stop_recording/cmd_cancel_recording can read back what the site did to
                # the session (rotated cookies, a mid-recording re-login) and write each app's
                # slice back to its own saved session. Confirmed safe to enable: the recorder
                # no longer autosaves on a timer (see the pump-loop comment in
                # recorder/session.py) — it only saves once, at teardown, so this no longer
                # reintroduces the flicker that motivated temporarily disabling this line.
                storage_state_autosave = storage_state_path

                # Re-record support: if this workflow already has a recording,
                # back its session up to disk before the new one replaces it as
                # the workflow's active session (set_recording below).
                # A variant is a SECOND take beside the primary: nothing to back up, nothing replaced.
                if workflow.session_id and not payload.get("variant_of"):
                    try:
                        backup_path = _backup_previous_recording(workflow_id, workflow.session_id)
                    except OSError:
                        backup_path = None  # never block a re-record on backup failure

                start_url = str((workflow.protected_url or workflow.target_url or "about:blank")).strip()
                url_variables = payload.get("url_variables")
                if isinstance(url_variables, dict) and url_variables:
                    pattern = re.compile(r"\{\{\s*([a-zA-Z][a-zA-Z0-9_]*)\s*\}\}")
                    start_url = pattern.sub(
                        lambda m: str(url_variables.get(m.group(1)) or m.group(0)),
                        start_url,
                    )
            else:
                start_url = str(payload.get("start_url") or "about:blank")
                storage_state_path = str(payload.get("storage_state_path") or "")
                storage_state_autosave = str(payload.get("storage_state_autosave_path") or "")

            sess = _recorder_registry.create(
                start_url=start_url,
                storage_state_path=storage_state_path,
                storage_state_autosave_path=storage_state_autosave,
                capture_hover=bool(payload.get("capture_hover")),
                # False from a caller with nowhere to draw the panel's view (the older record dialog).
                in_panel=payload.get("in_panel") is not False,
                # Re-record from a step: record on the panel run that already holds the replayed page.
                adopt_run_id=_safe_id(payload.get("adopt_run_id"), "adopt_run_id") if payload.get("adopt_run_id") else "",
            )
            if payload.get("adopt_run_id") and not sess.embedded:
                _recorder_registry.pop(sess.session_id)
                raise _CommandError("panel_required", "Re-recording from a step needs Build Studio's browser panel.")
            # Fires from the recorder's Playwright driver thread whenever a "Choose File"
            # click would otherwise open the native OS picker — see
            # RecordingSession._on_file_chooser. No req_id: this isn't a reply to any
            # in-flight command, just a broadcast the renderer picks up via onEvent.
            sess.on_file_picker_request = lambda request_id, default_dir, multiple: _emit_event(
                None,
                action="file_picker_request",
                session_id=sess.session_id,
                request_id=request_id,
                default_dir=default_dir,
                multiple=multiple,
            )
            # Fires from the recorder's Playwright driver thread whenever a native
            # alert/confirm/prompt would otherwise open — see RecordingSession._on_dialog.
            # Same no-req_id broadcast shape as on_file_picker_request above.
            sess.on_js_dialog_request = lambda request_id, dialog_type, message, default_value: _emit_event(
                None,
                action="js_dialog_request",
                session_id=sess.session_id,
                request_id=request_id,
                dialog_type=dialog_type,
                message=message,
                default_value=default_value,
            )
            # Fires when a dialog left unanswered too long was auto-accepted by
            # _drain_js_dialog_sync's timeout fallback, so the Studio can close its modal.
            sess.on_js_dialog_cancelled = lambda request_id: _emit_event(
                None,
                action="js_dialog_cancelled",
                session_id=sess.session_id,
                request_id=request_id,
            )
            # Fires once a human-answered dialog has actually been accepted/dismissed and the
            # recording browser has been brought back to front — see RecordingSession's
            # on_js_dialog_resolved doc comment. cmd_resolve_js_dialog's own return only means
            # the answer was queued, not that this happened yet, so the Studio must wait for
            # this event (not that RPC response) before releasing its always-on-top pin.
            sess.on_js_dialog_resolved = lambda request_id: _emit_event(
                None,
                action="js_dialog_resolved",
                session_id=sess.session_id,
                request_id=request_id,
            )
            try:
                self._loop.run(sess.start())
            except RuntimeError as exc:
                _recorder_registry.pop(sess.session_id)
                raise _CommandError("recorder_launch_failed", str(exc)) from exc
            # The probe ran in another browser; only this one shows whether the saved session is
            # honoured. Landing on an app's sign-in page means it was not.
            signed_out = _app_on_login_page(group, str(getattr(sess, "current_url", "") or ""))
            if signed_out is not None and signed_out.id == "google":
                self._loop.run(sess.stop())
                _recorder_registry.pop(sess.session_id)
                self._reject_signed_out_start(workflow_id, group, signed_out)
            elif signed_out is not None:
                # Another app's saved sign-in was not accepted: the person signs in here, in the recording, and that
                # sign-in is kept for the app when they finish (recorded_sign_ins.add_and_learn picks up an expired app).
                from conxa_core.storage.group_store import set_group_app_checked

                set_group_app_checked(group.id, signed_out.id, "expired")
            # embedded = the recording is a view in Studio's browser panel (run id = session_id).
            result: dict[str, Any] = {"session_id": sess.session_id, "start_url": start_url, "embedded": bool(getattr(sess, "embedded", False))}
            nav_errors = [e for e in getattr(sess, "binding_errors", None) or [] if str(e).startswith("navigation_error")]
            if nav_errors:
                result["warnings"] = nav_errors
            if workflow_id:
                from conxa_compile.conversation import runtime_state

                runtime_state.set_flags(workflow_id, recording_login_retry=0)
            downloads_dir = getattr(sess, "_downloads_dir", None)
            if downloads_dir is not None:
                # Files downloaded during this recording land here (mirrors the runtime's
                # runs/{runId}/) — surfaced so the UI can point the user at it. It's also the
                # default folder the Studio's own file-pick dialog opens to on "Choose File"
                # (see on_file_picker_request above / _on_file_chooser in recorder/session.py).
                result["downloads_dir"] = str(downloads_dir)
            if backup_path:
                result["previous_recording_backup"] = backup_path
            variant_of = str(payload.get("variant_of") or "").strip()
            if workflow_id and variant_of:
                # A variant recording complements the workflow's own recording: it must never
                # replace it, reset its compile/test status, or (on stop/cancel) clear it.
                from conxa_core.storage.workflow_store import add_variant

                sess.variant_of = variant_of
                updated = add_variant(workflow_id, sess.session_id, variant_of)
                if updated is None:
                    self._loop.run(sess.stop())
                    _recorder_registry.pop(sess.session_id)
                    raise _CommandError("workflow_not_found", f"No workflow {workflow_id}")
                result["workflow_id"] = updated.id
                result["variant_of"] = variant_of
            elif workflow_id:
                from conxa_core.storage.workflow_store import set_recording

                updated = set_recording(workflow_id, sess.session_id)
                if updated is None:
                    self._loop.run(sess.stop())
                    _recorder_registry.pop(sess.session_id)
                    raise _CommandError("workflow_not_found", f"No workflow {workflow_id}")
                result["workflow_id"] = updated.id
            self._active_recording = sess.session_id
            return result

    def cmd_resolve_file_picker(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Delivers the Studio dialog's result back to a recording session in response to a
        "file_picker_request" event. `paths` is null/omitted on cancel. A session that's
        already gone (recording ended while the dialog was open) is a benign no-op."""
        session_id = _safe_id(payload.get("session_id"), "session_id")
        request_id = str(payload.get("request_id") or "").strip()
        paths_raw = payload.get("paths")
        paths = [str(p) for p in paths_raw] if isinstance(paths_raw, list) and paths_raw else None
        sess = _recorder_registry.get(session_id)
        if sess is not None and request_id:
            sess.resolve_file_pick(request_id, paths)
        return {"ok": True}

    def cmd_resolve_js_dialog(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Delivers the Studio dialog's answer back to a recording session in response to a
        "js_dialog_request" event. A session that's already gone (recording ended while the
        dialog was open) is a benign no-op."""
        session_id = _safe_id(payload.get("session_id"), "session_id")
        request_id = str(payload.get("request_id") or "").strip()
        accepted = bool(payload.get("accepted"))
        text = str(payload.get("text") or "")
        sess = _recorder_registry.get(session_id)
        if sess is not None and request_id:
            sess.resolve_js_dialog(request_id, accepted, text)
        return {"ok": True}

    def cmd_cancel_recording(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Discard an in-progress recording the user cancelled from the UI.

        Unlike cmd_stop_recording, this never saves anything — it force-stops the
        session (even if the browser is still open) and drops any workflow
        placeholder created at start_recording. This exists because closing the
        recorder's Chromium window doesn't clear the active-recording lock right
        away: session.py debounces the close for up to ~8s (plus a shutdown drain)
        before it flips browser_open to False on its own. Without this handler, a
        user who closes the browser and hits Cancel — instead of waiting for that
        auto-save/detection — leaves the lock held, so the very next
        start_recording attempt fails with "recording_in_progress" even though the
        browser is already gone.
        """
        session_id = _safe_id(payload.get("session_id"), "session_id")
        sess = _recorder_registry.get(session_id)
        is_variant = bool(getattr(sess, "variant_of", None))
        if sess is not None:
            self._loop.run(sess.stop(discard=True))
            _recorder_registry.pop(session_id)
        with self._rec_lock:
            if self._active_recording == session_id:
                self._active_recording = None

        workflow_id_raw = str(payload.get("workflow_id") or "").strip()
        if workflow_id_raw:
            from conxa_core.storage.workflow_store import clear_recording, remove_variant

            workflow_id = _safe_id(workflow_id_raw, "workflow_id")
            # A discarded recording never writes its browser's cookies back over the saved sessions.
            if is_variant:
                # Cancelling a variant must leave the workflow's own recording exactly as it was.
                remove_variant(workflow_id, session_id)
            else:
                clear_recording(workflow_id)
        return {"ok": True}

    def cmd_stop_recording(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        registry = _recorder_registry

        session_id = _safe_id(payload.get("session_id"), "session_id")
        sess = registry.get(session_id)
        if sess is None:
            raise _CommandError("session_not_found", f"No session {session_id}")
        workflow_id = str(payload.get("workflow_id") or "").strip()

        # sess.stop() joins the recorder's background thread, which owns Playwright's
        # sync API on its own thread — Playwright's sync driver only allows the thread
        # that started it to touch its objects. Touching sess._context / sess._page
        # from this (RPC) thread before that join completes throws "Cannot switch to
        # a different thread". Join first; the thread's own final storage_state save
        # (session.py's forced autosave right before its teardown) already wrote
        # the file on the correct thread, so nothing else needs to touch it here.
        is_variant = bool(getattr(sess, "variant_of", None))
        self._loop.run(sess.stop())
        # After the stop, not before: Stop asks every page to hand over steps still on their way, and those arrive
        # during stop(). A snapshot taken first would miss them in the count, the empty-recording check and the hosts.
        events = sess.snapshot_events()
        gaps = _capture_gap_count(sess)
        ignored = _ignored_click_count(sess)
        with self._rec_lock:
            if self._active_recording == session_id:
                self._active_recording = None
        if workflow_id and is_variant:
            # A variant never touches the workflow's own recording, hosts or duration.
            from conxa_core.storage.workflow_store import remove_variant

            workflow_id = _safe_id(workflow_id, "workflow_id")
            if (empty := _empty_reason(events, len(getattr(sess, "_login_drops", None) or []))):
                remove_variant(workflow_id, session_id)
                raise _CommandError("empty_recording", empty)
            _refresh_group_app_sessions(workflow_id)
            return {
                "session_id": session_id,
                "event_count": len(events),
                "action_count": _action_count(events),
                "workflow_id": workflow_id,
                "status": "variant_recorded",
                "capture_gaps": gaps,
                "ignored_clicks": ignored,
                "variant_of": getattr(sess, "variant_of", ""),
                "workflow_kind": "workflow",
            }
        if workflow_id:
            from conxa_core.storage.workflow_store import clear_recording, get_workflow, save_workflow

            workflow_id = _safe_id(workflow_id, "workflow_id")
            if (empty := _empty_reason(events, len(getattr(sess, "_login_drops", None) or []))):
                clear_recording(workflow_id)
                raise _CommandError("empty_recording", empty)
            _refresh_group_app_sessions(workflow_id)
            # Persist every host this recording navigated to (same extraction the
            # compiler later stores in SkillMeta.visited_hosts) so the group page can
            # show all touched platform apps before the first compile.
            from conxa_compile.recorder.session import extract_visited_hosts

            wf = get_workflow(workflow_id)
            signed_in_new: list[dict[str, str]] = []
            if wf is not None:
                wf.visited_hosts = extract_visited_hosts(events)
                wf.recording_duration_seconds = _recording_duration_seconds(events)
                save_workflow(wf)
                # Before any AI call: a sign-in to an app the group does not list is for the person to add first.
                from conxa_compile.new_sign_ins import new_sign_ins
                from conxa_core.storage.group_store import get_group

                group = get_group(wf.group_id) if getattr(wf, "group_id", "") else None
                if group is not None:
                    signed_in_new = new_sign_ins(getattr(sess, "_login_sites", None) or [], group.apps)
            return {
                "needs_sign_in": signed_in_new,
                "group_id": getattr(wf, "group_id", "") if wf is not None else "",
                "session_id": session_id,
                "event_count": len(events),
                "action_count": _action_count(events),
                "workflow_id": workflow_id,
                "status": "recorded",
                "capture_gaps": gaps,
                "ignored_clicks": ignored,
                "workflow_kind": "workflow",
            }
        return {"session_id": session_id, "event_count": len(events), "action_count": _action_count(events), "capture_gaps": gaps, "ignored_clicks": ignored}

