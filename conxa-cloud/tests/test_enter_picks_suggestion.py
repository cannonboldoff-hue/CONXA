"""EZ-29: Enter pressed in a suggestion box right after typing picked the offered option (a Jira label). Replayed as a
bare key before the list loads it picks nothing, so the step names the typed input and the run picks the option."""

from __future__ import annotations

import pytest

from conxa_compile.editor.copilot_proposals import proposal_summary
from tests.test_compile_ledger import _compile_doc
from tests.test_search_click_rebind import URL, _typed

PAGE = f"{URL}|Shop|aaa"


def _boxed(ev: dict, ref: str = "box:1") -> dict:
    ev["target"] = {**ev["target"], "role": "combobox"}
    ev["semantic"] = {**ev["semantic"], "role": "combobox"}
    ev["extras"] = {**ev["extras"], "element_ref": ref}
    return ev


def _enter(seq: int = 2, *, after: str = f"{URL}|Shop|bbb", ref: str = "box:1", options_open: bool = True) -> dict:
    ev = _boxed(_typed("", seq), ref)
    if options_open:
        ev["extras"]["options_open"] = True   # the recorder saw an option list open at the key press
    ev["action"] = {"action": "keyboard_shortcut", "timestamp": "2026-01-01T00:00:02Z",
                    "value": '{"key":"Enter","code":"","modifiers":{"ctrl":false,"shift":false,"alt":false,"meta":false}}'}
    ev["state_change"] = {"before": PAGE, "after": after, "dom_diff": None, "result_diff": None}
    return ev


def _enter_step(raw: list[dict]) -> dict:
    steps = _compile_doc(raw)["skills"][0]["steps"]
    return next(s for s in steps if s.get("value") == "Enter")


def test_enter_after_typing_in_a_suggestion_box_picks_the_option_holding_the_input():
    step = _enter_step([_boxed(_typed("QA-EZ", 1)), _enter()])
    assert step["handler_hints"]["suggestion_input"]


@pytest.mark.parametrize("raw", [
    [_boxed(_typed("QA-EZ", 1)), _enter(after="https://shop.test/results|Results|ccc")],   # left the page: a search
    [_boxed(_typed("QA-EZ", 1)), _enter(ref="box:2")],                                       # another box
    [_typed("QA-EZ", 1), _enter()],                                                          # first box is not a suggestion box
    [_boxed(_typed("QA-EZ", 1)), _enter(options_open=False)],                                # no list was open: a filter box
])
def test_any_other_enter_is_left_as_a_plain_key(raw):
    assert not _enter_step(raw)["handler_hints"].get("suggestion_input")


def test_the_card_for_a_key_step_names_the_key_in_plain_words():
    p = {"action_kind": "keyboard_shortcut", "after_label": "step 13", "fields": {"value": "Escape"}}
    assert proposal_summary({**p, "op": "insert_step"}) == "Press the Escape key after step 13"
    assert proposal_summary({"op": "insert_step", "action_kind": "date_pick", "after_label": "step 2"}) == "Add a date pick step after step 2"
