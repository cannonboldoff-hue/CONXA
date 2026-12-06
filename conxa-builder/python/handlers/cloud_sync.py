"""Workspace sync and "what am I allowed to do" — the Studio side of the cloud's access rules."""

from __future__ import annotations

import logging
import threading
import time
from typing import Any

from handlers.protocol import _CommandError, _event_sink

logger = logging.getLogger(__name__)

# One sync at a time: two would write the same files.
_SYNC_LOCK = threading.Lock()


class CloudSyncMixin:
    def _audit(self, event: str, /, **fields: Any) -> None:
        """Tell the audit trail something was built or run: queued on this computer, sent as soon as the cloud answers."""
        from services import event_outbox

        event_outbox.emit(self._cloud_json, event, **fields)

    def _audit_wf(self, event: str, workflow: Any, /, **fields: Any) -> None:
        """``_audit`` for one workflow. A practice demo never reaches the cloud, so it says nothing."""
        from conxa_compile.practice import replay

        if workflow is None or replay.is_demo(workflow):
            return
        self._audit(event, workflow_id=workflow.id, skill=getattr(workflow, "slug", "") or "",
                    group_id=getattr(workflow, "group_id", "") or "", **fields)

    def cmd_access_me(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Roles and group permissions of the signed-in person, as the cloud holds them."""
        return {"me": self._cloud_json("/api/v1/me")}

    def cmd_my_submissions(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Review status of what was sent: waiting, rejected (with the reason) or live."""
        return self._cloud_json("/api/v1/me/submissions")

    def cmd_compile_usage(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """What each compile of one workflow used (video, screenshot and text tokens)."""
        from urllib.parse import quote

        workflow_id = str(payload.get("workflow_id") or "").strip()
        return self._cloud_json(f"/api/v1/usage/compiles?workflow_id={quote(workflow_id)}")

    def _studio_sync(self):
        from services.studio_sync import StudioSync

        identity = self._auth_service().current_identity() or {}
        return StudioSync(self._cloud_json, str(identity.get("user_id") or ""))

    def cmd_workflow_versions(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Is this workflow's latest work saved to the company copy, and when were its earlier revisions saved?"""
        from urllib.parse import quote

        from handlers.protocol import _safe_id
        from services.studio_sync import _sha, local_bundles

        bundle = f"workflow:{_safe_id(payload.get('workflow_id'), 'workflow_id')}"
        sync = self._studio_sync()
        known = sync._state().get(bundle)
        mine = local_bundles(sync.user_id).get(bundle)
        saved = bool(known and mine and {p: _sha(r) for p, r in mine["files"].items()} == known.get("local"))
        out: dict[str, Any] = {"saved": saved, "tracked": mine is not None, "versions": []}
        try:
            reply = self._cloud_json(f"/api/v1/studio-sync/bundles/{quote(bundle, safe='')}/revisions")
        except _CommandError as exc:
            if exc.code in ("cloud_unreachable", "cloud_auth_required", "sync_disabled", "sync_local_only", "bundle_not_found"):
                return {**out, "offline": exc.code in ("cloud_unreachable", "cloud_auth_required")}
            raise
        out["versions"] = [{"rev": reply.get("rev"), "at": reply.get("updated_at")}, *reply.get("history", [])]
        return out

    def cmd_sync_status(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        status = self._cloud_json("/api/v1/studio-sync/status")
        return {**status, "conflicts": self._studio_sync().conflicts()}

    def cmd_sync_now(self, _payload: dict[str, Any], rid: str) -> dict[str, Any]:
        sink = _event_sink(rid)

        def progress(done: int, total: int, label: str) -> None:
            sink({"phase": "sync_progress", "done": done, "total": total, "label": label})

        if not _SYNC_LOCK.acquire(blocking=False):
            return {"state": "busy"}
        try:
            # Anything that writes the same files must not be running underneath the sync.
            started = time.time()
            done = {"state": "done", **self._studio_sync().run(progress), "last_at": int(time.time() * 1000)}
            # One line per sync in the local log: counts and time only, never a name or a value.
            logger.info("sync done uploaded=%s downloaded=%s failed=%s conflicts=%s ms=%d", done.get("uploaded"),
                        done.get("downloaded"), len(done.get("failed") or []), len(done.get("conflicts") or []),
                        int((time.time() - started) * 1000))
            try:  # the company's app lists: take what is missing here, send what is new here
                from conxa_compile import shared_google

                shared_google.pull_groups(self._cloud_json)
                shared_google.pull_group_apps(self._cloud_json)
                shared_google.push_group_apps(self._cloud_json)
            except _CommandError:
                pass
            try:  # the cloud checks an approval against its test result: events first
                from services import event_outbox

                event_outbox.flush(self._cloud_json)
            except _CommandError:
                pass
            self._resubmit_approved(rid)
            if done.get("failed"):
                self._notify("sync_failed", "Some of your work couldn’t be synced. Conxa will try again.", "/chat", "sync_failed")
                self._audit("sync_failed", reason="items_failed", count=len(done["failed"]))
            return done
        except _CommandError as exc:
            if exc.code in ("cloud_unreachable", "cloud_auth_required"):
                self._notify("sync_failed", "Conxa is offline. Your work is saved on this computer and will sync later.",
                             "/chat", "sync_failed")
                return {"state": "offline"}  # local work stays; the next sync sends it
            if exc.code in ("sync_disabled", "sync_local_only"):
                return {"state": "off", "reason": exc.code}
            raise
        finally:
            _SYNC_LOCK.release()

    def _resubmit_approved(self, rid: str) -> None:
        """Approved workflows whose send to the admin failed earlier are sent again now that the cloud answered."""
        from conxa_compile import submit_pending
        from conxa_core.storage.workflow_store import list_workflows

        for wf in list_workflows():
            if wf.signed_off and submit_pending.is_pending(wf.id):
                self._submit_approved(wf, rid)

    def cmd_sync_resolve(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        bundle_id = str(payload.get("bundle_id") or "")
        keep = str(payload.get("keep") or "")
        try:
            return self._studio_sync().resolve(bundle_id, keep)
        except ValueError as exc:
            raise _CommandError("invalid_input", str(exc)) from exc
