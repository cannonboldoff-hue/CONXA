"""The run screen's plain log: one generic line per step, never a typed value; the run handler streams it."""

from __future__ import annotations

import os
import sys

_PY_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python"))
sys.path.insert(0, _PY_DIR)

from conxa_compile.plain_log import PlainLog, line_for  # noqa: E402

ENTRIES = [
    {"phase": "step_0_navigate_start", "step": 0, "intent": "open_the_portal", "run_id": "r1", "ms": 5},
    {"phase": "step_1_fill_start", "step": 1, "intent": "type PAN ABCDE1234F", "ms": 9},
    {"phase": "step_2_click_start", "step": 2, "intent": None, "ms": 12},
    {"phase": "inner_3_click_start", "step": 3, "intent": "inside", "ms": 13},
    {"phase": "browser_ready", "ms": 14},
]


def test_one_plain_line_per_step_and_no_typed_value():
    log = PlainLog()
    seen = [row for e in ENTRIES for row in log.add(e)]
    text = " ".join(r["text"] for r in seen)
    assert "ABCDE1234F" not in text and "inside" not in text
    assert [r["text"] for r in log.rows] == ["Open the portal", "Filling in a field", "Clicking a button"]
    assert [r["state"] for r in log.rows] == ["done", "done", "running"]
    assert [r["state"] for r in log.end("failed")] == ["failed"]
    assert line_for({"phase": "step_1_extract_start", "step": 1, "intent": "read balance 4,200"})["text"] == "Reading a value"


def test_a_click_uses_the_workflow_cards_own_name_for_the_step():
    click = {"phase": "step_2_click_start", "step": 2, "intent": None}
    assert line_for({**click, "label": "Click the checksums file to download it"})["text"] == "Click the checksums file to download it"
    assert line_for({**click, "label": "Open https://x.test/a/b"})["text"] == "Clicking a button"  # an address never reaches the screen
    assert line_for({**{"phase": "step_1_fill_start", "step": 1}, "label": "Type PAN into the box"})["text"] == "Filling in a field"


def test_an_internal_step_token_never_reaches_the_run_card():
    # EZ-61: "interact_<the link's words>" is the compiler's own token, never a sentence.
    click = {"phase": "step_7_click_start", "step": 7}
    assert line_for({**click, "intent": "interact_qa_ez_f_w9d_run1_issue", "label": "interact_qa_ez_f_w9d_run1_issue"})["text"] == "Clicking an item"
    assert line_for({**click, "intent": "activate_control_save_changes"})["text"] == "Clicking a button"
    assert line_for({**click, "intent": "pay_the_bill", "label": "pay_the_bill"})["text"] == "Pay the bill"


def test_a_hand_over_says_it_is_waiting_for_the_person():
    log = PlainLog()
    log.add({"phase": "step_8_click_start", "step": 8, "intent": "activate_control_x"})
    row = log.add({"phase": "step_9_handover_start", "step": 9, "intent": "handover_target"})[-1]
    assert row["state"] == "needs_you" and row["text"].startswith("Waiting for you")
    assert [r["state"] for r in log.end("done")] == ["done"]
    assert [r["state"] for r in log.rows] == ["done", "done"]


def test_a_click_with_no_description_is_still_packaged_with_the_builders_name():
    from conxa_compile.packaging.skill_package_builder_saved_skill import _click_label

    step = {"action": {"action": "click"}, "intent": "activate_control_save", "semantic_description": "",
            "identity_bundle": {"fingerprint": {"tag": "button", "inner_text": "Save changes"}}}
    assert "Save changes" in _click_label(step)


def test_the_handler_streams_lines_and_stop_cancels_the_engine(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr
    from handlers import my_workflows, run_chat_flow
    from handlers.my_workflows import MyWorkflowsMixin as _M
    from handlers.notifications import NotificationsMixin

    class MyWorkflowsMixin(_M, NotificationsMixin):
        pass

    events, calls = [], []
    monkeypatch.setattr(my_workflows, "_emit_event", lambda rid, **f: events.append(f))
    monkeypatch.setattr(run_chat_flow, "_emit_event", lambda rid, **f: events.append(f))
    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [{"workspace_id": "w", "skill": "pay", "name": "Pay"}])
    monkeypatch.setattr(cr, "record_run", lambda *a, **k: None)
    stopped = []

    def fake_call_tool(conxa_dir, data_dir, phase_sink=None):
        def call(tool, args):
            if tool == "cancel_execution":
                stopped.append(args)
                return {}
            for e in ENTRIES[:3]:
                phase_sink(e)
            app.stop = MyWorkflowsMixin().cmd_my_workflow_stop({"log_id": "log1"}, "r")
            return {"content": [{"type": "text", "text": "Finished: ok"}]}
        return call

    monkeypatch.setattr(cr, "call_tool", fake_call_tool)
    monkeypatch.setattr(cr, "run_workflow", lambda call, *a, **k: (call("execute_skill", {}), {"ok": True, "message": "done"})[1])
    app = MyWorkflowsMixin()
    app.cmd_my_workflow_run({"workspace_id": "w", "skill": "pay", "log_id": "log1"}, "rid")
    lines = [e["line"] for e in events if e["phase"] == "run_log"]
    assert lines[-1]["state"] == "done" and any(l["text"] == "Filling in a field" for l in lines)
    assert any(e["phase"] == "run_detail" and e["entry"]["phase"] == "step_1_fill_start" for e in events)
    assert app.stop == {"stopped": True} and stopped == [{"run_id": "r1"}]
    assert MyWorkflowsMixin().cmd_my_workflow_stop({"log_id": "log1"}, "r") == {"stopped": False}
