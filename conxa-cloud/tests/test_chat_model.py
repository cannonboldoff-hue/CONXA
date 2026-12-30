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


OFFICE = [{"workspace_id": "w", "skill": n, "name": n, "inputs": [{"name": i} for i in inputs]} for n, inputs in {
    "Pay invoice": ["invoice_number", "amount"], "Create Invoice": ["customer_name", "amount"],
    "Send reminder": ["customer", "note"], "Delete user": ["user_name"], "Download GST Return": ["month"]}.items()]


@pytest.mark.parametrize("message", ["cancel invoice 4411", "delete invoice 88", "approve invoice 4411", "user guide please", "invoice"])
def test_another_action_is_never_offered_instead(message):
    assert _ask(message, OFFICE)["tool"] == "help"


def test_the_same_action_in_other_words_is_still_offered():
    assert _ask("remove user ravi", OFFICE)["name"] == "Delete user"


def test_two_workflows_with_one_name_are_never_picked_between():
    twins = [{"workspace_id": w, "skill": "s", "name": "Pay an invoice", "inputs": []} for w in ("a", "b")]
    assert _ask("pay an invoice", twins) == {"tool": "help"}


def test_a_password_said_in_chat_is_taken():   # owner, 2026-12-30
    assert _ask("set up a new hire Maria Lopez starting 2026-01-05 password hunter2")["inputs"]["password"] == "hunter2"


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


def test_a_password_is_read_by_code_exactly_as_typed_or_not_at_all():
    from conxa_compile.running import chat_model

    flow = {"name": "Reset password", "inputs": [{"name": "user_id"}, {"name": "password", "sensitive": True}]}
    for said, want in [("password Hunter@2", "Hunter@2"), ("with password is Gst-2026! for kiran99", "Gst-2026!"),
                       ("pwd: Sharma$2026, user kiran", "Sharma$2026"), ("password=Secret.", "Secret"),
                       ('password "Hunter 2 Blue"', "Hunter 2 Blue"), ("password please", None), ("password again", None),
                       ("pin 560001", None), ("password is required", None),
                       ("", None), ("password my dog 12", None), ("use my usual password", None),
                       ("password for kiran99", None), ("password a1 password b2", None)]:
        assert chat_model._passwords(f"run Reset password {said}", flow)[0].get("password") == want, said


def test_a_password_from_chat_always_waits_for_the_person(monkeypatch, tmp_path):   # owner, 2026-12-30
    from conxa_compile.running import chat_model, computer_runtime as cr
    from handler_parts import MyWorkflows

    flows = [{"workspace_id": "w", "skill": "portal", "name": "Open staff portal", "ask_first": False,
              "inputs": [{"name": "username"}, {"name": "password", "sensitive": True}]}]
    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: flows)
    monkeypatch.setattr(chat_model, "answer", lambda m, w: {
        "tool": "run", "workflow": 1, "inputs": {"username": "asha", "password": "please"}, "sure": True})
    got = MyWorkflows().cmd_run_chat({"message": "Open staff portal username asha password please"}, "1")
    assert got["reply"]["inputs"]["password"] == "please" and got["reply"]["overrode"] is True


def test_pin_is_the_password_only_when_the_field_says_pin():
    from conxa_compile.running import chat_model

    flow = {"name": "Unlock", "inputs": [{"name": "card_pin", "sensitive": True}]}
    assert chat_model._passwords("run Unlock pin=4411.", flow)[0] == {"card_pin": "4411"}


def test_the_chat_name_never_holds_a_password_and_keeps_the_rest():
    from handlers.run_chat_flow import _hide_passwords

    names = ["Rotate login secret", "Open staff portal", "Welcome"]
    for said, want in [
        ("Rotate login secret, old password Hunter@2 new password Zed#41", "Rotate login secret, old password •••"),
        ("upload the bill 4411 with password Hunter@2", "upload the bill 4411 with password •••"),
        ("password Zed#41 Open staff portal", "password ••• Open staff portal"),
        ("Rotate login secret", "Rotate login secret"),
        ("pay invoice 4411 for 250", "pay invoice 4411 for 250"),
        ("password Hunter@2", "password •••"), ("password hunter2", "password •••"),
        ("pass Zed#41 staff portal", "pass •••"), ('password "Hunter 2 Blue" portal', "password •••"),
        ("staff portal Zed#41 password for asha", "••• password •••"),
        ("portal password for asha Zed#41", "••• password •••"),
        # the password may be a plain word, in front of the word, or look like a workflow's name
        ("staff portal sunshine password for asha", "••• password •••"),
        ("change Sunshine to password Red1", "change ••• to password •••"),
        ("Rotate login secret Zed#41", "Rotate login secret •••"),
        ("password Open staff portal", "password •••"), ("portal password Welcome", "••• password •••"),
        ("portal login Pass@123", "portal login •••"),
    ]:
        assert _hide_passwords(said, names) == want, said


def test_a_chat_whose_name_was_all_hidden_is_named_after_its_workflow(monkeypatch, tmp_path):
    from conxa_compile.conversation import thread_store as ts
    from conxa_compile.running import chat_model, computer_runtime as cr
    from handler_parts import MyWorkflows

    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [
        {"workspace_id": "w", "skill": "portal", "name": "Open staff portal", "inputs": [{"name": "password", "sensitive": True}]}])
    chat, titles = {"id": "c1", "title": "New chat", "mode": "run"}, []
    monkeypatch.setattr(ts, "list_chats", lambda: [chat])
    monkeypatch.setattr(ts, "append", lambda *a, **k: {"id": "i1"})
    monkeypatch.setattr(ts, "touch_chat", lambda _id, title=None: titles.append(title))

    def answer(message, flows):
        assert titles == ["••• password •••"]   # named, with nothing to see, before the message is read
        return {"tool": "run", "workflow": 1, "inputs": {}, "sure": True}

    monkeypatch.setattr(chat_model, "answer", answer)
    MyWorkflows().cmd_run_chat({"message": "staff portal Zed#41 password for asha", "chat_id": "c1"}, "1")
    assert titles[1:] == ["Open staff portal •••"]
