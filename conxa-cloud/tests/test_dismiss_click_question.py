"""A "Not now" or "Close" click the recorder did not flag is still asked about (owner, 2026-12-10); only the answer makes it optional."""

from __future__ import annotations

import pytest

from conxa_compile.conversation.step_naming import is_dismiss_click
from conxa_compile.editor.popup_mutations import confirm_optional_interstitial


def _click(label: str, **extra) -> dict:
    return {"action": {"action": "click"}, "target": {"primary_selector": f'internal:role=button[name="{label}"]'},
            "identity_bundle": {"fingerprint": {"tag": "button", "role": "button", "inner_text": label}}, **extra}


@pytest.mark.parametrize("label", ["Not now", "Close", "Dismiss", "No thanks", "Got it", "×"])
def test_close_this_words_are_asked_about(label):
    assert is_dismiss_click(_click(label))


@pytest.mark.parametrize("label", ["Create repository", "Save", "Cancel", "Send"])
def test_real_actions_are_not(label):
    assert not is_dismiss_click(_click(label))


def test_a_step_already_made_optional_is_not_asked_again():
    assert not is_dismiss_click(_click("Not now", branch={"candidates": ["x"]}))


def _doc(step):
    return {"skills": [{"steps": [step]}], "meta": {"version": 1}}


def test_yes_makes_it_skip_when_missing_and_keep_changes_nothing():
    doc = _doc(_click("Not now"))
    made = confirm_optional_interstitial(doc, 0)["skills"][0]["steps"][0]
    assert made["action"]["action"] == "try_dismiss" and made["branch"]["candidates"] == ['internal:role=button[name="Not now"]']
    kept = _doc(_click("Not now"))
    assert confirm_optional_interstitial(kept, 0, keep_as_step=True) == kept


def test_an_ordinary_step_still_refuses():
    with pytest.raises(ValueError, match="step_has_no_optional_hint"):
        confirm_optional_interstitial(_doc(_click("Save")), 0)
