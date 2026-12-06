"""What an AI did becomes ordinary steps, described by code, never by the model."""

from __future__ import annotations

import pytest

from conxa_compile.compiler.ai_fix import AiFixError, steps_from_actions
from app.services.ai_fix_guard import check

ACTIONS = [
    {"kind": "click", "target": {"tag": "button", "role": "button", "type": "", "name": "Add filter", "testid": ""}},
    {"kind": "fill", "value": "INV-7", "target": {"tag": "input", "role": "textbox", "type": "text", "name": "Invoice", "testid": "inv"}},
    {"kind": "read_text"},
]


def test_actions_become_steps_with_code_built_selectors():
    steps = steps_from_actions(ACTIONS)
    assert [s["type"] for s in steps] == ["click", "fill"]          # reading changes nothing, so it is not kept
    assert steps[0]["target"]["primary_selector"] == 'internal:role=button[name="Add filter"]'
    assert steps[1]["target"]["primary_selector"].startswith("internal:testid=")   # the sturdiest signal first
    assert steps[1]["identity_bundle"]["fingerprint"]["name"] == "Invoice"
    assert all(s["origin"] == "ai_fix" for s in steps)


def test_a_value_the_run_was_given_stays_an_input_not_a_frozen_value():
    fill = steps_from_actions(ACTIONS, {"invoice_number": "INV-7"})[1]
    assert (fill["value"], fill["input_binding"]) == ("{{invoice_number}}", "invoice_number")
    assert steps_from_actions(ACTIONS, {"invoice_number": "INV-9"})[1]["value"] == "INV-7"


def test_an_element_that_cannot_be_described_is_refused():
    with pytest.raises(AiFixError):
        steps_from_actions([{"kind": "click", "target": {"tag": "div", "role": "text", "name": "", "testid": ""}}])
    with pytest.raises(AiFixError):
        steps_from_actions([{"kind": "read_text"}])


def test_the_steps_pass_the_cloud_check_for_their_place():
    live = [{"type": "click", "selector": "#a"}, {"type": "click", "selector": "#b"}, {"type": "click", "selector": "#c"}]
    assert len(check(live, [live[0], *steps_from_actions(ACTIONS), live[2]], 1, 1)) == 2


def test_clicks_that_replace_a_step_that_cannot_be_undone_cannot_be_undone_either():
    click, fill = steps_from_actions(ACTIONS, replaces_irreversible=True)
    assert click["destructive"] is True and "destructive" not in fill
    assert all("destructive" not in s for s in steps_from_actions(ACTIONS))
