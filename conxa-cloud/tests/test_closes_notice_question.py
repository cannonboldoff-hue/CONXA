"""A click the second opinion judged to close a one-time tour or notice is asked about, in plain words (owner, 2026-12-17).
The model only suggests; only the person's "only sometimes" makes the step optional; a step that cannot be undone is never asked."""

from __future__ import annotations

import pytest

from conxa_compile.conversation.clarify import generate_questions
from conxa_compile.conversation.step_naming import is_dismiss_click
from conxa_compile.conversation.answering import plan_answer
from conxa_compile.editor.popup_mutations import confirm_optional_interstitial
from conxa_compile.llm.workflow_semantics import _validate_effects


def _click(label: str, judgement: dict | None = None, **extra) -> dict:
    semantic = {"effect_judgement": judgement} if judgement else {}
    return {"action": {"action": "click"}, "intent": "click_target", "target": {"primary_selector": f'internal:role=button[name="{label}"]'},
            "identity_bundle": {"fingerprint": {"tag": "button", "role": "button", "inner_text": label}},
            "signals": {"semantic": semantic}, "validation": {"assertions": []}, **extra}


def _notice(**over) -> dict:
    return {"reversible": True, "kind": "closes_notice", "confidence": 0.9, "reason": "closes a tour", **over}


def _doc(*steps) -> dict:
    return {"meta": {"version": 1}, "skills": [{"steps": list(steps)}], "inputs": []}


def test_the_model_may_call_a_click_closes_notice():
    got = _validate_effects([{"step_key": "k", "reversible": True, "kind": "closes_notice", "confidence": 0.9}],
                            steps_context=[{"key": "k", "action": "click"}])
    assert got[0]["kind"] == "closes_notice"


def test_a_tour_button_with_no_close_words_is_asked_about_only_when_judged():
    assert not is_dismiss_click(_click("Take me to my board"))
    assert is_dismiss_click(_click("Take me to my board", _notice()))


@pytest.mark.parametrize("over", [{"reversible": False}, {"confidence": 0.3}, {"person": "irreversible"}, {"kind": "saves"}])
def test_a_doubtful_or_irreversible_judgement_never_asks(over):
    assert not is_dismiss_click(_click("Take me to my board", _notice(**over)))


def test_a_step_marked_irreversible_never_asks():
    assert not is_dismiss_click(_click("Take me to my board", _notice(), consequence="irreversible"))


def test_a_destructive_step_never_asks():
    assert not is_dismiss_click(_click("Take me to my board", _notice(), destructive=True))
    step = _click("Take me to my board", _notice())
    step["identity_bundle"]["destructive"] = True
    assert not is_dismiss_click(step)


def test_the_question_is_in_plain_words_and_the_answer_makes_it_optional():
    doc = _doc(_click("Take me to my board", _notice()))
    (q,) = [q for q in generate_questions(doc) if q["kind"] == "popup"]
    assert q["title"].startswith("How often should ") and q["title"].endswith(" happen?")
    assert [c["label"] for c in q["choices"]] == ["Just once", "Sometimes", "Every time"]
    assert plan_answer(q, {"choice": "drop"}, doc)[0] == [{"op": "delete_step", "step_key": q["step_keys"][0]}]
    ops, _ = plan_answer(q, {"choice": "dismiss"}, doc)
    assert ops == [{"op": "confirm_optional", "step_key": q["step_keys"][0], "keep_as_step": False}]
    made = confirm_optional_interstitial(doc, 0)["skills"][0]["steps"][0]
    assert made["action"]["action"] == "try_dismiss"
    kept = confirm_optional_interstitial(doc, 0, keep_as_step=True)
    assert kept == doc
    (every,), _ = plan_answer(q, {"choice": "once"}, doc)   # "every time": the same click, and a run may go on without it
    assert every["keep_as_step"] and every["may_be_missing"]
    waits = confirm_optional_interstitial(doc, 0, keep_as_step=True, may_be_missing=True)["skills"][0]["steps"][0]
    assert waits["action"]["action"] == "click" and waits["may_be_missing"] is True


def test_answering_before_the_question_cannot_make_an_unjudged_step_optional():
    with pytest.raises(ValueError, match="step_has_no_optional_hint"):
        confirm_optional_interstitial(_doc(_click("Take me to my board")), 0)


def test_the_effect_rule_calls_skipping_an_optional_setup_step_undoable():
    from conxa_core.llm.client import _EFFECTS_RULE
    assert "skipping an optional setup step" in _EFFECTS_RULE
    assert "When you cannot tell, answer reversible false" in _EFFECTS_RULE  # unsure still counts as cannot be undone


def test_a_recorder_flagged_got_it_is_asked_every_time_or_sometimes_and_never_made_optional_by_the_model():
    """EZ-76: the model's suggest_optional never builds the branch; the person gets the plain question."""
    from conxa_core.models.skill_spec import SkillStep

    from conxa_compile.compiler.second_opinion import apply_second_opinion
    from conxa_compile.compiler.step_key import step_keys

    step = SkillStep(action={"action": "click"}, target={"primary_selector": "#got-it"}, optional_hint={"container_signal": ".tour"})
    keys = step_keys([step])
    assert apply_second_opinion([step], [{"step_key": keys[0], "kind": "suggest_optional", "current": "", "proposed": "true"}]) == []
    assert step.action["action"] == "click" and not step.branch
    ask = _click("Got it", optional_hint={"container_signal": ".tour"})
    (q,) = [q for q in generate_questions(_doc(ask)) if q["kind"] == "popup"]
    assert "Got it" in q["title"] and q["title"].startswith("How often should ")


def test_a_recorded_close_carries_which_popup_it_may_close_for_sometimes_and_every_time():
    """Another popup can have the same button ("Close"): the run compares before it presses (owner, 2026-12-26)."""
    from conxa_compile.packaging.skill_package_builder_saved_skill import _saved_step_to_execution_step as packed

    mark = "a" * 64
    def step(label, **extra):
        made = _click(label, _notice() if label != "Send" else None, **extra)
        made["signals"]["popup"] = mark
        return made
    sometimes = packed(confirm_optional_interstitial(_doc(step("Close")), 0)["skills"][0]["steps"][0])
    every = packed(confirm_optional_interstitial(_doc(step("Close")), 0, keep_as_step=True, may_be_missing=True)["skills"][0]["steps"][0])
    assert [(s["type"], s["popup"]) for s in (sometimes, every)] == [("try_dismiss", mark)] * 2
    assert every["timeout_ms"] == 4000 > sometimes["timeout_ms"]   # "every time" waits for it
    assert every["candidates"] == ['internal:role=button[name="Close"]']
    # Not a close, or never answered "every time": the click it was.
    assert packed({**step("Send"), "may_be_missing": True})["type"] == "click"
    assert packed(step("Close"))["type"] == "click"
