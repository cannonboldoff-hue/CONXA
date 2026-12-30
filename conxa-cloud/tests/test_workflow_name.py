"""A workflow made without a name is named by the AI after it is built (conxa_compile/llm/workflow_name.py,
handlers/compile_flow.py::_flow_name_workflow). No model, no network."""

from __future__ import annotations

import json
from datetime import datetime

import pytest

from test_compile_flow import _doc, _fake_compile, _texts, env  # noqa: F401  (env is a fixture)

from conxa_compile.conversation import clarify_store
from conxa_compile.llm.workflow_name import clean_name
from conxa_core.storage.json_store import read_skill
from conxa_core.storage.workflow_store import create_workflow, get_workflow, save_workflow


def _unnamed(wf):
    w = get_workflow(wf.id)
    w.name, w.auto_name = "New workflow 30 Dec 14:05", True
    save_workflow(w)
    return w.name


def _ai(monkeypatch, *replies):
    """The model answers in turn (the last one repeats); returns what it was sent."""
    sent: list[dict] = []

    def call(task, payload, timeout_ms, **kw):
        assert task == "workflow_name"
        sent.append(json.loads(payload["user_text"]))
        reply = replies[min(len(sent), len(replies)) - 1]
        if isinstance(reply, Exception):
            raise reply
        return None if reply is None else {"name": reply}

    monkeypatch.setattr("conxa_compile.llm.workflow_name.call_llm", call)
    return sent


def _build(b, wf):
    assert b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")["ok"]
    return get_workflow(wf.id)


def _taken(name):
    create_workflow(name, "https://other.example.test", group_id="g")


def test_a_free_name_is_taken_at_the_first_ask_and_ships_as_the_title(env, monkeypatch):
    b, wf, _out = env
    _unnamed(wf)
    _fake_compile(b, wf)
    sent = _ai(monkeypatch, '"Send invoice in Billing."')
    w = _build(b, wf)
    assert (w.name, w.auto_name, len(sent)) == ("Send invoice in Billing", False, 1)
    assert read_skill(w.skill_id)["meta"]["title"] == "Send invoice in Billing"
    assert "Named this workflow" in _texts(wf.id, "event")
    assert clarify_store.load(wf.id)["questions"]


def test_a_taken_name_is_sent_back_and_the_second_answer_is_used(env, monkeypatch):
    b, wf, _out = env
    _unnamed(wf)
    _fake_compile(b, wf)
    _taken("Send invoice")
    sent = _ai(monkeypatch, "Send invoice", "Send licence invoice")
    assert _build(b, wf).name == "Send licence invoice"
    assert "refused" not in sent[0] and sent[1]["refused"] == ["Send invoice"]


def test_three_taken_names_end_in_a_free_number(env, monkeypatch):
    b, wf, _out = env
    _unnamed(wf)
    _fake_compile(b, wf)
    _taken("Send invoice")
    _taken("Send invoice 2")
    sent = _ai(monkeypatch, "Send invoice")
    assert _build(b, wf).name == "Send invoice 3"
    assert len(sent) == 3


@pytest.mark.parametrize("reply", [None, RuntimeError("model down"), "Invoice"])
def test_no_usable_answer_keeps_the_temporary_name_and_the_questions(env, monkeypatch, reply):
    b, wf, _out = env
    temp = _unnamed(wf)
    _fake_compile(b, wf)
    sent = _ai(monkeypatch, reply)
    w = _build(b, wf)
    assert (w.name, w.auto_name, len(sent)) == (temp, True, 3)
    assert "Couldn’t pick a name for this workflow" in _texts(wf.id, "event")
    assert clarify_store.load(wf.id)["questions"]


def test_a_name_the_person_typed_while_the_ai_was_thinking_stays(env, monkeypatch):
    b, wf, _out = env
    _unnamed(wf)
    _fake_compile(b, wf)

    def rename_then_answer(*a, **k):
        b.cmd_update_workflow({"workflow_id": wf.id, "name": "My own name"}, "r")
        return {"name": "Send invoice"}

    monkeypatch.setattr("conxa_compile.llm.workflow_name.call_llm", rename_then_answer)
    w = _build(b, wf)
    assert (w.name, w.auto_name) == ("My own name", False)


def test_typing_the_temporary_name_back_still_counts_as_a_persons_name(env):
    b, wf, _out = env
    temp = _unnamed(wf)
    b.cmd_update_workflow({"workflow_id": wf.id, "name": temp}, "r")
    assert get_workflow(wf.id).auto_name is False


def test_a_second_build_does_not_rename_and_a_named_workflow_never_asks(env, monkeypatch):
    b, wf, _out = env
    _fake_compile(b, wf)
    sent = _ai(monkeypatch, "Send invoice")
    assert _build(b, wf).name == "Create invoice" and not sent
    _unnamed(wf)
    b._flow_name_workflow(wf.id, {"skill_id": get_workflow(wf.id).skill_id}, lambda ev: None, "r")
    b._flow_name_workflow(wf.id, {"skill_id": get_workflow(wf.id).skill_id}, lambda ev: None, "r")
    assert get_workflow(wf.id).name == "Send invoice" and len(sent) == 1


def test_a_practice_demo_never_asks(env, monkeypatch):
    b, wf, _out = env
    temp = _unnamed(wf)
    _fake_compile(b, wf)
    monkeypatch.setattr("conxa_compile.practice.replay.model_blocked", lambda w: True)
    sent = _ai(monkeypatch, "Send invoice")
    b._flow_name_workflow(wf.id, b.cmd_compile({"session_id": "sess1", "workflow_id": wf.id}, "r"), lambda ev: None, "r")
    assert get_workflow(wf.id).name == temp and not sent


def test_typed_values_are_not_sent(env, monkeypatch):
    b, wf, _out = env
    _unnamed(wf)
    w = get_workflow(wf.id)
    w.task_description = "Bill PO-44821 for Priya Nair"
    save_workflow(w)

    def doc(skill_id):
        d = _doc(skill_id)
        d["skills"][0]["steps"][0].update(url="https://billing.example.test/new?po=PO-44821")
        d["skills"][0]["steps"][1]["semantic_description"] = "Type PO-44821 into the order box"
        d["inputs"][1]["default"] = "Priya Nair"
        return d

    _fake_compile(b, wf, doc_fn=doc)
    monkeypatch.setattr("conxa_core.storage.session_events.read_session_events",
                        lambda sid: [{"action": {"action": "type", "value": "PO-44821"}}])
    sent = _ai(monkeypatch, "Send invoice")
    _build(b, wf)
    said = json.dumps(sent[0], ensure_ascii=False)
    assert "PO-44821" not in said and "Priya" not in said
    assert sent[0]["goal"] == "Bill … for …"
    assert sent[0]["sites"] == ["billing.example.test"]
    assert sent[0]["input_names"] == ["po number", "description"]
    assert sent[0]["steps"]


def test_two_workflows_made_without_a_name_in_one_minute_differ(env, monkeypatch):
    b, wf, _out = env

    class Frozen(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 30, 14, 5)

    monkeypatch.setattr("handlers.workflows.datetime", Frozen)
    group = get_workflow(wf.id).group_id
    made = [b.cmd_create_workflow({"group_id": group}, "r")["workflow"] for _ in range(2)]
    assert [m["name"] for m in made] == ["New workflow 30 Dec 14:05", "New workflow 30 Dec 14:05 2"]
    assert all(m["auto_name"] for m in made)
    assert b.cmd_create_workflow({"name": "Mine", "group_id": group}, "r")["workflow"]["auto_name"] is False


@pytest.mark.parametrize("said, name", [
    ('  "Create   invoice in Zoho."  ', "Create invoice in Zoho"),
    ("“Download the GST return”!", "Download the GST return"),
    ("Download company announcement PDF from BSE website", "Download company announcement PDF from BSE website"),
    ("Invoice", None),
    ("Create one more new sales invoice for today again", None),
    ("Email bills to kiran@example.test", None),
    ("Pay invoice 44821", None),
    ("Reconcile " + "x" * 60, None),
    (None, None),
])
def test_cleaning_the_answer(said, name):
    assert clean_name(said) == name
