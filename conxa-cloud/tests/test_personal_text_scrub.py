"""W5-h: a signed-in address in a page TITLE (Gmail) no longer blocks every build; one in how a step finds
its element still does."""

from __future__ import annotations

import pytest

from conxa_compile.compiler.selector_filters import drop_personal_target_text
from conxa_compile.packaging.skill_package_builder import _assert_no_account_text

TITLE = "Inbox (274) - someone@example.com - Gmail"


def test_the_address_is_cut_out_of_the_page_title_at_capture():
    out = drop_personal_target_text([{"page": {"title": TITLE, "url": "https://mail.google.com/"}, "target": {}}])
    assert "@" not in out[0]["page"]["title"] and "Gmail" in out[0]["page"]["title"]


def test_a_title_with_no_address_is_untouched():
    ev = {"page": {"title": "Inbox - Gmail"}, "target": {}}
    assert drop_personal_target_text([ev])[0] is ev


def _doc(**step):
    return {"skills": [{"steps": [step]}]}


def test_the_build_ignores_an_address_in_the_title_that_is_not_shipped():
    _assert_no_account_text(_doc(signals={"context": {"page_title": TITLE}}), "Send mail")


def test_the_build_still_refuses_an_address_in_how_a_step_finds_its_element():
    with pytest.raises(ValueError):
        _assert_no_account_text(_doc(target={"primary_selector": 'text="someone@acme.io"'}), "Send mail")
    with pytest.raises(ValueError):
        _assert_no_account_text(_doc(signals={"semantic": {"text": "someone@acme.io"}}), "Send mail")


def test_a_picked_suggestion_leaves_no_address_in_its_meaning_or_surroundings():
    ev = {"target": {"inner_text": "kiran <k@acme.io>"}, "semantic": {"normalized_text": "kiran k@acme.io", "role": "option"},
          "anchors": [{"element": "kiran <k@acme.io>", "relation": "inside"}]}
    out = drop_personal_target_text([ev], names=[])[0]
    assert "k@acme.io" not in str(out) and out["semantic"]["role"] == "option"
    _assert_no_account_text(_doc(signals={"semantic": out["semantic"]}), "Send mail")


def test_a_suggestion_list_with_contacts_is_not_kept_as_choices():
    ev = {"target": {}, "choice_context": {"kind": "aria_listbox", "options": [{"label": "Bo <bo@acme.io>"}]}}
    plain = {"target": {}, "choice_context": {"kind": "aria_listbox", "options": [{"label": "qa"}]}}
    out = drop_personal_target_text([ev, plain], names=[])
    assert "choice_context" not in out[0] and out[1]["choice_context"] == plain["choice_context"]

def test_a_suggestion_clicked_after_typing_follows_that_input_even_with_the_address_blanked():
    from conxa_compile.compiler.build_reads import _looks_numeric

    typed = {"action": {"action": "type", "value": "kiran"}, "extras": {"sequence": 1}, "target": {}}
    pick = {"action": {"action": "click"}, "extras": {"sequence": 2},
            "target": {"role": "option", "inner_text": "Kiran N <k@acme.io>"}}
    other = {"action": {"action": "click"}, "extras": {"sequence": 3}, "target": {"role": "button", "inner_text": "kiran"}}
    out = drop_personal_target_text([typed, pick, other], names=[])
    assert out[1]["extras"]["suggestion_of"] == 1 and "k@acme.io" not in str(out)
    assert "suggestion_of" not in out[2]["extras"]
    assert _looks_numeric("7,276,000 (2011)") and not _looks_numeric("Show map of Maharashtra")
