"""My workflows: what the admin released to this person, downloaded to this computer and run here."""

from __future__ import annotations

import json
import os
import re
import threading
import time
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
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import notices
        from conxa_compile import own_copies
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
        from conxa_compile.running import notices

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
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.packaging.runtime_tool import RuntimeToolError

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
        from conxa_compile.running import computer_runtime as cr

        return cr.impact(cr.home())

    def cmd_my_workflow_history(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        return {"runs": self._run_history()}

    def cmd_my_run_report(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """One run's log as text for "Report this problem". Shown to the person first; this sends nothing."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_report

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
        from conxa_compile.running import computer_runtime as cr

        cut = cr.settle_interrupted(cr.home())
        if cut:   # the audit trail has its start line; this is its end (PA-13)
            self._audit_run("run_finished", workspace=cut.get("workspace_id") or "", skill=cut["skill"], result="failed", reason="interrupted", kind="interrupted")
        return cr.waiting_history(cr.home())

    # ── chat on the Running AI (conxa_compile/running/run_chat.py) ───────────────

    _WAIT_REPORTED: set[str] = set()

    # ── one workflow, once per row of a spreadsheet (conxa_compile/running/run_list.py) ──

    def cmd_ai_fix_submit(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Send what an AI did to repair a failed step to the cloud as a new version of this workflow. The steps are built here
        from the AI's actions (compiler/ai_fix.py); the cloud checks that nothing else changed and the admin releases it."""
        import base64
        from conxa_compile.running import computer_runtime as cr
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
