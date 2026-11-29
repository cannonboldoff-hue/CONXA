"""BUILD-25 (f) group_steps: the model may say "these steps pick one date"; code joins them only around a day click the
recorder itself recognised, and steps stay paired with their recorded events."""

from __future__ import annotations

import json
from unittest.mock import patch

import pytest

from conxa_compile.compiler.date_picker import _action_of, apply_date_groups
from conxa_compile.compiler.step_events import events_for_steps
from conxa_compile.compiler.step_key import step_keys
from conxa_compile.llm.workflow_semantics import _validate_findings
from conxa_core.models.skill_spec import SkillStep, WorkflowIntentGraph
from tests.test_compile_ledger import _compile_doc
from tests.test_second_opinion import _minimal_click_event

URL = "https://app.test/new"
DAY = {"role": "day", "grid": "#cal-march", "iso_date": "2027-03-15", "field": "#due", "cell": "td.d15",
       "cell_attr": "data-date", "prev": "#prev", "next": "#next", "header": "#hdr", "header_text": "March 2027",
       "field_display_value": "", "field_display_value_after": "03/15/2027"}


def _event(seq: int, words: str, *, action: str = "click", ctx: dict | None = None, css: str = "", url: str = URL) -> dict:
    ev = _minimal_click_event()
    ev["action"] = {"action": action, "timestamp": f"2026-01-01T00:00:{seq:02d}Z", "value": None}
    ev["target"] = {"tag": "div", "id": "", "classes": [], "inner_text": words, "role": None, "aria_label": None, "name": None}
    ev["selectors"] = {"css": css or f"div.s{seq}", "xpath": f"//div[{seq}]", "text_based": f'text="{words}"', "aria": css}
    ev["semantic"] = {"normalized_text": words.lower(), "role": "", "input_type": None, "intent_hint": ""}
    ev["page"] = {"url": url, "title": "App"}
    ev["extras"] = {"sequence": seq}
    ev["visual"] = {**ev["visual"], "full_screenshot": f"images/evt_{seq:04d}_full.jpg"}
    if ctx:
        ev["date_context"] = ctx
    return ev


def _broken_run(day: dict | None = DAY) -> list[dict]:
    """Open the box, step the month, jump through a year view the recorder did not recognise, pick the day, save."""
    opener = _event(1, "Due date", css="#due")
    opener["target"] = {**opener["target"], "tag": "input", "inner_text": "", "label_text": "Due date"}
    return [opener, _event(2, "Next", ctx={"role": "nav", "grid": "#cal"}), _event(3, "2027"), _event(4, "March"),
            _event(5, "15", ctx=day) if day else _event(5, "15"), _event(6, "Save")]


def _step(ev: dict, *, action: str = "click", consequence: str = "reversible") -> SkillStep:
    seq = ev["extras"]["sequence"]
    return SkillStep(step_id=f"rec{seq}", action={"action": action}, intent="x", source_event=seq,
                     tab={"id": "tab_0"}, consequence=consequence)


def _group(steps, first: int, last: int) -> list[dict]:
    keys = step_keys(steps)
    return [{"step_key": keys[first], "kind": "group_steps", "current": "",
             "proposed": json.dumps({"group": "date_pick", "last_step_key": keys[last]}), "why": ""}]


def test_a_broken_run_becomes_one_date_pick_and_stays_aligned_with_its_events():
    events = _broken_run()
    steps = [_step(e) for e in events]
    out, applied, merged = apply_date_groups(steps, events, _group(steps, 0, 4), {})
    assert [(s.step_id, _action_of(s)) for s in out] == [("rec1", "date_pick"), ("rec6", "click")]
    pick = out[0]
    assert pick.handler_hints.date_picker["recorded_value"] == "2027-03-15"
    assert pick.value == "{{%s}}" % pick.input_binding
    assert applied and [e["extras"]["sequence"] for e in events_for_steps(out, events)] == [1, 6]
    assert sorted(e["extras"]["sequence"] for e in merged) == [2, 3, 4, 5]
    assert {e["merged_into"] for e in merged} == {1}


@pytest.mark.parametrize("name,events,make,span", [
    ("no day the recorder recognised", _broken_run(day=None), None, (0, 4)),
    ("a click after the day", _broken_run(), None, (0, 5)),
    ("typing inside", [*_broken_run()[:2], _event(3, "2027", action="type"), *_broken_run()[3:]], None, (0, 4)),
    ("something else before the date box", _broken_run(), None, (3, 4)),
    ("a step that cannot be undone", _broken_run(), "irreversible", (0, 4)),
    ("the page changed", [*_broken_run()[:3], _event(4, "March", url="https://app.test/other"), *_broken_run()[4:]], None, (0, 4)),
])
def test_anything_doubtful_leaves_the_steps_exactly_as_they_were(name, events, make, span):
    steps = [_step(e, action=e["action"]["action"]) for e in events]
    if make:
        steps[2].consequence = make
    before = [s.model_dump() for s in steps]
    out, applied, merged = apply_date_groups(steps, events, _group(steps, *span), {})
    assert [s.model_dump() for s in out] == before and not applied and not merged, name


CTX = [{"key": k, "action": a, "tab_id": "tab_0"} for k, a in
       (("a", "click"), ("b", "click"), ("c", "date_pick"), ("d", "type"), ("e", "click"))]


def _finding(first: str, last: str, group: str = "date_pick") -> dict:
    return {"step_key": first, "kind": "group_steps", "proposed": json.dumps({"group": group, "last_step_key": last})}


@pytest.mark.parametrize("findings,kept", [
    ([_finding("a", "c")], ["a"]),
    ([_finding("c", "a")], []),                          # backwards
    ([_finding("a", "a")], []),                          # one step is not a group
    ([_finding("a", "d")], []),                          # typing is never part of a pick
    ([_finding("a", "zz")], []),                         # no such step
    ([_finding("a", "c", group="wizard")], []),
    ([_finding("a", "b"), _finding("b", "c")], ["a"]),   # overlap
])
def test_the_gates_on_what_the_model_may_group(findings, kept):
    out = _validate_findings(findings, step_keys_in_workflow={s["key"] for s in CTX}, steps_context=CTX)
    assert [f["step_key"] for f in out] == kept


def test_a_group_never_crosses_tabs():
    ctx = [{"key": "a", "action": "click", "tab_id": "tab_0"}, {"key": "b", "action": "click", "tab_id": "tab_1"}]
    assert _validate_findings([_finding("a", "b")], step_keys_in_workflow={"a", "b"}, steps_context=ctx) == []


def test_through_the_compiler_the_joined_actions_are_accounted_for():
    def review(steps_context, **kwargs):
        keys = [s["key"] for s in steps_context]
        first = keys.index("rec1")
        last = next(i for i, s in enumerate(steps_context) if s["action"] == "date_pick")
        return WorkflowIntentGraph(goal="g"), [_finding(keys[first], keys[last])]

    doc = _compile_doc(_broken_run(), patch("conxa_compile.llm.workflow_review.build_workflow_review", side_effect=review))
    actions = [s["action"]["action"] if isinstance(s["action"], dict) else s["action"] for s in doc["skills"][0]["steps"]]
    assert actions[-2:] == ["date_pick", "click"] and actions.count("click") == 1, actions
    report = doc["compile_report"]
    assert report["date_groups"] and not [d for d in report["dropped"] if d["pass"] == "unaccounted"]
    assert len(doc["inputs"]) == 1


def test_a_step_inside_a_group_is_not_also_turned_into_an_optional_popup():
    """Seen with the real model on a saved recording: the same reply grouped the calendar run and called its
    "Previous Month" click an optional popup; converting it first blocked the join."""
    events = _broken_run()
    events[1]["optionality"] = "stochastic"
    events[1]["branch_hint"] = {"container_signal": ".cal"}

    def review(steps_context, **kwargs):
        keys = [s["key"] for s in steps_context]
        first = keys.index("rec1")
        last = next(i for i, s in enumerate(steps_context) if s["action"] == "date_pick")
        return WorkflowIntentGraph(goal="g"), [
            _finding(keys[first], keys[last]),
            {"step_key": "rec2", "kind": "suggest_optional", "current": "", "proposed": "true"},
        ]

    doc = _compile_doc(events, patch("conxa_compile.llm.workflow_review.build_workflow_review", side_effect=review))
    actions = [s["action"]["action"] if isinstance(s["action"], dict) else s["action"] for s in doc["skills"][0]["steps"]]
    assert "try_dismiss" not in actions and actions[-2:] == ["date_pick", "click"], actions
