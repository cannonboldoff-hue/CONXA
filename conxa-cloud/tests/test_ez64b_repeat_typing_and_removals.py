"""EZ-64b: the same words typed into the same box twice asks the person (never dropped silently), and a chat removal
that names no real step is reported, not silently ignored."""

from __future__ import annotations

from conxa_compile.compiler.step_key import step_keys
from conxa_compile.conversation.clarify import generate_questions
from conxa_compile.conversation.answering import plan_answer
from conxa_compile.editor.copilot_proposals import unmatched_removals


def _doc() -> dict:
    box = {"name": "Labels field"}
    steps = [
        {"action": "click", "target": {"name": "Labels"}, "semantic_description": "Click Labels", "validation": {}},
        {"action": "type", "target": box, "value": "QA-EZ", "semantic_description": "Type QA-EZ", "validation": {}},
        {"action": "click", "target": {"name": "Labels"}, "semantic_description": "Click Labels", "validation": {}},
        {"action": "type", "target": box, "value": "QA-EZ", "semantic_description": "Type QA-EZ", "validation": {}},
    ]
    return {"skills": [{"steps": steps}]}


def test_a_repeated_typing_asks_once_and_keep_one_removes_the_second_typing():
    doc = _doc()
    keys = step_keys(doc["skills"][0]["steps"])
    asked = [q for q in generate_questions(doc) if q["kind"] == "repeat_typed"]
    assert len(asked) == 1 and asked[0]["step_keys"] == [keys[3]]
    ops, _receipt = plan_answer(asked[0], {"choice": "one"}, doc)
    assert [op["step_key"] for op in ops] == [keys[3]]  # only the typing; the click stays
    assert all(op["op"] == "delete_step" for op in ops)
    assert plan_answer(asked[0], {"choice": "both"}, doc)[0] == []


def test_a_removal_of_a_step_the_workflow_does_not_have_is_reported():
    doc = _doc()
    keys = step_keys(doc["skills"][0]["steps"])
    raw = [{"op": "delete_step", "step_key": keys[1]}, {"op": "delete_step", "step_key": "no-such-step"},
           {"op": "delete_step", "step_key": ""}]
    assert unmatched_removals(doc, raw) == ["no-such-step", ""]
