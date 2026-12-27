"""An approved workflow that is changed gets a new chat; the old one stays, read-only."""

from __future__ import annotations

import pytest

from conxa_compile.conversation import chat_versions
from conxa_compile.conversation import thread_store as ts

WF = "wf-1"
LIVE = f"wf:{WF}"


@pytest.fixture(autouse=True)
def data(tmp_path, monkeypatch):
    from conxa_core.config import settings

    monkeypatch.setattr(settings, "data_dir", tmp_path)


def _chat() -> dict:
    ts.append_card(LIVE, "recording", "saved", actions=[])
    q = ts.append_card(LIVE, "clarify_question", "answered", answer={"choice": "constant"}, can_reopen=True, actions=[])
    ts.append_card(LIVE, "test_run", "passed", actions=[])
    ts.append(LIVE, "assistant_message", text="It works.")
    return q


def _types(thread_id: str) -> list:
    return [i.get("card_type") or i.get("text") for i in ts.fold(ts.read_raw(thread_id))]


def test_a_different_answer_after_approval_opens_version_2():
    q = _chat()
    chat_versions.stash(WF)
    ts.revise_card(LIVE, q["card_id"], state="open", answer=None)
    assert chat_versions.answered(WF, q["card_id"], {"choice": "variable"}) is True
    assert _types(LIVE) == ["Version 2", "recording", "clarify_question"]   # same card, so the pencil keeps working
    assert ts.get_card(LIVE, q["card_id"])["state"] == "open"
    assert _types(f"ver:{WF}.v1") == ["recording", "clarify_question", "test_run", "It works."]
    assert ts.get_card(f"ver:{WF}.v1", q["card_id"])["answer"] == {"choice": "constant"}
    assert chat_versions.count(WF) == 1


def test_the_next_test_after_a_pencil_answer_opens_no_third_version():
    from conxa_core.models.workflow import Workflow
    from conxa_core.storage import workflow_store as ws
    from handlers.workflow_editor import WorkflowEditorMixin

    ws.save_workflow(Workflow(id=WF, slug=WF, name=WF, skill_id="s1", changed_since_approval=True, workspace_id="local",
                              group_id="g", target_url="https://x.test"))
    q = _chat()
    chat_versions.stash(WF)
    assert chat_versions.answered(WF, q["card_id"], {"choice": "variable"}) is True
    ws.invalidate_workflow_test_by_skill("s1")   # the rebuild writes the skill
    WorkflowEditorMixin._open_next_version(ws.get_workflow(WF), lambda e: None)
    assert chat_versions.count(WF) == 1


def test_different_typed_words_are_a_different_answer():
    q = _chat()
    ts.revise_card(LIVE, q["card_id"], answer={"selected": ["a"], "custom_text": "Saved"})
    chat_versions.stash(WF)
    assert chat_versions.answered(WF, q["card_id"], {"selected": ["a"], "custom_text": "Sent"}) is True


def test_the_same_answer_keeps_one_chat():
    q = _chat()
    chat_versions.stash(WF)
    assert chat_versions.answered(WF, q["card_id"], {"choice": "constant"}) is False
    assert chat_versions.count(WF) == 0
    assert chat_versions.answered(WF, q["card_id"], {"choice": "variable"}) is False   # the kept copy is gone


def test_an_answer_without_an_approved_workflow_keeps_one_chat():
    q = _chat()
    assert chat_versions.answered(WF, q["card_id"], {"choice": "variable"}) is False


def test_a_change_to_an_approved_workflow_opens_the_next_version():
    _chat()
    chat_versions.start(WF)
    chat_versions.start(WF)
    assert chat_versions.count(WF) == 2
    assert _types(LIVE)[0] == "Version 3"


def test_editing_an_approved_workflow_is_remembered():
    from conxa_core.models.workflow import Workflow
    from conxa_core.storage import workflow_store as ws

    for wf_id, approved in (("a", True), ("b", False)):
        ws.save_workflow(Workflow(id=wf_id, slug=wf_id, name=wf_id, skill_id=f"s{wf_id}", signed_off=approved, workspace_id="local",
                                  group_id="g", target_url="https://x.test"))
        ws.invalidate_workflow_test_by_skill(f"s{wf_id}")
    assert (ws.get_workflow("a").changed_since_approval, ws.get_workflow("b").changed_since_approval) == (True, False)


def test_an_old_version_takes_no_messages():
    from handlers.conversation import _thread_id
    from handlers.protocol import _CommandError

    with pytest.raises(_CommandError):
        _thread_id({"thread_id": f"ver:{WF}.v1"})
    assert _thread_id({"thread_id": f"ver:{WF}.v1"}, old=True) == f"ver:{WF}.v1"


def test_going_back_twice_keeps_the_whole_first_chat():
    q = _chat()
    chat_versions.stash(WF)
    ts.revise_card(LIVE, q["card_id"], state="open", answer=None)
    chat_versions.stash(WF)   # the pencil again, before answering
    assert chat_versions.answered(WF, q["card_id"], {"choice": "variable"}) is True
    assert ts.get_card(f"ver:{WF}.v1", q["card_id"])["answer"] == {"choice": "constant"}
