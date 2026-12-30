"""Tests for compiler/date_picker.py's click-run collapse — previously untested (7969ad8 added
only runtime/test/unit/test_date_picker.js, the pure replay math; the compile-side collapse
pass itself had zero Python coverage).

Covers the two defects found chasing the demoqa.com/automation-practice-form Date of Birth
picker failure (the failing step there was actually a fabricated accessible-name bug in
identity_bundle.py — see test_nameless_element_identity.py — but this module has its own,
separate defects that were never exercised by any recording old enough to hit them):

- _looks_like_field_open must match a `focus`-action opener (clean_steps rewrites a plain
  click on an editable target to `action=focus` before this pass ever runs — a click-only
  check can never fold the common case).
- strategy is derived from whether an anchored field exists (handler_hints.date_picker.open),
  not from whether a preceding step happened to fold — those are different questions.
- no compiled date_pick step carries a value_equals assertion pinned to the recorded date
  (that made every run with a caller-supplied date fail VERIFY even after a correct pick).
"""
from __future__ import annotations

import pytest

from conxa_compile.compiler.date_picker import collapse_date_picker_runs
from conxa_core.models.skill_spec import SkillStep


def _step(action: str, semantic_description: str) -> SkillStep:
    return SkillStep(action=action, semantic_description=semantic_description)


def _open_event(css: str = "#dateOfBirthInput") -> dict:
    return {
        "action": {"action": "focus"},
        "target": {"tag": "input", "label_text": "Date of Birth"},
        "selectors": {"css": css, "aria": "", "xpath": ""},
        "date_context": None,
    }


def _day_event(field: str = "#dateOfBirthInput", iso_date: str = "2026-09-15", cell_attr: str = "") -> dict:
    return {
        "action": {"action": "click"},
        "target": {"tag": "div"},
        "selectors": {"css": ".react-datepicker__day--15", "aria": "", "xpath": ""},
        "date_context": {
            "role": "day",
            "iso_date": iso_date,
            "cell_attr": cell_attr,
            "grid": ".react-datepicker",
            "header": ".react-datepicker__current-month",
            "header_text": "September 2026",
            "prev": ".react-datepicker__navigation--previous",
            "next": ".react-datepicker__navigation--next",
            "cell": ".react-datepicker__day--15",
            "field": field,
            "field_display_value": "",
        },
    }


def test_focus_action_opener_is_folded():
    """Regression: _looks_like_field_open used to require action == "click", but clean_steps
    always rewrites a plain click on an editable target to "focus" before this pass runs — so
    the fold could never fire on the common case. The observable effect: the date_pick step's
    identity should come from the OPENER step, not the day-cell step."""
    open_step = _step("focus", "opener-marker")
    day_step = _step("click", "day-cell-marker")
    out = collapse_date_picker_runs([open_step, day_step], [_open_event(), _day_event()], {})
    assert len(out) == 1, "no orphaned focus step should remain next to the collapsed date_pick"
    assert out[0].action == "date_pick"
    assert out[0].semantic_description == "opener-marker", (
        "base step must be the folded opener, not the day cell — the fold didn't happen"
    )


def test_strategy_is_typed_first_when_a_field_exists_even_without_a_fold():
    """Regression: strategy used to be "typed_first" only when a preceding step successfully
    folded into open_step. But the day event's own date_context.field independently names the
    anchored field (bridge.js's focus-tracked reference) — an anchored field existing and a
    preceding step folding are different questions. Here there is no preceding step at all
    (nothing to fold), yet the day event still carries a field, so strategy must be
    "typed_first", not "grid_only"."""
    day_step = _step("click", "day-cell-marker")
    out = collapse_date_picker_runs([day_step], [_day_event()], {})
    assert len(out) == 1
    assert out[0].handler_hints.control_kind == "date_picker"
    assert out[0].handler_hints.date_picker["strategy"] == "typed_first"
    assert out[0].handler_hints.date_picker["open"] == "#dateOfBirthInput"


def test_strategy_is_grid_only_when_no_anchored_field():
    """An inline always-visible calendar (no field the day event points back to)."""
    day_step = _step("click", "day-cell-marker")
    out = collapse_date_picker_runs([day_step], [_day_event(field="")], {})
    assert len(out) == 1
    assert out[0].handler_hints.date_picker["strategy"] == "grid_only"


def test_no_compiled_assertion_pins_the_recorded_date_for_an_anchored_field():
    """Regression: date_picker.py used to bake the RECORDED date into a required value_equals
    assertion while step.value was the {{binding}} token — so VERIFY failed for every
    caller-supplied date other than the one recorded, even after a correct pick. The runtime's
    own format-aware readback (handlers/date_pick.js) is now the enforced post-condition instead."""
    open_step = _step("focus", "opener")
    day_step = _step("click", "day")
    out = collapse_date_picker_runs([open_step, day_step], [_open_event(), _day_event()], {})
    assert out[0].validation.assertions == []


def test_grid_only_assertion_uses_the_binding_token_not_the_recorded_date():
    """The grid_only compile-time assertion (when one is possible at all — only for a machine
    cell attribute) must check whatever date the CALLER picks, not the one recorded."""
    day_step = _step("click", "day")
    out = collapse_date_picker_runs([day_step], [_day_event(field="", cell_attr="data-date")], {})
    assertions = out[0].validation.assertions
    assert len(assertions) == 1
    assert assertions[0].type == "selector_present"
    assert "2026-09-15" not in assertions[0].target, "must not contain the literal recorded date"
    assert assertions[0].target == f'[data-date="{out[0].value}"]'


def test_grid_only_no_machine_attr_ships_no_assertion_rather_than_a_frozen_one():
    """No machine cell attribute means there's no way to build a selector the {{binding}} token
    can interpolate into — rather than freeze the recorded day's aria-label sentence (which is
    only ever valid for that one day), ship no compile-time assertion at all. The runtime's
    grid drive already throws if it can't land the click."""
    day_step = _step("click", "day")
    out = collapse_date_picker_runs([day_step], [_day_event(field="", cell_attr="")], {})
    assert out[0].validation.assertions == []


def test_typed_date_pass_skips_scroll_steps_with_dict_actions():
    """Regression: a scroll step's action is a dict payload, and `step.action in frozenset(...)`
    raised "unhashable type: 'dict'", failing every compile of a recording that scrolled."""
    from conxa_compile.compiler.date_picker import convert_typed_date_steps

    scroll = _step("click", "scroll")
    scroll.action = {"action": "scroll", "delta": 651}
    scroll_event = {"action": {"action": "scroll"}, "target": {}}
    convert_typed_date_steps([scroll], [scroll_event], {})
    assert scroll.action == {"action": "scroll", "delta": 651}


def test_a_day_click_that_left_the_field_unchanged_is_not_a_pick():
    """Outcome, not widget shape: a cell in something that only looks like a calendar (a calendar
    app, a disabled day) changes nothing in the date field, so no date_pick step is made."""
    open_step, day_step = _step("focus", "opener"), _step("click", "day")
    day = _day_event()
    day["date_context"]["field_display_value"] = "03/15/2007"
    day["date_context"]["field_display_value_after"] = "03/15/2007"
    out = collapse_date_picker_runs([open_step, day_step], [_open_event(), day], {})
    assert [s.action for s in out] == ["focus", "click"]


def test_a_day_click_that_changed_the_field_is_a_pick():
    open_step, day_step = _step("focus", "opener"), _step("click", "day")
    day = _day_event()
    day["date_context"]["field_display_value_after"] = "09/15/2026"
    out = collapse_date_picker_runs([open_step, day_step], [_open_event(), day], {})
    assert [s.action for s in out] == ["date_pick"]


def test_a_recording_without_the_after_value_is_still_judged_by_shape():
    day_step = _step("click", "day")
    out = collapse_date_picker_runs([day_step], [_day_event()], {})
    assert [s.action for s in out] == ["date_pick"]


def test_open_arrow_day_on_one_grid_is_one_date_pick_with_selects_and_the_fields_own_format():
    """WF-9 9.5: [focus field, Previous Month arrow, day] on one grid folds into ONE date_pick (the open click
    included). Month/year dropdowns come from the day record when none was touched, and the format is read from
    what the field held after the pick."""
    arrow = {
        "action": {"action": "click"},
        "target": {"tag": "button"},
        "selectors": {"css": ".react-datepicker__navigation--previous", "aria": "", "xpath": ""},
        "date_context": {"role": "nav", "nav": "prev", "grid": ".react-datepicker", "header": ".react-datepicker__current-month",
                         "header_text": "October 2026"},
    }
    day = _day_event(iso_date="2026-09-15")
    day["date_context"].update({
        "month_select": ".react-datepicker__month-select",
        "year_select": ".react-datepicker__year-select",
        "field_display_value": "10/15/2026",
        "field_display_value_after": "09/15/2026",
    })
    steps = [_step("focus", "open-marker"), _step("click", "arrow"), _step("click", "day")]
    out = collapse_date_picker_runs(steps, [_open_event(), arrow, day], {})
    assert len(out) == 1 and out[0].action == "date_pick", [s.action for s in out]
    assert out[0].semantic_description == "open-marker"
    hints = out[0].handler_hints.date_picker
    assert hints["month_select"] == ".react-datepicker__month-select"
    assert hints["year_select"] == ".react-datepicker__year-select"
    assert hints["display_format"] == "MM/DD/YYYY"


def test_the_recorded_event_keeps_the_calendar_fields_through_the_model():
    """WF-9 round 2: DateContext lacked these fields, RecordedEvent silently dropped them and the date format was lost."""
    from conxa_core.models.events import DateContext

    dc = DateContext.model_validate({
        "role": "day", "iso_date": "2026-09-15", "grid": ".cal", "field": "#dateOfBirthInput",
        "field_display_value": "", "field_display_value_after": "09/15/2026",
        "month_select": ".react-datepicker__month-select", "year_select": ".react-datepicker__year-select",
    }).model_dump(mode="json")
    assert dc["field_display_value_after"] == "09/15/2026"
    assert dc["month_select"] and dc["year_select"]

    day = _day_event(iso_date="2026-09-15")
    day["date_context"] = dc
    out = collapse_date_picker_runs([_step("focus", "open"), _step("click", "day")], [_open_event(), day], {})
    hints = out[0].handler_hints.date_picker
    assert hints["display_format"] == "MM/DD/YYYY"
    assert hints["month_select"] == ".react-datepicker__month-select" and hints["year_select"] == ".react-datepicker__year-select"


def test_one_field_picked_twice_with_another_field_between_is_two_date_picks_and_nothing_else():
    """COMPILE-1: the shape a real double pick records (arrows first, then the year dropdown). The bridge half, that
    the second day still names its field, is test_recorder_bridge_js.py's year-dropdown test."""
    arrow = {"action": {"action": "click"}, "target": {"tag": "button"},
             "selectors": {"css": ".react-datepicker__navigation--previous"},
             "date_context": {"role": "nav", "nav": "prev", "grid": ".react-datepicker"}}
    other = {"action": {"action": "type"}, "target": {"tag": "input", "label_text": "First name"},
             "selectors": {"css": "#firstName"}, "date_context": None}
    year = {"action": {"action": "select"}, "target": {"tag": "select"}, "selectors": {"css": ".year-select"},
            "date_context": {"role": "year_select", "grid": ".react-datepicker", "select": ".year-select", "value": "2007"}}
    events = [_open_event(), arrow, _day_event(iso_date="2026-09-06"), other,
              _open_event(), year, _day_event(iso_date="2007-09-12")]
    names = ["open", "arrow", "day", "name", "open", "year", "day"]
    actions = ["focus", "click", "click", "type", "focus", "select", "click"]

    out = collapse_date_picker_runs([_step(a, n) for a, n in zip(actions, names)], events, {})

    assert [s.action for s in out] == ["date_pick", "type", "date_pick"]


@pytest.mark.parametrize("shown, iso, expected", [
    ("Dec 23, 2026", "2026-12-23", "MMM D, YYYY"),
    ("December 23, 2026", "2026-12-23", "MMMM D, YYYY"),
    ("May 5, 2027", "2027-05-05", "MMM D, YYYY"),
    ("Tue, Jan 19", "2027-01-19", "ddd, MMM D"),
    ("Mon, Jan 19", "2027-01-19", ""),       # weekday does not match the recorded date
    ("Dec 22, 2026", "2026-12-23", ""),      # another day
    ("Dec 05, 2026", "2026-12-05", ""),      # not exactly the shape
    ("Due Dec 23, 2026", "2026-12-23", ""),
    ("Jan 19", "2027-01-19", ""),
])
def test_month_name_boxes_are_recognised_only_when_exact(shown, iso, expected):
    day = _day_event(iso_date=iso)
    day["date_context"]["field_display_value_after"] = shown
    out = collapse_date_picker_runs([_step("focus", "opener"), _step("click", "day")], [_open_event(), day], {})
    assert out[0].handler_hints.date_picker["display_format"] == expected


def test_no_month_name_format_without_the_opening_click_on_the_box():
    """With nothing folded the step's target is the recorded day cell: it must never be typed into."""
    day = _day_event()
    day["date_context"]["field_display_value_after"] = "Sep 15, 2026"
    out = collapse_date_picker_runs([_step("click", "day")], [day], {})
    assert out[0].handler_hints.date_picker["display_format"] == ""


def test_no_month_name_format_for_a_date_range():
    days = [_day_event(iso_date=iso) for iso in ("2026-09-15", "2026-09-18")]
    days[0]["date_context"]["field_display_value_after"] = "Sep 15, 2026"
    steps = [_step("focus", "opener"), _step("click", "a"), _step("click", "b")]
    out = collapse_date_picker_runs(steps, [_open_event(), *days], {})
    assert [s.handler_hints.date_picker["display_format"] for s in out] == ["", ""]


def test_a_month_name_box_needs_an_engine_that_knows_it():
    """An older engine writes "ddd" literally and reads its own text back as proof."""
    from conxa_compile.packaging.skill_package_builder_output import execution_capabilities

    def caps(fmt):
        return execution_capabilities([{"type": "date_pick", "handler_hints": {
            "control_kind": "date_picker", "date_picker": {"display_format": fmt}}}])

    assert caps("ddd, MMM D") == ["date_month_name"]
    assert caps("MM/DD/YYYY") == []


def test_the_opening_click_is_known_by_its_element_when_the_page_restyles_the_box():
    """MD-29: Google Flights adds a class above the box once it has the focus, so its path no longer matches."""
    opener, day = _open_event(css="div.a > input"), _day_event(field="div.a.focused > input")
    opener["extras"] = {"element_ref": "b:11"}
    day["date_context"].update(field_ref="b:11", field_display_value_after="Tue, Sep 15")
    out = collapse_date_picker_runs([_step("focus", "opener"), _step("click", "day")], [opener, day], {})
    assert [s.semantic_description for s in out] == ["opener"]
    hints = out[0].handler_hints.date_picker
    assert (hints["display_format"], hints["open"]) == ("ddd, MMM D", "div.a > input")


def test_another_boxs_click_is_not_folded_by_its_element():
    opener, day = _open_event(css="div.a > input"), _day_event(field="div.b > input")
    opener["extras"] = {"element_ref": "b:3"}
    day["date_context"]["field_ref"] = "b:11"
    assert len(collapse_date_picker_runs([_step("focus", "o"), _step("click", "d")], [opener, day], {})) == 2


def test_the_recorded_date_context_keeps_the_boxs_element():
    from conxa_core.models.events import DateContext

    assert DateContext.model_validate({"role": "day", "field_ref": "b:11"}).model_dump()["field_ref"] == "b:11"
