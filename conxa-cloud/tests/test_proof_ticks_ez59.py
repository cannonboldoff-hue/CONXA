"""EZ-59: ticked web-address / "what you typed" options are not the agreed proof of a step that cannot be undone,
so the question says so at once instead of coming back at Approve."""
from __future__ import annotations

from conxa_compile.conversation import clarify, completion_checks, step_naming

STEP = {"action": {"action": "click"}, "intent": "click_create", "consequence": "irreversible",
        "validation": {"effect": {"kind": "send", "checks": [
            {"id": "c1", "rung": "completed", "witness": "renderer", "role": "veto",
             "probe": {"type": "failure_signal", "scope": "new_since_baseline"}, "plain": "no error"}]}}}
DOC = {"skills": [{"steps": [STEP]}], "inputs": []}
KEY = clarify.step_keys(step_naming._steps(DOC))[0]
Q = {"kind": "done_when", "needs_proof": True}


def test_ticking_an_address_check_alone_leaves_the_proof_missing():
    assert completion_checks.proof_still_missing(Q, {"selected": [f"{KEY}#0"]}, DOC)
    assert completion_checks.proof_still_missing(Q, {"selected": []}, DOC)


def test_typed_words_or_an_agreed_completion_check_are_enough():
    assert not completion_checks.proof_still_missing(Q, {"selected": [], "custom_text": "Issue created"}, DOC)
    assert not completion_checks.proof_still_missing(Q, {"selected": [f"effect:{KEY}"]}, DOC)


def test_a_question_that_does_not_need_proof_is_never_held():
    assert not completion_checks.proof_still_missing({"kind": "done_when"}, {"selected": []}, DOC)
