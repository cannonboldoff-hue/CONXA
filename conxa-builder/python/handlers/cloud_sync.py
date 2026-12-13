"""Workspace sync and "what am I allowed to do" — the Studio side of the cloud's access rules."""

from __future__ import annotations

import json
import logging
import threading
import time
from typing import Any

from handlers.protocol import _CommandError, _event_sink

logger = logging.getLogger(__name__)

# One sync at a time: two would write the same files.
_SYNC_LOCK = threading.Lock()


# Raw bytes the whole report may carry (the cloud refuses more than 25 MB).
_BUNDLE_BUDGET = 24 * 1024 * 1024
# Anything whose name has one of these never goes into a bug report: saved sign-ins and secrets.
_NEVER_SEND = ("auth", "storage_state", "storagestate", "credential", "cookie", "secret", "password", ".env", "download")


def _workflow_bundle(workflow: Any, budget: int) -> tuple[dict[str, str], str]:
    """One zip of a workflow: its record, built steps, recording folder and chats. Small files first; what does
    not fit (usually the screen video) is named in the note. Saved sign-ins and secrets are never included."""
    import base64
    import io
    import zipfile
    from pathlib import Path

    from conxa_core.config import settings
    from conxa_core.storage.json_store import read_skill

    folders = [("workflow", settings.data_dir / "workflows" / workflow.id)]
    if workflow.session_id:
        folders.append(("recording", settings.data_dir / "sessions" / workflow.session_id))
    found: list[tuple[int, str, Path]] = []
    for label, root in folders:
        for path in root.rglob("*") if root.is_dir() else []:
            rel = path.relative_to(root)
            if path.is_file() and not any(bad in part.lower() for part in rel.parts for bad in _NEVER_SEND):
                found.append((path.stat().st_size, f"{label}/{rel.as_posix()}", path))
    found.sort(key=lambda f: f[0])

    buf = io.BytesIO()
    left_out: list[str] = []
    used = 0
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("workflow.json", workflow.model_dump_json(indent=2))
        skill = read_skill(workflow.skill_id) if workflow.skill_id else None
        if skill is not None:
            zf.writestr("skill.json", json.dumps(skill, indent=2, default=str))
        for size, name, path in found:
            if used + size > max(budget, 0) - 64 * 1024:
                left_out.append(name)
                continue
            zf.write(path, name)
            used += size
    note = f"{len(found) - len(left_out)} files from its folders included."
    if left_out:
        note += f" Left out because the report was too big: {', '.join(left_out[:8])}" + (" and more." if len(left_out) > 8 else ".")
    return ({"filename": f"workflow-{workflow.id}.zip", "content_type": "application/zip",
             "content_base64": base64.b64encode(buf.getvalue()).decode()}, note)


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

    def cmd_my_usage(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Builds and AI credits this one person has used this period (never the company's total)."""
        return self._cloud_json("/api/v1/usage/me")

    def cmd_my_submissions(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Review status of what was sent: waiting, rejected (with the reason) or live."""
        return self._cloud_json("/api/v1/me/submissions")

    def cmd_polish_bug_report(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The person's rough note, rewritten clearly by the AI. Nothing is sent to the Conxa team."""
        from conxa_compile.llm.client import call_llm
        from conxa_core.storage.workflow_store import get_workflow

        description = str(payload.get("description") or "").strip()
        if not description:
            raise _CommandError("invalid_payload", "Describe the problem first.")
        wf_id = str(payload.get("workflow_id") or "").strip()
        workflow = get_workflow(wf_id) if wf_id else None
        self._install_proxy_router(usage_class="ai_credits", workflow=workflow)
        try:
            data = call_llm("bug_report_polish", {"user_text": description[:8000], "workflow": workflow.name if workflow else ""}, 30_000)
        except Exception as exc:  # noqa: BLE001 -- every AI failure is told in plain words
            code, message = self._llm_error(exc)
            raise _CommandError(code, message) from exc
        better = str((data or {}).get("description") or "").strip() if isinstance(data, dict) else ""
        if not better:
            raise _CommandError("llm_no_output", "The AI gave no answer. Your text is unchanged.")
        return {"description": better[:9000]}

    def cmd_report_bug(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Send a problem report (text, contact email, files, optionally one whole workflow) to the Conxa team."""
        description = str(payload.get("description") or "").strip()
        if not description:
            raise _CommandError("invalid_payload", "Describe the problem first.")
        attachments = list(payload.get("attachments") or [])
        wf_id = str(payload.get("workflow_id") or "").strip()
        if wf_id:
            from conxa_core.storage.workflow_store import get_workflow

            workflow = get_workflow(wf_id)
            if workflow is None:
                raise _CommandError("not_found", "That workflow could not be found.")
            used = sum(len(str(a.get("content_base64") or "")) * 3 // 4 for a in attachments)
            bundle, note = _workflow_bundle(workflow, _BUNDLE_BUDGET - used)
            attachments.append(bundle)
            description = "\n\n".join([description[:9000], "--- Workflow attached ---", f"{workflow.name} ({workflow.id})\n{note}"])
        return self._cloud_json("/api/v1/bug-reports", method="POST", body={
            "description": description[:10_000],
            "contact_email": str(payload.get("contact_email") or ""),
            "attachments": attachments,
        })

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
        from conxa_compile.conversation import runtime_state

        # A build rewrites these files for minutes: "Saving…" the whole time says nothing, so no status until it ends.
        flags = runtime_state.get_flags(bundle.split(":", 1)[1])
        busy = not saved and any(flags.get(k) for k in ("compiling", "understanding", "watching"))
        out: dict[str, Any] = {"saved": saved, "tracked": mine is not None and not busy, "versions": []}
        try:
            reply = self._cloud_json(f"/api/v1/studio-sync/bundles/{quote(bundle, safe='')}/revisions")
        except _CommandError as exc:
            if exc.code in ("cloud_unreachable", "cloud_auth_required", "sync_disabled", "sync_local_only", "bundle_not_found"):
                off = exc.code in ("sync_disabled", "sync_local_only")   # nothing will ever be saved: show nothing
                return {**out, "tracked": out["tracked"] and not off,
                        "offline": exc.code in ("cloud_unreachable", "cloud_auth_required")}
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
            try:
                done = {"state": "done", **self._studio_sync().run(progress), "last_at": int(time.time() * 1000)}
            except _CommandError as exc:
                # Draft sync off (the default), kept local by the admin, or not an author: the company's groups
                # below still have to arrive, or a new person can build in none of them.
                if exc.code not in ("sync_disabled", "sync_local_only", "builder_seat_required"):
                    raise
                done = {"state": "done", "downloaded": 0, "last_at": int(time.time() * 1000)}
            # One line per sync in the local log: counts and time only, never a name or a value.
            took = time.time() - started
            # A slow one is a warning so it shows in "Copy diagnostics": info lines are not kept (UX-13).
            logger.log(logging.WARNING if took > 60 else logging.INFO,
                       "sync done uploaded=%s downloaded=%s failed=%s conflicts=%s requests=%s ms=%d", done.get("uploaded"),
                       done.get("downloaded"), len(done.get("failed") or []), len(done.get("conflicts") or []),
                       done.get("requests"), int(took * 1000))
            try:  # the company's app lists: take what is missing here, send what is new here
                from conxa_compile import shared_google

                done["downloaded"] = (done.get("downloaded") or 0) + shared_google.pull_groups(self._cloud_json)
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
            self._pull_released()
            if done.get("failed"):
                self._notify("sync_failed", "Some of your work couldn’t be synced. Conxa will try again.", "/chat", "sync_failed")
                self._audit("sync_failed", reason="items_failed", count=len(done["failed"]))
            return done
        except _CommandError as exc:
            if exc.code in ("cloud_unreachable", "cloud_auth_required"):
                self._notify("sync_failed", "Conxa is offline. Your work is saved on this computer and will sync later.",
                             "/chat", "sync_failed")
                return {"state": "offline"}  # local work stays; the next sync sends it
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

    def _pull_released(self) -> None:
        """Which of this person's approved workflows the admin has released, so the sidebar stops saying "waiting"."""
        from conxa_compile import release_state
        from conxa_core.storage.workflow_store import list_workflows

        try:
            reply = self.cmd_my_submissions({}, "")
        except Exception:  # noqa: BLE001 -- a release lookup must never fail a sync; the last known state stays
            return
        workflows = list_workflows()
        local = [(wf.id, getattr(wf, "slug", "") or "") for wf in workflows]
        before = release_state._read() if release_state._path().exists() else None   # the first look only remembers
        now = release_state.from_submissions(reply, local)
        release_state.replace(now)
        if before is not None and getattr(self, "_notify", None):
            for wf in workflows:
                if wf.id in now and wf.id not in before:   # the admin released what this person approved (UX-03)
                    self._notify("workflow_released", f"{getattr(wf, 'name', '') or 'Your workflow'} is released to its group.",
                                 "/my-workflows", f"released_by_admin:{wf.id}")
        for wf_id in release_state.replace_rejected(release_state.rejected_from_submissions(reply, local)):
            if getattr(self, "_notify", None):   # the author is told, not left "waiting for release" (T-BUG-33)
                name = next((getattr(w, "name", "") for w in workflows if w.id == wf_id), "") or "Your workflow"
                self._notify("workflow_rejected", f"Your admin sent {name} back.", f"/workflows/{wf_id}", f"rejected:{wf_id}")
        release_state.replace_archived(release_state.archived_from_submissions(reply, local))
        sent = release_state.sent_from_submissions(reply, local)
        if sent is not None:
            release_state.replace_sent(sent)

    def cmd_sync_resolve(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        bundle_id = str(payload.get("bundle_id") or "")
        keep = str(payload.get("keep") or "")
        try:
            return self._studio_sync().resolve(bundle_id, keep)
        except ValueError as exc:
            raise _CommandError("invalid_input", str(exc)) from exc
