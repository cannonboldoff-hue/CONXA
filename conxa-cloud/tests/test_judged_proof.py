"""BUILD-111 (4): a step's checks and waits follow the model's "can this be undone?" judgement, not the words on the
button, when the two disagree. BUILD-111 (6): Enter and drag-and-drop are judged too."""

from __future__ import annotations

from unittest.mock import patch

from conxa_compile.llm.workflow_semantics import _validate_effects
from conxa_core.models.skill_spec import WorkflowIntentGraph
from tests.test_compile_ledger import _compile_doc
from tests.test_second_opinion import _minimal_click_event


def _press(words: str) -> dict:
    ev = _minimal_click_event()
    ev["target"] = {**ev["target"], "tag": "div", "id": "go", "inner_text": words, "role": "button"}
    ev["selectors"] = {"css": "#go", "xpath": "//div[1]", "text_based": f'text="{words}"', "aria": '[role="button"]'}
    ev["semantic"] = {"normalized_text": words.lower(), "role": "button", "input_type": None, "intent_hint": ""}
    ev["context"] = {"parent": "div#p", "siblings": [], "index_in_parent": 0, "form_context": ""}
    ev["state_change"] = {"before": "aaa", "after": "aaa"}
    ev["extras"] = {"sequence": 1}
    return ev


def _compiled(raw: list[dict], reversible: bool | None = None, findings: list | None = None) -> dict:
    """Compile with a stubbed review that judges every judged step ``reversible`` (None: judges nothing)."""
    def review(steps_context, extras_out=None, **kwargs):
        if extras_out is not None and reversible is not None:
            extras_out["effects"] = [{"step_key": s["key"], "reversible": reversible, "kind": "other", "confidence": 0.95,
                                      "reason": "r"} for s in steps_context]
        return WorkflowIntentGraph(goal="g"), [dict(f, step_key=steps_context[-1]["key"]) for f in findings or []]

    return _compile_doc(raw, patch("conxa_compile.llm.workflow_review.build_workflow_review", side_effect=review))


def _last(doc: dict) -> dict:
    return doc["skills"][0]["steps"][-1]


def _required(step: dict) -> list[str]:
    return [a["type"] for a in step["validation"]["assertions"] if a["required"]]


def test_a_harmless_looking_press_judged_irreversible_gains_proof():
    before = _last(_compiled([_press("Go ahead")]))
    after = _last(_compiled([_press("Go ahead")], reversible=False))
    assert _required(before) == [] and before["validation"]["effect"] is None
    assert after["consequence"] == "irreversible"
    assert _required(after) == ["state_changed"] and after["validation"]["effect"]["kind"]
    assert after["confidence_protocol"]["compile_warnings"]["weak_evidence"] is True
    # how the element is found is never the judgement's business
    assert (after["target"], after["identity_bundle"], after["compiled_selectors"]) == \
           (before["target"], before["identity_bundle"], before["compiled_selectors"])


def test_a_big_looking_press_judged_harmless_loses_its_proof():
    before = _last(_compiled([_press("Submit order")]))
    after = _last(_compiled([_press("Submit order")], reversible=True))
    assert _required(before) == ["state_changed"]
    assert _required(after) == [] and after["validation"]["effect"] is None and after["consequence"] == "reversible"


def test_a_suggested_check_survives_the_rebuild():
    finding = {"kind": "suggest_assertion", "current": "", "proposed": '{"type": "state_changed", "target": ""}', "why": ""}
    after = _last(_compiled([_press("Submit order")], reversible=True, findings=[finding]))
    assert [(a["type"], a["required"]) for a in after["validation"]["assertions"]] == [("state_changed", False)]


def test_an_unjudged_or_agreeing_compile_is_unchanged():
    keep = ("validation", "recovery", "confidence_protocol")
    plain = _last(_compiled([_press("Submit order")]))
    agreed = _last(_compiled([_press("Submit order")], reversible=False))
    assert {k: plain[k] for k in keep} == {k: agreed[k] for k in keep}


# ─── BUILD-111 (6) ────────────────────────────────────────────────────────────────────────────────

CTX = [{"key": "e", "action": "keyboard_shortcut", "value": "Enter"}, {"key": "d", "action": "drag_drop", "value": "x"},
       {"key": "t", "action": "keyboard_shortcut", "value": "Control+K"}, {"key": "c", "action": "click"}]


def _answer(key: str) -> dict:
    return {"step_key": key, "reversible": False, "kind": "sends", "confidence": 0.9, "reason": "r"}


def test_enter_and_drag_are_judged_and_other_shortcuts_are_not():
    assert sorted(e["step_key"] for e in _validate_effects([_answer(k) for k in "edtc"], steps_context=CTX)) == ["c", "d", "e"]


def test_an_old_cloud_that_never_answers_for_them_adds_no_question():
    assert [e["step_key"] for e in _validate_effects([], steps_context=CTX)] == ["c"], "only the click is 'not judged'"


def _enter() -> dict:
    ev = _press("")
    ev["action"] = {"action": "keyboard_shortcut", "timestamp": "2026-01-01T00:00:00Z", "value": "Enter"}
    ev["target"] = {**ev["target"], "tag": "input", "id": "msg", "inner_text": "", "role": "textbox"}
    ev["semantic"] = {"normalized_text": "", "role": "textbox", "input_type": "text", "intent_hint": ""}
    return ev


def test_an_enter_judged_irreversible_gains_proof_and_a_harmless_one_does_not():
    plain, big, small = (_last(_compiled([_enter()], reversible=r)) for r in (None, False, True))
    assert _required(plain) == [] and plain["validation"]["effect"] is None
    assert big["consequence"] == "irreversible" and _required(big) == ["state_changed"]
    assert big["validation"]["effect"]["kind"] == "send"
    assert _required(small) == [] and small["validation"]["effect"] is None
