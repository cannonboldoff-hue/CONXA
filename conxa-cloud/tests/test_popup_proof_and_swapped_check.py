"""EZ-70c: Approve's "how can we tell it worked?" walk reaches the popup option that will run. EZ-52: a fix for a
failing "page changes" check on a step that can be undone drops that check instead of swapping it for another."""

from __future__ import annotations

from conxa_compile.compiler.action_semantics import judged_irreversible
from conxa_compile.conversation.completion_checks import irreversible_without_proof
from conxa_compile.editor.copilot_proposals import _drop_swapped_check


def _fork_doc(author_approved: bool, role: str = "consequential") -> dict:
    option_step = {"action": "click", "semantic_description": "Click Delete", "consequence": "irreversible", "validation": {}}
    fork = {"action": "outcome_fork", "intent": "popup", "outcome_fork": {"states": [{
        "id": "s1", "policy": {"mode": "auto", "option_id": "yes", "author_approved": author_approved},
        "options": [{"id": "yes", "role": role, "steps": [option_step]}],
    }]}}
    return {"skills": [{"steps": [{"action": "click", "intent": "open", "validation": {"effect": {}}}, fork]}]}


def test_an_approved_popup_option_that_cannot_be_undone_needs_an_agreed_check():
    keys = irreversible_without_proof(_fork_doc(author_approved=True))
    assert len(keys) == 1 and keys[0].endswith("::outcome_fork.states[0].options[0].steps[0]")


def test_an_option_nobody_will_pick_is_not_asked_to_prove_anything():
    assert irreversible_without_proof(_fork_doc(author_approved=False)) == []


def test_a_fix_for_a_failed_page_change_check_drops_it_when_the_step_can_be_undone():
    step = {"action": "click", "semantic": {"effect_judgement": {"reversible": True, "confidence": 0.95}},
            "validation": {"assertions": [{"type": "state_changed", "required": True},
                                          {"type": "text_present", "target": "See results", "required": True}]}}
    if judged_irreversible(step) is not False:   # the judgement shape this test relies on must read as "can be undone"
        raise AssertionError("judgement not read as reversible")
    proposed = [{"type": "text_present", "target": "See results", "required": True},
                {"type": "text_present", "target": "Search books", "required": True}]
    assert _drop_swapped_check(step, "validation.assertions", proposed) == [{"type": "text_present", "target": "See results", "required": True}]
