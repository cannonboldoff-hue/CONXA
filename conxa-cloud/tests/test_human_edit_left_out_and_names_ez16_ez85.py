"""EZ-16: a step the build left out can be listed and put back from Human Edit. EZ-85: a recording discarded before
anything was saved gives its name back."""

from __future__ import annotations

import os
import sys
from types import SimpleNamespace

import pytest

_PY_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python"))
if _PY_DIR not in sys.path:
    sys.path.insert(0, _PY_DIR)


def _doc() -> dict:
    def step(seq: int, action: str) -> dict:
        return {"action": {"action": action}, "source_event": seq, "intent": f"{action} {seq}"}

    return {
        "meta": {"version": 1},
        "skills": [{"steps": [step(1, "navigate"), step(3, "focus")]}],
        "compile_report": {
            "archived_steps": [
                {"step_key": "k#1", "step": step(2, "click"), "why": "x"},
                {"step_key": "k#9", "step": {"action": {"action": "click"}, "intent": "no place"}, "why": "x"},
            ],
        },
    }


def test_left_out_list_shows_only_steps_that_can_be_put_back(monkeypatch) -> None:
    from conxa_core.storage import json_store
    from handlers.workflow_editor import WorkflowEditorMixin

    monkeypatch.setattr(json_store, "read_skill", lambda _sid: _doc())
    out = WorkflowEditorMixin.cmd_left_out_steps(None, {"skill_id": "wf"}, "r")
    assert [s["step_key"] for s in out["steps"]] == ["k#1"]


def test_restore_puts_the_step_back_and_saves(monkeypatch) -> None:
    from conxa_core.storage import json_store
    from handlers import workflow_editor
    from handlers.workflow_editor import WorkflowEditorMixin

    saved: dict = {}
    monkeypatch.setattr(json_store, "read_skill", lambda _sid: _doc())
    monkeypatch.setattr(json_store, "write_skill", lambda _sid, doc: saved.update(doc))
    monkeypatch.setattr(workflow_editor, "_skill_response", lambda _sid, doc: {"workflow": doc})
    stub = SimpleNamespace(_push_undo=lambda *_a: None, _history_flags=lambda _sid: {})
    WorkflowEditorMixin.cmd_restore_left_out_step(stub, {"skill_id": "wf", "step_key": "k#1"}, "r")
    assert [s["source_event"] for s in saved["skills"][0]["steps"]] == [1, 2, 3]


def test_discarded_empty_recording_gives_its_name_back(monkeypatch) -> None:
    from conxa_compile.conversation import runtime_state
    from handlers.workflows import WorkflowsMixin
    from conxa_core.storage import workflow_store

    def wf(wid: str, skill_id):
        return SimpleNamespace(id=wid, name="ECB rate file", skill_id=skill_id)

    monkeypatch.setattr(workflow_store, "list_workflows", lambda *_a, **_k: [wf("a", None)])
    runtime_state.set_flags("a", recording_discarded=True)
    try:
        assert WorkflowsMixin._local_name_taken("ECB rate file", "") is False
        runtime_state.set_flags("a", recording_discarded=False)
        assert WorkflowsMixin._local_name_taken("ECB rate file", "") is True
        runtime_state.set_flags("a", recording_discarded=True)
        monkeypatch.setattr(workflow_store, "list_workflows", lambda *_a, **_k: [wf("a", "skill_a")])
        assert WorkflowsMixin._local_name_taken("ECB rate file", "") is True   # a saved workflow keeps its name
    finally:
        runtime_state.clear("a")
