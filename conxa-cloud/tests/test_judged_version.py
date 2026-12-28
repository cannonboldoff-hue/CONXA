"""PG-35: a workflow judged before it ran (a checked list, Auto approve) runs exactly the steps that were judged."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from conxa_compile.running import computer_runtime as cr
from handler_parts import MyWorkflows
from handlers import my_workflows, run_chat_flow

ENGINE = Path(__file__).resolve().parents[2] / "runtime" / "app" / "server.js"
GOAL = "Send the payment"
CONFIRM = {"type": "agent_span", "goal": GOAL, "allowed": [], "answer": {"schema": {
    "type": "object", "properties": {"confirmed": {"type": "boolean", "enum": [True]}}, "required": ["confirmed"]}}}


def _said(text: str) -> dict:
    return {"content": [{"type": "text", "text": text}]}


@pytest.fixture
def app(monkeypatch, tmp_path):
    """One installed workflow, a list of three rows, and an engine that answers from ``replies`` ("Done." when empty)."""
    home = tmp_path / "home"
    monkeypatch.setattr(cr, "home", lambda: home)
    monkeypatch.setattr(cr, "prepare", lambda: (home / ".conxa", home / "data"))
    monkeypatch.setattr(cr, "saved_files_folder", lambda: tmp_path / "out")
    monkeypatch.setattr(my_workflows, "_emit_event", lambda *a, **k: None)
    monkeypatch.setattr(run_chat_flow, "_emit_event", lambda *a, **k: None)
    pack = home / ".conxa" / "skill-packs" / "w"
    current = pack / "_default" / "pay" / "current"
    current.mkdir(parents=True)
    (pack / "pack.json").write_text('{"skills": ["pay"]}', encoding="utf-8")
    (current / "manifest.json").write_text('{"name": "Pay", "version": "1"}', encoding="utf-8")
    (current / "inputs.json").write_text('{"inputs": [{"name": "n"}]}', encoding="utf-8")
    (tmp_path / "bills.csv").write_text("n\nA\nB\nC\n", encoding="utf-8")

    mixin = MyWorkflows()
    mixin.sent, mixin.replies = [], []
    mixin._audit_run = lambda *a, **k: None
    mixin._notify_run = lambda *a, **k: None
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: mixin.sent.append(args) or (
        mixin.replies.pop(0) if mixin.replies else _said("Done.")))
    mixin.install = lambda steps: (current / "execution.json").write_text(json.dumps(steps), encoding="utf-8")
    mixin.install([{"type": "click"}])
    mixin.check = lambda: mixin.cmd_list_start({"path": str(tmp_path / "bills.csv"), "workspace_id": "w", "skill": "pay", "match": {"n": "n"}}, "1")
    return mixin


def test_a_list_stops_when_the_workflow_changed_between_rows_and_carries_on_after_a_new_check(app):
    app.install([CONFIRM])
    batch = app.check()
    assert batch["confirm_goals"] == [GOAL]
    step = lambda: app.cmd_list_step({"batch_id": batch["batch_id"], "approved": True}, "2")  # noqa: E731
    assert step()["done"] == 1
    app.install([{"type": "click", "destructive": True}, {**CONFIRM, "goal": "Delete the customer"}])
    got = step()
    assert len(app.sent) == 1 and got["remaining"] == 2   # the changed steps never ran and the row is not spent
    assert got["stopped"] == "Stopped before row 3: this workflow changed. Check the list again."
    again = app.check()
    assert again["batch_id"] == batch["batch_id"] and again["confirm_goals"] == ["Delete the customer"]
    assert step()["done"] == 2 and [s["inputs"]["n"] for s in app.sent] == ["A", "B"]


def test_a_list_row_the_engine_refused_because_its_own_sync_changed_the_workflow_is_not_spent(app):
    batch = app.check()
    app.replies = [_said(cr._CHANGED_BEFORE)]
    got = app.cmd_list_step({"batch_id": batch["batch_id"]}, "2")
    assert app.sent[0]["_steps_sha"] == cr.installed_workflows(cr.home() / ".conxa")[0]["steps_sha"]
    assert got["remaining"] == 3 and got["failed"] == 0 and "Check the list again" in got["stopped"]


def test_a_row_whose_run_had_started_stays_written_down(app):
    batch = app.check()
    app.replies = [_said(f"{cr._CHANGED_WHILE} Some steps may already be done.")]
    got = app.cmd_list_step({"batch_id": batch["batch_id"]}, "2")
    assert got["failed"] == 1 and got["remaining"] == 2


def test_only_a_run_nobody_pressed_for_is_held_to_the_steps_that_were_judged(app):
    run = {"workspace_id": "w", "skill": "pay", "inputs": {"n": "A"}}
    app.replies = [_said(cr._CHANGED_BEFORE)]
    got = app.cmd_my_workflow_run({**run, "auto": True}, "1")
    assert app.sent[0]["_steps_sha"] and got["ok"] is False and "Nothing was run" in got["reason"]
    assert app.cmd_my_workflow_run(run, "2")["ok"] and "_steps_sha" not in app.sent[1]


def test_a_scheduled_run_takes_the_version_installed_when_it_runs():
    sent = []
    cr.run_workflow(lambda _t, args: sent.append(args) or _said("Done."), "w", "pay", {}, attended=False)
    assert "_steps_sha" not in sent[0]


def test_a_refusal_after_a_sign_in_wait_is_read_the_same_way():
    replies = [{**_said("Authentication required"), "_meta": {"conxa/awaiting_auth": {"run_id": "r_1"}}},
               _said(json.dumps({"state": "failed", "summary": cr._CHANGED_BEFORE}))]
    got = cr.run_workflow(lambda *_: replies.pop(0), "w", "pay", {}, ask=False, steps_sha="x")
    assert got["kind"] == "workflow_changed" and got["not_started"]


def test_the_app_and_the_engine_use_the_same_words():
    source = ENGINE.read_text(encoding="utf-8")
    assert f'err("{cr._CHANGED_BEFORE}")' in source and f'err("{cr._CHANGED_WHILE} ' in source
