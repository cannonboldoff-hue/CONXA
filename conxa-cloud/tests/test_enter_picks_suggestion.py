"""EZ-29: Enter pressed in a suggestion box right after typing picked the offered option (a Jira label). Replayed as a
bare key before the list loads it picks nothing, so the step names the typed input and the run picks the option."""

from __future__ import annotations

import json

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
    assert step["handler_hints"]["suggestion_after_typed"] is True
    assert "QA-EZ" not in json.dumps(step["handler_hints"])   # an input's recorded value is never copied into the step


def _fixed_text_hints(typed_value: str, *, password: bool = False) -> dict:
    """The Enter step's hints when the typed words were fixed text (what an answer of "nothing changes" leaves)."""
    from unittest.mock import patch

    from conxa_compile.compiler import build, build_follow

    real = build_follow.bind_suggestion_picks

    def as_fixed_text(steps, events):
        for st in steps:
            if st.input_binding and st.value == "{{" + st.input_binding + "}}":
                st.value, st.input_binding = typed_value, None
        real(steps, events)

    typed = _boxed(_typed(typed_value, 1))
    if password:
        typed["semantic"] = {**typed["semantic"], "input_type": "password"}
    doc = _compile_doc([typed, _enter()], patch.object(build, "bind_suggestion_picks", side_effect=as_fixed_text))
    return next(s for s in doc["skills"][0]["steps"] if s.get("value") == "Enter")["handler_hints"]


def test_enter_after_a_fixed_typed_text_also_follows_the_typing_step():
    """EZ-74: the typed label is fixed text (not an input); a bare Enter sent before the list loads picked nothing."""
    hints = _fixed_text_hints("QA-EZ-F2")
    assert hints["suggestion_after_typed"] is True and not hints["suggestion_input"]
    assert "QA-EZ-F2" not in json.dumps(hints)   # only a flag is kept; the words are read when the package is built


@pytest.mark.parametrize("typed", ["ab", "someone@gmail.com", "pick me or someone@gmail.com"])
def test_words_too_short_or_a_personal_email_never_make_a_fixed_text_pick(typed):
    assert not _fixed_text_hints(typed).get("suggestion_after_typed")


def test_a_secret_typed_before_enter_never_makes_a_pick():
    assert not _fixed_text_hints("hunter2", password=True).get("suggestion_after_typed")


def _pair(typed_value, **hints):
    return [{"action": "type", "value": typed_value},
            {"action": "keyboard_shortcut", "value": "Enter", "handler_hints": {"suggestion_after_typed": True, **hints}}]


@pytest.mark.parametrize("typed, want", [
    ("{{label}}", {"suggestion_input": "label", "suggestion_text": ""}),                 # typed as an input (also after an edit)
    ("QA-EZ-F2", {"suggestion_input": "", "suggestion_text": "QA-EZ-F2"}),               # fixed text, as it is NOW
    ("renamed words", {"suggestion_input": "", "suggestion_text": "renamed words"}),     # edited later: never the old words
])
def test_the_pick_words_are_read_from_the_typing_step_when_the_package_is_built(typed, want):
    from conxa_compile.packaging.skill_package_builder_saved_skill import _follow_typed_pick

    steps = _pair(typed, suggestion_input="old_input")
    _follow_typed_pick(steps)
    assert {k: steps[1]["handler_hints"][k] for k in want} == want


@pytest.mark.parametrize("typed", ["start {{label}} end", ""])
def test_an_edited_typing_step_that_cannot_be_followed_clears_the_stale_words_and_keeps_the_flag(typed):
    """The runtime then fails the step (never a bare Enter, never a silent pass)."""
    from conxa_compile.packaging.skill_package_builder_saved_skill import _follow_typed_pick

    steps = _pair(typed, suggestion_input="old_input", suggestion_text="old words")
    _follow_typed_pick(steps)
    assert steps[1]["handler_hints"] == {"suggestion_after_typed": True, "suggestion_input": "", "suggestion_text": ""}


@pytest.mark.parametrize("typed", ["someone@gmail.com", "ab"])
def test_md_22_a_short_text_or_an_email_address_is_picked_by_exactly_one_match(typed):
    """The typing step already carries the text, and the run needs exactly one option holding it: no reason to refuse."""
    from conxa_compile.packaging.skill_package_builder_saved_skill import _follow_typed_pick

    steps = [{"action": "type", "value": typed}, {"action": "click", "handler_hints": {"suggestion_after_typed": True}}]
    _follow_typed_pick(steps)
    assert steps[1]["handler_hints"]["suggestion_text"] == typed and not steps[1]["handler_hints"]["suggestion_input"]


@pytest.mark.parametrize("typed", ["start {{label}} end", ""])
def test_md_22_a_click_pick_that_has_no_words_is_refused_when_the_package_is_built(typed):
    """On a runtime from before the click check, such a step would press the recorded option and pass."""
    from conxa_compile.packaging.skill_package_builder_saved_skill import _follow_typed_pick

    steps = [{"action": "type", "value": typed}, {"action": "click", "handler_hints": {"suggestion_after_typed": True}}]
    with pytest.raises(ValueError, match="picks from a list"):
        _follow_typed_pick(steps)


def test_a_step_between_the_typing_and_the_enter_leaves_no_words_to_pick():
    from conxa_compile.packaging.skill_package_builder_saved_skill import _follow_typed_pick

    steps = [_pair("QA-EZ-F2")[0], {"action": "wait"}, _pair("x", suggestion_input="old")[1]]
    _follow_typed_pick(steps)
    assert steps[2]["handler_hints"]["suggestion_input"] == "" and not steps[2]["handler_hints"]["suggestion_text"]


def test_a_pair_inside_a_loop_or_branch_body_is_followed_too():
    from conxa_compile.packaging.skill_package_builder_saved_skill import _follow_typed_pick

    looped, branched = _pair("{{label}}"), _pair("QA-EZ-F2")
    steps = [{"action": "for_each", "for_each": {"steps": looped}}, {"action": "if_present", "branch": {"steps": branched}}]
    _follow_typed_pick(steps)
    assert looped[1]["handler_hints"]["suggestion_input"] == "label"
    assert branched[1]["handler_hints"]["suggestion_text"] == "QA-EZ-F2"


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
