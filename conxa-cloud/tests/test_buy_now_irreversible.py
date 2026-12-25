"""A purchase button counts as irreversible; look-alike words do not (PROD-11b)."""
from __future__ import annotations

import re

import pytest

from conxa_compile.compiler.destructive_semantics import classify_consequence
from conxa_compile.policy.bundle import get_default_policy_dict


def _click(label: str) -> dict:
    intent = "click_" + re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_") + "_button"
    return {
        "action": {"action": "click"},
        "target": {"tag": "button", "type": "button", "inner_text": label, "role": "button"},
        "semantic": {"normalized_text": label, "role": "button", "final_intent": intent},
    }


@pytest.mark.parametrize("label", ["Buy Now", "Buy it now", "Place order", "Pay now", "Complete purchase"])
def test_purchase_buttons_are_irreversible(label):
    assert classify_consequence(_click(label), get_default_policy_dict()) == "irreversible"


@pytest.mark.parametrize("label", ["Display options", "Proceed to checkout", "Purchase history", "Buyer guide"])
def test_look_alike_buttons_are_not_irreversible(label):
    assert classify_consequence(_click(label), get_default_policy_dict()) != "irreversible"


def test_ambiguous_failure_names_the_elements_it_could_not_choose_between():
    """PROD-11d: the person is told which ones tied and sent to Human Edit, not left with a vague line."""
    from conxa_compile.conversation.failure_summary import summarize

    text = summarize("Ambiguous element resolution (x)", "ambiguous", ["Apple Juice", "Pineapple Juice"])
    assert "“Apple Juice”" in text and "“Pineapple Juice”" in text and "Human Edit" in text
    assert "Human Edit" not in summarize("Ambiguous element resolution (x)", "ambiguous", [])
    assert "Human Edit" not in summarize("Element not found (resolve miss)", "not_found", ["A", "B"])


def test_a_covered_click_is_not_blamed_on_the_page_responding():
    # EZ-30: a notice covered the button; the click also ended in "Timeout ...ms exceeded".
    from conxa_compile.conversation.failure_summary import summarize
    text = "Step 3 (click) failed: Another element was covering the target, so the click couldn't land. (locator.click: Timeout 2500ms exceeded.)"
    out = summarize(text)
    assert "covering" in out and "respond" not in out
    assert "respond" not in summarize("locator.click: Timeout 2500ms exceeded.\n  - <div> intercepts pointer events")
    assert "respond" in summarize("locator.click: Timeout 2500ms exceeded.")


def test_an_answer_given_too_late_is_said_in_plain_words():
    """PG-18: a question answered after its page was closed read "Something went wrong at this step"."""
    from pathlib import Path

    from conxa_compile.conversation.failure_summary import summarize

    said = "The question at step 2 waited too long for an answer, so the run ended there. Nothing was done after it asked."
    assert "waited too long for an answer" in summarize(said)
    assert "waited too long" in summarize("The pause before step 3 has expired or was never opened. Run the test again")
    # The run history keeps the runtime's own words, so those must be plain too.
    server = (Path(__file__).parents[2] / "runtime" / "app" / "server.js").read_text(encoding="utf-8")
    refused = server[server.index('event: "fork_resume_refused"'):][:2000]
    assert "waited too long for an answer" in refused and "without resume_from" not in refused
    # A hand-over or an AI part: the person or the AI may have acted on the page meanwhile, so nothing is claimed undone.
    for event in ("span_resume_refused", "handover_resume_refused"):
        late = server[server.index(f'event: "{event}"'):][:900]
        assert "check the app before you run it again" in late and "resume_from to restart" not in late and "Nothing was done" not in late
    late = summarize("The run waited too long for an answer at step 2, so it ended there. Something may already have been done on the page while it waited, so check the app before you run it again.")
    assert "check the app before you run it again" in late and "Nothing was done" not in late
