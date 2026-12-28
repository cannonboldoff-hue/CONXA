"""MD-11: a search result opened in a new tab (Ctrl+click) must be a click that follows the input, never the recorded
record's address typed into a fresh tab."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from tests.test_search_click_rebind import URL, _click, _names, _steps, _typed

RECORDED = "https://shop.test/record/001gL00002/view"
LANDED = "https://shop.test/record/Account/001gL00002/view"
TAB_0 = {"id": "tab_0", "index": 0, "opened_by": "initial", "opener_tab": None}
TAB_1 = {"id": "tab_1", "index": 1, "opened_by": "site", "opener_tab": "tab_0"}


def _events() -> list[dict]:
    typed = {**_typed("QA13 Beta"), "tab": TAB_0}
    click = _click("QA13 Beta")
    click["tab"] = TAB_0
    click["extras"] = {"sequence": 2, "new_tab": True, "link_get": True}
    # The site moving the new tab on by itself, which the recorder could only call the person's own ("user", by clock).
    landing = _click("", seq=3)
    landing["action"] = {"action": "manual_navigate", "timestamp": "2026-01-01T00:00:03Z",
                         "value": json.dumps({"from_url": RECORDED, "to_url": LANDED, "cause": "user",
                                              "cause_source": "clock"})}
    landing["page"] = {"url": LANDED, "title": "Record"}
    landing["tab"] = TAB_1
    read = _click("222-0002", seq=4)
    read["action"] = {"action": "extract", "timestamp": "2026-01-01T00:00:04Z", "value": None}
    read["extras"] = {"sequence": 4, "extract": {"source": "text"}}
    read["page"] = {"url": LANDED, "title": "Record"}
    read["tab"] = TAB_1
    return [typed, click, landing, read]


def _kind(step: dict) -> str:
    return step["action"].get("action") if isinstance(step["action"], dict) else step["action"]


def test_the_new_tab_is_opened_by_a_click_that_follows_the_input():
    from conxa_compile.packaging.skill_package_builder_saved_skill import _saved_step_to_execution_step

    _doc, steps = _steps(_events())
    assert not [s for s in steps if "001gL00002" in str(s.get("url") or "") or
                (_kind(s) == "navigate" and s["tab"].get("id") == "tab_1")]
    name = next(s for s in steps if _kind(s) == "type")["input_binding"]
    click = next(s for s in steps if _kind(s) == "click")
    assert "{{%s}}" % name in _names(click) and "qa13 beta" not in _names(click).lower()
    assert click["handler_hints"]["new_tab"] is True and not click["identity_bundle"].get("destructive")
    assert [_kind(s) for s in steps][-3:] == ["click", "tab_open", "extract"]
    assert _saved_step_to_execution_step(click)["handler_hints"]["new_tab"] is True


def test_a_typed_address_in_a_tab_a_click_opened_is_kept():
    from conxa_compile.compiler.navigation_effects import fold_action_caused_navigations

    typed_by_person = {"action": {"action": "manual_navigate", "value": json.dumps(
        {"from_url": URL, "to_url": LANDED, "cause": "user", "cause_source": "browser"})}, "tab": TAB_1}
    assert fold_action_caused_navigations([typed_by_person]) == [typed_by_person]


def test_a_click_that_opened_a_tab_is_never_cleared_away_as_doing_nothing():
    from conxa_compile.compiler.second_opinion import archive_flagged_steps, step_keys
    from conxa_core.models.skill_spec import SkillStep

    steps = [SkillStep(action="click", handler_hints={"new_tab": True})]
    finding = {"kind": "flag_noise", "step_key": step_keys(steps)[0]}
    kept, archived = archive_flagged_steps(steps, [finding])
    assert kept == steps and not archived


def test_chat_never_turns_a_new_tab_click_into_an_address():
    from conxa_compile.editor.workflow_mutations import _address_step

    step = {"action": {"action": "click"}, "handler_hints": {"new_tab": True},
            "identity_bundle": {"fingerprint": {"tag": "a", "inner_text": "QA13 Beta"}},
            "state": {"after": {"url": "https://shop.test/record/QA13 Beta"}}}
    assert _address_step(step, "QA13 Beta", "{{account}}") is None


def test_the_first_load_of_the_new_tab_is_dropped_even_when_it_looks_typed():
    """The browser panel fills its own Ctrl+click tab with loadURL, which the browser reports like a typed address."""
    from conxa_compile.compiler.navigation_effects import fold_action_caused_navigations

    first_load = {"action": {"action": "manual_navigate", "value": json.dumps(
        {"from_url": "about:blank", "to_url": LANDED, "cause": "user", "cause_source": "browser"})}, "tab": TAB_1}
    assert fold_action_caused_navigations([first_load]) == []


@pytest.mark.parametrize("effect, undoable", [("", True), ("none", True), ("navigation", False), ("value_set", False),
                                               ("dialog_opened", False)])
def test_a_new_tab_press_is_undoable_by_its_effect_only_when_the_page_showed_none(effect, undoable):
    from conxa_compile.compiler.destructive_semantics import undoable_by_effect

    ev = _click("Open")
    ev["extras"] = {"sequence": 2, "new_tab": True, "link_get": True}
    ev["post_condition"] = {"classified_effect": effect}
    assert undoable_by_effect(ev, {}) is undoable


def test_a_new_tab_click_is_refused_by_an_engine_that_would_click_in_the_same_tab():
    from conxa_compile.packaging.skill_package_builder_output import execution_capabilities

    assert execution_capabilities([{"type": "click", "handler_hints": {"new_tab": True}}]) == ["new_tab"]
    assert execution_capabilities([{"type": "click", "handler_hints": {"new_tab": False}}]) == []
    version = Path(__file__).resolve().parents[2] / "runtime" / "app" / "version.json"
    assert "new_tab" in json.loads(version.read_text(encoding="utf-8"))["capabilities"]
