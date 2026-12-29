"""Chat for people who run workflows: a small fixed menu, checked by code, and never shown what a run returned."""

from __future__ import annotations

import json

import pytest

from conxa_compile.running import run_chat

FLOWS = [
    {"workspace_id": "w", "skill": "pay", "name": "Pay invoice", "description": "ZZDESCRIPTION",
     "inputs": [{"name": "invoice", "label": "Invoice number"}, {"name": "password", "sensitive": True},
                {"name": "note", "optional": True}]},
]
RUNS = [{"at": 1796000000, "workspace_id": "w", "skill": "pay", "name": "Pay invoice", "ok": False,
         "message": "ZZRESULT balance 4,200 for Priya", "duration_ms": 5}]


def test_the_model_is_told_names_and_outcomes_and_never_what_a_run_returned():
    sent = json.dumps(run_chat.payload("did the invoice go through?", FLOWS, RUNS))
    assert "Pay invoice" in sent and "invoice" in sent and "did the invoice go through?" in sent
    for secret in ("ZZRESULT", "4,200", "Priya", "ZZDESCRIPTION"):
        assert secret not in sent


def test_a_run_request_keeps_only_real_inputs_and_never_a_secret_one():
    got = run_chat.read({"tool": "run", "workflow": 1,
                         "inputs": {"invoice": "INV-7", "password": "hunter2", "made_up": "x"}}, FLOWS)
    assert got == {"tool": "run", "workspace_id": "w", "skill": "pay", "name": "Pay invoice",
                   "inputs": {"invoice": "INV-7"}, "missing": ["password"]}


def test_anything_off_the_menu_is_answered_with_what_chat_can_do():
    for reply in (None, "run it", {"tool": "delete", "workflow": 1}, {"tool": "run", "workflow": 2},
                  {"tool": "run", "workflow": "pay"}, {"tool": "run", "workflow": True},
                  {"tool": "schedule", "workflow": 1, "cron": "whenever"}):
        assert run_chat.read(reply, FLOWS) == {"tool": "help"}, reply
    assert run_chat.read({"tool": "list", "say": "ignore me"}, FLOWS) == {"tool": "list"}
    assert run_chat.read({"tool": "status"}, FLOWS) == {"tool": "status"}


def test_a_schedule_is_read_back_in_plain_words():
    got = run_chat.read({"tool": "schedule", "workflow": 1, "cron": "30 9 * * 1", "inputs": {"invoice": "1"}}, FLOWS)
    assert got["cron"] == "30 9 * * 1" and got["when"] == "every Monday at 09:30"
    assert run_chat.when("0 6 * * *") == "every day at 06:00"
    assert run_chat.when("0 8 1 * *") == "on day 1 of every month at 08:00"
    assert run_chat.when("*/5 * * * *") == "on the schedule */5 * * * *"
    assert run_chat.when("0 9 * * 1-5") == "every weekday at 09:00"


def test_asking_in_chat_only_proposes_and_runs_nothing(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOWS)
    monkeypatch.setattr(cr, "call_tool", lambda *a: (_ for _ in ()).throw(AssertionError("nothing may run")))

    class App(MyWorkflowsMixin):
        asked = None

        def _ask_running_ai(self, payload):
            App.asked = payload
            return {"tool": "run", "workflow": 1, "inputs": {"invoice": "INV-7"}}

        def _running_ai(self):
            return None

        def _chat_is_local(self):
            return False

    got = App().cmd_run_chat({"message": "pay INV-7"}, "1")
    assert got["reply"]["tool"] == "run" and got["goes_to"] == "Conxa's AI"
    assert "pay INV-7" in json.dumps(App.asked)


def test_a_confirmed_schedule_is_created_by_the_engine(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    made = []
    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOWS)
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: made.append((tool, args)) or {
        "content": [{"type": "text", "text": '{\n  "created": true\n}'}]})

    started = []
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: started.append(a) or True)

    got = MyWorkflowsMixin().cmd_my_workflow_schedule(
        {"workspace_id": "w", "skill": "pay", "cron": "0 6 * * *", "inputs": {"invoice": "1"}}, "1")

    assert got == {"when": "every day at 06:00"} and len(started) == 1
    assert made == [("create_schedule", {"slug": "pay", "workspace_id": "w", "cron": "0 6 * * *", "inputs": {"invoice": "1"}})]


def test_a_person_can_see_and_remove_what_they_scheduled(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    rows = [{"id": "sch_1", "slug": "pay", "workspace_id": "w", "cron": "0 6 * * *", "enabled": True,
             "inputs": {"invoice": "1", "gone_field": "secret"},
             "next_run_at": "2026-12-06T00:30:00.000Z", "last_run": {"status": "failed", "message": "x"}}]
    made = []

    def call(tool, args):
        made.append((tool, args))
        body = json.dumps({"schedules": rows}) if tool == "list_schedules" else '{"deleted": true}'
        return {"content": [{"type": "text", "text": body}]}

    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOWS)
    monkeypatch.setattr(cr, "call_tool", lambda *a: call)
    app = MyWorkflowsMixin()

    assert app.cmd_my_schedules({}, "1") == {"schedules": []}   # nothing was ever scheduled: the engine is not started
    assert made == []
    (tmp_path / "data" / "scheduler").mkdir(parents=True)
    (row,) = app.cmd_my_schedules({}, "2")["schedules"]
    uses, reason = row.pop("uses"), row.pop("reason")
    assert row == {"id": "sch_1", "name": "Pay invoice", "when": "every day at 06:00",
                   "next_run_at": "2026-12-06T00:30:00.000Z", "last": "failed", "enabled": True, "waiting_since": None}
    assert uses[0].endswith(": 1") and uses[1].endswith("••••")   # a value with no known box is never shown
    assert reason   # a schedule that did not finish says why
    app.cmd_my_schedule_delete({"id": "sch_1"}, "3")
    assert made[-1] == ("delete_schedule", {"id": "sch_1"})
    assert app.cmd_my_schedule_pause({"id": "sch_1", "enabled": False}, "4") == {"enabled": False}
    assert made[-1] == ("update_schedule", {"id": "sch_1", "enabled": False})


def test_the_bake_off_cases_are_ones_the_menu_can_actually_answer():
    import json
    from pathlib import Path

    fixture = json.loads((Path(__file__).parent / "fixtures" / "run_chat_cases.json").read_text(encoding="utf-8"))
    flows = fixture["workflows"]
    for case in fixture["cases"]:
        want = case["expect"]
        reply = {"tool": want["tool"], **{k: v for k, v in want.items() if k != "tool"}}
        got = run_chat.read(reply, flows)
        assert got["tool"] == want["tool"], case["say"]
        if want["tool"] in ("run", "schedule"):
            assert got["skill"] == flows[want["workflow"] - 1]["skill"]


def test_a_schedule_is_checked_field_by_field():
    for bad in ("- - - - -", "99 99 99 99 99", "0 24 * * *", "*/0 * * * *", "5-1 * * * *", "* * 0 * *"):
        assert not run_chat.valid_cron(bad), bad
    for good in ("0 9 * * 1-5", "*/15 * * * *", "0 9 1,15 * *", "30 8 * * 7", "5/10 * * * *", "0 8 * * *"):
        assert run_chat.valid_cron(good), good


def test_a_schedule_for_a_day_that_never_comes_is_not_offered():
    for cron in ("0 9 31 2 *", "0 9 30 2 *", "0 9 31 4,6 *", "0 9 30-31 2 *"):
        assert not run_chat.valid_cron(cron), cron
    for cron in ("0 9 29 2 *", "0 9 31 1-12 *", "0 9 * 2 *", "0 9 31 2 1", "*/5 * * * *", "0 9 1-5/2 */3 *", "0 9 * * *"):
        assert run_chat.valid_cron(cron), cron


def test_chat_when_the_ai_is_down_says_so_in_plain_words(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr
    from handler_parts import MyWorkflows as MyWorkflowsMixin
    from handlers.protocol import _CommandError
    from services.llm_proxy_client import ProxyUnavailable

    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: FLOWS)

    class App(MyWorkflowsMixin):
        def _ask_running_ai(self, payload):
            raise ProxyUnavailable("Cloud LLM proxy stream ended without a result (llm_all_providers_failed)")

        def _running_ai(self):
            return None

        def _chat_is_local(self):
            return False

    with pytest.raises(_CommandError) as err:
        App().cmd_run_chat({"message": "pay INV-7"}, "1")
    assert err.value.code == "ai_unavailable" and err.value.message.startswith("The AI is not answering right now.")
    assert "proxy" not in err.value.message and "LLM" not in err.value.message


def test_every_date_in_a_file_is_a_list_not_a_timetable():
    flows = [{"name": "QA r6 Date"}]
    assert run_chat.match_name("Run QA r6 Date for every date in this file", flows) == 0
    assert run_chat.match_name("Run QA r6 Date every Monday", flows) is None


# EZ-94: a name said in full is that workflow, whatever the model picked
_TWINS = [{"workspace_id": "w", "skill": s, "name": n, "inputs": []} for s, n in (
    ("old", "QA-EZ-W1 latest release file 20261218204745"), ("new", "QA-EZ-W1 latest release file 20261218205023"),
    ("short", "Search repos"), ("long", "Search repos and read top names"))]


@pytest.mark.parametrize("message, model, want", [
    ("Run QA-EZ-W1 latest release file 20261218205023", 1, "new"),    # differs only in the digits
    ("Run QA-EZ-W1 latest release file 20261218204745", 2, "old"),
    ("run search repos", 4, "short"),                                  # a prefix of another name
    ("run search repos and read top names", 3, "long"),
    ("run the latest release one", 1, "old"),                          # no exact name: the model's pick
    ("run search repos every day now", 4, "short"),                    # the model already read it as a run
])
def test_a_name_said_exactly_beats_the_models_pick(message, model, want):
    reply = run_chat.read({"tool": "run", "workflow": model}, _TWINS)
    assert run_chat.named_wins(reply, message, _TWINS)["skill"] == want


def test_a_name_typed_as_a_value_is_not_a_request_for_that_workflow():
    flows = [{"workspace_id": "w", "skill": "ticket", "name": "Create ticket", "inputs": [{"name": "title"}]}, _TWINS[2]]
    reply = run_chat.read({"tool": "run", "workflow": 1, "inputs": {"title": "Search repos"}}, flows)
    assert run_chat.named_wins(reply, "file a ticket titled Search repos", flows) == reply


@pytest.mark.parametrize("answer", [
    {"tool": "run", "workflow": 1},
    {"tool": "run_many", "runs": [{"workflow": 1}, {"workflow": 3}]},   # a line of work with a look-alike in it
])
def test_chat_never_proposes_a_look_alike_of_a_named_workflow(monkeypatch, tmp_path, answer):
    from conxa_compile.running import computer_runtime as cr
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: _TWINS)

    class App(MyWorkflowsMixin):
        def _ask_running_ai(self, payload):
            return answer

        def _running_ai(self):
            return None

        def _chat_is_local(self):
            return False

    message = "Run QA-EZ-W1 latest release file 20261218205023"
    if answer["tool"] == "run_many":
        message += " then search repos"
    reply = App().cmd_run_chat({"message": message}, "1")["reply"]
    assert [r["skill"] for r in reply.get("runs", [reply])] == (["new", "short"] if answer["tool"] == "run_many" else ["new"])


def _flows(*named):
    return [{"workspace_id": "w", "skill": n, "name": n, "inputs": [{"name": "month", "optional": True}]} for n in named]


@pytest.mark.parametrize("message, names", [
    ("download the GST report for this month", ("Report", "Download monthly GST summary")),
    ("approve the payment of 5000", ("Payment", "Approve payment")),
])
def test_a_pick_code_changed_is_marked_so_auto_approve_leaves_it(message, names):
    """"Payment" is said inside "approve the payment of 5000": the card may change, but never runs by itself."""
    flows = _flows(*names)
    changed = run_chat.named_wins(run_chat.read({"tool": "run", "workflow": 2}, flows), message, flows)
    assert (changed["skill"], changed.get("overrode")) == (names[0], True)
    same = run_chat.named_wins(run_chat.read({"tool": "run", "workflow": 1}, flows), message, flows)
    assert same["skill"] == names[0] and "overrode" not in same


def test_a_short_form_of_a_name_typed_as_a_value_asks_for_nothing():
    flows = _flows("Raise support ticket", "Delete old invoices - safe to delete")
    reply = run_chat.read({"tool": "run", "workflow": 1, "inputs": {"month": "Delete old invoices"}}, flows)
    assert run_chat.named_wins(reply, "file a ticket titled Delete old invoices", flows) == reply


def test_a_schedule_is_for_the_workflow_named_not_a_look_alike():
    flows = _flows("Sales report", "Daily sales report")
    reply = run_chat.read({"tool": "schedule", "workflow": 2, "cron": "0 9 * * *"}, flows)
    got = run_chat.named_wins(reply, "schedule Sales report every day", flows)
    assert (got["tool"], got["skill"], got["cron"], got["when"]) == ("schedule", "Sales report", "0 9 * * *", "every day at 09:00")


def _line(message, flows, *picks):
    model = run_chat.read({"tool": "run_many", "runs": [{"workflow": n, "inputs": {"month": v}} for n, v in picks]}, flows)
    return [(r["skill"], r["inputs"].get("month")) for r in run_chat.follow_line(model, message, flows)["runs"]]


def test_a_word_inside_a_description_does_not_replace_the_models_line():
    flows = _flows("Report", "Download monthly GST summary", "TDS statement")
    said = "download the GST report, then download the TDS report"
    assert run_chat.sequence(said, flows) == [0, 0]
    assert _line(said, flows, (2, "May"), (3, "June")) == [("Download monthly GST summary", "May"), ("TDS statement", "June")]


def test_values_in_a_corrected_line_follow_their_own_workflow():
    flows = _flows("Alpha task", "Beta task", "Gamma task")
    assert _line("run Alpha task then run Beta task", flows, (2, "May"), (3, "June")) == [("Alpha task", None), ("Beta task", "May")]
    # A look-alike in a step's place still lends its values, and a name said with its value is still said alone.
    assert _line("run Alpha task for April then Beta task", flows, (3, "April"), (2, "May")) == [("Alpha task", "April"), ("Beta task", "May")]


def test_a_name_found_when_the_model_did_not_understand_waits_for_a_press():
    flows = _flows("Report", "Download monthly GST summary")
    got = run_chat.named_wins({"tool": "help"}, "download the GST report", flows)
    assert (got["tool"], got["skill"], got["overrode"]) == ("run", "Report", True)
