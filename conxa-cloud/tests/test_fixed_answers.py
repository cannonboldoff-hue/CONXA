"""MD-07: "always the same" must really remove the input. The answers run through the real edit commands."""

from __future__ import annotations

import importlib.util
import os
import sys

import pytest

_PY_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "../../conxa-builder/python"))
if _PY_DIR not in sys.path:
    sys.path.insert(0, _PY_DIR)

from conxa_compile.compiler.step_key import step_keys
from conxa_compile.conversation import decisions, replay
from conxa_compile.conversation.clarify import generate_questions
from conxa_compile.conversation.answering import plan_answer
from conxa_core.config import settings
from conxa_core.storage.json_store import read_skill, write_skill


@pytest.fixture()
def backend(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    spec = importlib.util.spec_from_file_location("cbackend_fixed", os.path.join(_PY_DIR, "backend.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    from handlers import protocol

    mod._write = lambda _m: None
    protocol._write = lambda _m: None
    return mod.Backend()


def _step(action, intent, **extra):
    return {"action": {"action": action}, "intent": intent, "semantic_description": intent,
            "target": {"primary_selector": "#x", "fallback_selectors": []}, **extra}


def _typed(binding, **extra):
    return _step("type", f"type_{binding}", value="{{%s}}" % binding, input_binding=binding, **extra)


def _doc(steps, inputs):
    return {"meta": {"id": "s", "version": 1}, "inputs": [{"id": i, "type": "text"} for i in inputs],
            "skills": [{"name": "s", "steps": steps}]}


def _answer(backend, doc, question, answer):
    write_skill("s", doc)
    backend._run_clarify_ops("s", plan_answer(question, answer, read_skill("s"))[0], "r")
    return read_skill("s")


def test_one_check_naming_several_fixed_values_is_restored_for_all_of_them(backend):
    """MW1b: the Save step's "data sent" check named three typed values. Each patch carried the whole check with only
    its own value put back, so the last one undid the others and "Add location" stayed an input."""
    probe = {"type": "request_chain", "keys": ["{{place}}", "{{address}}", "{{title}}"]}
    steps = [_typed("title"), _typed("place"), _typed("address"),
             _step("click", "save", validation={"effect": {"kind": "save", "checks": [{"probe": probe}]}})]
    q = {"kind": "values", "choices": [{"id": "place"}, {"id": "address"}],
         "recorded": {"place": "Gateway", "address": "Gateway, Mumbai"}}
    out = _answer(backend, _doc(steps, ["title", "place", "address"]), q, {"selected": []})
    assert [i["id"] for i in out["inputs"]] == ["title"]
    keys = out["skills"][0]["steps"][3]["validation"]["effect"]["checks"][0]["probe"]["keys"]
    assert keys == ["Gateway", "Gateway, Mumbai", "{{title}}"]


def test_a_step_description_that_names_the_input_does_not_keep_it(backend):
    """MW1c: two clicks were described "Click {{nav_option}}", so the radio stayed an input."""
    radio = _step("set_radio", "pick", value="{{nav_option}}", input_binding="nav_option",
                  handler_hints={"control_kind": "choice", "choice": {"recorded_label": "Historical", "multi": False}})
    steps = [_step("click", "open", semantic_description="Click {{nav_option}}"), radio]
    doc = _doc(steps, ["nav_option"])
    doc["inputs"][0]["default"] = "Historical"   # a save then writes the input's name back into the description
    doc["intent_graph"] = {"steps": [{"index": 0, "intent": "Click {{nav_option}}"}]}
    q = next(q for q in generate_questions(doc, limit=None, kinds={"values"}))
    out = _answer(backend, doc, q, {"selected": []})
    assert out["inputs"] == []
    assert out["skills"][0]["steps"][0]["semantic_description"] == "Click Historical"


def test_a_plain_date_box_is_asked_about_and_can_be_kept_as_recorded(backend):
    """MW1c: a native date box compiles to a date_pick with no calendar hints. It was never offered, so it stayed an
    input while the card said it "already changes every time"."""
    check = {"assertions": [{"type": "value_equals", "target": "#d", "expected": "{{from_date}}", "required": True}]}
    step = _step("date_pick", "pick_date", value="{{from_date}}", input_binding="from_date", validation=check,
                 source_event=1)
    doc = _doc([step], ["from_date"])
    event = {"action": {"action": "date_pick", "value": "2026-11-02"}, "extras": {"sequence": 14}}
    q = next(q for q in generate_questions(doc, limit=None, kinds={"values"}, source_lookup=lambda _s: event))
    assert q["choices"][0]["detail"] == "2026-11-02"
    assert _answer(backend, doc, q, {"selected": []})["inputs"] == []
    # "Always this date", said before the build, is pinned the same way.
    decision = {"qid": "value:control:14", "kind": "value", "choice": "fixed",
                "values": [{"kind": "control", "event_ids": [14]}]}
    plan = replay.plan([decision], doc, [], {step_keys([step])[0]: 14}.get, lambda _s: event)
    assert plan["unapplied"] == [] and plan["groups"][0]["ops"][-1] == {"op": "drop_inputs", "ids": ["from_date"]}


def test_no_always_that_date_also_clears_the_checks_that_named_it(backend):
    check = {"assertions": [{"type": "value_equals", "target": "#d", "expected": "{{due}}", "required": True}]}
    step = _step("date_pick", "pick_date", value="{{due}}", input_binding="due", validation=check)
    q = {"kind": "relative_date", "step_keys": step_keys([step]), "binding": "due", "recorded_value": "2026-10-31"}
    assert _answer(backend, _doc([step], ["due"]), q, {"choice": "fixed_date"})["inputs"] == []


def test_always_this_one_about_a_pressed_label_also_fixes_the_button_it_set(backend):
    """MW1c: the person pressed a radio's label, was asked about it and said "always this one". The radio it set is the
    next recorded event and was still an input."""
    radio = _step("set_radio", "pick", value="{{nav_option}}", input_binding="nav_option",
                  handler_hints={"control_kind": "choice", "choice": {"recorded_label": "Historical", "multi": False}})
    asked = {"id": "value:click:2", "kind": "value", "event_ids": [2], "choices": [{"id": "varies"}, {"id": "fixed"}],
             "items": [{"ref": "click:2", "name": "nav", "literal": "Historical", "kind": "click", "event_ids": [2, 3]}]}
    decision = decisions.decision_from_answer(asked, {"choice": "fixed"})
    doc = _doc([radio], ["nav_option"])
    key = step_keys([radio])[0]
    plan = replay.plan([decision], doc, [], {key: 4}.get)
    assert [g["ops"][-1] for g in plan["groups"]] == [{"op": "drop_inputs", "ids": ["nav_option"]}]
    # A later, unrelated control that happens to show the same words is left alone.
    assert replay.plan([decision], doc, [], {key: 9}.get) == {"groups": [], "unapplied": []}
