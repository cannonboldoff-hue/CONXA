"""Signing in to a group's apps on this computer, before the first run (docs/archive/design/Simple-Workflow-Creation.md §6)."""

from __future__ import annotations

import json
import threading
import time
from typing import Any

from handlers.protocol import _CommandError, _safe_id

# Several apps are checked at once (one command each); the engine folder is staged by one of them at a time.
_PREPARE = threading.Lock()


class GroupSignInMixin:
    def _group_of_skill(self, payload: dict[str, Any]):
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.sign_in import group_sign_ins

        ws, skill = _safe_id(payload.get("workspace_id"), "workspace_id"), _safe_id(payload.get("skill"), "skill")
        conxa_dir = cr.home() / ".conxa"
        flow = next((f for f in cr.installed_workflows(conxa_dir) if f["workspace_id"] == ws and f["skill"] == skill), None)
        group = group_sign_ins.group_of(conxa_dir, ws, flow["group"]) if flow else None
        if group is None:
            raise _CommandError("group_not_found", "That workflow's group is not on this computer.")
        return group, ws, skill

    def _note_arrivals(self, flows: list[dict[str, Any]]) -> None:
        # Next to the bell lines for new workflows: one for a group's apps the person has not signed in to yet.
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.sign_in import group_sign_ins

        super()._note_arrivals(flows)  # type: ignore[misc]
        try:
            group_sign_ins.note_new(cr.home() / ".conxa", flows)
        except Exception:  # noqa: BLE001 — a bell line is never worth failing the list
            pass

    def cmd_group_sign_in_info(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        group, _ws, _skill = self._group_of_skill(payload)
        return {"group": group["name"], "apps": [a["name"] for a in group["apps"]]}

    def cmd_my_applications(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Per group of the installed workflows: each app and whether this computer holds a sign-in for it. Opens no
        window. ``skill`` is any workflow of the group, for the page that signs in. Only ``check`` asks the engine; the
        plain list says "unknown" and never starts it."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.sign_in import group_sign_ins
        from conxa_compile.packaging.runtime_tool import RuntimeToolError

        conxa_dir = cr.home() / ".conxa"
        seen: set[tuple[str, str]] = set()
        groups: list[dict[str, Any]] = []
        call = None
        # The last answer is kept on this computer, so a restart does not turn every app back into "not checked" (UX-08).
        # Only a state word per app, never an address or a page's words.
        kept_path = conxa_dir / "app_checks.json"
        try:
            kept = json.loads(kept_path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            kept = {}
        if not isinstance(kept, dict):
            kept = {}
        checked_now = False
        app_id = _safe_id(payload["app_id"], "app_id") if payload.get("app_id") else ""
        only_group = str(payload.get("group_id") or "")  # one group's check, not every group's
        for f in cr.installed_workflows(conxa_dir):
            group = group_sign_ins.group_of(conxa_dir, f["workspace_id"], f["group"])
            if group is None or not group["apps"] or (f["workspace_id"], group["id"]) in seen:
                continue
            if only_group and (f["workspace_id"] != str(payload.get("workspace_id")) or group["id"] != only_group):
                continue
            seen.add((f["workspace_id"], group["id"]))
            key = f"{f['workspace_id']}/{group['id']}"
            old = kept.get(key) if isinstance(kept.get(key), dict) else {}
            state = {a["id"]: str((old.get("apps") or {}).get(a["id"]) or "unknown") for a in group["apps"]}
            if payload.get("check"):
                try:
                    if call is None:
                        with _PREPARE:
                            call = cr.call_tool(*cr.prepare())
                    status = json.loads(cr._text(call("check_sign_ins", {"skill": f["skill"], "workspace_id": f["workspace_id"],
                                                                              "live": True, **({"app_id": app_id} if app_id else {})})))
                    state.update({str(a.get("id")): str(a.get("state")) for a in status.get("apps") or []})
                    kept[key] = {"checked_at": int(time.time()), "apps": state}
                    checked_now = True
                except (cr.ComputerRuntimeError, RuntimeToolError, ValueError):
                    pass  # what was known last time stays, instead of guessing
            groups.append({"group": group["name"], "group_id": group["id"], "workspace_id": f["workspace_id"], "skill": f["skill"],
                           "apps": [{"id": a["id"], "name": a["name"], "state": state[a["id"]]} for a in group["apps"]]})
        if checked_now:
            try:
                kept_path.write_text(json.dumps(kept), encoding="utf-8")
            except OSError:
                pass  # a note that cannot be kept is not worth failing the page
        last = max((int(v.get("checked_at") or 0) for v in kept.values() if isinstance(v, dict)), default=0)
        # A check that got no answer says so (None): the page then keeps what it showed and says it could not confirm.
        return {"groups": groups, "checked_at": int(time.time()) if checked_now else (None if payload.get("check") else (last or None))}

    def cmd_group_sign_in(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Opens every app's sign-in page, one tab each, and waits while the person signs in (the engine closes each
        tab when its check passes). ``signed_in`` is true only when every app is done."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.sign_in import group_sign_ins
        from handlers.my_workflows import _LOCK, _SIGN_IN_OPEN, _busy

        group, ws, skill = self._group_of_skill(payload)
        app_id = _safe_id(payload["app_id"], "app_id") if payload.get("app_id") else ""
        if not _LOCK.acquire(blocking=False):
            return {"signed_in": False, "message": _busy("Conxa is running a workflow or another sign-in. Finish or close it, then try again."), "apps": []}
        _SIGN_IN_OPEN.set()
        try:
            conxa_dir, data_dir = cr.prepare()
            result = cr.call_tool(conxa_dir, data_dir)("authenticate", {"skill": skill, "workspace_id": ws, "wait_seconds": 600,
                                                                      **({"app_id": app_id, "force": True} if app_id else {})})
        finally:
            _SIGN_IN_OPEN.clear()
            _LOCK.release()
        try:
            status = json.loads(cr._text(result))
        except ValueError:
            status = {}
        done = status.get("status") == "signed_in"
        if done and not app_id:
            group_sign_ins.mark_seen(group)
        apps = status.get("apps") or []
        message = str(status.get("message") or "")
        if not done and apps and all(a.get("status") == "closed" for a in apps):
            message = "Sign-in cancelled. Nothing was changed."
        # confirmed: the engine already tried the new sign-in on the real site and it held, so the page needs no second check.
        return {"signed_in": done, "confirmed": done and not status.get("login_warnings"),
                "message": message, "apps": apps}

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
            for app_id in refs.get("app_ids") or [refs.get("app_id")]:   # app_id: a card posted by an earlier version
                remove_app(str(refs.get("group_id") or ""), str(app_id or ""))
        harness.update_card(thread_id, card["card_id"], sink=sink, state="kept" if action == "yes" else "removed", actions=[])
        return {"ok": True}
