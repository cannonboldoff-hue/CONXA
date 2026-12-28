"""BUILD-22b: "search, then click the result" follows the input. A click whose own words are exactly what an earlier
step typed uses that step's input; anything else (a button, a menu link, a password's text) is left as recorded."""

from __future__ import annotations

import json

import pytest

from tests.test_compile_ledger import _compile_doc
from tests.test_second_opinion import _minimal_click_event

URL = "https://shop.test/search"


def _typed(value: str, seq: int = 1, *, input_type: str = "text", label: str = "Search products") -> dict:
    ev = _minimal_click_event()
    ev["action"] = {"action": "type", "timestamp": f"2026-01-01T00:00:0{seq}Z", "value": value}
    ev["target"] = {"tag": "input", "id": "q", "classes": [], "inner_text": "", "role": "textbox",
                    "aria_label": label, "name": "q", "type": input_type}
    ev["selectors"] = {"css": "#q", "xpath": "//input[@id='q']", "text_based": "", "aria": f'[aria-label="{label}"]'}
    ev["semantic"] = {"normalized_text": "", "role": "textbox", "input_type": input_type, "intent_hint": ""}
    ev["page"] = {"url": URL, "title": "Shop"}
    ev["extras"] = {"sequence": seq}
    return ev


def _click(text: str, seq: int = 2, *, tag: str = "a", role: str = "link", ancestors: list | None = None) -> dict:
    ev = _minimal_click_event()
    ev["action"] = {"action": "click", "timestamp": f"2026-01-01T00:00:0{seq}Z", "value": None}
    ev["target"] = {"tag": tag, "id": "", "classes": [], "inner_text": text, "role": role, "aria_label": None, "name": None}
    ev["selectors"] = {"css": f"main {tag}.r", "xpath": f"//main//{tag}", "text_based": f'text="{text}"', "aria": f'[role="{role}"]'}
    ev["semantic"] = {"normalized_text": text.lower(), "role": role, "input_type": None, "intent_hint": ""}
    ev["page"] = {"url": URL, "title": "Shop"}
    ev["ancestors"] = ancestors or []
    ev["extras"] = {"sequence": seq}
    ev["visual"] = {**ev["visual"], "full_screenshot": f"images/evt_000{seq}_full.jpg"}
    return ev


def _steps(raw: list[dict]) -> tuple[dict, list[dict]]:
    doc = _compile_doc(raw)
    return doc, doc["skills"][0]["steps"]


def _click_step(steps: list[dict]) -> dict:
    return [s for s in steps if (s["action"].get("action") if isinstance(s["action"], dict) else s["action"]) == "click"][-1]


def _names(step: dict) -> str:
    """Everything the step finds its element by."""
    return json.dumps([step["target"], step["identity_bundle"], step["compiled_selectors"]])


def test_a_result_that_reads_exactly_what_was_typed_follows_the_input():
    doc, steps = _steps([_typed("Blue Widget"), _click("Blue Widget")])
    name = steps[-2]["input_binding"]
    assert name
    click = _click_step(steps)
    assert "{{%s}}" % name in _names(click)
    assert "blue widget" not in _names(click).lower()
    assert doc["compile_report"]["search_rebinds"] == [{"step": click["step_id"], "input": name}]
    assert [i["id"] for i in doc["inputs"]] == [name]


@pytest.mark.parametrize("raw", [
    [_typed("Blue Widget"), _click("Blue Widget Pro")],                                     # only part of the words
    [_typed("Admin"), _click("Admin", tag="button", role="button")],                         # a button
    [_typed("Admin"), _click("Admin", ancestors=[{"tag": "li"}, {"tag": "nav"}])],           # a menu link
    [_typed("Admin"), _click("Admin", tag="div", role="tab")],                               # a tab
    [_typed("Submit order", input_type="password"), _click("Submit order")],                 # a password's text
    [_click("Blue Widget", seq=1), _typed("Blue Widget", seq=2)],                            # clicked before typing
    [_typed("ok"), _click("ok")],                                                            # too short to tell apart
])
def test_anything_else_keeps_its_recorded_words(raw):
    doc, steps = _steps(raw)
    assert "search_rebinds" not in doc["compile_report"]
    assert "{{" not in _names(_click_step(steps))


def test_an_option_that_is_exactly_the_typed_words_follows_the_input_too():
    doc, steps = _steps([_typed("Amelia Brown"), _click("Amelia Brown", tag="div", role="option",
                                                        ancestors=[{"tag": "div", "role": "listbox"}])])
    assert "{{%s}}" % steps[-2]["input_binding"] in _names(_click_step(steps))


def test_the_built_package_keeps_the_placeholder():
    from conxa_compile.packaging.skill_package_builder_saved_skill import _saved_step_to_execution_step

    doc, steps = _steps([_typed("Blue Widget"), _click("Blue Widget")])
    shipped = json.dumps(_saved_step_to_execution_step(_click_step(steps)))
    assert "{{%s}}" % steps[-2]["input_binding"] in shipped and "Blue Widget" not in shipped


def test_a_result_link_inside_the_row_bound_to_that_input_follows_it_too():
    """The table row is already found by the typed value; the link in it must not keep asking for the recorded words."""
    row = '<tr><td><a>Carol</a></td><td>carol@x.test</td></tr>'
    ancestors = [{"tag": "td", "classes": [], "outer_html": "<td><a>Carol</a></td>"},
                 {"tag": "tr", "classes": [], "outer_html": row},
                 {"tag": "tbody", "classes": [], "outer_html": f"<tbody>{row}</tbody>"}]
    doc, steps = _steps([_typed("Carol"), _click("Carol", ancestors=ancestors)])
    name = steps[-2]["input_binding"]
    click = _click_step(steps)
    assert click["entity_binding"]["identifier"] == "{{%s}}" % name
    assert "{{%s}}" % name in _names(click) and "carol" not in _names(click).lower()


def test_a_rebound_result_is_never_a_redesign_landmark():
    doc, _ = _steps([_typed("Blue Widget"), _click("Blue Widget")])
    assert "{{" not in json.dumps(doc["meta"]["structural_fingerprint"])
