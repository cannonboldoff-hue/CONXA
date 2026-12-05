"""My workflows: what the admin released to this person, downloaded to this computer and run here."""

from __future__ import annotations

import threading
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
        if not _LOCK.acquire(blocking=False):
            raise _CommandError("busy", "Another workflow is running. Wait for it to finish.")
        try:
            conxa_dir, data_dir = cr.prepare()
            if not any(w["skill"] == skill and w["workspace_id"] == workspace_id for w in cr.installed_workflows(conxa_dir)):
                raise _CommandError("not_available", "This workflow is no longer shared with you. Press Refresh.")
            return cr.run_workflow(cr.call_tool(conxa_dir, data_dir), workspace_id, skill, inputs)
        except (cr.ComputerRuntimeError, RuntimeToolError) as exc:
            raise _CommandError("run_failed", str(exc)) from exc
        finally:
            _LOCK.release()
