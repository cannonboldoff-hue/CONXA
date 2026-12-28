"""T-BUG-03 / T-UX-39, owner 2026-12-13: a download, a plain link or a menu opener can be undone."""

from __future__ import annotations

import pytest

from conxa_compile.compiler.action_semantics import judged_irreversible
from conxa_compile.compiler.destructive_semantics import undoable_by_effect
from conxa_compile.policy.bundle import get_policy_bundle

POLICY = get_policy_bundle().data


def _click(text: str, effect: str = "", tag: str = "a", **extras) -> dict:
    return {"action": {"action": "click"}, "target": {"tag": tag, "inner_text": text}, "semantic": {},
            "post_condition": {"classified_effect": effect}, "extras": extras}


@pytest.mark.parametrize("ev", [
    _click("CSV (.zip)", caused_download=True),
    _click("Acme Ltd", "navigation", link_get=True),
    _click("good first issue", "navigation", link_get=True),
    _click("Event", "dialog_opened", opens_popup=True),
    _click("Show actions", "expansion", tag="button"),
    _click("Search", "none", tag="button", opens_popup=True),   # EZ-52: Open Library's search opener
])
def test_a_click_that_only_downloads_moves_or_opens_can_be_undone(ev):
    assert undoable_by_effect(ev, POLICY) is True


@pytest.mark.parametrize("ev", [
    _click("Delete", "dialog_opened", opens_popup=True),
    _click("Delete account", "navigation", link_get=True),
    _click("Place order", "navigation", link_get=True),
    _click("Create", "dialog_opened", tag="button"),
    _click("Delete", "none", tag="button", opens_popup=True),
    _click("Search", "none", tag="button"),   # not a menu opener: no recorded reason to call it undoable
    _click("Save", "content_change", tag="button"),
    _click("Export", caused_download=True, form_method="post"),
])
def test_a_commit_a_delete_or_a_post_form_never_counts(ev):
    assert undoable_by_effect(ev, POLICY) is False


def test_the_persons_own_answer_still_beats_the_rule():
    step = _click("CSV", caused_download=True)
    step["semantic"] = {"undoable_effect": True, "effect_judgement": {"person": "irreversible"}}
    assert judged_irreversible(step) is True
    step["semantic"] = {"undoable_effect": True, "effect_judgement": {"reversible": False, "confidence": 0.9}}
    assert judged_irreversible(step) is False


def test_the_chat_never_claims_a_change_or_a_question_that_is_not_there():
    from conxa_compile.conversation.harness import honest_reply

    text = "The click found nothing. I've proposed exactly that one change. I have one quick question before you test it."
    assert honest_reply(text, has_change=False, has_question=False) == "The click found nothing."
    assert honest_reply(text, has_change=True, has_question=True) == text


def test_finishing_a_panel_the_person_opened_is_not_a_popup():
    from conxa_compile.conversation.step_naming import is_own_panel

    opener = {"action": "click", "signals": {"post_condition_effect": "dialog_opened"}, "intent": "open_date_picker"}

    def click(label):
        return {"action": "click", "identity_bundle": {"fingerprint": {"inner_text": label}}, "signals": {}}

    assert is_own_panel([opener, click("Done")], 1) is True
    assert is_own_panel([opener, click("No thanks")], 1) is False
    assert is_own_panel([click("Done")], 0) is False


def test_the_newest_one_each_time_follows_the_shape_of_the_name():
    import re

    from conxa_compile.compiler.build_follow import follow_newest_version
    from conxa_core.models.skill_spec import SkillStep

    nav = SkillStep(action="navigate", intent="open", url="https://github.com/cli/cli/releases/tag/v2.75.0")
    click = SkillStep(action="click", intent="download",
                      identity_bundle={"fingerprint": {"inner_text": "gh_2.75.0_checksums.txt"}})
    follow_newest_version([nav, click], [{"newest": ["v2.75.0"]}])
    assert nav.url == "https://github.com/cli/cli/releases/latest"
    assert re.match(click.name_pattern, "gh_2.80.1_checksums.txt")
    assert not re.match(click.name_pattern, "gh_2.80.1_linux_amd64.deb")


def test_a_read_value_is_not_named_after_the_page():
    from conxa_compile.compiler.build_reads import _extract_label

    ev = {"extras": {"section_heading": "New York NY"}, "page": {"title": "7-Day Forecast for New York NY"}}
    assert _extract_label(ev, {"inner_text": "Sunny, high 40" }) == "result"


def test_a_spinner_or_two_labels_run_together_name_nothing_odd():
    from conxa_compile.display_text import clean_name

    assert clean_name("Loading…") == ""
    assert clean_name("Not visible on selected sales channels or marketsDraft") == "Draft"
    assert clean_name("Loading dock") != ""
    assert clean_name("Sign in with GitHub") == "Sign in with GitHub"


def test_a_name_without_its_dash_note_and_run_this_are_understood():
    from conxa_compile.running import run_chat

    flows = [{"name": "QA-20261213-M3-1 - safe to delete"}, {"name": "Pay bill"}]
    assert run_chat.match_name("Run QA-20261213-M3-1 for each row of that file", flows) == 0
    assert run_chat.asks_to_run("run for this") and not run_chat.asks_to_run("what did it read yesterday, tell me")


def test_today_at_eleven_is_one_run_on_today():
    import time

    from conxa_compile.running import run_chat

    now = time.mktime((2026, 12, 13, 9, 0, 0, 0, 0, -1))
    reply = {"tool": "schedule", "cron": "0 11 * * *", "when": "every day at 11:00"}
    once = run_chat.once_if_asked(reply, "schedule Date for 01/20/2026 today at 11:00 AM", now)
    assert once["cron"] == "0 11 13 12 *" and once["when"] == "once, on 13 December 2026 at 11:00"
    assert run_chat.once_if_asked(reply, "every day at 11, starting today", now) is reply


def test_a_press_that_sent_a_change_is_judged_by_the_model_not_the_rule_ez88():
    # EZ-88: a box or menu opener, or a download, that the recording saw send a data-changing request is not "undoable by effect".
    assert undoable_by_effect(_click("Show actions", "expansion", tag="button", sent_routes=["POST /items"]), POLICY) is False
    assert undoable_by_effect(_click("CSV (.zip)", caused_download=True, sent_routes=["POST /export"]), POLICY) is False
