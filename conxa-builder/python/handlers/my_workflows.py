"""My workflows: what the admin released to this person, downloaded to this computer and run here."""

from __future__ import annotations

import threading
import time
from typing import Any

from handlers.protocol import _CommandError

# The runtime has one browser; a second download or run at the same time would trip over the first.
_LOCK = threading.Lock()


class MyWorkflowsMixin:
    def cmd_my_workflows(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The installed list. ``refresh`` signs this computer in and downloads first."""
        from conxa_compile import computer_runtime as cr

        problem = ""
        try:
            conxa_dir = cr.home() / ".conxa"
            if payload.get("refresh") and _LOCK.acquire(blocking=False):
                try:
                    conxa_dir, data_dir = cr.prepare()
                    try:
                        cr.sign_in(self._cloud_json, conxa_dir, data_dir)
                    except _CommandError as exc:
                        # Still ask for the download: a person whose access was taken away is refused
                        # here, and the download is what empties this computer.
                        problem = exc.message
                    cr.download(conxa_dir, data_dir)
                finally:
                    _LOCK.release()
        except cr.ComputerRuntimeError as exc:
            problem = str(exc)
        return {"workflows": cr.installed_workflows(conxa_dir), "problem": problem}

    def cmd_my_workflow_run(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile import computer_runtime as cr
        from conxa_compile.runtime_tool import RuntimeToolError

        workspace_id = str(payload.get("workspace_id") or "")
        skill = str(payload.get("skill") or "")
        inputs = payload.get("inputs") if isinstance(payload.get("inputs"), dict) else {}
        raw = payload.get("answer")
        answer = None
        if raw is not None:
            if not (isinstance(raw, dict) and isinstance(raw.get("step_index"), int) and isinstance(raw.get("choice"), str)):
                raise _CommandError("bad_answer", "Pick one of the choices shown.")
            answer = (raw["step_index"], raw["choice"])
        if not _LOCK.acquire(blocking=False):
            raise _CommandError("busy", "Another workflow is running. Wait for it to finish.")
        try:
            conxa_dir, data_dir = cr.prepare()
            found = next((w for w in cr.installed_workflows(conxa_dir)
                          if w["skill"] == skill and w["workspace_id"] == workspace_id), None)
            if found is None:
                raise _CommandError("not_available", "This workflow is no longer shared with you. Press Refresh.")
            started = time.time()
            result = {"ok": False, "message": "This run could not be followed to its end."}
            try:
                result = cr.run_workflow(cr.call_tool(conxa_dir, data_dir), workspace_id, skill, inputs, answer=answer)
            finally:
                # What was typed into the form is never kept. A run still waiting for an answer has not ended.
                # shortcut: a question nobody ever answers leaves no history line; record it when the engine can say so.
                if "ask" not in result:
                    cr.record_run(cr.home(), {
                        "at": started, "workspace_id": workspace_id, "skill": skill, "name": found["name"],
                        "ok": result["ok"], "message": result["message"][:2000],
                        "duration_ms": int((time.time() - started) * 1000),
                    })
            return result
        except (cr.ComputerRuntimeError, RuntimeToolError) as exc:
            raise _CommandError("run_failed", str(exc)) from exc
        finally:
            _LOCK.release()

    def cmd_my_workflow_history(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile import computer_runtime as cr

        return {"runs": cr.run_history(cr.home())}
