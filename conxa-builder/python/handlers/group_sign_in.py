"""Signing in to a group's apps on this computer, before the first run (docs/Simple-Workflow-Creation.md §6)."""

from __future__ import annotations

import json
from typing import Any

from handlers.protocol import _CommandError, _safe_id


class GroupSignInMixin:
    def _group_of_skill(self, payload: dict[str, Any]):
        from conxa_compile import computer_runtime as cr
        from conxa_compile import group_sign_ins

        ws, skill = _safe_id(payload.get("workspace_id"), "workspace_id"), _safe_id(payload.get("skill"), "skill")
        conxa_dir = cr.home() / ".conxa"
        flow = next((f for f in cr.installed_workflows(conxa_dir) if f["workspace_id"] == ws and f["skill"] == skill), None)
        group = group_sign_ins.group_of(conxa_dir, ws, flow["group"]) if flow else None
        if group is None:
            raise _CommandError("group_not_found", "That workflow's group is not on this computer.")
        return group, ws, skill

    def _note_arrivals(self, flows: list[dict[str, Any]]) -> None:
        # Next to the bell lines for new workflows: one for a group's apps the person has not signed in to yet.
        from conxa_compile import computer_runtime as cr
        from conxa_compile import group_sign_ins

        super()._note_arrivals(flows)  # type: ignore[misc]
        try:
            group_sign_ins.note_new(cr.home() / ".conxa", flows)
        except Exception:  # noqa: BLE001 — a bell line is never worth failing the list
            pass

    def cmd_group_sign_in_info(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        group, _ws, _skill = self._group_of_skill(payload)
        return {"group": group["name"], "apps": [a["name"] for a in group["apps"]]}

    def cmd_group_sign_in(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Opens every app's sign-in page, one tab each, and waits while the person signs in (the engine closes each
        tab when its check passes). ``signed_in`` is true only when every app is done."""
        from conxa_compile import computer_runtime as cr
        from conxa_compile import group_sign_ins
        from handlers.my_workflows import _LOCK

        group, ws, skill = self._group_of_skill(payload)
        if not _LOCK.acquire(blocking=False):
            return {"signed_in": False, "message": "Conxa is busy with another run. Try again in a moment.", "apps": []}
        try:
            conxa_dir, data_dir = cr.prepare()
            result = cr.call_tool(conxa_dir, data_dir)("authenticate", {"skill": skill, "workspace_id": ws, "wait_seconds": 600})
        finally:
            _LOCK.release()
        try:
            status = json.loads(cr._text(result))
        except ValueError:
            status = {}
        done = status.get("status") == "signed_in"
        if done:
            group_sign_ins.mark_seen(group)
        return {"signed_in": done, "message": str(status.get("message") or ""), "apps": status.get("apps") or []}

    def _card_sign_in_check(self, thread_id: str, card: dict[str, Any], action: str,
                            body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        """"Did you sign in to this app while recording?" Yes keeps it (already saved on the person's word); no takes
        the app back out of the group."""
        from conxa_compile.conversation import harness
        from conxa_core.storage.group_store import remove_app

        if action not in ("yes", "no"):
            raise _CommandError("card_action_unsupported", f"A sign-in question can’t “{action}”.")
        refs = card.get("refs") or {}
        if action == "no":
            remove_app(str(refs.get("group_id") or ""), str(refs.get("app_id") or ""))
        harness.update_card(thread_id, card["card_id"], sink=sink, state="kept" if action == "yes" else "removed", actions=[])
        return {"ok": True}
