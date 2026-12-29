"""A list of clients run through a workflow, end to end, in the six situations that matter: the data is clean,
untidy, or untidy with columns named differently, each with the AI off and with it on. In every one the workflow
must be given the same clean values, and a row must never run twice."""

from __future__ import annotations

import json

import pytest

FLOW = {"workspace_id": "w", "skill": "file", "name": "File return",
        "inputs": [{"name": "client_name", "label": "Client name"}, {"name": "pan", "label": "PAN"},
                   {"name": "email", "optional": True}, {"name": "password", "sensitive": True, "optional": True}]}
WANT = [{"client_name": "Ram Traders", "pan": "ABCDE1234F", "email": "ram@firm.in"},
        {"client_name": "Sita & Co", "pan": "FGHIJ5678K", "email": "sita@firm.in"}]

CLEAN = "Client name,PAN,email\nRam Traders,ABCDE1234F,ram@firm.in\nSita & Co,FGHIJ5678K,sita@firm.in\n"
UNTIDY_ROWS = "  Ram  Traders ,abcde 1234-f,Ram@Firm.IN \nSita & Co,FGHIJ5678K​ ,sita@firm.in\n"
UNTIDY = "Client name,PAN,email\n" + UNTIDY_ROWS
ODD_NAMES = "Name of Assessee,Permanent Account Number,Mail ID\n" + UNTIDY_ROWS
UNKNOWN_NAMES = "Alpha,Beta,Gamma\n" + UNTIDY_ROWS   # code can tell Beta and Gamma by their contents, not Alpha


@pytest.fixture
def app(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    sent, asked = [], []
    monkeypatch.setattr(cr, "home", lambda: tmp_path / "home")
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [FLOW])
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: sent.append(args["inputs"]) or {"content": [{"type": "text", "text": "Done."}]})
    app = MyWorkflowsMixin()
    app.asked = asked
    app.sent = sent
    app._ask_running_ai = lambda payload, task: asked.append((task, json.dumps(payload))) or {"client_name": "Alpha"}
    return app


def _run(app, tmp_path, text, ai):
    path = tmp_path / "clients.csv"
    path.write_text(text, encoding="utf-8")
    who = {"path": str(path), "workspace_id": "w", "skill": "file"}
    opened = app.cmd_list_open(who, "1")
    match = opened["match"]
    if ai and not {"client_name", "pan"} <= match.keys():   # the person pressed "Let AI suggest"
        match = app.cmd_list_suggest(who, "2")["match"]
    if "client_name" not in match:   # no AI: the person picks the column in the dropdown
        match = {**match, "client_name": "Alpha"}
    batch = app.cmd_list_start({**who, "match": match}, "3")
    assert batch["problems"] == []
    while app.cmd_list_step({"batch_id": batch["batch_id"]}, "4")["remaining"] > 0:
        pass
    return who, match, batch


@pytest.mark.parametrize("ai", [False, True], ids=["no-ai", "ai"])
@pytest.mark.parametrize("text,ai_needed", [(CLEAN, False), (UNTIDY, False), (ODD_NAMES, False), (UNKNOWN_NAMES, True)],
                         ids=["clean", "untidy", "untidy-odd-names", "untidy-unknown-names"])
def test_the_workflow_gets_the_same_clean_values_every_time(app, tmp_path, text, ai_needed, ai):
    _run(app, tmp_path, text, ai)
    assert [{k: v for k, v in got.items() if k != "password"} for got in app.sent] == WANT
    # The AI is used only when asked, only where code could not tell, and never with a secret column.
    assert len(app.asked) == (1 if ai and ai_needed else 0)
    assert all("hunter2" not in payload for _task, payload in app.asked)


def test_a_secret_column_never_reaches_the_ai(app, tmp_path):
    text = "Alpha,Beta,Gamma,Password\n" + UNTIDY_ROWS.replace("\n", ",hunter2\n")
    path = tmp_path / "clients.csv"
    path.write_text(text, encoding="utf-8")
    who = {"path": str(path), "workspace_id": "w", "skill": "file"}
    app.cmd_list_suggest(who, "1")
    assert app.asked and all("hunter2" not in payload for _task, payload in app.asked)


@pytest.mark.parametrize("text", [CLEAN, UNTIDY, ODD_NAMES])
def test_a_row_never_runs_twice_however_often_the_list_is_opened(app, tmp_path, text):
    who, match, _ = _run(app, tmp_path, text, ai=False)
    again = app.cmd_list_start({**who, "match": match}, "9")
    assert again["remaining"] == 0
    assert len(app.sent) == 2


def test_a_row_with_a_wrong_pan_is_fixed_in_the_app_and_runs_with_the_typed_value(app, tmp_path):
    path = tmp_path / "clients.csv"
    path.write_text("Client name,PAN\nRam Traders,ABCDE123\nSita & Co,FGHIJ5678K\n", encoding="utf-8")
    who = {"path": str(path), "workspace_id": "w", "skill": "file", "match": {"client_name": "Client name", "pan": "PAN"}}
    stopped = app.cmd_list_start(who, "1")
    assert stopped["problem_numbers"] == [1] and "PAN" in stopped["problems"][0]["invalid"][0]["reason"] and app.sent == []

    batch = app.cmd_list_start({**who, "overrides": {"1": {"pan": " abcde 1234-f"}}, "skip_rows": []}, "2")
    while app.cmd_list_step({"batch_id": batch["batch_id"]}, "3")["remaining"] > 0:
        pass
    assert [s["pan"] for s in app.sent] == ["ABCDE1234F", "FGHIJ5678K"]


def test_leaving_a_bad_row_out_runs_the_rest_and_says_so(app, tmp_path):
    path = tmp_path / "clients.csv"
    path.write_text("Client name,PAN\nRam Traders,ABCDE123\nSita & Co,FGHIJ5678K\n", encoding="utf-8")
    who = {"path": str(path), "workspace_id": "w", "skill": "file", "match": {"client_name": "Client name", "pan": "PAN"}}
    batch = app.cmd_list_start({**who, "skip_rows": [1]}, "1")
    last = {}
    while (last := app.cmd_list_step({"batch_id": batch["batch_id"]}, "2"))["remaining"] > 0:
        pass
    assert [s["client_name"] for s in app.sent] == ["Sita & Co"] and last["skipped"] == 1 and last["done"] == 1


def test_a_list_row_waits_for_a_short_hold_on_the_computer_instead_of_stopping_the_list():
    """BUG-56: looking at or running a schedule holds the computer's run lock for a moment; a row waits for it."""
    import threading

    from handler_parts import MyWorkflows
    from handlers import my_workflows as mw

    mw._LOCK.acquire()
    threading.Timer(0.3, mw._LOCK.release).start()
    with pytest.raises(mw._CommandError) as said:
        MyWorkflows().cmd_list_step({"batch_id": "nothing"}, "1")
    assert said.value.code != "busy"
