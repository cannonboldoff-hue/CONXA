"""Approve: the author's sign-off, the copy kept on this computer and the send to the admin."""

from __future__ import annotations

import re
import sys
import time
from pathlib import Path
from typing import Any

from handlers.protocol import _CommandError, _event_sink, audit_wf
from handlers.test_flow import _thread


# When this backend loaded its code (the handlers are imported as it starts).
_STARTED_AT = time.time()


def stale_studio_code(repo: Path | None = None) -> bool:
    """Developer checkout only: a Python file Studio runs was changed after Studio started, so Studio still compiles and
    tests with the old one until restarted (BUILD-116 (6)). An installed Studio never changes under itself."""
    if getattr(sys, "frozen", False):
        return False
    repo = repo or Path(__file__).resolve().parents[3]
    python = repo / "conxa-builder" / "python"
    try:
        files = [python / "backend.py"]
        for folder in (python / "conxa_compile", python / "handlers", python / "services", repo / "packages" / "conxa-core" / "conxa_core"):
            files.extend(folder.rglob("*.py"))
        return any(f.is_file() and f.stat().st_mtime > _STARTED_AT for f in files)
    except OSError:  # a file saved while being listed: advisory only
        return False


class ApproveFlowMixin:
    """Approve: the author's sign-off, the copy kept on this computer and the send to the admin."""

    def cmd_flow_approve(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Approve: sign it off, then send it to the admin (a submitted version). A separate human action after a
        pass. The admin still decides what goes live; a failed send never undoes the approval."""
        from conxa_compile.conversation import harness
        from conxa_core.storage.workflow_store import get_workflow

        workflow = self._flow_workflow(payload)
        sink = _event_sink(rid)
        card_id = str(payload.get("card_id") or "")
        card = self._flow_card(workflow.id, card_id)
        if card.get("state") != "passed":
            raise _CommandError("not_passed", "Only a passing test can be approved.")
        from conxa_compile.practice import replay

        if replay.is_demo(workflow):
            # A practice demo is never signed off, released or counted. Approving only installs it on this computer, so
            # Chat can run it like any workflow.
            try:
                self._tf_keep_practice_copy(workflow)
            except Exception as exc:  # noqa: BLE001
                import traceback

                traceback.print_exc()
                raise _CommandError("approve_failed", "Couldn’t get this practice workflow ready to run. Test it again, then approve.") from exc
            harness.update_card(_thread(workflow.id), card_id, sink=sink, approved=True, approved_version=None,
                                actions=["test_again"], build_error=None, practice=True)
            from conxa_compile.conversation import thread_store as ts

            harness.emit_item(sink, _thread(workflow.id), ts.append(
                _thread(workflow.id), "assistant_message",
                text="Approved. You can run it from Chat now. This is practice, so nothing was sent to your admin."))
            return {"ok": True, "approved": True, "built": False, "practice": True}
        stored = (workflow.last_test_outcome or {}).get("outcome")
        unconfirmed = card.get("outcome") in ("submitted", "done_please_check") and stored == card.get("outcome")
        if unconfirmed and payload.get("checked") is not True:
            raise _CommandError("check_required", "Look at the result in the app first, then press “It worked — approve and send to admin”.")
        if unconfirmed and workflow.last_test_status == "never":
            # The run ended without proving every step (the app took the work, or a step's result could not be confirmed).
            # The person looked and says it is right: their word is the proof, and only this button gives it (never a
            # chat message).
            from conxa_core.storage.workflow_store import set_workflow_test_result

            set_workflow_test_result(workflow.id, status="passed", inputs=workflow.last_test_inputs or {}, run_id=workflow.last_test_run_id)
            workflow = get_workflow(workflow.id) or workflow
            from services import studio_sync

            audit_wf(self, "test_finished", workflow, outcome="passed", skill_sha=studio_sync.skill_sha(workflow))
        if workflow.last_test_status != "passed":
            raise _CommandError("test_required", "The workflow changed since that test. Test it again, then approve.")
        from conxa_compile.conversation import thread_store as ts

        waiting = [c for c in ts.fold(ts.read_raw(_thread(workflow.id)))
                   if c.get("card_type") == "pending_change" and c.get("state") == "open"]
        if waiting:   # Approve used to do nothing while an old proposed change sat above it (T-BUG-36)
            if payload.get("dismiss_changes") is not True:
                raise _CommandError("change_waiting", "Not approved yet. A proposed change is waiting above: apply it, or dismiss it and approve.")
            for c in waiting:
                self._card_pending_change(_thread(workflow.id), c, "dismiss", {}, rid, sink)
        self._require_allowed(workflow.id, "approve")   # an unanswered question blocks approval
        try:   # the admin could never receive it otherwise: say so now, not after "Approved" (BUG-15)
            self._require_proof_for_irreversible(workflow.skill_id, workflow.slug)
        except _CommandError as exc:
            if exc.code != "irreversible_step_requires_proof":
                raise
            self._tf_ask_for_proof(workflow, sink)
            raise _CommandError(exc.code, "Not approved yet. A step that can’t be undone has no way to tell it worked. "
                                "Answer “How can we tell it worked?” below with words you see on the screen when it works, then test again.") from exc
        result = self.cmd_sign_off_workflow({"skill_id": workflow.skill_id}, rid)
        if not result.get("signed_off"):
            raise _CommandError("approve_failed", "Couldn’t approve this workflow.")
        version = None
        try:
            from conxa_core.storage.json_store import read_skill

            version = int(((read_skill(workflow.skill_id) or {}).get("meta") or {}).get("version") or 0) or None
        except Exception:  # noqa: BLE001
            pass
        # From here to the answer from the admin's side the status says "sending", never "not with your admin yet" (UX-27).
        from conxa_compile.packaging import submit_pending as _sending

        _sending.mark(workflow.id, True)
        harness.update_card(_thread(workflow.id), card_id, sink=sink, approved=True, approved_version=version,
                            actions=["test_again"], build_error=result.get("build_error"))
        from conxa_compile.conversation import thread_store as ts

        try:  # the cloud checks the approval against the test result, so it goes first
            from services import event_outbox

            event_outbox.flush(self._cloud_json)
        except Exception:  # noqa: BLE001 — offline: the approval is kept and sent after the next sync
            pass
        mine = not result.get("build_error") and self._tf_keep_own_copy(workflow)
        sent = self._submit_approved(workflow, rid)
        audit_wf(self, "approved", workflow, version=str(sent.get("version") or ""), result="sent" if sent["submitted"] else "pending")
        text = ("Approved and sent to your admin. It goes live for others when they release it." if sent["submitted"]
                else "Approved here, but not sent to your admin yet. Test it once more, then approve again." if sent.get("needs_test")
                else f"Approved here, but not sent to your admin yet: {sent['submit_error']}." if sent.get("needs_proof")
                else f"Approved. It couldn’t be sent to your admin just now ({sent.get('submit_error') or 'unknown reason'}), so it will be sent the next time Conxa syncs.")
        if mine:
            text += " You can run it from your own chat now."
        if unconfirmed:   # the earlier "I couldn't confirm" message is still above: say it is settled (UX-15)
            text = "You checked it and it worked. " + text
        harness.emit_item(sink, _thread(workflow.id), ts.append(_thread(workflow.id), "assistant_message", text=text))
        return {"ok": True, "approved": True, "built": bool(result.get("built")), **sent}

    def _tf_keep_practice_copy(self, workflow: Any) -> None:
        from conxa_compile.practice import installed, replay
        from conxa_core.config import settings
        from conxa_core.workspace import LOCAL_WORKSPACE_ID, workspace_dir_slug

        installed.save(settings.data_dir / "skill-packs" / workspace_dir_slug(LOCAL_WORKSPACE_ID), {workflow.slug: {
            "demo": replay.demo_for(workflow.protected_url or workflow.target_url),
            "values": {k: str(v) for k, v in (workflow.last_test_inputs or {}).items()},   # what the passing test used
        }})

    def _tf_keep_own_copy(self, workflow: Any) -> bool:
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile import own_copies
        from conxa_core.config import settings
        from conxa_core.workspace import LOCAL_WORKSPACE_ID, workspace_dir_slug

        try:
            if not own_copies.workspace():  # this computer has not signed in to run anything yet
                cr.sign_in(self._cloud_json, cr.home() / ".conxa", cr.home() / "data")
            built = settings.data_dir / "skill-packs" / workspace_dir_slug(LOCAL_WORKSPACE_ID)
            # No sign-ins go with it: a run has its own, and asks for one the first time (builder and chat stay apart).
            return bool(own_copies.save(workflow, built))
        except Exception:  # noqa: BLE001 — the approval stands; only the early run from chat is missing
            import traceback

            traceback.print_exc()
            return False

    def _submit_approved(self, workflow: Any, rid: str) -> dict[str, Any]:
        """Send an approved workflow to the admin as the next version. Every check in publish still runs. A failure
        is remembered on disk (``submit_pending``) and tried again after the next sync; it never undoes the approval."""
        from conxa_compile.packaging import submit_pending

        def bump(v: str) -> str:
            m = re.match(r"^(\d+)\.(\d+)\.(\d+)", v or "")
            return f"{m[1]}.{m[2]}.{int(m[3]) + 1}" if m else "1.0.0"

        try:
            listed = self.cmd_list_skill_pack_versions({"skill_slug": workflow.slug}, rid).get("versions") or []
            latest = max((str(v.get("version") or "") for v in listed),
                         key=lambda v: tuple(int(x) for x in (re.findall(r"\d+", v) + ["0", "0", "0"])[:3]), default="")
            version = bump(latest)
            for attempt in (0, 1):
                try:
                    self.cmd_publish_skill_pack(
                        {"skill_slug": workflow.slug, "version": version, "release_notes": "Approved in Conxa"}, rid)
                    break
                except _CommandError as exc:
                    if exc.code == "skill_pack_artifact_unchanged":
                        break  # this exact package is already with the admin
                    if exc.code == "skill_pack_version_exists" and attempt == 0:
                        version = bump(version)
                        continue
                    raise
        except _CommandError as exc:
            if exc.code == "test_required":
                # Retrying cannot help: the cloud needs a fresh passing test of this exact version first.
                submit_pending.mark(workflow.id, False)
                return {"submitted": False, "submit_error": exc.message, "needs_test": True}
            if exc.code == "irreversible_step_requires_proof":
                # Also deterministic: retrying on every sync can never work. The person is told what to answer (BUG-15).
                submit_pending.mark(workflow.id, False)
                return {"submitted": False, "needs_proof": True,
                        "submit_error": "a step that can’t be undone has no way to tell it worked. "
                                        "Answer “How can we tell it worked?” and approve again"}
            submit_pending.mark(workflow.id, True)
            return {"submitted": False, "submit_error": exc.message}
        submit_pending.mark(workflow.id, False)
        from conxa_compile.packaging import release_state

        release_state.discard(workflow.id)  # a new version is with the admin; it is "waiting" again until released
        release_state.note_sent(workflow.id)
        return {"submitted": True, "version": version}

    def cmd_get_studio_settings(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.conxa_runtime import _bootstrap_app_dir
        from conxa_compile.sign_in.saved_session import unsealed_sessions
        from conxa_core.config import settings

        # The engine that runs the steps, shown in About so support can be told (T-UX-11).
        app_dir = _bootstrap_app_dir()
        engine = re.search(r"\d+\.\d+\.\d+", app_dir.name) if app_dir else None
        return {"stale_code": stale_studio_code(),
                "engine_version": engine.group(0) if engine else "",
                "unlocked_sign_ins": len(unsealed_sessions(settings.data_dir))}
