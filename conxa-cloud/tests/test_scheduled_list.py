"""A list in a folder runs by itself, row by row, and stops with a reason instead of guessing."""

from __future__ import annotations

import json
import os
import time

import pytest

from conxa_compile import computer_runtime as cr
from conxa_compile import run_list, scheduled_list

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
    from handlers.my_workflows import MyWorkflowsMixin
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
    assert "Row 2 " in status()["message"] and "may or may not have run" in status()["message"]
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
    from handlers.my_workflows import MyWorkflowsMixin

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
