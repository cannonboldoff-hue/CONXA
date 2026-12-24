"""W7: a failure that reaches a person is one plain sentence from one catalog (conversation/failure_summary.py)."""

from __future__ import annotations

import re

import pytest

from conxa_compile.conversation import failure_summary as fs
from conxa_compile.conversation.actions import ACTIONS

SENTENCES = ([s for _p, s in fs._PATTERNS] + list(fs._BY_KIND.values()) + [fs._GENERIC]
             + [s for _p, s in fs._DOWNLOAD_REASONS] + [fs._DOWNLOAD_OTHER])


@pytest.mark.parametrize("sentence", SENTENCES)
def test_no_sentence_is_written_for_an_ai_client_or_a_developer(sentence):
    assert not re.search(r"\bCall \w+|get_skill_inputs|list_skills|\w+_\w+|\$\{|\bselector\b|\bDOM\b", sentence), sentence


def test_a_sentence_that_names_an_action_names_one_the_person_has():
    quoted = {m for s in SENTENCES for m in re.findall(r"“([^”]+)”", s)}
    labels = {a.label for a in ACTIONS.values()}
    for name in quoted & {"Build again", "Compile", "Test it"}:
        assert name in labels


@pytest.mark.parametrize("raw, expect", [
    ('Skill "wf" is missing required input(s): po_number. Call get_skill_inputs first.', "needs a value"),
    ("This workflow needs: po_number. Fill them in and run it again.", "needs a value"),
    ("Skill not found: wrk. Call list_skills first.", "Build again"),
    ("navigation_error: Page.goto: net::ERR_X", "start page can’t be reached"),
    ("The test browser is not showing the page at its normal size, so a click ... Run the test again.", "minimized"),
    ("The window showing the test browser is minimized or hidden, so the page ...", "minimized or hidden"),
    # WF-15: the run's tab (or the whole test browser) was closed mid-step.
    ("Step 5 (click) failed: The browser tab closed before the step finished.", "test browser closed"),
    ("locator.click: Target page, context or browser has been closed", "test browser closed"),
    # MD-48: a drop-down choice the site renamed or took away.
    ('Step 7 (select_option) failed: The list does not show exactly one choice called "Prospecting". The closest is "Prospecting (new)". It shows: Prospecting (new), Closed.',
     "does not show exactly one “Prospecting”. The closest is “Prospecting (new)”."),
    ('Step 7 (select) failed: The list does not show exactly one choice called "Prospecting". It shows: Lead.', "“Prospecting”. Record this step again"),
])
def test_runtime_messages_read_in_plain_words(raw, expect):
    out = fs.summarize(raw)
    assert expect in out and "Call " not in out and "get_skill_inputs" not in out


# WF-14: a download that got no usable file is marked bad input (to skip recovery), but the headline names the real reason.
@pytest.mark.parametrize("why, expect", [
    ("the downloaded file was empty or incomplete", "empty or cut short"),
    ("it did not finish downloading within 120 seconds", "took too long"),
    ("the download was interrupted before it finished", "stopped before"),
    ("none arrived within 120 seconds — the click before this step may not have triggered one", "No file started"),
    ("the download failed (HTTP 500)", "couldn’t be downloaded"),
])
def test_a_failed_download_names_its_reason_not_a_bad_value(why, expect):
    out = fs.summarize(f"Step 8 (download_observed) failed: Expected a file download at this step, but {why}.", "bad_input")
    assert expect in out and "values given" not in out


# RT-19 (2): each bad-value stop names its own cause. The raw text is the runtime's own message.
@pytest.mark.parametrize("why, expect", [
    ("this upload control accepts only one file, but 3 files were given", "takes one file"),
    ('Input "plan" = "x" is not one of: a, b', "isn’t one of the choices"),
    ('Input "tags" = "x" is not a valid subset of: a, b', "isn’t one of the choices"),
    ('Input "due" = "soon" is not a valid date; send one like 2026-09-25', "date you gave"),
    ("\"Later\" isn't a valid choice for answer. Valid choices: Yes, or \"ask\".", "answers a popup"),
    ('"Later" is not one of the choices for the "Save?" popup.', "isn’t one of its buttons"),
    ('The popup changed: "OK" is no longer one of its buttons.', "buttons have changed"),
    ("This step's address refers to {{id}}, which has no value, so it was not opened.", "page address needs a value"),
    ('The workflow "x" needs name, but the value is empty.', "wasn’t given"),
    ('Row 2 of the table has no value for "email", so the loop was not run.', "Row 2 of the table"),
    ("The table of values for this loop is not a list of rows. Give one row per line.", "couldn’t be read"),
    (r'The value found ("ab") does not match the expected pattern \d+.', "isn’t in the form"),
    ("wait_until: waited 30s for the text, but it did not happen", "didn’t happen in time"),
    ("wait_until: no element was given to wait for", "set up wrongly"),
    ("Clipboard: the clipboard is empty.", "nothing to copy or paste"),
    ("Clipboard: the browser would not let the workflow use the clipboard on this page.", "copy and paste on this page"),
    ("This drag has no drop target, so nothing was moved.", "set up wrongly"),
    ("for_each step has no max_iterations — refusing to run an uncapped loop", "set up wrongly"),
    ("upload step has no file path — the recorded download for this step didn't produce a file", "earlier download"),
])
def test_each_bad_value_stop_says_its_own_cause(why, expect):
    out = fs.summarize(f"Step 2 (x) failed: {why}", "bad_input")
    assert expect in out and "values given for this test" not in out


def test_an_unrecognised_bad_value_keeps_the_bad_input_sentence():
    assert fs.summarize("Step 2 (x) failed: something new", "bad_input") == fs._BY_KIND["bad_input"]


def test_an_app_refusal_of_the_value_says_to_change_it_and_test_again():
    """A taken email is a wrong input, not a broken step: no Human Edit, just another value."""
    said = 'Step 9 (click) failed: The app says this already exists in "Email": "This email already belongs to a contact."'
    for kind in ("fault:duplicate", "fault:validation"):
        out = fs.summarize(said, kind)
        assert out.endswith('to a contact." Change that value on the test card and test again.')
        assert "Human Edit" not in out
    assert "test card" not in fs.summarize("Step 1 (click) failed: The app says you don't have access to this", "fault:no_permission")
