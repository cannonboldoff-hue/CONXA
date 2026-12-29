"""This computer's own copy of the signed-in person's workflows (conxa_compile/running/computer_runtime.py)."""

from __future__ import annotations

import json
import threading
import time
from pathlib import Path

import pytest

from conxa_compile.running import computer_runtime as cr

GRANT = {
    "workspace_id": "org_acme",
    "email": "ria@acme.test",
    "token": "cxa_abc",
    "sync_endpoint": "https://x/api/v1/workflows/v2/org_acme/skill-packs/delta",
    "tracking": {"enabled": True, "tracking_token": "t"},
}


def _skill(conxa_dir: Path, slug: str) -> None:
    current = conxa_dir / "skill-packs" / "org_acme" / "_default" / slug / "current"
    current.mkdir(parents=True)
    (current / "manifest.json").write_text(json.dumps({"name": slug.title(), "description": "d"}), encoding="utf-8")
    (current / "inputs.json").write_text(json.dumps({"inputs": [{"name": "client", "required": True}]}), encoding="utf-8")


def test_sign_in_writes_a_pack_without_a_company_token_and_keeps_installed_skills(tmp_path):
    pack_path = tmp_path / "c" / "skill-packs" / "org_acme" / "pack.json"
    pack_path.parent.mkdir(parents=True)
    pack_path.write_text(json.dumps({"skills": ["quote"], "sync_token": "old", "last_synced": "now"}), encoding="utf-8")

    cr.write_sign_in(tmp_path / "c", tmp_path / "d", GRANT)

    pack = json.loads(pack_path.read_text(encoding="utf-8"))
    assert pack["sync_endpoint"] == GRANT["sync_endpoint"] and pack["tracking"] == GRANT["tracking"]
    assert pack["skills"] == ["quote"]
    assert "sync_token" not in pack and "last_synced" not in pack
    token = json.loads((tmp_path / "d" / "identity" / "agent_org_acme.json").read_text(encoding="utf-8"))
    assert token == {"token": "cxa_abc", "email": "ria@acme.test"}


def test_a_workspace_name_cannot_escape_the_runtime_folder(tmp_path):
    with pytest.raises(ValueError):
        cr.write_sign_in(tmp_path / "c", tmp_path / "d", {**GRANT, "workspace_id": "../evil"})


def test_only_skills_the_pack_lists_are_shown_with_their_inputs(tmp_path):
    cr.write_sign_in(tmp_path, tmp_path / "d", GRANT)
    _skill(tmp_path, "quote")
    _skill(tmp_path, "gone")  # still on disk after its access was taken away
    pack_path = tmp_path / "skill-packs" / "org_acme" / "pack.json"
    pack = json.loads(pack_path.read_text(encoding="utf-8"))
    pack["skills"] = ["quote"]
    pack_path.write_text(json.dumps(pack), encoding="utf-8")

    assert cr.installed_workflows(tmp_path) == [
        {"workspace_id": "org_acme", "skill": "quote", "group": "_default", "name": "Quote", "description": "d", "version": "",
         "inputs": [{"name": "client", "required": True}], "file_inputs": [], "ask_first": True}
    ]


def _text(text: str, **extra):
    return {"content": [{"type": "text", "text": text}], **extra}


def test_a_run_waiting_for_sign_in_is_followed_until_it_ends():
    answers = [
        _text("Authentication required", _meta={"conxa/awaiting_auth": {"run_id": "r_1"}}),
        _text(json.dumps({"state": "awaiting_auth", "run_id": "r_1"})),
        _text(json.dumps({"state": "completed", "run_id": "r_1", "summary": "Done. 3 steps"})),
    ]
    calls = []

    def call(tool, args):
        calls.append(tool)
        return answers.pop(0)

    assert cr.run_workflow(call, "org_acme", "quote", {}) == {"ok": True, "message": "Done. 3 steps"}
    assert calls == ["execute_skill", "get_execution_status", "get_execution_status"]


def test_a_failed_run_says_so():
    result = cr.run_workflow(lambda *_: _text("Step 2 failed"), "org_acme", "quote", {})
    assert result["ok"] is False and result["message"] == "Step 2 failed"
    assert result["reason"]   # one plain sentence, never the raw text


def test_the_last_fifty_runs_are_kept_newest_first(tmp_path):
    for i in range(52):
        cr.record_run(tmp_path, {"at": i})
    assert [r["at"] for r in cr.run_history(tmp_path)][:2] == [51, 50]
    assert len(cr.run_history(tmp_path)) == 50


def test_an_unreadable_history_is_set_aside_not_overwritten(tmp_path):
    (tmp_path / "run-history.json").write_text("{broken", encoding="utf-8")
    cr.record_run(tmp_path, {"at": 1})
    assert [p.read_text(encoding="utf-8") for p in tmp_path.glob("run-history.json.corrupt-*")] == ["{broken"]
    assert cr.run_history(tmp_path) == [{"at": 1}]


def test_a_run_from_the_app_lands_in_history_without_the_typed_values(monkeypatch, tmp_path):
    from handlers.my_workflows import MyWorkflowsMixin

    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [{"workspace_id": "w", "skill": "s", "name": "Pay"}])
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: {"content": [{"type": "text", "text": "Done. URL: x"}]})
    app = MyWorkflowsMixin()

    app.cmd_my_workflow_run({"workspace_id": "w", "skill": "s", "inputs": {"who": "ZZSECRET"}}, "1")

    run = app.cmd_my_workflow_history({}, "2")["runs"][0]
    assert (run["name"], run["ok"], run["skill"]) == ("Pay", True, "s")
    assert "ZZSECRET" not in (tmp_path / "run-history.json").read_text(encoding="utf-8")



_FORK = {"conxa/fork": {"step_index": 4, "title": "File exists", "message": "Replace it?",
                        "choices": [{"id": "keep", "label": "Keep both", "role": "safe"},
                                    {"id": "stop", "label": "Stop", "role": "stop"}]}}


def test_a_popup_that_needs_a_decision_is_put_to_the_person_and_their_answer_continues_the_run():
    replies = [_text("Execution paused at step 5 ...", _meta=_FORK), _text("Done. 6 steps")]
    sent = []

    def call(tool, args):
        sent.append(args)
        return replies.pop(0)

    first = cr.run_workflow(call, "org_acme", "quote", {"po": "1"})
    assert first["ok"] is False
    assert first["ask"] == {"step_index": 4, "title": "File exists", "message": "Replace it?",
                            "choices": _FORK["conxa/fork"]["choices"]}
    assert sent[0]["watch"] is True and sent[0]["answer_popups"] is True and "resume_from" not in sent[0]

    assert cr.run_workflow(call, "org_acme", "quote", {"po": "1"}, answer=(4, "keep")) == {"ok": True, "message": "Done. 6 steps"}
    assert sent[1]["resume_from"] == 4 and sent[1]["review_results"] == {"4": {"choice": "keep", "by": "person"}}
    assert sent[1]["inputs"] == {"po": "1"}


def test_a_list_row_is_watched_but_never_stops_to_ask_and_a_scheduled_run_asks_nothing():
    sent = []
    cr.run_workflow(lambda t, a: sent.append(a) or _text("Done."), "w", "s", {}, ask=False)
    assert sent[0]["watch"] is True and sent[0]["answer_popups"] is False and "_trigger" not in sent[0]
    cr.run_workflow(lambda t, a: sent.append(a) or _text("Done."), "w", "s", {}, attended=False)
    assert sent[1]["watch"] is False and sent[1]["answer_popups"] is False and sent[1]["_trigger"] == "scheduled"


def test_the_engine_holds_the_page_long_enough_for_a_person_to_answer(monkeypatch, tmp_path):
    from conxa_compile.packaging import runtime_tool

    seen = {}
    monkeypatch.setattr(runtime_tool, "call_runtime_tool", lambda *a, **k: seen.update(k) or {})
    cr.call_tool(tmp_path, tmp_path)("execute_skill", {})
    assert int(seen["env"]["CONXA_RECOVERY_PARK_TTL_MS"]) >= 600_000
    assert runtime_tool._idle_timeout_s(seen["env"]) > 600


def test_a_run_that_is_waiting_for_an_answer_is_shown_as_waiting_until_it_ends(monkeypatch, tmp_path):
    from handlers.my_workflows import MyWorkflowsMixin

    replies = [_text("paused", _meta=_FORK), _text("Done.")]
    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [{"workspace_id": "w", "skill": "s", "name": "Pay"}])
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: replies.pop(0))
    app = MyWorkflowsMixin()

    assert app.cmd_my_workflow_run({"workspace_id": "w", "skill": "s"}, "1")["ask"]["step_index"] == 4
    waiting = app.cmd_my_workflow_history({}, "2")["runs"]
    assert [(r["waiting"], r["message"]) for r in waiting] == [(True, "Waiting for your answer: " + (_FORK["conxa/fork"].get("title") or "a question"))]
    app.cmd_my_workflow_run({"workspace_id": "w", "skill": "s", "answer": {"step_index": 4, "choice": "keep"}}, "3")
    assert [(r["ok"], r.get("waiting")) for r in app.cmd_my_workflow_history({}, "4")["runs"]] == [(True, None)]


@pytest.mark.parametrize("reply,ok", [("Done. 3 steps", True), ("Done, please check. One step could not be confirmed.", True),
                                      ("Submitted. The site is still working.", True), ("Couldn't confirm.", False),
                                      ("Partly done.", False)])
def test_the_app_and_the_scheduler_agree_on_what_counts_as_finished(reply, ok):
    assert cr.run_workflow(lambda *_: _text(reply), "w", "s", {})["ok"] is ok


def test_runs_on_a_persons_computer_are_asked_to_give_way(tmp_path):
    assert cr._env(tmp_path)["CONXA_LOW_PRIORITY"] == "1"


def test_every_scheduler_start_writes_the_start_at_login_entry_and_sign_out_removes_it(monkeypatch, tmp_path):
    calls: list[tuple] = []

    class Done:
        returncode = 0

    monkeypatch.setattr(cr, "_engine", lambda conxa_dir, data_dir, *cmd: calls.append(cmd) or Done())
    conxa_dir, data_dir = tmp_path / ".conxa", tmp_path / "data"
    assert cr.start_scheduler(conxa_dir, data_dir)
    assert cr.start_scheduler(conxa_dir, data_dir)
    on = ("runner", "autostart", "on")
    assert calls.count(on) == 2, "a lost entry comes back: an older version's once-only marker must not stop it"
    calls.clear()
    cr.stop_scheduler(conxa_dir, data_dir)
    assert ("runner", "autostart", "off") in calls and ("runner", "stop") in calls


def test_a_scheduled_run_in_progress_is_waited_for_not_stopped(tmp_path):
    from datetime import datetime, timezone

    state = tmp_path / "scheduler" / "state.json"
    state.parent.mkdir(parents=True)
    now = datetime.now(timezone.utc).isoformat()
    state.write_text(json.dumps({"updated_at": now, "active": [{"schedule_id": "s"}]}))
    assert cr.scheduled_run_active(tmp_path)
    state.write_text(json.dumps({"updated_at": now, "active": []}))
    assert not cr.scheduled_run_active(tmp_path)
    state.write_text(json.dumps({"updated_at": "2020-01-01T00:00:00+00:00", "active": [{"schedule_id": "s"}]}))
    assert not cr.scheduled_run_active(tmp_path), "a state file nobody has refreshed is a dead scheduler"
    assert not cr.scheduled_run_active(tmp_path / "nowhere")


def test_an_ai_fix_is_sent_as_the_live_steps_with_only_the_repaired_ones_replaced(tmp_path, monkeypatch):
    import base64
    from handlers.my_workflows import MyWorkflowsMixin

    cr.write_sign_in(tmp_path, tmp_path / "d", GRANT)
    _skill(tmp_path, "quote")
    current = tmp_path / "skill-packs" / "org_acme" / "_default" / "quote" / "current"
    (current / "manifest.json").write_text(json.dumps({"name": "Quote", "version": "1.2.0"}), encoding="utf-8")
    steps = [{"type": "click", "selector": "#a"}, {"type": "click", "selector": "#b"}, {"type": "click", "selector": "#c"}]
    (current / "execution.json").write_text(json.dumps({"steps": steps}), encoding="utf-8")
    pack_path = tmp_path / "skill-packs" / "org_acme" / "pack.json"
    pack = json.loads(pack_path.read_text(encoding="utf-8"))
    pack["skills"] = ["quote"]
    pack_path.write_text(json.dumps(pack), encoding="utf-8")
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path, tmp_path / "d"))
    sent = {}

    class App(MyWorkflowsMixin):
        def _cloud_json(self, path, *, method="GET", body=None):
            sent.update(path=path, body=body)
            return {"version": "1.2.1", "status": "waiting_for_admin"}

    got = App().cmd_ai_fix_submit({
        "workspace_id": "org_acme", "skill": "quote", "first_step": 1, "last_step": 1,
        "actions": [{"kind": "click", "target": {"tag": "button", "role": "button", "name": "Add filter"}}],
        "ai_source": "company", "model": "m"}, "1")
    assert got == {"version": "1.2.1", "released": False, "message": "The fix was sent to your admin to approve."}
    body = sent["body"]
    assert (sent["path"], body["base_version"], body["first_step"]) == ("/api/v1/workflows/v2/ai-fixes", "1.2.0", 1)
    fixed = json.loads(base64.b64decode(body["execution_json_base64"]))["steps"]
    assert fixed[0] == steps[0] and fixed[2] == steps[2]
    assert fixed[1]["origin"] == "ai_fix" and fixed[1]["target"]["primary_selector"] == 'internal:role=button[name="Add filter"]'


def test_a_watched_run_asks_before_a_step_that_cannot_be_undone_and_a_list_row_or_schedule_does_not():
    sent: list[tuple[str, dict]] = []

    def call(tool, args):
        sent.append((tool, args))
        if args.get("_guard_release"):
            return {"content": [{"type": "text", "text": "Done."}]}
        return {"content": [{"type": "text", "text": "paused"}],
                "_meta": {"conxa/guard": {"step_index": 4, "step_intent": "click_create_repository", "run_id": "r1"}}}

    first = cr.run_workflow(call, "w", "s", {})
    assert sent[0][1]["_pause_before_irreversible"] is True
    assert [c["id"] for c in first["ask"]["choices"]] == [cr.GUARD_GO, cr.GUARD_STOP] and first["ask"]["step_index"] == 4
    done = cr.run_workflow(call, "w", "s", {}, answer=(4, cr.GUARD_GO))
    assert done["ok"] and sent[-1][1]["resume_from"] == 4 and sent[-1][1]["_guard_release"] is True
    # Stopping cancels the parked run and never resumes it.
    cr.run_workflow(call, "w", "s", {})
    stopped = cr.run_workflow(call, "w", "s", {}, answer=(4, cr.GUARD_STOP))
    assert not stopped["ok"] and sent[-1] == ("cancel_execution", {"run_id": "r1"})
    for kwargs in ({"ask": False}, {"attended": False}):
        sent.clear()
        cr.run_workflow(call, "w", "s", {}, **kwargs)
        assert "_pause_before_irreversible" not in sent[0][1]


_CONFIRM_SPAN = {"conxa/agent_span": {
    "step_index": 5, "goal": "Confirm before “Click Create repository to finish making it”", "allowed": [],
    "answer_schema": {"type": "object", "properties": {"confirmed": {"type": "boolean", "enum": [True]}},
                      "required": ["confirmed"]}}}


def test_a_confirm_before_step_asks_the_person_instead_of_failing_and_a_yes_resumes_it_once():
    sent: list[tuple[str, dict]] = []

    def call(tool, args):
        sent.append((tool, args))
        if args.get("span_actions"):
            return {"content": [{"type": "text", "text": "Done."}]}
        return {"content": [{"type": "text", "text": "paused (run_id: r9)"}], "_meta": _CONFIRM_SPAN}

    first = cr.run_workflow(call, "w", "confirm", {})
    assert first["ok"] is False and first["ask"]["step_index"] == 5 and "Create repository" in first["ask"]["message"]
    done = cr.run_workflow(call, "w", "confirm", {}, answer=(5, cr.GUARD_GO))
    resumed = sent[-1][1]
    assert done["ok"] and resumed["resume_from"] == 5 and resumed["_guard_release"] is True
    assert resumed["span_actions"] == {"5": {"kind": "done", "answer": {"confirmed": True}}}
    cr.run_workflow(call, "w", "confirm", {})
    stopped = cr.run_workflow(call, "w", "confirm", {}, answer=(5, cr.GUARD_STOP))
    assert not stopped["ok"] and sent[-1] == ("cancel_execution", {"run_id": "r9"})


def test_a_confirm_before_step_never_asks_in_a_scheduled_run():
    def call(tool, args):
        return {"content": [{"type": "text", "text": "paused"}], "_meta": _CONFIRM_SPAN}

    assert "ask" not in cr.run_workflow(call, "w", "s", {}, attended=False)


def test_a_run_stopped_while_waiting_for_sign_in_says_so_and_reports_the_wait():
    heard: list[tuple[str, list[str], str]] = []
    replies = iter([
        {"content": [{"type": "text", "text": "Authentication required"}],
         "_meta": {"conxa/awaiting_auth": {"run_id": "r_1", "apps": ["GitHub"]}}},
        _text(json.dumps({"state": "cancelled", "summary": "Cancelled while waiting for sign-in."})),
    ])
    result = cr.run_workflow(lambda *_: next(replies), "w", "s", {}, on_wait=lambda *a: heard.append(a))
    assert heard == [("r_1", ["GitHub"], "waiting"), ("r_1", [], "cancelled")]
    assert result["ok"] is False and result["kind"] == "stopped_by_person"


_HANDOVER = {"conxa/handover": {"step_index": 2, "waiting": "popup", "run_id": "r_1"}}


def _follow_a_parked_popup(monkeypatch, status_at):
    """A run parked for the person, followed on a clock that only ``sleep`` moves. ``status_at(seconds)`` is the engine."""
    clock = [0.0]
    monkeypatch.setattr(cr.time, "monotonic", lambda: clock[0])
    monkeypatch.setattr(cr.time, "sleep", lambda seconds: clock.__setitem__(0, clock[0] + seconds))
    calls: list[str] = []
    heard: list[tuple[str, list[str], str]] = []

    def call(tool, args):
        calls.append(tool)
        assert len(calls) < 3000, "the run is followed for ever"
        if tool == "execute_skill":
            return _text("Execution paused at step 3 for a hand-over (run_id: r_1).", _meta=_HANDOVER)
        if tool == "get_execution_status":
            return _text(json.dumps({"run_id": "r_1", **status_at(clock[0])}))
        return _text('{"cancelled": true}')

    result = cr.run_workflow(call, "w", "s", {}, on_wait=lambda *a: heard.append(a))
    return result, calls, heard, clock[0]


def _still_parked(ended_at: str = "a") -> dict:
    return {"state": "paused", "summary": "Execution paused at step 3 for a hand-over", "pause": _HANDOVER, "ended_at": ended_at}


def test_a_parked_run_nobody_finishes_is_ended_after_its_time(monkeypatch):
    result, calls, heard, seconds = _follow_a_parked_popup(monkeypatch, lambda _: _still_parked())
    assert 1800 <= seconds <= 1810
    assert heard == [("r_1", [], "your_part")]
    assert calls[-1] == "cancel_execution" and calls.count("cancel_execution") == 1
    assert result["ok"] is False
    assert result["reason"] == result["message"] == (
        "Nobody finished the step on the page in time, so the run was stopped. "
        "Something may already have been done on the page, so check the app before you run it again.")


def test_a_parked_run_the_engine_closed_first_never_just_says_try_again(monkeypatch):
    """The engine's own 30 minutes end about a second before the app's, so this is the usual ending."""
    closed = {"state": "failed", "summary": "The run waited for a person and was closed before it finished. "
              "Something may already have been done on the page, so check the app before you run it again."}
    result, _, _, _ = _follow_a_parked_popup(monkeypatch, lambda s: closed if s >= 1799 else _still_parked())
    assert result["ok"] is False and result["reason"] == closed["summary"]


def test_stop_on_a_parked_run_says_it_did_not_finish(monkeypatch):
    stopped = {"state": "cancelled", "summary": "Execution cancelled while it waited for a person."}
    result, _, _, _ = _follow_a_parked_popup(monkeypatch, lambda s: stopped if s >= 60 else _still_parked())
    assert result["kind"] == "stopped_by_person"
    assert result["reason"] == "You stopped this run before it finished."


def test_a_second_wait_gets_its_own_full_time(monkeypatch):
    def status_at(seconds):
        if seconds >= 40 * 60:
            return {"state": "completed", "summary": "Done. 3 steps"}
        return _still_parked("a" if seconds < 29 * 60 else "b")

    result, calls, heard, _ = _follow_a_parked_popup(monkeypatch, status_at)
    assert result["ok"] is True
    assert heard == [("r_1", [], "your_part")] and "cancel_execution" not in calls


def test_a_could_not_confirm_note_with_no_unproven_step_still_gives_the_person_something_to_tick():
    from handlers.test_run import unproven_steps

    notes = ["I couldn't confirm that “Pick one repository from the search results list” finished."]
    assert unproven_steps([], notes) == ["Pick one repository from the search results list"]
    assert unproven_steps([{"intent": "Save", "verdict": "unproven"}], notes) == ["Save"]
    assert unproven_steps([{"intent": "Save", "verdict": "proven"}], []) == []


def test_saved_files_are_copied_into_the_workflows_own_downloads_folder(tmp_path):
    deep = tmp_path / "data" / "runs" / "r1"
    deep.mkdir(parents=True)
    (deep / "a.txt").write_text("x", encoding="utf-8")
    message = f"Done.\nDownloaded files:\n  {deep / 'a.txt'}\n  {deep / 'missing.txt'}\n(run_id: r1)"
    downloads = tmp_path / "Downloads"
    out = cr.copy_saved_files(message, "Sales: July/Aug.", downloads)
    own = downloads / "Conxa" / "Sales- July-Aug"
    copy = own / "a.txt"
    assert copy.read_text(encoding="utf-8") == "x"
    assert f"  {copy}" in out and f"  {deep / 'missing.txt'}" in out and out.endswith("(run_id: r1)")
    # A second run keeps the first copy.
    assert (own / "a (2).txt").exists() is False
    cr.copy_saved_files(message, "Sales: July/Aug.", downloads)
    assert (own / "a (2).txt").exists()
    assert cr.copy_saved_files("Done.", "x", downloads) == "Done."


def test_a_run_that_stops_to_ask_after_the_sign_in_is_asked_not_left_parked():
    # BUG-29: the follow-up of a sign-in wait ended on "paused" and was reported as failed; the parked page then held the
    # run slot and every later run waited for it.
    guard = {"step_index": 7, "step_intent": "Click Create repository", "run_id": "r_1"}
    replies = [
        _text("Authentication required", _meta={"conxa/awaiting_auth": {"run_id": "r_1", "apps": ["GitHub"]}}),
        _text(json.dumps({"state": "paused", "run_id": "r_1", "summary": "Paused before ... (run_id: r_1)",
                          "pause": {"conxa/guard": guard}})),
    ]
    calls = []

    def call(tool, args):
        calls.append(tool)
        return replies.pop(0)

    out = cr.run_workflow(call, "w", "s", {})
    assert out["ok"] is False and out["ask"]["step_index"] == 7 and out["ask"]["title"] == "This can't be undone"
    assert "cancel_execution" not in calls   # it is waiting for the person, not abandoned


def test_a_paused_run_nobody_can_ask_is_closed_so_it_never_holds_the_next_run_up():
    replies = [
        _text("Authentication required", _meta={"conxa/awaiting_auth": {"run_id": "r_1", "apps": ["GitHub"]}}),
        _text(json.dumps({"state": "paused", "run_id": "r_1", "summary": "Paused ..."})),
        _text(json.dumps({"cancelled": True})),
    ]
    calls = []

    def call(tool, args):
        calls.append((tool, args.get("run_id")))
        return replies.pop(0)

    out = cr.run_workflow(call, "w", "s", {}, attended=False)
    assert out["ok"] is False
    assert calls[-1] == ("cancel_execution", "r_1")


@pytest.mark.parametrize("state, text", [("completed", "Signed in"), ("paused", "Signed in"), ("failed", "Not signed in")])
def test_the_waiting_line_says_whether_the_person_got_signed_in(monkeypatch, state, text):
    from handlers import my_workflows, run_chat_flow

    lines: list[dict] = []
    monkeypatch.setattr(my_workflows, "_emit_event", lambda _rid, **e: lines.append(e["line"]))
    monkeypatch.setattr(run_chat_flow, "_emit_event", lambda _rid, **e: lines.append(e["line"]))
    my_workflows.MyWorkflowsMixin._wait_note({}, "log", "rid")("run", [], state)
    assert lines[-1]["text"] == text


def _app_with_a_slow_check(monkeypatch, tmp_path):
    """A signed-in app whose check for new workflows hangs in the download until ``go`` is set."""
    from handlers.my_workflows import MyWorkflowsMixin

    checking, go, order = threading.Event(), threading.Event(), []
    (tmp_path / "data" / "scheduler").mkdir(parents=True)
    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "sign_in", lambda *a: None)
    monkeypatch.setattr(cr, "download", lambda *a: (checking.set(), go.wait(10), order.append("checked")))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [{"workspace_id": "w", "skill": "s", "name": "Pay"}])
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: order.append("run") or _text("Done."))
    monkeypatch.setattr(MyWorkflowsMixin, "_note_arrivals", lambda self, flows: None)
    app = MyWorkflowsMixin()
    app._cloud_json = lambda *a, **k: {}
    return app, checking, go, order


def test_a_run_started_during_the_check_for_new_workflows_waits_for_it_and_then_runs(monkeypatch, tmp_path):
    """PG-06: it was refused with "Another workflow is running", though none was."""
    from handlers import my_workflows as mw

    app, checking, go, order = _app_with_a_slow_check(monkeypatch, tmp_path)
    held = []   # two starts at once could leave two schedulers, so it happens before the lock is let go
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: held.append(mw._LOCK.locked()))
    check = threading.Thread(target=app.cmd_my_workflows, args=({"refresh": True}, "1"))
    check.start()
    assert checking.wait(5)
    assert app.cmd_my_workflows({}, "2")["workflows"], "the list on this computer never waits for the check"
    threading.Timer(0.3, go.set).start()
    assert app.cmd_my_workflow_run({"workspace_id": "w", "skill": "s"}, "3")["ok"]
    check.join(5)
    assert order == ["checked", "run"] and held == [True] and not mw._LOCK.locked() and not mw._CHECKING.is_set()


@pytest.mark.parametrize("fails", [False, True])
def test_a_second_check_waits_for_the_first_and_gets_its_answer(monkeypatch, tmp_path, fails):
    """A new person pressed Sync during the first download and was told "Conxa is busy with a run", though none was running."""
    from handlers import my_workflows as mw

    app, checking, go, order = _app_with_a_slow_check(monkeypatch, tmp_path)
    if fails:
        def offline(*_a):
            checking.set()
            go.wait(10)
            raise cr.ComputerRuntimeError("Check your connection.")
        monkeypatch.setattr(cr, "download", offline)
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: True)
    results = {}
    first = threading.Thread(target=lambda: results.update(first=app.cmd_my_workflows({"refresh": True}, "1")))
    second = threading.Thread(target=lambda: results.update(second=app.cmd_my_workflows({"refresh": True}, "2")))
    first.start()
    assert checking.wait(5)
    second.start()
    second.join(0.3)
    assert second.is_alive(), "it waits"
    go.set()
    first.join(5)
    second.join(5)
    assert results["first"] == results["second"] and results["second"]["workflows"]
    assert results["second"]["problem"] == ("Check your connection." if fails else "")
    assert order == ([] if fails else ["checked"]) and not mw._LOCK.locked()


def test_a_check_during_a_run_or_a_sign_in_says_which_one(monkeypatch, tmp_path):
    from handlers import my_workflows as mw

    app, _checking, _go, order = _app_with_a_slow_check(monkeypatch, tmp_path)
    with mw._LOCK:
        assert "busy with a run" in app.cmd_my_workflows({"refresh": True}, "1")["problem"]
        monkeypatch.setattr(mw._SIGN_IN_OPEN, "is_set", lambda: True)
        assert "sign in" in app.cmd_my_workflows({"refresh": True}, "2")["problem"]
    assert order == []


def test_a_second_run_is_still_refused_while_one_is_running(monkeypatch, tmp_path):
    from handlers import my_workflows as mw
    from handlers.protocol import _CommandError

    app, _checking, _go, order = _app_with_a_slow_check(monkeypatch, tmp_path)
    with mw._LOCK, pytest.raises(_CommandError) as refused:
        app.cmd_my_workflow_run({"workspace_id": "w", "skill": "s"}, "1")
    assert refused.value.code == "busy" and order == []


def _in_background(app, results, log_id, **more):
    """Press Run in its own thread, as the app does; the outcome lands in ``results``."""
    from handlers.protocol import _CommandError

    def press():
        try:
            results[log_id] = app.cmd_my_workflow_run({"workspace_id": "w", "skill": "s", "log_id": log_id, **more}, log_id)
        except _CommandError as exc:
            results[log_id] = exc.code
    thread = threading.Thread(target=press)
    thread.start()
    return thread


def _until(ready):
    for _ in range(500):
        if ready():
            return
        time.sleep(0.01)
    raise AssertionError("it never happened")


def test_only_one_run_waits_for_the_check_and_the_next_is_refused_at_once(monkeypatch, tmp_path):
    """Both waited, then ran one after the other: a form was sent twice."""
    from handlers import my_workflows as mw

    app, checking, go, order = _app_with_a_slow_check(monkeypatch, tmp_path)
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: True)
    check = threading.Thread(target=app.cmd_my_workflows, args=({"refresh": True}, "1"))
    check.start()
    assert checking.wait(5)
    results = {}
    first = _in_background(app, results, "log-a")
    _until(lambda: "log-a" in mw._WAITING)
    second = _in_background(app, results, "log-b")
    second.join(5)
    assert results == {"log-b": "busy"}, "refused while the first still waits"
    go.set()
    first.join(5), check.join(5)
    assert results["log-a"]["ok"] and order == ["checked", "run"]
    assert not mw._WAITING and not mw._LOCK.locked()


def test_stop_while_a_run_waits_for_the_check_means_it_never_starts(monkeypatch, tmp_path):
    from handlers import my_workflows as mw

    app, checking, go, order = _app_with_a_slow_check(monkeypatch, tmp_path)
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: True)
    check = threading.Thread(target=app.cmd_my_workflows, args=({"refresh": True}, "1"))
    check.start()
    assert checking.wait(5)
    results = {}
    run = _in_background(app, results, "log-a")
    _until(lambda: "log-a" in mw._WAITING)
    assert app.cmd_my_workflow_stop({"log_id": "log-a"}, "2") == {"stopped": True}
    run.join(5)
    assert results["log-a"] == {"ok": False, "message": "You stopped this run."}, "it ends without waiting for the check"
    go.set()
    check.join(5)
    assert order == ["checked"] and not mw._WAITING and not mw._LOCK.locked()


@pytest.mark.parametrize("ask_first, auto, runs", [
    ({"ask_first": True}, True, False), ({}, True, False), ({"ask_first": None}, True, False),
    ({"ask_first": False}, True, True), ({"ask_first": True}, False, True),
])
def test_a_start_nobody_pressed_is_judged_by_the_version_that_would_run(monkeypatch, tmp_path, ask_first, auto, runs):
    """The check can bring a newer version that cannot be undone while "Auto approve" waits: that needs the person's press."""
    from handlers import my_workflows as mw

    app, checking, go, order = _app_with_a_slow_check(monkeypatch, tmp_path)
    flow = {"workspace_id": "w", "skill": "s", "name": "Pay", "ask_first": False}
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [flow])
    monkeypatch.setattr(cr, "download", lambda *a: (checking.set(), go.wait(10), flow.pop("ask_first"), flow.update(ask_first)))
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: True)
    check = threading.Thread(target=app.cmd_my_workflows, args=({"refresh": True}, "1"))
    check.start()
    assert checking.wait(5)
    results = {}
    run = _in_background(app, results, "log-a", auto=auto)
    _until(lambda: "log-a" in mw._WAITING)
    go.set()
    run.join(5), check.join(5)
    assert (order == ["run"]) is runs
    assert results["log-a"]["ok"] if runs else results["log-a"] == "needs_press"
    assert not mw._LOCK.locked() and not mw._ACTIVE


def test_a_new_computer_gets_no_bell_for_what_its_first_download_brings(monkeypatch, tmp_path):
    """The list on this computer shows before the download: remembering that empty list made every workflow "new"."""
    from conxa_compile.running import notices
    from conxa_compile import own_copies
    from handlers.my_workflows import MyWorkflowsMixin

    installed = []
    (tmp_path / "data").mkdir()
    monkeypatch.setattr(notices.settings, "data_dir", tmp_path / "skill")
    monkeypatch.setattr(own_copies, "skills", lambda: set())
    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "sign_in", lambda *a: None)
    monkeypatch.setattr(cr, "start_scheduler", lambda *a: True)
    monkeypatch.setattr(cr, "download", lambda *a: installed.append({"workspace_id": "w", "skill": f"s{len(installed)}", "name": "Pay"}))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: list(installed))
    app = MyWorkflowsMixin()
    app._cloud_json = lambda *a, **k: {}
    app.cmd_my_workflows({}, "1")
    app.cmd_my_workflows({"refresh": True}, "2")
    assert notices.list_()["notices"] == []
    app.cmd_my_workflows({"refresh": True}, "3")
    assert [n["text"] for n in notices.list_()["notices"]] == ["Pay is ready to run."], "a later arrival still rings"
