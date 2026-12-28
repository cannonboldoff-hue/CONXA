"""My workflows: what the admin released to this person, downloaded to this computer and run here."""

from __future__ import annotations

import json
import os
import re
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import quote

from handlers.protocol import _CommandError, _emit_event, _safe_id

# The runtime has one browser; a second download or run at the same time would trip over the first.
_LOCK = threading.Lock()
# Set while a sign-in window holds the lock, so a busy answer says what to finish (BUG-23).
_SIGN_IN_OPEN = threading.Event()
# Set while the check for new workflows holds the lock. It ends by itself, so a run started meanwhile waits for it (PG-06).
_CHECKING = threading.Event()
_CHECK_PROBLEM = ""  # what the last check could not do, for a second one that waited for it
# The one run waiting for that check, by log id. Whoever pops it decides: the run starts it, or Stop ends it.
_WAITING: dict[str, bool] = {}
_WAIT_TURN = threading.Lock()


def _busy(default: str) -> str:
    return ("Conxa is waiting for you to sign in. Finish it or close the sign-in window, then try again."
            if _SIGN_IN_OPEN.is_set() else default)


def _take_lock(log_id: str) -> str:
    """The lock now, or when the check for new workflows has finished: "ok". "busy" when a run or a sign-in has it, or
    another run already waits (two presses never become two runs). "stopped" when the person pressed Stop meanwhile."""
    if not _WAIT_TURN.acquire(blocking=False):
        return "busy"
    _WAITING[log_id] = True
    try:
        while not _LOCK.acquire(blocking=False):
            if log_id not in _WAITING:
                return "stopped"
            if not _CHECKING.is_set():
                return "busy"
            time.sleep(0.05)
        if _WAITING.pop(log_id, None) is None:
            _LOCK.release()
            return "stopped"
        return "ok"
    finally:
        _WAITING.pop(log_id, None)
        _WAIT_TURN.release()


def _is_practice(workspace_id: Any) -> bool:
    """By workspace, never by name: a company workflow may share a practice workflow's slug."""
    from conxa_compile.practice import installed as practice

    return workspace_id == practice.WORKSPACE


_ARRIVAL_CRON = "*/5 * * * *"
_ROW_WAIT_S = 600
# log_id -> the engine's run id and a way to stop it, for the run this computer is showing now.
_ACTIVE: dict[str, dict[str, Any]] = {}
_ASKED_POPUPS: dict[tuple[str, str, int], dict[str, Any]] = {}  # the popup a waiting run asked about
_ASKED_SKIPS: dict[tuple[str, str, int], dict[str, Any]] = {}  # the missing step a waiting run asked about


def _log_sink(log_id: str, rid: str, active: dict[str, Any]):
    """Plain lines and phase codes for the run screen. Only codes, counts and generic words leave here."""
    from conxa_compile.plain_log import PlainLog

    plain = PlainLog()

    def sink(entry: dict[str, Any]) -> None:
        if active.get("run_id") is None and entry.get("run_id"):
            active["run_id"] = str(entry["run_id"])
        if entry.get("phase"):
            _emit_event(rid, phase="run_detail", log_id=log_id,
                        entry={"phase": str(entry["phase"])[:80], "ms": int(entry.get("ms") or 0)})
        for line in plain.add(entry):
            _emit_event(rid, phase="run_log", log_id=log_id, line={**line, "ts": int(time.time() * 1000)})

    sink.plain = plain  # type: ignore[attr-defined]
    return sink


class MyWorkflowsMixin:
    def cmd_my_workflows(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The installed list. ``refresh`` signs this computer in and downloads first."""
        from conxa_compile import computer_runtime as cr
        from conxa_compile import notices, own_copies
        from conxa_compile.practice import installed as practice

        global _CHECK_PROBLEM
        problem = ""
        waited = False
        try:
            conxa_dir = cr.home() / ".conxa"
            if payload.get("refresh") and not _LOCK.acquire(blocking=False):
                if _CHECKING.is_set():   # asked twice: the check under way answers both, the first one can take a minute
                    while _CHECKING.is_set():
                        time.sleep(0.05)
                    problem, waited = _CHECK_PROBLEM, True
                else:
                    problem = _busy("Conxa is busy with a run right now. Press Sync again when it finishes.")   # never a silent skip (UX-03)
            elif payload.get("refresh"):
                _CHECK_PROBLEM = "Your workflows could not be checked. Try again."   # unless it gets to its end
                _CHECKING.set()
                try:
                    conxa_dir, data_dir = cr.prepare()
                    try:
                        cr.sign_in(self._cloud_json, conxa_dir, data_dir)
                    except _CommandError as exc:
                        # Still ask for the download: a person whose access was taken away is refused
                        # here, and the download is what empties this computer.
                        problem = exc.message
                    cr.download(conxa_dir, data_dir)
                    if (data_dir / "scheduler").is_dir():
                        cr.start_scheduler(conxa_dir, data_dir)
                    _CHECK_PROBLEM = problem
                except cr.ComputerRuntimeError as exc:
                    _CHECK_PROBLEM = str(exc)
                    raise
                finally:
                    _LOCK.release()     # before the flag: a waiting run must not see a held lock and no check
                    _CHECKING.clear()
        except cr.ComputerRuntimeError as exc:
            problem = str(exc)
        flows = cr.installed_workflows(conxa_dir)
        # An empty list after a failed sync is not "everything was taken away". Before the first download there is nothing
        # to compare with: remembering that list would ring for every workflow the download brings.
        # The check that was waited for rings for its own news.
        if not problem and not waited and (payload.get("refresh") or notices.seen_before()):
            mine = own_copies.skills()  # your own approval is not news
            self._note_arrivals([f for f in flows if f["skill"] not in mine and f["workspace_id"] != practice.WORKSPACE])
        return {"workflows": flows, "problem": problem}

    def _note_arrivals(self, flows: list[dict[str, Any]]) -> None:
        from conxa_compile import notices

        before = notices.list_()["unread"]
        try:
            notices.note_arrivals(flows)
        except Exception:  # noqa: BLE001 — a bell line is never worth failing the list
            return
        if notices.list_()["unread"] != before and getattr(self, "_notify", None):
            _emit_event(None, phase="notice", notice=notices.public(notices.list_()["notices"][0]))

    def cmd_practice_install(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The guide for people who only run: put the four shipped practice workflows on this computer."""
        from conxa_compile.practice import installed as practice

        return {"skills": practice.install_ready(str(payload.get("web_origin") or ""))}

    def cmd_my_workflow_run(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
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
        typed = raw.get("fills") if isinstance(raw, dict) and isinstance(raw.get("fills"), dict) else None
        fills = {str(k): str(v)[:500] for k, v in typed.items()} if typed else None
        often = raw.get("often") if isinstance(raw, dict) and raw.get("often") in ("once", "sometimes", "always") else None
        log_id = _safe_id(payload.get("log_id"), "log_id") if payload.get("log_id") else ""
        turn = _take_lock(log_id)
        if turn == "stopped":
            return {"ok": False, "message": "You stopped this run."}
        if turn == "busy":
            raise _CommandError("busy", _busy("Another workflow is running. Wait for it to finish."))
        sink = None
        try:
            conxa_dir, data_dir = cr.prepare()
            found = next((w for w in cr.installed_workflows(conxa_dir)
                          if w["skill"] == skill and w["workspace_id"] == workspace_id), None)
            if found is None:
                self._audit_run("run_finished", workspace=workspace_id, skill=skill, result="failed", reason="not_available", kind="not_available")
                raise _CommandError("not_available", "This workflow is no longer shared with you. Press Refresh.")
            if payload.get("auto") and found.get("ask_first") is not False:
                # "Auto approve" judged the version it saw; this one may be newer. The person presses for it.
                raise _CommandError("needs_press", f"{found['name']} can do something that cannot be undone, so press Run now yourself.")
            started = time.time()
            if answer is None:  # an answer to a question continues a run that already started
                self._audit_run("run_started", workspace=workspace_id, skill=skill, trigger="chat" if log_id else "manual")
            result = {"ok": False, "message": "This run could not be followed to its end."}
            cr.mark_started(cr.home(), {"at": started, "workspace_id": workspace_id, "skill": skill, "name": found["name"]})
            if log_id:
                active = _ACTIVE[log_id] = {"run_id": None, "stop": cr.call_tool(conxa_dir, data_dir)}
                sink = _log_sink(log_id, rid, active)
            try:
                if answer is None:
                    cr.keep_leftovers(data_dir)
                result = cr.run_workflow(cr.call_tool(conxa_dir, data_dir, sink), workspace_id, skill, inputs, answer=answer,
                                         # Nobody pressed for this one: only the steps judged above may run.
                                         steps_sha=found.get("steps_sha") if payload.get("auto") else None,
                                         **({"fills": fills} if fills else {}), **({"often": often} if often else {}), **({} if log_id else {"trigger": "manual"}),
                                         on_wait=self._wait_note(active, log_id, rid) if sink else None)
                if result.get("ok"):
                    result = {**result, "message": cr.copy_saved_files(result["message"], found["name"])}
            finally:
                # What was typed into the form is never kept. A run still waiting for an answer has not ended.
                # A run waiting for an answer is written down as waiting: answered, it is replaced by how it ended; never
                # answered, it reads as unanswered once the wait is over (computer_runtime.waiting_history).
                asking = "ask" in result
                cr.record_run(cr.home(), {
                    "at": started, "workspace_id": workspace_id, "skill": skill, "name": found["name"],
                    "ok": False if asking else result["ok"],
                    "message": (f"Waiting for your answer: {result['ask'].get('title') or 'a question'}" if asking
                                else result["message"][:cr.MESSAGE_MAX]),
                    "duration_ms": int((time.time() - started) * 1000),
                    **({"waiting": True} if asking else {}),
                    **({"kind": result["kind"]} if result.get("kind") else {}),
                    **({"reason": result["reason"]} if result.get("reason") else {}),
                }, steps=cr.step_count(conxa_dir, found))
            cr.mark_ended(cr.home())
            self._end_log(sink, log_id, rid, result)
            self._notify_run(found["name"], workspace_id, skill, log_id, result)
            asked = _ASKED_POPUPS.pop((workspace_id, skill, answer[0]), None) if answer else None
            if (result.get("ask") or {}).get("signature"):
                _ASKED_POPUPS[(workspace_id, skill, result["ask"]["step_index"])] = {**result["ask"]["signature"], "step_key": result["ask"].get("step_key")}
            skip = _ASKED_SKIPS.pop((workspace_id, skill, answer[0]), None) if answer else None
            if (result.get("ask") or {}).get("skip_step"):
                _ASKED_SKIPS[(workspace_id, skill, result["ask"]["step_index"])] = result["ask"]["skip_step"]
            if skip and answer[1] == "skip" and (result.get("ok") or "ask" in result) and self._send_skipped_step(skill, skip, workspace_id=workspace_id):
                result = {**result, "popup_sent": True}
            # Sent only when the run got past the popup: it finished, or went on to ask something else.
            if asked and often != "once" and (result.get("ok") or "ask" in result) and self._send_popup_answer(skill, asked, answer[1], fills, often, workspace_id=workspace_id):
                result = {**result, "popup_sent": True}
            sent, not_kept = self._keep_done_by_hand(data_dir, bool(result.get("ok") or "ask" in result))
            if sent:
                result = {**result, "popup_sent": True}
            if not_kept:
                result = {**result, "message": f"{result['message']}\n\n{not_kept}".strip()}
            return result
        except (cr.ComputerRuntimeError, RuntimeToolError) as exc:
            self._end_log(sink, log_id, rid, {"ok": False})
            # A run that could not even start still leaves one line for the admin (BUG-01).
            self._audit_run("run_finished", workspace=workspace_id, skill=skill, result="failed", reason="could_not_start", kind="could_not_start")
            raise _CommandError("run_failed", str(exc)) from exc
        finally:
            _ACTIVE.pop(log_id, None)
            _LOCK.release()

    def _keep_done_by_hand(self, data_dir: Any, went_on: bool) -> tuple[bool, str]:
        """Turn what the person did by hand in a run into steps for later runs on this computer, and send it to the admin
        when the run got past it. Anything typed, and what the page said, stays here. Whether one is now
        waiting for the admin, and what to tell the person when one could not be kept."""
        from conxa_compile import learned_steps
        from conxa_core.learned_steps import shareable

        sent, not_kept = False, ""
        for made in learned_steps.take_pending(data_dir):
            if _is_practice(made.get("workspace_id")):
                continue
            if made["entry"] is None:
                not_kept = "What you did by hand can't be remembered, so Conxa asks again next time."
            entry = shareable({k: v for k, v in made["entry"].items() if k != "version"}) if went_on and made["entry"] else None
            if entry is None:
                continue
            try:
                reply = self._cloud_json("/api/v1/workflows/v2/learned-steps", method="POST", body={"skill_slug": made["skill"], "entry": entry})
            except Exception:  # noqa: BLE001 -- shortcut: not retried when offline, as for popup answers
                continue
            sent = sent or reply.get("status") == "waiting_for_admin"
        return sent, not_kept

    def _send_popup_answer(self, skill: str, signature: dict[str, Any], choice: str, fills: dict[str, str] | None,
                           often: str | None = None, *, workspace_id: str = "") -> bool:
        """Send a popup answer to the admin as a waiting version; true when it is now waiting. Best effort: the answer
        already works on this computer."""
        if _is_practice(workspace_id):
            return False
        from conxa_core.popup_answers import may_replay

        if not may_replay(signature, choice):
            return False
        try:
            reply = self._cloud_json("/api/v1/workflows/v2/popup-answers", method="POST",
                                     body={"skill_slug": skill, "choice": choice, "fills": fills or {}, "often": often or "sometimes",
                                           "signature": {k: v for k, v in signature.items() if k != "step_key"}, "step_key": signature.get("step_key") or ""})
        except Exception:  # noqa: BLE001 -- shortcut: not retried when offline, queue it like submit_pending if that bites
            return False
        return reply.get("status") == "waiting_for_admin"

    def _send_skipped_step(self, skill: str, step: dict[str, Any], *, workspace_id: str = "") -> bool:
        """Send "skip this step when it isn't there" to the admin as a waiting version. Best effort, like a popup answer."""
        if _is_practice(workspace_id):
            return False
        try:
            reply = self._cloud_json("/api/v1/workflows/v2/skippable-steps", method="POST",
                                     body={"skill_slug": skill, "step_key": step.get("step_key"), "name": step.get("name")})
        except Exception:  # noqa: BLE001 -- shortcut: not retried when offline, as for popup answers
            return False
        return reply.get("status") == "waiting_for_admin"

    @staticmethod
    def _wait_note(active: dict[str, Any], log_id: str, rid: str):
        """Tells the run screen a run is waiting for a sign-in (and gives Stop its run id before any step has started),
        then settles that line when the wait is over. App names only; never an address."""
        def note(run_id: str, apps: list[str], state: str) -> None:
            active["run_id"] = run_id
            if state == "your_part":   # not a sign-in: the step's own line in the log says what the person does
                return
            if state == "waiting":
                names = ", ".join(a[:40] for a in apps) or "the website"
                text, row_state = f"Waiting for you: sign in to {names} in the window on the right. The run carries on after.", "needs_you"
            else:
                # "paused": the run got past the sign-in and then stopped to ask.
                text, row_state = ("Signed in", "done") if state in ("completed", "running", "paused") else ("Not signed in", "failed")
            _emit_event(rid, phase="run_log", log_id=log_id,
                        line={"step": -1, "text": text, "state": row_state, "ts": int(time.time() * 1000)})
        return note

    def _audit_run(self, event: str, /, *, workspace: str = "", **fields: Any) -> None:
        if _is_practice(workspace):   # a practice run never reaches the cloud
            return
        audit = getattr(self, "_audit", None)  # a bare mixin (tests) has none
        if audit:
            audit(event, **fields)

    def _notify_run(self, name: str, workspace_id: str, skill: str, log_id: str, result: dict[str, Any]) -> None:
        """A bell note when a run ends or needs the person. Fixed words and the workflow's name only, never the
        run's own message."""
        if "ask" in result:
            kind, text = "run_waiting", f"{name} is waiting for you."
        elif result.get("ok"):
            kind, text = "run_done", f"{name} finished."
        else:
            kind, text = "run_failed", f"{name} didn't finish."
        notify = getattr(self, "_notify", None)  # the bell lives in NotificationsMixin; a bare mixin has none
        if notify:
            route = f"/my-workflows/{quote(workspace_id, safe='')}/{quote(skill, safe='')}"
            notify(kind, text, route, f"{kind}:{log_id}" if log_id else "")
        # "run_waiting" is the cloud's one-hour mark (spec B.16), sent by the parked run itself; a question put to the
        # person now is only a pause in the record.
        event = {"run_waiting": "run_paused", "run_done": "run_finished", "run_failed": "run_finished"}[kind]
        run_kind = str(result.get("kind") or "")
        # The engine's run id (the same one its usage report carries) lets the cloud keep one end line per run.
        found = re.search(r"\(run_id:\s*([\w-]+)\)", str(result.get("message") or ""))
        run_id = _ACTIVE.get(log_id, {}).get("run_id") or (found.group(1) if found else "")
        if run_kind == "stopped_by_person":
            event = "run_stopped"   # the person's own Stop is not a failure
        # An empty kind is left out so the audit page never shows a blank "kind:"; a failure always says why in a code.
        self._audit_run(event, workspace=workspace_id, skill=skill, **({"run_id": run_id} if run_id and event != "run_paused" else {}),
                        **({"kind": run_kind} if run_kind else {}),
                        result="paused" if "ask" in result else "ok" if result.get("ok") else "failed",
                        **({"reason": "decision"} if "ask" in result else
                           {} if result.get("ok") else {"reason": run_kind or "not_finished"}))

    @staticmethod
    def _end_log(sink: Any, log_id: str, rid: str, result: dict[str, Any]) -> None:
        """The last running line takes how the run ended: done, needs_you (a question) or failed."""
        if sink is None:
            return
        state = "needs_you" if "ask" in result else "done" if result.get("ok") else "failed"
        for line in sink.plain.end(state):
            _emit_event(rid, phase="run_log", log_id=log_id, line={**line, "ts": int(time.time() * 1000)})

    def cmd_my_workflow_stop(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Ask the engine to end the run that is showing. Safe to call when nothing is running."""
        log_id = _safe_id(payload.get("log_id"), "log_id")
        if _WAITING.pop(log_id, None):   # it had not started yet, and now never will
            return {"stopped": True}
        active = _ACTIVE.get(log_id)
        if not active or not active.get("run_id"):
            return {"stopped": False}
        try:
            active["stop"]("cancel_execution", {"run_id": active["run_id"]})
        except Exception:  # noqa: BLE001 - a stop that cannot reach the engine just reports not stopped
            return {"stopped": False}
        return {"stopped": True}

    def cmd_my_impact(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """This person's own finished runs, the time they saved (an estimate) and their three most-run workflows."""
        from conxa_compile import computer_runtime as cr

        return cr.impact(cr.home())

    def cmd_my_workflow_history(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        return {"runs": self._run_history()}

    def cmd_my_run_report(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """One run's log as text for "Report this problem". Shown to the person first; this sends nothing."""
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_report

        root = cr.home()
        at = payload.get("at")
        installed = next((w for w in cr.installed_workflows(root / ".conxa")
                          if w["skill"] == payload.get("skill") and w["workspace_id"] == payload.get("workspace_id")), {})
        run = {**payload, "version": installed.get("version") or "",
               "at": time.strftime("%Y-%m-%d %H:%M:%S %z", time.localtime(at)) if isinstance(at, (int, float)) else ""}
        return {"log": run_report.build(
            run, app_version=os.environ.get("CONXA_APP_VERSION", ""), log_dir=root / "data" / "logs",
            engine_version=str(cr._read_json(root / ".conxa" / "version.json").get("app_version") or ""))}

    def _run_history(self) -> list[dict[str, Any]]:
        from conxa_compile import computer_runtime as cr

        cut = cr.settle_interrupted(cr.home())
        if cut:   # the audit trail has its start line; this is its end (PA-13)
            self._audit_run("run_finished", workspace=cut.get("workspace_id") or "", skill=cut["skill"], result="failed", reason="interrupted", kind="interrupted")
        return cr.waiting_history(cr.home())

    # ── chat on the Running AI (conxa_compile/run_chat.py) ───────────────

    def cmd_run_chat_info(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Said under the chat box before anything is sent."""
        return {"goes_to": self._chat_goes_to(), "local": self._local_ai_note()}

    def _local_ai_note(self) -> str:
        """Said next to the chat box while the model for chat on this computer is being fetched, or cannot be."""
        from services.llm_proxy_client import CloudUnreachable

        try:
            if not self._computer_cfg("running").get("chat_local"):
                return ""
        except CloudUnreachable:
            return ""
        mine = self._local_ai()
        mine.download_in_background()
        state = mine.status()
        if state["state"] == "downloading":
            return f"Getting chat ready on this computer ({state['progress']}%)."
        return state["why"] if state["state"] in ("unsupported", "failed") else ""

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
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_chat, run_files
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
        from conxa_compile import computer_runtime as cr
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
        from conxa_compile import computer_runtime as cr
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
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_files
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

    def cmd_my_workflow_schedule(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_chat
        from conxa_compile.runtime_tool import RuntimeToolError

        cron = payload.get("cron")
        if not run_chat.valid_cron(cron):
            raise _CommandError("bad_schedule", "That time could not be understood.")
        workspace_id, skill = str(payload.get("workspace_id") or ""), str(payload.get("skill") or "")
        inputs = payload.get("inputs") if isinstance(payload.get("inputs"), dict) else {}
        if not _LOCK.acquire(blocking=False):
            raise _CommandError("busy", _busy("A workflow is running. Wait for it to finish."))
        try:
            conxa_dir, data_dir = cr.prepare()
            if not any(w["skill"] == skill and w["workspace_id"] == workspace_id for w in cr.installed_workflows(conxa_dir)):
                raise _CommandError("not_available", "This workflow is no longer shared with you. Press Refresh.")
            reply = cr.call_tool(conxa_dir, data_dir)(
                "create_schedule", {"slug": skill, "workspace_id": workspace_id, "cron": cron, "inputs": inputs})
            said = "\n".join(str(c.get("text") or "") for c in reply.get("content") or [] if isinstance(c, dict))
            if reply.get("isError") or '"created": true' not in said:
                raise _CommandError("schedule_failed", said[:500] or "The schedule could not be saved.")
            started = cr.start_scheduler(conxa_dir, data_dir)
        except (cr.ComputerRuntimeError, RuntimeToolError) as exc:
            raise _CommandError("schedule_failed", str(exc)) from exc
        finally:
            _LOCK.release()
        self._audit_run("schedule_created", workspace=workspace_id, skill=skill)
        out = {"when": run_chat.when(cron)}
        if not started:
            out["problem"] = "Saved, but the part of Conxa that starts it on time did not start. Press Refresh."
        return out

    def cmd_my_schedules(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """What runs by itself on this computer, with the values it will type (passwords hidden)."""
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_chat
        from conxa_compile.conversation.failure_summary import summarize

        # The home folder holds the schedules, so none there means there is no reason to start the engine.
        if not (cr.home() / "data" / "scheduler").is_dir():
            return {"schedules": []}
        rows = self._schedule_call("list_schedules", {"_with_inputs": True}).get("schedules") or []
        flows = {(w["workspace_id"], w["skill"]): w for w in cr.installed_workflows(cr.home() / ".conxa")}

        def uses(r: dict[str, Any]) -> list[str]:
            if r.get("list"):
                return [f"Runs the newest list in {r['list'].get('folder')}"]   # UX-68
            fields = {i.get("name"): i for i in (flows.get((r.get("workspace_id"), r.get("slug"))) or {}).get("inputs") or []}
            return [f"{(fields.get(k) or {}).get('label') or str(k).replace('_', ' ').capitalize()}: "
                    # A value whose box is unknown is hidden too: it may be a password.
                    f"{'••••' if k not in fields or fields[k].get('sensitive') else str(v)[:60]}"
                    for k, v in (r.get("inputs") or {}).items()]

        def why(r: dict[str, Any]) -> str | None:
            last = r.get("last_run") or {}
            if r.get("list"):
                # Written in plain words by the list run itself, never a page's text (BUG-37). Said after a good run too:
                # "Run now" with no new list otherwise read "Finished" and nothing more (UX-70).
                return str(last["message"]) if last.get("message") else None
            if last.get("status") in (None, "completed", "waiting") or not last.get("message"):
                return None
            return summarize(str(last["message"]))

        out = [
            {"id": r["id"], "name": (flows.get((r.get("workspace_id"), r.get("slug"))) or {}).get("name") or r.get("slug"),
             "uses": uses(r), "reason": why(r),
             "when": run_chat.when(str(r.get("cron") or "")) if r.get("enabled") is not False or not r.get("last_run")
             else run_chat.when(str(r.get("cron") or "")).split(", on ")[0],   # a one-time run that has had its run
             "next_run_at": r.get("next_run_at"),
             "last": (r.get("last_run") or {}).get("status"), "enabled": r.get("enabled") is not False,
             "waiting_since": (r.get("last_run") or {}).get("waiting_since") if (r.get("last_run") or {}).get("status") == "waiting" else None}
            for r in rows
        ]
        for row, r in zip(out, rows):
            if row["waiting_since"]:
                self._note_waiting(row, r)
        return {"schedules": out}

    _WAIT_REPORTED: set[str] = set()

    def _note_waiting(self, row: dict[str, Any], raw: dict[str, Any]) -> None:
        """A run waiting for a sign-in: a bell line at once, and the cloud hears of it after an hour (spec B.16)."""
        import time
        from datetime import datetime

        notify = getattr(self, "_notify", None)
        key = f"{row['id']}:{row['waiting_since']}"
        if notify:
            notify("run_waiting", f"{row['name']} is waiting for you to sign in.", "/schedule", f"sched_waiting:{key}")
        try:
            since = datetime.fromisoformat(str(row["waiting_since"]).replace("Z", "+00:00")).timestamp()
        except ValueError:
            return
        minutes = int((time.time() - since) // 60)
        if minutes >= 60 and key not in self._WAIT_REPORTED:
            self._WAIT_REPORTED.add(key)  # shortcut: per process, so a restart can tell the cloud once more
            self._audit_run("run_waiting", workspace=str(raw.get("workspace_id") or ""), schedule_id=row["id"], skill=str(raw.get("slug") or ""),
                            trigger="scheduled", reason="sign_in", minutes=minutes)

    def cmd_my_schedule_pause(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Pause or resume one schedule. A paused schedule keeps its inputs and simply does not fire."""
        enabled = payload.get("enabled") is True
        schedule_id = str(payload.get("id") or "")
        self._schedule_call("update_schedule", {"id": schedule_id, "enabled": enabled})
        self._audit_run("schedule_changed" if enabled else "schedule_paused", schedule_id=schedule_id)
        return {"enabled": enabled}

    def cmd_my_schedule_run_now(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Run one schedule now with its saved inputs. The scheduler's own process runs it, one run at a time."""
        reply = self._schedule_call("run_schedule_now", {"id": str(payload.get("id") or "")})
        if not reply.get("started"):
            raise _CommandError("not_running", str(reply.get("reason") or "It could not be started."))
        return {"started": True}

    def cmd_my_schedule_delete(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        schedule_id = str(payload.get("id") or "")
        self._schedule_call("delete_schedule", {"id": schedule_id})
        self._audit_run("schedule_removed", schedule_id=schedule_id)
        return {"ok": True}

    def _schedule_call(self, tool: str, args: dict[str, Any]) -> dict[str, Any]:
        from conxa_compile import computer_runtime as cr
        from conxa_compile.runtime_tool import RuntimeToolError

        if not _LOCK.acquire(timeout=30):
            raise _CommandError("busy", _busy("A workflow is running. Wait for it to finish."))
        try:
            conxa_dir, data_dir = cr.prepare()
            reply = cr.call_tool(conxa_dir, data_dir)(tool, args)
            said = "".join(str(c.get("text") or "") for c in reply.get("content") or [] if isinstance(c, dict))
            if reply.get("isError"):
                raise _CommandError("schedule_failed", said[:500])
            return json.loads(said)
        except (cr.ComputerRuntimeError, RuntimeToolError, ValueError) as exc:
            raise _CommandError("schedule_failed", "The schedules on this computer could not be read.") from exc
        finally:
            _LOCK.release()

    # ── one workflow, once per row of a spreadsheet (conxa_compile/run_list.py) ──

    def _list_target(self, payload: dict[str, Any]):
        """The installed workflow and the file's table, or a plain refusal."""
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_list

        workspace_id, skill = str(payload.get("workspace_id") or ""), str(payload.get("skill") or "")
        flow = next((w for w in cr.installed_workflows(cr.home() / ".conxa")
                     if w["skill"] == skill and w["workspace_id"] == workspace_id), None)
        if flow is None:
            raise _CommandError("not_available", "This workflow is no longer shared with you. Press Refresh.")
        try:
            headers, rows = run_list.read_table(str(payload.get("path") or ""))
        except run_list.ListError as exc:
            raise _CommandError("list_problem", str(exc)) from exc
        return flow, headers, rows

    @staticmethod
    def _list_choices(payload: dict[str, Any], rows: list[Any], inputs: list[dict[str, Any]]) -> tuple[set[int], dict[str, dict[str, str]]]:
        """The rows the person left out and the values they typed in; anything that is not a real row or field is dropped.
        A secret field is never taken: what is typed here is kept in the list's journal on this computer."""
        skip = {n for n in payload.get("skip_rows") or [] if isinstance(n, int) and 1 <= n <= len(rows)}
        names = {f["name"] for f in inputs if not f.get("sensitive")}
        overrides: dict[str, dict[str, str]] = {}
        for n, fields in (payload.get("overrides") or {}).items():
            if isinstance(fields, dict) and str(n).isdigit() and 1 <= int(n) <= len(rows):
                got = {k: v[:200] for k, v in fields.items() if k in names and isinstance(v, str)}
                if got:
                    overrides[str(int(n))] = got
        return skip, overrides

    def cmd_list_open(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Read the file and match columns from what is already known: the person's earlier choice, then the same
        names, then close names and what is inside the columns. Nothing is sent anywhere."""
        from conxa_compile import list_match, run_list

        flow, headers, rows = self._list_target(payload)
        saved = _saved_matches().get(f"{flow['workspace_id']}:{flow['skill']}") or {}
        match, how, known = list_match.code_match(headers, rows, flow["inputs"], saved)
        # What the person picked in the conversation wins; "" means the field is not in the list.
        picks = payload.get("match") if isinstance(payload.get("match"), dict) else {}
        for name in [f["name"] for f in flow["inputs"] if f["name"] in picks]:
            column = picks[name]
            if column == "":
                match.pop(name, None), how.pop(name, None)
            elif column in headers:
                for other in [f for f, c in match.items() if c == column and f != name and how.get(f) in ("similar", "values")]:
                    del match[other], how[other]   # a guess gives way to the person's own pick
                match[name], how[name] = column, "saved"
        # How a file writes its dates is decided from that file and the recording, never from an earlier file (BUG-53).
        saved_readings = {f: r for f, r in (saved.get("readings") or {}).items() if r.get("kind") != "date"}
        # A saved reading never follows its field to another column.
        readings = {f: r for f, r in saved_readings.items() if f in match and saved.get("match", {}).get(f) == match[f]}
        # Dates and numbers the code is sure about, unless the person already confirmed them for this file.
        readings = {**run_list.guess_readings(rows, match, flow["inputs"]), **readings}
        path = Path(str(payload.get("path") or ""))
        try:
            sha = run_list._sha(path)   # row numbers belong to this very file
        except run_list.ListError as exc:
            raise _CommandError("list_problem", str(exc)) from exc
        return {"headers": headers, "rows": len(rows), "lines": run_list.line_numbers(path), "sha": sha,
                "sample": rows[:3], "match": match,
                "matched_by": "saved" if known else "names",
                # "saved", "name" (sure), or "similar" / "values" (a guess the person should look at).
                "how": how,
                "warnings": list_match.warnings(rows, match, flow["inputs"]),
                "readings": readings,
                "unclear": run_list.unclear(rows, match, flow["inputs"], readings),
                # What was tidied (spaces, letter case of codes), so the person can see it was only that.
                "tidied": run_list.tidied(rows, match, flow["inputs"]),
                "notes": run_list.heads_up(path, rows, match)}

    def cmd_list_suggest(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The person asked the Running AI which column is which. It is asked only about the fields code could not
        match for sure, sees only the other columns' names and three rows, and its answer is kept only where the
        column exists and looks like what the field holds. If it cannot be reached, code's own guesses are returned."""
        from conxa_compile import list_match, run_list

        flow, headers, rows = self._list_target(payload)
        saved = _saved_matches().get(f"{flow['workspace_id']}:{flow['skill']}") or {}
        match, how, _known = list_match.code_match(headers, rows, flow["inputs"], saved)
        sure = {f for f, h in how.items() if h in ("saved", "name")}
        open_fields = [f for f in flow["inputs"] if f["name"] not in sure]
        note = ""
        free = [h for h in headers if h not in {match[f] for f in sure}]
        if open_fields and free:   # nothing to ask when every column already has a field
            try:
                reply = run_list.read_match(self._ask_running_ai(run_list.match_payload(free, rows, open_fields), "run_list_match"), free, open_fields)
            except RuntimeError:
                reply, note = {}, "The AI could not be used just now. These are Conxa's own guesses."
            used = {match[f] for f in sure}
            for name, column in reply.items():
                if column in used or list_match.warnings(rows, {name: column}, open_fields):
                    continue   # a column already taken, or one that does not look like the field
                used.add(column)
                for other in [f for f, c in match.items() if c == column and f != name and f not in sure]:
                    del match[other], how[other]   # code's weaker guess for the same column gives way
                match[name], how[name] = column, "ai"
        readings = run_list.guess_readings(rows, match, flow["inputs"])
        ask = run_list.readings_payload(headers, rows, match, flow["inputs"], skip=set(readings))
        if ask is not None and not note:
            try:
                readings = {**run_list.read_readings(self._ask_running_ai(ask, "run_list_readings"), flow["inputs"]), **readings}
            except RuntimeError:
                pass   # the match is still useful; the person sets the readings by hand
        return {"match": match, "how": how, "readings": readings, "note": note,
                "warnings": list_match.warnings(rows, match, flow["inputs"])}

    def cmd_list_start(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Check every row, then write the list down. Nothing runs until the first step."""
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_list

        flow, headers, rows = self._list_target(payload)
        match = run_list.read_match(payload.get("match"), headers, flow["inputs"])
        readings = run_list.read_readings(payload.get("readings"), flow["inputs"])
        skip, overrides = self._list_choices(payload, rows, flow["inputs"])
        problems = run_list.check(rows, match, flow["inputs"], readings, skip, overrides)
        if problems:
            return {"problems": problems[:20], "problem_rows": len(problems), "problem_numbers": [p["row"] for p in problems]}
        try:
            batch = run_list.open_batch(cr.home() / "lists", str(payload.get("path")), flow["workspace_id"],
                                        flow["skill"], match, restart=bool(payload.get("restart")), readings=readings,
                                        inputs=flow["inputs"], skip=skip, overrides=overrides,
                                        results_dir=cr.saved_files_folder(),
                                        steps_sha=flow.get("steps_sha"), confirm_goals=flow.get("confirm_goals") or [])
        except (run_list.ListError, OSError) as exc:
            raise _CommandError("list_problem", str(exc)) from exc
        saved = _saved_matches()
        saved[f"{flow['workspace_id']}:{flow['skill']}"] = {"headers": headers, "match": match, "readings": readings}
        cr.home().mkdir(parents=True, exist_ok=True)
        (cr.home() / _MATCHES).write_text(json.dumps(saved), encoding="utf-8")
        return {**batch.summary(), "problems": []}

    def cmd_list_schedule(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Run the newest list in a folder at a set time, with Conxa closed. The columns must be the ones just opened."""
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_list
        from conxa_compile.runtime_tool import RuntimeToolError

        flow, headers, _rows = self._list_target(payload)
        folder = Path(str(payload.get("folder") or "")).expanduser()
        if not folder.is_dir():
            raise _CommandError("list_problem", "That folder was not found.")
        cron = str(payload.get("cron") or "")
        # "When a list arrives": the same list run, looked at every five minutes. A list already run sits in the
        # "done" folder and is never run again; nothing waiting is a quiet no-op.
        if cron != _ARRIVAL_CRON and not re.fullmatch(r"\d{1,2} \d{1,2} \* \* (\*|[0-6](,[0-6])*|1-5)", cron):
            raise _CommandError("list_problem", "Pick a time for the list to run.")
        match = run_list.read_match(payload.get("match"), headers, flow["inputs"])
        readings = run_list.read_readings(payload.get("readings"), flow["inputs"])
        try:
            conxa_dir, data_dir = cr.prepare()
            call = cr.call_tool(conxa_dir, data_dir)
            # Choosing the same folder again with another time replaces its schedule: two for one folder would run it twice (BUG-35).
            try:
                for old in json.loads(cr._text(call("list_schedules", {}))).get("schedules") or []:
                    if (old.get("slug") == flow["skill"] and old.get("workspace_id") == flow["workspace_id"]
                            and isinstance(old.get("list"), dict) and old["list"].get("folder") == str(folder)):
                        call("delete_schedule", {"id": str(old["id"])})
            except (ValueError, KeyError, TypeError):
                pass   # a schedule list that cannot be read is no reason to refuse the new one
            reply = call("create_schedule", {
                "slug": flow["skill"], "workspace_id": flow["workspace_id"], "cron": cron,
                "name": f"{flow.get('name') or flow['skill']} – list from {folder.name}",
                "list": {"folder": str(folder), "headers": headers, "match": match, "readings": readings}})
            started = cr.start_scheduler(conxa_dir, data_dir)
        except (cr.ComputerRuntimeError, RuntimeToolError, OSError) as exc:
            raise _CommandError("list_problem", str(exc)) from exc
        if reply.get("isError"):
            raise _CommandError("list_problem", cr._text(reply))
        return {"ok": True, "folder": str(folder), "cron": cron, "running": started}

    def cmd_ai_fix_submit(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Send what an AI did to repair a failed step to the cloud as a new version of this workflow. The steps are built here
        from the AI's actions (compiler/ai_fix.py); the cloud checks that nothing else changed and the admin releases it."""
        import base64
        from conxa_compile import computer_runtime as cr
        from conxa_compile.compiler import ai_fix

        workspace_id, skill = str(payload.get("workspace_id") or ""), str(payload.get("skill") or "")
        first, last = payload.get("first_step"), payload.get("last_step")
        if not (isinstance(first, int) and isinstance(last, int) and 0 <= first <= last):
            raise _CommandError("bad_fix", "Say which step the AI repaired.")
        conxa_dir, _data = cr.prepare()
        found = next((w for w in cr.installed_workflows(conxa_dir) if w["skill"] == skill and w["workspace_id"] == workspace_id), None)
        if found is None:
            raise _CommandError("not_available", "This workflow is no longer shared with you. Press Refresh.")
        current = conxa_dir / "skill-packs" / workspace_id / found["group"] / skill / "current"
        try:
            manifest = json.loads((current / "manifest.json").read_text(encoding="utf-8"))
            document = json.loads((current / "execution.json").read_text(encoding="utf-8"))
            inputs = payload.get("inputs") if isinstance(payload.get("inputs"), dict) else {}
            steps = document.get("steps") if isinstance(document, dict) else document
            if not isinstance(steps, list) or last >= len(steps):
                raise _CommandError("bad_fix", "That step is not in this workflow any more.")
            irreversible = any(isinstance(s, dict) and s.get("destructive") is True for s in steps[first:last + 1])
            new = ai_fix.steps_from_actions(payload.get("actions") or [], inputs, replaces_irreversible=irreversible)
        except (OSError, ValueError) as exc:
            raise _CommandError("bad_fix", f"The fix could not be built: {exc}") from exc
        fixed_steps = [*steps[:first], *new, *steps[last + 1:]]
        fixed = {**document, "steps": fixed_steps} if isinstance(document, dict) else fixed_steps
        body = {
            "skill_slug": skill, "base_version": str(manifest.get("version") or ""), "first_step": first, "last_step": last,
            "execution_json_base64": base64.b64encode(json.dumps(fixed).encode("utf-8")).decode("ascii"),
            "ai_source": str(payload.get("ai_source") or "")[:32], "model": str(payload.get("model") or "")[:80]}
        f = payload.get("failure")
        if isinstance(f, dict) and re.fullmatch(r"[a-z0-9_]{1,40}", str(f.get("code") or "")):   # codes and numbers only, never page text
            body["failure"] = {k: f[k] for k in ("code", "step_index", "run_id", "at", "trigger") if k in f}
        reply = self._cloud_json("/api/v1/workflows/v2/ai-fixes", method="POST", body=body)
        return {"version": reply.get("version"), "released": False, "message": "The fix was sent to your admin to approve."}

    def cmd_list_cut_off(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_list

        return {"lines": run_list.cut_off(cr.home() / "lists")}

    def cmd_list_step(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Run exactly one row. The window calls this again for the next, so it can stop between any two."""
        from conxa_compile import computer_runtime as cr
        from conxa_compile import run_list
        from conxa_compile.runtime_tool import RuntimeToolError

        log_id = _safe_id(payload.get("log_id"), "log_id") if payload.get("log_id") else ""
        # A row waits its turn: opening or running a schedule holds the lock for a moment, and refusing there stopped
        # the whole list (BUG-56). Nothing has run for this row yet, so waiting never runs one twice.
        if not _LOCK.acquire(timeout=_ROW_WAIT_S):
            raise _CommandError("busy", _busy("Another workflow is running. Wait for it to finish."))
        try:
            batch = run_list.Batch.load(cr.home() / "lists", str(payload.get("batch_id") or ""))
            conxa_dir, data_dir = cr.prepare()
            workspace_id, skill = batch.data["workspace_id"], batch.data["skill"]
            found = next((w for w in cr.installed_workflows(conxa_dir)
                          if w["skill"] == skill and w["workspace_id"] == workspace_id), None)
            if found is None:
                raise _CommandError("not_available", "This workflow is no longer shared with you. Press Refresh.")
            sink, active = None, {}
            if log_id:
                active = _ACTIVE[log_id] = {"run_id": None, "stop": cr.call_tool(conxa_dir, data_dir)}
                sink = _log_sink(log_id, rid, active)
            cr.keep_leftovers(data_dir)
            call = cr.call_tool(conxa_dir, data_dir, sink)

            checked = batch.data.get("steps_sha")

            def one_row(values: dict[str, str]) -> dict[str, Any]:
                if checked != found.get("steps_sha"):   # a newer version came in between the check, or two rows
                    return {"ok": False, "kind": "workflow_changed", "not_started": True}
                # A row is a run like any other: the admin sees it start, and it shows under Recent runs.
                self._audit_run("run_started", workspace=workspace_id, skill=skill, trigger="list")
                started = time.time()
                result = cr.run_workflow(call, workspace_id, skill, values, ask=False, trigger="list",
                                         approved=bool(payload.get("approved")), steps_sha=checked,
                                         on_wait=self._wait_note(active, log_id, rid) if sink else None)
                if result.get("ok"):
                    result = {**result, "message": cr.copy_saved_files(result["message"], found["name"])}
                cr.record_run(cr.home(), {
                    "at": started, "workspace_id": workspace_id, "skill": skill, "name": found["name"],
                    "ok": bool(result.get("ok")), "message": str(result.get("message") or "")[:cr.MESSAGE_MAX],
                    "duration_ms": int((time.time() - started) * 1000),
                    **({"kind": result["kind"]} if result.get("kind") else {}),
                    **({"reason": result["reason"]} if result.get("reason") else {}),
                }, steps=cr.step_count(conxa_dir, found))
                return result

            out = batch.step(one_row)
            self._end_log(sink, log_id, rid, out)
            return out
        except (run_list.ListError, cr.ComputerRuntimeError, RuntimeToolError, OSError) as exc:
            raise _CommandError("list_problem", str(exc)) from exc
        finally:
            _ACTIVE.pop(log_id, None)
            _LOCK.release()


_MATCHES = "list-matches.json"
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
    from conxa_compile import run_files

    if not isinstance(raw, list):
        return []
    return [p for p in raw[:run_files.MAX_FILES] if isinstance(p, str) and Path(p).is_file()]


def _saved_matches() -> dict[str, Any]:
    """Which column filled which field last time, per workflow. Column names only, never values."""
    from conxa_compile import computer_runtime as cr

    try:
        found = json.loads((cr.home() / _MATCHES).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return found if isinstance(found, dict) else {}

