"""Chat read on this computer by the small bundled model: no message leaves the computer, and a guess never runs itself."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from conxa_compile.running import chat_model, run_chat

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "run_chat_cases.json").read_text(encoding="utf-8"))
FLOWS = FIXTURE["workflows"] + [
    {"workspace_id": "w1", "skill": "daily", "name": "Daily sales report", "inputs": []},
    {"workspace_id": "w1", "skill": "leave", "name": "Apply leave",
     "inputs": [{"name": "employee_name"}, {"name": "start_date"}, {"name": "reason", "optional": True}]},
]


def _ask(message, flows=FLOWS):
    return run_chat.once_if_asked(run_chat.read(chat_model.answer(message, flows), flows), message)


@pytest.mark.parametrize("case", [c for c in FIXTURE["cases"] if c["say"] != "run the invoice workflow"], ids=lambda c: c["say"])
def test_the_chat_cases(case):
    want, got = case["expect"], _ask(case["say"], FIXTURE["workflows"])
    assert got["tool"] == want["tool"], got
    if "workflow" in want:
        assert got["skill"] == FIXTURE["workflows"][want["workflow"] - 1]["skill"]
        assert got["inputs"] == want.get("inputs", {}) and got.get("cron") == want.get("cron")


@pytest.mark.parametrize("message, cron", [
    ("run the month report every day at 6:30 pm", "30 18 * * *"),
    ("download the month report every monday and thursday at 9am", "0 9 * * 1,4"),
    ("download the month report every weekday at 8 in the evening", "0 20 * * 1-5"),
    ("download the month report on the 5th of every month at 10", "0 10 5 * *"),
    ("download the month report every 30 minutes", "*/30 * * * *"),
    ("download the month report every 45 minutes", ""),        # cron cannot say it: asked for instead
    ("download the month report every monday", ""),            # no time said: asked for, never made up
    ("download the month report at 6 pm", ""),                 # no day said
    ("roz subah 9 baje month report download karna", "0 9 * * *"),
    ("schedule Daily sales report", ""),
    ("download the Monday month report every day at 9", "0 9 * * *"),
    ("schedule Daily sales report every friday at 12 am", "0 0 * * 5"),
])
def test_when_is_read_by_code(message, cron):
    got = _ask(message)
    assert (got["tool"], got["cron"]) == ("schedule", cron), got


def test_values_stay_with_a_schedule_and_its_day_is_not_a_value():
    got = _ask("pay invoice 4411 for 250 every monday at 8")
    assert (got["tool"], got["cron"], got["inputs"]) == ("schedule", "0 8 * * 1", {"invoice_number": "4411", "amount": "250"})


def test_tomorrow_is_one_run_or_a_value():
    assert _ask("download the month report tomorrow at 9")["when"].startswith("once, on ")
    got = _ask("set up a new hire Maria Lopez starting tomorrow")
    assert (got["tool"], got["inputs"]) == ("run", {"full_name": "Maria Lopez", "start_date": "tomorrow"})


def test_a_name_with_daily_in_it_is_not_a_timetable():
    assert (_ask("run Daily sales report")["tool"], _ask("run Daily sales report")["skill"]) == ("run", "daily")


def test_a_line_of_work_keeps_each_steps_values():
    got = _ask("pay invoice 77 for 900 then download the month report")
    assert [(r["skill"], r["inputs"]) for r in got["runs"]] == [
        ("pay-invoice", {"invoice_number": "77", "amount": "900"}), ("month-report", {})]


@pytest.mark.parametrize("message, sure", [
    ("download the month report", True),
    ("please run Download the month report", True),
    ("pay invoice 4411 for 250", True),
    ("don't download the month report", False),
    ("delete Download the month report", False),
    ("what does Download the month report do", False),
    ("pay invoice 12 amount 500, invoice 13 amount 600", False),   # part of it was not used
])
def test_only_a_message_with_nothing_left_over_may_run_by_itself(message, sure):
    got = chat_model.answer(message, FLOWS)
    assert got["tool"] == "run" and got["sure"] is sure, got


def test_words_that_fit_two_workflows_wait_for_a_press():
    flows = [{"workspace_id": "w", "skill": s, "name": f"{s} create repo", "inputs": [{"name": "repository_name"}]} for s in ("W7", "W7b")]
    assert chat_model.answer("create repo called demo-one", flows)["sure"] is False
    assert chat_model.answer("run W7b create repo", flows) == {"tool": "run", "workflow": 2, "inputs": {}, "sure": True}


def test_two_workflows_with_one_name_are_never_picked_between():
    twins = [{"workspace_id": w, "skill": "s", "name": "Pay an invoice", "inputs": []} for w in ("a", "b")]
    assert _ask("pay an invoice", twins) == {"tool": "help"}


def test_a_password_is_not_looked_for():
    assert "password" not in _ask("set up a new hire Maria Lopez starting 2026-01-05 password hunter2")["inputs"]


def test_a_chat_turn_asks_no_ai_and_no_cloud(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr
    from handler_parts import MyWorkflows

    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOWS)

    def boom(*_a, **_k):
        raise AssertionError("chat asked an AI or the cloud")

    app = MyWorkflows()
    app._ask_running_ai = app._running_ai = app._cloud_json = boom
    got = app.cmd_run_chat({"message": "pay invoice 4411 for 250"}, "1")
    assert got["reply"]["inputs"] == {"invoice_number": "4411", "amount": "250"} and "overrode" not in got["reply"]
    assert got["goes_to"] == "this computer"
    assert app.cmd_run_chat({"message": "don't download the month report"}, "2")["reply"]["overrode"] is True
