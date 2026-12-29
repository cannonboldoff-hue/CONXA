"""The Chat tab for people who run workflows."""

from __future__ import annotations

import re
import threading
from collections.abc import Callable
from pathlib import Path
from typing import Any

from handlers.protocol import _CommandError, _emit_event, _safe_id


_GUIDES = {"schedule": "guided_schedule", "list": "guided_list"}


def _guide_flow(flow: dict[str, Any] | None) -> dict[str, str] | None:
    return {k: flow[k] for k in ("workspace_id", "skill", "name")} if flow else None


def _guide_answers(raw: Any, flow: dict[str, Any] | None) -> dict[str, Any]:
    """The person's picks as they may be kept in the chat: typed values only for this workflow's own fields, never a secret one."""
    answers = dict(raw) if isinstance(raw, dict) else {}
    plain = {i["name"] for i in (flow or {}).get("inputs") or [] if not i.get("sensitive")}
    if isinstance(answers.get("values"), dict):
        answers["values"] = {k: str(v) for k, v in answers["values"].items() if k in plain and v}
    if isinstance(answers.get("fixes"), dict):
        answers["fixes"] = {row: {k: str(v) for k, v in f.items() if k in plain}
                            for row, f in answers["fixes"].items() if isinstance(f, dict)}
    return answers


def _attached(raw: Any) -> list[str]:
    """The attached paths that are really files on this computer."""
    from conxa_compile.running import run_files

    if not isinstance(raw, list):
        return []
    return [p for p in raw[:run_files.MAX_FILES] if isinstance(p, str) and Path(p).is_file()]


class RunChatMixin:
    """The Chat tab for people who run workflows."""

    def _chat_goes_to(self) -> str:
        from services.llm_proxy_client import CloudUnreachable, plain_ai_error

        try:
            if self._chat_is_local():
                return "this computer"
            return "your company's AI" if self._running_ai() is not None else "Conxa's AI"
        except CloudUnreachable as exc:
            raise _CommandError("cloud_unreachable", plain_ai_error(exc)) from exc

    def cmd_run_chat(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """One chat turn. It only ever proposes: running and scheduling wait for the person's button, or for the
        app's own "auto approve" switch. Attached files are never part of what the model is sent here."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_chat, run_files
        from conxa_compile.practice import installed as practice
        from services.llm_proxy_client import CloudUnreachable, plain_ai_error

        message = str(payload.get("message") or "").strip()
        if not message:
            raise _CommandError("empty", "Type what you want to do.")
        # Written before anything is asked: Conxa closed while the AI thinks must not lose what was typed (BUG-55).
        answered = self._save_run_turn(payload.get("chat_id"), message)
        flows = cr.installed_workflows(cr.home() / ".conxa")
        # A practice workflow named in the message is answered by code: no model is asked about it, and it is never part
        # of what the model is sent about any other message.
        real = [f for f in flows if f["workspace_id"] != practice.WORKSPACE]
        said = run_chat.match_name(message, flows, running=True)
        named_practice = said is not None and flows[said]["workspace_id"] == practice.WORKSPACE
        # Saying which AI chat uses asks the cloud, so a turn that asks no AI does not (practice works offline).
        goes_to = "this computer" if flows and (named_practice or not real) else self._chat_goes_to()
        if not flows:
            answered({"tool": "list"})
            return {"reply": {"tool": "list"}, "goes_to": goes_to}
        if named_practice:
            values = (practice.flows().get(flows[said]["skill"]) or {}).get("values") or {}
            reply = run_chat.read({"tool": "run", "workflow": said + 1, "inputs": values}, flows)
            reply["overrode"] = True   # the person presses Run now themselves
        elif not real:
            reply = {"tool": "help"}
        else:
            try:
                history = [r for r in self._run_history() if r.get("workspace_id") != practice.WORKSPACE]
                answer = self._ask_running_ai(run_chat.payload(message, real, history))
            except CloudUnreachable as exc:
                said = plain_ai_error(exc)
                answered(None, said)  # the thread says it too, not only a pop-up
                raise _CommandError("ai_unavailable", said) from exc
            except RuntimeError as exc:   # out of allowance, or the plan does not include it
                said = "The AI could not be used just now. The forms below still work."
                answered(None, said)
                raise _CommandError("ai_unavailable", said) from exc
            # A name said exactly is never "I did not catch" (BUG-22) and never another workflow (EZ-94).
            reply = run_chat.named_wins(run_chat.read(answer, real), message, real)
            # A chat opened for one workflow ("Run" in My workflows) knows which one "run this" means (T-BUG-40).
            if reply["tool"] == "help" and (mine := self._chat_workflow(payload.get("chat_id"), real)) is not None \
                    and run_chat.asks_to_run(message):
                reply = run_chat.read({"tool": "run", "workflow": mine + 1}, real)
                reply["overrode"] = True   # "don't run this" reads as "this" too, so it waits for a press
            reply = run_chat.once_if_asked(reply, message)
            reply = run_chat.follow_line(reply, message, real)   # "run A, then B": code sees every named step (BUG-46)
        files = _attached(payload.get("files"))
        for one in (reply["runs"] if reply["tool"] == "run_many" else [reply] if reply["tool"] == "run" else []):
            if cut := run_chat.cut_values(message, one.get("inputs") or {}):
                one["check"] = cut   # the card says which value to look at, and Auto approve leaves it for the person (BUG-48)
                one["left_out"] = run_chat.left_out(message, one["inputs"][cut[0]])
        if reply["tool"] == "run_many":
            by_key = {(f["workspace_id"], f["skill"]): f for f in flows}
            for one in reply["runs"]:
                one["ask_first"] = by_key[(one["workspace_id"], one["skill"])].get("ask_first", True)
            if files:
                reply["attached"] = [Path(f).name for f in files]   # files go with one workflow at a time: say so
        if reply["tool"] == "help" and files:
            reply["attached"] = [Path(f).name for f in files]   # the reply says what it did with the file: nothing yet (UX-31)
        if reply["tool"] in ("run", "schedule"):
            flow = next(f for f in flows if f["workspace_id"] == reply["workspace_id"] and f["skill"] == reply["skill"])
            reply["ask_first"] = flow.get("ask_first", True)
            if files:
                reply["files"], reply["inputs"] = run_files.plan(files, flow, reply["inputs"])
                reply["missing"] = [n for n in reply["missing"] if n not in reply["inputs"]]
                if reply["files"].get("read"):
                    reply["files"]["goes_to"] = "your company's AI" if self._running_ai() is not None else "Conxa's AI"
        asks_model = bool(real) and reply.get("workspace_id") != practice.WORKSPACE
        return {"reply": reply, "goes_to": goes_to, "item_id": answered(reply, title=asks_model)}

    def _chat_workflow(self, chat_id: Any, flows: list[dict[str, Any]]) -> int | None:
        from conxa_compile.conversation import thread_store as ts

        chat = next((c for c in ts.list_chats() if c.get("id") == chat_id), None) if chat_id else None
        return next((i for i, f in enumerate(flows) if chat and f["name"][:80] == chat.get("title")), None)

    def cmd_run_chat_note(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """A line Conxa itself wrote (a run's summary), kept in the chat on this computer. No model is involved."""
        from conxa_compile.conversation import thread_store as ts

        text = str(payload.get("text") or "").strip()
        thread = f"chat:{payload.get('chat_id')}"
        ts.parse_thread_id(thread)
        if text and any(c.get("id") == payload.get("chat_id") for c in ts.list_chats()):
            extra: dict[str, Any] = {"for": str(payload["for"])} if payload.get("for") else {}
            if isinstance(payload.get("outputs"), list) and payload["outputs"]:
                extra["outputs"] = payload["outputs"]   # what the run read, drawn as a table; stays on this computer
            if isinstance(payload.get("steps"), list) and payload["steps"]:
                extra["steps"] = payload["steps"]   # the run's step list, kept under its line
            if isinstance(payload.get("failed"), dict):
                extra["failed"] = payload["failed"]   # Run again and Report on the line; no password values (renderer)
            ts.append(thread, "assistant_message", text=text, **extra)
        return {}

    def cmd_run_chat_open(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Run, Schedule or Run from list pressed: the workflow's chat gets that input card, or (``kind`` "schedule" or
        "list") a guided conversation that asks one thing at a time. A schedule may start with no workflow. No model is
        asked."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.conversation import thread_store as ts

        kind = payload.get("kind") if payload.get("kind") in _GUIDES else "run"
        flow = next((f for f in cr.installed_workflows(cr.home() / ".conxa")
                     if f["workspace_id"] == payload.get("workspace_id") and f["skill"] == payload.get("skill")), None)
        if flow is None and not (kind == "schedule" and not payload.get("skill")):
            raise _CommandError("not_available", "This workflow is no longer shared with you.")
        title = flow["name"] if flow else "New schedule"
        # One chat per workflow: Run again adds a fresh request to it (the older one expires) instead of a new
        # chat with the same name every time.
        # "Run again" on a chat line stays in that chat, whatever it is titled, and keeps the values it used.
        chat = next((c for c in ts.list_chats() if c.get("id") == payload.get("chat_id")), None) or next(
            (c for c in ts.list_chats() if c.get("mode") == "run" and c.get("title") == title[:80]), None)
        if chat is None:
            chat = ts.create_chat(title, "run")
        else:
            ts.touch_chat(chat["id"])
        if kind != "run":
            card = ts.append_card(f"chat:{chat['id']}", _GUIDES[kind], "open", workflow=_guide_flow(flow),
                                  answers=_guide_answers(payload.get("answers"), flow))
            return {"chat_id": chat["id"], "item_id": card["id"]}
        given = payload.get("inputs") if isinstance(payload.get("inputs"), dict) else {}
        values = {i["name"]: str(given[i["name"]]) for i in flow["inputs"] if given.get(i["name"]) and not i.get("sensitive")}
        item = ts.append(f"chat:{chat['id']}", "assistant_message", text="", reply={
            "tool": "run", "workspace_id": flow["workspace_id"], "skill": flow["skill"], "name": flow["name"],
            "inputs": values, "missing": [i["name"] for i in flow["inputs"] if not i.get("optional") and i["name"] not in values],
            "ask_first": flow.get("ask_first", True),
        })
        return {"chat_id": chat["id"], "item_id": item["id"]}   # the screen starts this request and no other (MD-46)

    def cmd_run_guide_save(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The person's answers so far in a guided conversation (schedule, list), kept in the chat on this computer. No model."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.conversation import thread_store as ts

        thread = f"chat:{_safe_id(payload.get('chat_id'), 'chat_id')}"
        card = ts.get_card(thread, str(payload.get("card_id") or ""))
        if card is None or card.get("card_type") not in _GUIDES.values():
            raise _CommandError("card_not_found", "That conversation is no longer here.")
        state = payload.get("state")
        if state not in ("open", "running", "done", "closed"):
            raise _CommandError("invalid_input", "That answer could not be saved.")
        named = payload["workflow"] if isinstance(payload.get("workflow"), dict) else card.get("workflow") or {}
        flow = next((f for f in cr.installed_workflows(cr.home() / ".conxa")
                     if f["workspace_id"] == named.get("workspace_id") and f["skill"] == named.get("skill")), None)
        item = ts.revise_card(thread, card["card_id"], state=state, workflow=_guide_flow(flow) or card.get("workflow"),
                              answers=_guide_answers(payload.get("answers"), flow),
                              result=str(payload.get("result") or "")[:500])
        return {"item": item}

    def cmd_run_files_read(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Read up to three attached files for form values. Called only on the person's press or their switch."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_files
        from services.llm_proxy_client import CloudUnreachable, plain_ai_error

        files = _attached(payload.get("files"))
        flow = next((f for f in cr.installed_workflows(cr.home() / ".conxa")
                     if f["workspace_id"] == payload.get("workspace_id") and f["skill"] == payload.get("skill")), None)
        if flow is None:
            raise _CommandError("not_available", "This workflow is no longer shared with you.")
        if not 0 < len(files) <= run_files.MAX_READ:
            raise _CommandError("file_problem", "Attach one to three files to have them read.")
        fields = run_files.fields_to_read(flow)
        try:
            cfg = self._computer_cfg("running")
            if cfg.get("chat_local") and cfg.get("chat_fallback") == "none":
                raise _CommandError("ai_unavailable", "Your company keeps chat on this computer, so files are not read. Fill the fields yourself.")
            asked = [run_files.payload(path, fields) for path in files]   # every file opens before any is sent
            replies = [self._ask_running_ai(one, "run_files_read") for one in asked]
        except run_files.FileUnreadable as exc:
            raise _CommandError("file_problem", str(exc)) from exc
        except CloudUnreachable as exc:
            raise _CommandError("ai_unavailable", plain_ai_error(exc)) from exc
        except RuntimeError as exc:
            raise _CommandError("ai_unavailable", "The AI could not be used just now. Fill the fields yourself.") from exc
        return {"values": run_files.merge(replies, fields)}

    def _save_run_turn(self, chat_id: Any, message: str) -> Callable[..., str | None]:
        """Keep a Chat-tab turn on this computer (never synced): the person's words now, and Conxa's answer through the
        function returned. The chat is named after its first message. The model is sent exactly what it was sent
        before: history is for the person, not the AI."""
        from conxa_compile.conversation import thread_store as ts

        def unsaved(reply: dict[str, Any] | None = None, text: str = "", title: bool = True) -> None:
            return None

        if not chat_id:
            return unsaved
        try:
            thread = f"chat:{chat_id}"
            ts.parse_thread_id(thread)
            chat = next((c for c in ts.list_chats() if c.get("id") == chat_id), None)
            if chat is None:
                return unsaved
            first = not any(i.get("kind") == "user_message" for i in ts.read_raw(thread))
            ts.append(thread, "user_message", text=message)
            ts.touch_chat(chat_id, title=ts.title_from(message) if chat.get("title") == "New chat" else None)
        except (ValueError, OSError):
            return unsaved  # history is a convenience; the reply still goes back

        def answered(reply: dict[str, Any] | None = None, text: str = "", title: bool = True) -> str | None:
            item_id = None
            try:
                item = ts.append(thread, "assistant_message", text=text, **({"reply": reply} if reply is not None else {}))
                item_id = item["id"]
                ts.touch_chat(chat_id)
                if title and first and chat.get("mode") == "run" and not chat.get("title_locked"):
                    threading.Thread(target=self._auto_title, args=(chat_id, message), daemon=True).start()
            except (ValueError, OSError):
                pass
            return item_id

        return answered

    def _auto_title(self, chat_id: str, message: str) -> None:
        """A 3 to 6 word name for a chat from its first message. Any failure keeps the cut-off first words.
        shortcut: not made when chat is answered on this computer (the small model only knows the chat prompt)."""
        from conxa_compile.conversation import thread_store as ts

        try:
            if self._chat_is_local():
                return
            answer = self._ask_running_ai({"user_text": message[:1000]}, task="chat_title")
            raw = answer.get("title") if isinstance(answer, dict) else None
            title = " ".join(re.sub(r"[^\w\s'-]", " ", str(raw or "")).split()[:6])[:60]
            if title and ts.set_auto_title(chat_id, title):
                _emit_event(None, phase="chat_title", chat_id=chat_id, title=title)
        except Exception:  # noqa: BLE001 - a title is never worth an error
            pass
