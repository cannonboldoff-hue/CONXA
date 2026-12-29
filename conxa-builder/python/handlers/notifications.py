"""The bell: notes kept on this computer. ``_notify`` is how the rest of the app adds one."""

from __future__ import annotations

from typing import Any

from handlers.protocol import _emit_event


class NotificationsMixin:
    def cmd_notification_list(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.running import notices

        return notices.list_()

    def cmd_notification_mark_read(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.running import notices

        ids = payload.get("ids")
        return notices.mark_read([str(i) for i in ids] if isinstance(ids, list) else [])

    def cmd_notification_mark_all_read(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.running import notices

        return notices.mark_read(None)

    def _notify(self, kind: str, text: str, route: str, dedupe_key: str = "") -> None:
        """Add a note and tell the window. Never raises: a bell is not worth failing a run or a sync."""
        from conxa_compile.running import notices

        try:
            row = notices.add(kind, text, route if notices.ROUTE.match(route) else "/chat", dedupe_key)
        except Exception:  # noqa: BLE001
            return
        if row is not None:
            _emit_event(None, phase="notice", notice=notices.public(row))
