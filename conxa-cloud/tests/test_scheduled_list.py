"""A list in a folder runs by itself, row by row, and stops with a reason instead of guessing."""

from __future__ import annotations

import json
import os
import time

import pytest

from conxa_compile.running import computer_runtime as cr
from conxa_compile.running import run_list, scheduled_list

FLOW = [{"workspace_id": "w", "skill": "pay", "name": "Pay", "inputs": [{"name": "invoice"}, {"name": "due"}]}]


@pytest.fixture
def setup(monkeypatch, tmp_path):
    home = tmp_path / "home"
    folder = tmp_path / "inbox"
    folder.mkdir()
    monkeypatch.setattr(cr, "home", lambda: home)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOW)
    monkeypatch.setattr(scheduled_list, "_SETTLED_S", 0)

    def job(**spec):
        body = {"id": "sch_1", "slug": "pay", "workspace_id": "w", "status_file": str(tmp_path / "status.json"),
                "list": {"folder": str(folder), "headers": ["Bill", "Due"], "match": {"invoice": "Bill", "due": "Due"},
                         "readings": {"due": {"kind": "date", "order": "DMY"}}, **spec}}
        path = tmp_path / "job.json"
        path.write_text(json.dumps(body))
        return path

    def status():
        return json.loads((tmp_path / "status.json").read_text())

    return folder, job, status


def _call(replies):
    seen = []

    def call(tool, args):
        seen.append(args)
        reply = replies.pop(0)
        return reply if isinstance(reply, dict) else {"content": [{"type": "text", "text": reply}]}

    call.seen = seen
    return call


def test_the_newest_list_runs_unwatched_row_by_row_and_moves_to_done(setup):
    folder, job, status = setup
    old = folder / "old.csv"
    old.write_text("Bill,Due\nOLD,01/01/2026\n")
    os.utime(old, (time.time() - 99, time.time() - 99))
    (folder / "new.csv").write_text("Bill,Due\nINV-1,05/01/2026\nINV-2,06/01/2026\n")
    call = _call(["Done. a", "Done. b"])
    assert scheduled_list.run(job(), call=call) == 0
    assert [a["inputs"] for a in call.seen] == [{"invoice": "INV-1", "due": "2026-01-05"}, {"invoice": "INV-2", "due": "2026-01-06"}]
    assert all(a["watch"] is False and a["_trigger"] == "scheduled" and a["answer_popups"] is False for a in call.seen)
    assert not (folder / "new.csv").exists() and list((folder / "done").glob("* new.csv")) and list((folder / "done").glob("* new - results.csv"))
    assert (folder / "old.csv").exists(), "only the newest list is taken"
    assert status()["code"] == 0 and status()["done"] == 2


def test_a_folder_with_nothing_new_is_a_quiet_success(setup):
    _folder, job, status = setup
    assert scheduled_list.run(job(), call=_call([])) == 0
    assert status().get("nothing") is True


def test_a_folder_that_is_gone_stops_and_says_so(setup):
    folder, job, status = setup
    folder.rmdir()
    assert scheduled_list.run(job(), call=_call([])) == 3
    assert "isn't there any more" in status()["message"] and not status().get("nothing")


def test_a_column_that_is_gone_stops_before_anything_runs(setup):
    folder, job, status = setup
    (folder / "x.csv").write_text("Bill,Due Date\nINV-1,05/01/2026\n")   # "Due" renamed: never guessed when nobody watches
    call = _call([])
    assert scheduled_list.run(job(), call=call) == 3 and not call.seen
    assert "no column called “Due”" in status()["message"] and (folder / "x.csv").exists()


def test_an_extra_or_moved_column_does_no_harm(setup):
    folder, job, _status = setup
    (folder / "x.csv").write_text("Extra,Due,Bill\n1,05/01/2026,INV-1\n")
    call = _call(["Done."])
    assert scheduled_list.run(job(), call=call) == 0
    assert call.seen[0]["inputs"] == {"invoice": "INV-1", "due": "2026-01-05"}


def test_a_row_with_a_wrong_value_stops_the_list_and_says_why_without_the_value(setup, monkeypatch):
    folder, job, status = setup
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [{**FLOW[0], "inputs": [{"name": "invoice", "label": "PAN"}, {"name": "due"}]}])
    (folder / "x.csv").write_text("Bill,Due\nABCDE123,05/01/2026\n")
    call = _call([])
    assert scheduled_list.run(job(), call=call) == 3 and not call.seen
    message = status()["message"]
    assert "row 1: PAN is not a PAN" in message and "ABCDE123" not in message


def test_a_list_with_untidy_cells_runs_unwatched_with_tidy_values(setup, monkeypatch):
    folder, job, _status = setup
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [{**FLOW[0], "inputs": [{"name": "invoice", "label": "PAN"}, {"name": "due"}]}])
    (folder / "x.csv").write_text("Bill,Due\n abcde 1234-f ,05/01/2026\n")
    call = _call(["Done."])
    assert scheduled_list.run(job(), call=call) == 0
    assert call.seen[0]["inputs"]["invoice"] == "ABCDE1234F"


def test_a_row_that_cannot_be_read_stops_the_whole_list_before_the_first_row(setup):
    folder, job, status = setup
    (folder / "x.csv").write_text("Bill,Due\nINV-1,05/01/2026\nINV-2,31/02/2026\n")
    call = _call([])
    assert scheduled_list.run(job(), call=call) == 3 and not call.seen
    assert "need a look" in status()["message"] and (folder / "x.csv").exists()


def test_a_website_outage_stops_it_at_once_and_a_restart_never_repeats_a_row(setup):
    folder, job, status = setup
    (folder / "x.csv").write_text("Bill,Due\nA,05/01/2026\nB,06/01/2026\nC,07/01/2026\n")
    down = {"content": [{"type": "text", "text": "The app is offline"}], "_meta": {"conxa/failure": {"kind": "fault:network"}}}

    def call(tool, args):
        call.seen.append(args["inputs"]["invoice"])
        return down if len(call.seen) == 2 else {"content": [{"type": "text", "text": "Done. ok"}]}

    call.seen = []
    assert scheduled_list.run(job(), call=call) == 3
    assert call.seen == ["A", "B"] and "not answering" in status()["message"] and (folder / "x.csv").exists()
    again = _call(["Done. c"])
    assert scheduled_list.run(job(), call=again) == 1, "B did not finish, and it is not tried again"
    assert [a["inputs"]["invoice"] for a in again.seen] == ["C"]


def test_a_workflow_that_asks_a_question_stops_the_list(setup):
    folder, job, status = setup
    (folder / "x.csv").write_text("Bill,Due\nA,05/01/2026\nB,06/01/2026\n")
    ask = {"content": [], "_meta": {"conxa/fork": {"step_index": 2, "title": "t", "message": "m", "choices": ["x"]}}}
    assert scheduled_list.run(job(), call=_call([ask])) == 3
    assert "asked a question" in status()["message"]


def test_a_list_is_scheduled_from_the_app_with_its_columns_and_readings(monkeypatch, tmp_path):
    from handler_parts import MyWorkflows as MyWorkflowsMixin
    from handlers.protocol import _CommandError

    sent: list = []
    monkeypatch.setattr(cr, "home", lambda: tmp_path / "home")
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOW)
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: True)
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: sent.append((tool, args)) or {"content": []})
    sample = tmp_path / "sample.csv"
    sample.write_text("Bill,Due\nINV-1,31/12/2026\n", encoding="utf-8")
    inbox = tmp_path / "inbox"
    inbox.mkdir()
    who = {"path": str(sample), "workspace_id": "w", "skill": "pay", "folder": str(inbox),
           "match": {"invoice": "Bill", "due": "Due"}, "readings": {"due": {"kind": "date", "order": "DMY"}}}
    app = MyWorkflowsMixin()

    got = app.cmd_list_schedule({**who, "cron": "30 8 * * 1-5"}, "1")
    assert got["running"] is True
    tool, args = next(t for t in sent if t[0] == "create_schedule")
    assert tool == "create_schedule" and args["cron"] == "30 8 * * 1-5" and args["slug"] == "pay"
    assert args["list"] == {"folder": str(inbox), "headers": ["Bill", "Due"], "match": who["match"], "readings": who["readings"]}

    with pytest.raises(_CommandError):   # a time Conxa did not offer is refused, never passed on
        app.cmd_list_schedule({**who, "cron": "* * * * *"}, "2")
    with pytest.raises(_CommandError):
        app.cmd_list_schedule({**who, "cron": "0 8 * * *", "folder": str(tmp_path / "nowhere")}, "3")


def test_a_row_conxa_closed_under_is_named_and_never_run_again(setup):
    folder, job, status = setup
    file = folder / "x.csv"
    file.write_text("Bill,Due\nA,05/01/2026\nB,06/01/2026\nC,07/01/2026\n")
    spec = json.loads(job().read_text())["list"]
    batch = run_list.open_batch(cr.home() / "lists", file, "w", "pay", spec["match"], readings=spec["readings"])
    batch.data["rows"] = {"1": {"state": "done"}, "2": {"state": "started"}}
    batch._save()
    call = _call(["Done. c"])
    assert scheduled_list.run(job(), call=call) == 1
    assert [a["inputs"]["invoice"] for a in call.seen] == ["C"]
    assert "Row 3 " in status()["message"] and "may or may not have run" in status()["message"]
    assert not file.exists() and list((folder / "done").glob("* x.csv"))


def test_a_file_still_being_saved_is_left_for_next_time(setup, monkeypatch):
    folder, job, status = setup
    file = folder / "x.csv"
    file.write_text("Bill,Due\nA,05/01/2026\n")
    monkeypatch.setattr(scheduled_list, "_SETTLED_S", 60)
    monkeypatch.setattr(scheduled_list.time, "sleep", lambda s: file.write_text("Bill,Due\nA,05/01/2026\nB,06/01/2026\n"))
    call = _call([])
    assert scheduled_list.run(job(), call=call) == 3 and not call.seen
    assert "still being saved" in status()["message"] and file.exists()


def test_a_file_another_program_holds_open_is_said_not_crashed_on(setup, monkeypatch):
    folder, job, status = setup
    (folder / "x.csv").write_text("Bill,Due\nA,05/01/2026\n")
    real = os.replace

    def held(source, target):
        if str(source).endswith("x.csv"):
            raise PermissionError("in use")
        return real(source, target)

    monkeypatch.setattr(scheduled_list.os, "replace", held)
    assert scheduled_list.run(job(), call=_call(["Done. a"])) == 3
    assert "could not be moved" in status()["message"] and (folder / "x.csv").exists()


def test_the_same_list_dropped_again_is_not_run_and_is_not_called_finished(setup):
    folder, job, status = setup
    text = "Bill,Due\nA,05/01/2026\nB,06/01/2026\n"
    (folder / "x.csv").write_text(text)
    assert scheduled_list.run(job(), call=_call(["Done. a", "Done. b"])) == 0
    (folder / "x.csv").write_text(text)
    call = _call([])
    assert scheduled_list.run(job(), call=call) == 3 and not call.seen
    assert "already run" in status()["message"] and "start over" in status()["message"]
    assert not (folder / "x.csv").exists(), "the duplicate is put away, not met again next time"
    (folder / "x.csv").write_text("Bill,Due\nC,07/01/2026\n")
    assert scheduled_list.run(job(), call=_call(["Done. c"])) == 0, "a different list still runs"


def test_choosing_the_same_folder_again_replaces_its_schedule(monkeypatch, tmp_path):
    # BUG-35: a second schedule for one folder would run its list twice.
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    inbox = tmp_path / "inbox"
    inbox.mkdir()
    sent: list = []

    def call(tool, args):
        sent.append(tool)
        if tool == "list_schedules":
            text = json.dumps({"schedules": [
                {"id": "old", "slug": "pay", "workspace_id": "w", "list": {"folder": str(inbox)}},
                {"id": "other", "slug": "pay", "workspace_id": "w", "list": {"folder": str(tmp_path / "else")}}]})
            return {"content": [{"type": "text", "text": text}]}
        return {"content": []}

    monkeypatch.setattr(cr, "home", lambda: tmp_path / "home")
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOW)
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: True)
    monkeypatch.setattr(cr, "call_tool", lambda *a: call)
    sample = tmp_path / "sample.csv"
    sample.write_text("Bill,Due\nINV-1,31/12/2026\n", encoding="utf-8")
    deleted: list = []
    inner = call
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: (deleted.append(args["id"]) if tool == "delete_schedule" else None) or inner(tool, args))
    MyWorkflowsMixin().cmd_list_schedule({"path": str(sample), "workspace_id": "w", "skill": "pay", "folder": str(inbox),
                                          "match": {"invoice": "Bill", "due": "Due"}, "readings": {}, "cron": "0 8 * * *"}, "1")
    assert deleted == ["old"] and sent[-1] == "create_schedule"


def _signed_out(**meta):
    """The engine's answer when a site's saved sign-in is gone. ``not_started``: it looked before the first step."""
    return {"content": [{"type": "text", "text": "Salesforce is not signed in"}],
            "_meta": {"conxa/session_expired": {"apps": [{"name": "Salesforce"}], **meta}}}


def test_md_20_a_list_nobody_is_signed_in_for_spends_no_row_and_alerts_once(setup):
    folder, job, status = setup
    (folder / "new.csv").write_text("Bill,Due\nINV-1,05/01/2026\nINV-2,06/01/2026\n")
    for tick in range(3):   # "when a new list arrives" looks every five minutes
        assert scheduled_list.run(job(), call=_call([_signed_out(not_started=True)])) == 3
        assert "sign in to Salesforce" in status()["message"]
        assert bool(status().get("nothing")) == (tick > 0)   # `nothing`: no notice and no line under Recent runs
        assert (status()["failed"], status()["done"]) == (0, 0)
    call = _call(["Done. a", "Done. b"])   # signed in
    assert scheduled_list.run(job(), call=call) == 0
    assert [a["inputs"]["invoice"] for a in call.seen] == ["INV-1", "INV-2"]


def test_md_20_a_row_that_may_have_started_stays_spent_and_the_alert_is_not_repeated(setup):
    folder, job, status = setup
    (folder / "new.csv").write_text("Bill,Due\nINV-1,05/01/2026\nINV-2,06/01/2026\n")
    assert scheduled_list.run(job(), call=_call([_signed_out(step_index=2)])) == 3   # lost part-way through row 1
    assert status()["failed"] == 1 and not status().get("nothing")
    assert scheduled_list.run(job(), call=_call([_signed_out(not_started=True)])) == 3
    assert status()["failed"] == 1 and status()["nothing"] is True
    call = _call(["Done. b"])
    assert scheduled_list.run(job(), call=call) == 1   # INV-1 is never run again
    assert [a["inputs"]["invoice"] for a in call.seen] == ["INV-2"]


def test_md_20_a_sign_in_window_closed_before_the_first_step_keeps_the_row(setup):
    got = cr.run_workflow(_after_sign_in_wait(
        {"state": "failed", "summary": "Authentication failed or was cancelled.",
         "sign_in": {"apps": [{"name": "Salesforce"}], "not_started": True}}), "w", "pay", {}, ask=False)
    assert got["not_started"] is True and got["kind"] == "sign_in"


def _after_sign_in_wait(*statuses):
    """An engine that waits for a sign-in and then reports each of ``statuses`` / replies in turn."""
    said = lambda text, **extra: {"content": [{"type": "text", "text": text}], **extra}
    replies = [said("Authentication required", _meta={"conxa/awaiting_auth": {"run_id": "r_1", "apps": ["Salesforce"]}}),
               *(s if "content" in s else said(json.dumps({"run_id": "r_1", **s})) for s in statuses)]
    return _call(replies)


def test_a_row_refused_again_after_the_sign_in_wait_stops_the_list_from_the_recorded_failure():
    # The second look refuses too: the summary does not start "Authentication failed", the record still says why.
    for step, not_started in ((None, True), (2, False)):
        got = cr.run_workflow(_after_sign_in_wait(
            {"state": "failed", "summary": "Salesforce is not signed in.",
             "sign_in": {"step_index": step, "apps": [{"name": "Salesforce"}], **({"not_started": True} if not_started else {})}}),
            "w", "pay", {}, ask=False)
        assert got["kind"] == "sign_in" and got["apps"] == ["Salesforce"] and got.get("not_started", False) is not_started
        assert ("did not start" in got["reason"]) is not_started


def test_a_sign_in_window_that_did_not_open_is_not_blamed_on_the_person(tmp_path):
    reply = {"content": [{"type": "text", "text": "browserType.launch: Executable doesn't exist"}],
             "_meta": {"conxa/session_expired": {"apps": [{"name": "Salesforce"}], "not_started": True, "launch_failed": True}}}
    got = cr.run_workflow(_call([reply]), "w", "pay", {}, ask=False)
    assert got["launch_failed"] is True and "could not open" in got["reason"]
    path = tmp_path / "bills.csv"
    path.write_text("Bill\nINV-1\n")
    batch = run_list.open_batch(tmp_path / "lists", path, "w", "pay", {"invoice": "Bill"})
    stopped = batch.step(lambda v: got)["stopped"]
    assert "could not open the window to sign in to Salesforce" in stopped and "browserType" not in stopped


_CONFIRM = {"step_index": 3, "goal": "go ahead?", "allowed": [],
            "answer_schema": {"type": "object", "properties": {"confirmed": {"type": "boolean", "enum": [True]}},
                              "required": ["confirmed"]}}


def test_the_lists_yes_reaches_the_confirm_step_of_a_row_that_waited_for_a_sign_in():
    done = {"content": [{"type": "text", "text": "Done."}]}
    call = _after_sign_in_wait({"state": "paused", "summary": "Execution paused at step 4", "pause": {"conxa/agent_span": _CONFIRM}}, done)
    assert cr.run_workflow(call, "w", "pay", {}, ask=False, approved=True)["ok"] is True
    assert call.seen[-1]["resume_from"] == 3 and call.seen[-1]["span_actions"]["3"]["answer"] == {"confirmed": True}
    # A part an AI does is never covered by the yes: the row is closed, not answered.
    ai = {**_CONFIRM, "allowed": ["click"]}
    call = _after_sign_in_wait({"state": "paused", "summary": "Execution paused at step 4", "pause": {"conxa/agent_span": ai}},
                               {"content": []})
    assert cr.run_workflow(call, "w", "pay", {}, ask=False, approved=True)["ok"] is False
    assert not any("span_actions" in a for a in call.seen)
