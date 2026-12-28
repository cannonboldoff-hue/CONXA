"""MD-22: a click that picks a suggestion named an input; when that input stops being one ("Nothing changes"), the pick
looks for the recorded words and never for an input nobody fills in."""

from __future__ import annotations

import copy
import json
from pathlib import Path

from conxa_compile.editor.workflow_mutations import merge_skill_inputs

EVIDENCE = Path(__file__).resolve().parents[2] / "docs" / "testing" / "evidence" / "MD-DEV" / "MW1c-round2-step7-hints.json"


def _doc(hints: dict, typed_value: str = "SBI") -> dict:
    typing = {"action": "type", "input_binding": "select_mutual_fund", "value": typed_value}
    pick = {"action": "click", "handler_hints": hints}
    return {"inputs": [{"id": "select_mutual_fund", "default": "SBI", "type": "text"}], "meta": {}, "skills": [{"steps": [typing, pick]}]}


def _hints_from_the_failed_build() -> dict:
    return json.loads(EVIDENCE.read_text(encoding="utf-8"))["handler_hints"] if EVIDENCE.exists() else {"suggestion_input": "select_mutual_fund"}


def test_a_pick_straight_after_its_typing_follows_what_that_step_types_when_the_package_is_built():
    doc = _doc(_hints_from_the_failed_build())
    before = copy.deepcopy(doc)
    out = merge_skill_inputs(doc, [], None)
    steps = out["skills"][0]["steps"]
    hints = steps[1]["handler_hints"]
    assert hints["suggestion_input"] == "" and hints["suggestion_after_typed"] is True
    # The typed text is edited afterwards: the words are read from the step as it is NOW, never frozen at removal.
    from conxa_compile.packaging.skill_package_builder_saved_skill import _follow_typed_pick

    built = [{"action": "type", "value": "HDFC Mutual Fund"}, {"action": "click", "handler_hints": dict(hints)}]
    _follow_typed_pick(built)
    assert built[1]["handler_hints"]["suggestion_text"] == "HDFC Mutual Fund" and not built[1]["handler_hints"]["suggestion_input"]
    assert doc == before, "the caller's own document is left as it was"


def test_with_another_step_between_the_typing_steps_words_are_kept_and_win_over_an_old_default():
    doc = _doc({"suggestion_input": "select_mutual_fund"}, typed_value="HDFC")
    doc["skills"][0]["steps"].insert(1, {"action": "wait"})
    hints = merge_skill_inputs(doc, [], None)["skills"][0]["steps"][2]["handler_hints"]
    assert hints["suggestion_text"] == "HDFC" and not hints.get("suggestion_after_typed")


def test_a_pick_whose_input_stays_is_left_alone():
    doc = _doc({"suggestion_input": "select_mutual_fund"}, typed_value="{{select_mutual_fund}}")
    out = merge_skill_inputs(doc, doc["inputs"], None)
    assert out["skills"][0]["steps"][1]["handler_hints"] == {"suggestion_input": "select_mutual_fund"}


def test_a_pick_with_no_words_anywhere_keeps_the_flag_so_the_build_can_refuse_it():
    doc = _doc({"suggestion_input": "select_mutual_fund"}, typed_value="")
    doc["skills"][0]["steps"][0]["input_binding"] = ""
    doc["inputs"][0]["default"] = ""
    doc["skills"][0]["steps"].insert(1, {"action": "wait"})
    hints = merge_skill_inputs(doc, [], None)["skills"][0]["steps"][2]["handler_hints"]
    assert hints["suggestion_input"] == "" and hints["suggestion_text"] == "" and hints["suggestion_after_typed"] is True


def test_a_text_typed_in_another_box_never_leaks_into_the_pick():
    """Review 3: "Quarterly report" typed, then the input's own box, then the pick: the pick must not read the other box."""
    doc = _doc({"suggestion_input": "select_mutual_fund"}, typed_value="{{other}}")
    doc["inputs"].append({"id": "other", "default": "", "type": "text"})
    doc["skills"][0]["steps"][0]["input_binding"] = "other"
    doc["skills"][0]["steps"].insert(0, {"action": "type", "value": "Quarterly report"})
    hints = merge_skill_inputs(doc, [doc["inputs"][1]], None)["skills"][0]["steps"][2]["handler_hints"]
    assert hints["suggestion_text"] == "SBI"   # the removed input's own default, not "Quarterly report" or {{other}}


def test_a_pick_is_left_alone_while_its_typing_step_still_uses_the_input():
    doc = _doc({"suggestion_input": "select_mutual_fund"}, typed_value="{{select_mutual_fund}}")
    doc["skills"][0]["steps"].insert(1, {"action": "wait"})
    out = merge_skill_inputs(doc, [], None)
    assert out["skills"][0]["steps"][2]["handler_hints"] == {"suggestion_input": "select_mutual_fund"}


def test_text_typed_in_a_sibling_popup_option_does_not_reach_a_pick_in_the_next_one():
    pick = {"action": "click", "handler_hints": {"suggestion_input": "select_mutual_fund"}}
    option_a = {"steps": [{"action": "type", "value": "From option A"}]}
    option_b = {"steps": [pick]}
    doc = {"inputs": [{"id": "select_mutual_fund", "default": "SBI", "type": "text"}], "meta": {},
           "skills": [{"steps": [{"action": "click", "outcome_fork": {"states": [{"options": [option_a, option_b]}]}}]}]}
    out = merge_skill_inputs(doc, [], None)
    inner = out["skills"][0]["steps"][0]["outcome_fork"]["states"][0]["options"][1]["steps"][0]["handler_hints"]
    assert inner["suggestion_text"] == "SBI"


def test_an_email_or_a_two_letter_text_is_kept_whether_or_not_another_step_sits_between():
    for typed in ("someone@gmail.com", "ab"):
        doc = _doc({"suggestion_input": "select_mutual_fund"}, typed_value=typed)
        doc["skills"][0]["steps"][0]["input_binding"] = ""
        doc["skills"][0]["steps"].insert(1, {"action": "wait"})
        assert merge_skill_inputs(doc, [], None)["skills"][0]["steps"][2]["handler_hints"]["suggestion_text"] == typed


def test_a_pick_inside_a_body_is_fixed_too():
    doc = _doc({})
    doc["skills"][0]["steps"][1] = {"action": "if_present", "branch": {"steps": [{"action": "click", "handler_hints": {"suggestion_input": "select_mutual_fund"}}]}}
    out = merge_skill_inputs(doc, [], None)
    inner = out["skills"][0]["steps"][1]["branch"]["steps"][0]["handler_hints"]
    assert inner["suggestion_input"] == "" and inner["suggestion_text"] == "SBI"   # first in its own list: no typing step before it
