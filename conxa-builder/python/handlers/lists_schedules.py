"""Schedules and running a workflow once per row of a list."""

from __future__ import annotations

import json
import logging
import re
import time
from pathlib import Path
from typing import Any

from handlers.protocol import _CommandError, _safe_id
from handlers.my_workflows import _ACTIVE, _LOCK, _busy, _log_sink

logger = logging.getLogger(__name__)


_ARRIVAL_CRON = "*/5 * * * *"
_ROW_WAIT_S = 600
_MATCHES = "list-matches.json"


def _saved_matches() -> dict[str, Any]:
    """Which column filled which field last time, per workflow. Column names only, never values."""
    from conxa_compile.running import computer_runtime as cr

    try:
        found = json.loads((cr.home() / _MATCHES).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return found if isinstance(found, dict) else {}


class ListsSchedulesMixin:
    """Schedules and running a workflow once per row of a list."""

    def cmd_my_workflow_schedule(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_chat
        from conxa_compile.packaging.runtime_tool import RuntimeToolError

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
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_chat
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
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.packaging.runtime_tool import RuntimeToolError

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

    def _list_target(self, payload: dict[str, Any]):
        """The installed workflow and the file's table, or a plain refusal."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_list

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
        from conxa_compile.running import chat_model, list_match, run_files, run_list

        flow, headers, rows = self._list_target(payload)
        from_folder = Path(str(payload.get("path") or "")).parent.name == run_files.FOLDER_LISTS
        if from_folder:   # the size-and-date column is never a choice for a field
            headers = [h for h in headers if h != run_files.VERSION_COLUMN]
            rows = [{h: r[h] for h in headers} for r in rows]
        saved = {} if from_folder else _saved_matches().get(f"{flow['workspace_id']}:{flow['skill']}") or {}
        if from_folder:   # Conxa wrote this list itself: its columns are the field names, and nothing is guessed
            match = {f["name"]: f["name"] for f in flow["inputs"] if f["name"] in headers}
            how, known = dict.fromkeys(match, "name"), False
        else:
            match, how, known = list_match.code_match(headers, rows, flow["inputs"], saved)
        # What code could not match, the small model on this computer may suggest. It is asked once for a file and a
        # workflow, not again after every answer.
        guesses: dict[str, str] = {}
        unmatched = [f for f in flow["inputs"] if f["name"] not in match]
        free = [h for h in headers if h not in match.values()]
        if not known and not from_folder and unmatched and free and rows:
            key = json.dumps([flow["workspace_id"], flow["skill"], headers, rows[0]])
            cache = self.__dict__.setdefault("_column_guesses", {})
            try:
                if key not in cache:
                    cache[key] = chat_model.columns(free, rows[0], unmatched)
                guesses = cache[key]
            except Exception:  # no model on this computer: the person is simply asked
                logger.warning("column suggestion failed", exc_info=True)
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
        for name, column in guesses.items():
            if name not in match and name not in picks and column not in match.values():
                match[name], how[name] = column, "model"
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
        return {"from_folder": from_folder, "headers": headers, "rows": len(rows), # A folder list's rows are known by their file's name, here as in the counts.
                "lines": [Path(r[headers[0]]).name for r in rows] if from_folder else run_list.line_numbers(path), "sha": sha,
                "sample": rows[:3], "match": match,
                "matched_by": "saved" if known or from_folder else "names",   # a folder list asks about no optional field
                # "saved", "name" (sure), or "similar" / "values" / "model" (a guess the person should look at).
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
        from conxa_compile.running import list_match, run_list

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
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_files, run_list

        flow, headers, rows = self._list_target(payload)
        match = run_list.read_match(payload.get("match"), headers, flow["inputs"])
        if Path(str(payload.get("path"))).parent.name == run_files.FOLDER_LISTS:
            match = {name: column for name, column in match.items() if column != run_files.VERSION_COLUMN}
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
        if Path(str(payload.get("path"))).parent.name != run_files.FOLDER_LISTS:   # a folder's list says nothing about the person's own files
            saved = _saved_matches()
            saved[f"{flow['workspace_id']}:{flow['skill']}"] = {"headers": headers, "match": match, "readings": readings}
            cr.home().mkdir(parents=True, exist_ok=True)
            (cr.home() / _MATCHES).write_text(json.dumps(saved), encoding="utf-8")
        return {**batch.summary(), "problems": []}

    def cmd_list_schedule(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Run the newest list in a folder at a set time, with Conxa closed. The columns must be the ones just opened."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_list
        from conxa_compile.packaging.runtime_tool import RuntimeToolError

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

    def cmd_list_cut_off(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_list

        return {"lines": run_list.cut_off(cr.home() / "lists")}

    def cmd_list_step(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Run exactly one row. The window calls this again for the next, so it can stop between any two."""
        from conxa_compile.running import computer_runtime as cr
        from conxa_compile.running import run_list
        from conxa_compile.packaging.runtime_tool import RuntimeToolError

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
