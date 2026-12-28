"""Medium loop, search-and-read cases: MD-09 (a result title that holds more than the typed words), MD-10 (a read named
after page furniture), MD-12 and MD-14 (a read found by the value itself, or only by its place)."""

from __future__ import annotations

from conxa_compile.compiler import build_checks, build_follow, build_reads
from conxa_compile.compiler.entity_binding import detect_entity_binding, upgrade_entity_binding_identifiers
from conxa_compile.compiler.identity_bundle import strip_volatile_count
from conxa_compile.conversation import clarify
from conxa_compile.policy.bundle import get_policy_bundle
from conxa_compile.packaging.skill_package_builder_output import execution_capabilities
from conxa_core.models.skill_spec import SkillStep

QUERY = "Listen for print dialog"


def _signal(engine: str, selector: str) -> dict:
    return {"engine": engine, "selector": selector, "durability": 0.5, "orthogonality_class": engine,
            "unique_at_compile": True}


def _result_click(title: str) -> dict:
    link = f'<h4><a href="/issues/6543">{title}</a></h4>'
    row = f'<li class="ListItem"><div>{link}</div></li>'
    return {"action": {"action": "click"}, "target": {"tag": "a", "inner_text": title, "role": "link"},
            "ancestors": [{"tag": "h4", "outer_html": link},
                          {"tag": "div", "outer_html": f"<div>{link}</div>"},
                          {"tag": "li", "classes": ["ListItem"], "outer_html": row},
                          {"tag": "ul", "classes": ["ListView"], "outer_html": f'<ul class="ListView">{row}{row}</ul>'}]}


def _searched_and_clicked(title: str) -> SkillStep:
    """The compile's own order: the row is bound to the typed words, named for the input, then followed."""
    ev = {**_result_click(title), "extras": {"sequence": 2}}
    typed = {"action": {"action": "type", "value": QUERY}, "extras": {"sequence": 1}}
    tab = {"id": "tab_0"}
    type_step = SkillStep.model_validate({"step_id": "s1", "action": "type", "intent": "search", "tab": tab,
                                          "value": "{{q}}", "input_binding": "q", "source_event": 1})
    name = f'internal:role=link[name="{title}"]'
    click = SkillStep.model_validate({
        "step_id": "s2", "action": "click", "intent": "open_result", "tab": tab, "source_event": 2,
        "entity_binding": detect_entity_binding(ev, typed_before=[QUERY]).model_dump(),
        "identity_bundle": {"fingerprint": {"tag": "a", "role": "link", "inner_text": title, "section_heading": "Older"},
                            "signals": [_signal("attr", 'a[href="/issues/6543"]'), _signal("role", name)]}})
    steps = [type_step, click]
    upgrade_entity_binding_identifiers(steps, {"q": QUERY})
    build_follow.rebind_searched_clicks(steps, [typed, ev])
    return steps[1]


def test_a_title_holding_more_than_the_typed_words_follows_the_search():
    click = _searched_and_clicked(f"[Feature] {QUERY}")
    eb = click.entity_binding
    assert (eb.identifier, eb.match, eb.confirmed) == ("{{q}}", "contains", True)
    # Only the row is followed. What the click looks for stays as recorded (an owner question, MD-09).
    assert click.identity_bundle.fingerprint.inner_text == f"[Feature] {QUERY}"
    assert len(click.identity_bundle.signals) == 2


def test_a_row_follow_does_not_stop_the_other_rewrites_of_the_second_opinion():
    typed = {"action": {"action": "type", "value": QUERY}, "extras": {"sequence": 1}}
    ev = {**_result_click(f"[Feature] {QUERY}"), "extras": {"sequence": 2}, "semantic": {}}
    type_step = SkillStep.model_validate({"step_id": "s1", "action": "type", "intent": "search", "value": "{{q}}",
                                          "input_binding": "q", "source_event": 1})
    click = SkillStep.model_validate({
        "step_id": "s2", "action": "click", "intent": "open", "source_event": 2,
        "entity_binding": {"container_selector": "li", "identifier": "{{q}}", "source": "input"}})
    steps = [type_step, click]
    rebinds = build_follow.rebind_searched_clicks(steps, [typed, ev])
    assert rebinds
    # A judgement that disagrees with the button's words makes code rebuild this step's checks, rebinds and all.
    click.signals = {"semantic": {"effect_judgement": {"model": "irreversible"}}}
    assert build_checks.follow_judgement(steps, [typed, ev], get_policy_bundle().data, rebinds) == 1


def test_a_title_that_is_exactly_the_typed_words_keeps_the_stricter_match():
    ev = _result_click(QUERY)
    step = SkillStep.model_validate({"step_id": "s", "action": "click", "intent": "open",
                                     "entity_binding": {"container_selector": "li", "identifier": "{{q}}", "source": "input"}})
    assert not build_follow._follow_searched_row(step, {("", QUERY.lower()): ("q", QUERY)}, "", [], ev=ev)
    assert step.entity_binding.match == "whole"


def test_digits_that_are_the_name_are_not_a_count():
    assert strip_volatile_count("222-0002") == "222-0002"
    assert strip_volatile_count("Pull requests 58 (58)") == "Pull requests"
    assert strip_volatile_count("Issues 1.1k") == "Issues"


def _read(text: str, caption: str = "", signals: list | None = None, classes: tuple = (), **extras) -> SkillStep:
    step = SkillStep.model_validate({
        "step_id": "s", "action": "extract", "intent": "read_value",
        "identity_bundle": {"fingerprint": {"tag": "strong", "inner_text": text},
                            "signals": signals or [_signal("xpath", "//div[2]/strong[1]")]}})
    ev = {"action": {"action": "extract"}, "target": {"tag": "strong", "inner_text": text, "classes": list(classes)},
          "anchors": [{"element": "div"}], "extras": {"extract": {"source": "text", "caption": caption}, **extras}}
    build_reads._finish_extract_steps([step], [ev])
    return step


def test_a_value_found_only_by_place_is_found_and_named_by_the_words_beside_it():
    step = _read("799", "stars", section_heading="Stars")
    assert step.extract["caption"] == "stars" and step.value == "stars"
    assert not clarify._found_by_position(step.model_dump(mode="json"))   # no "is it always in the same place?"
    assert execution_capabilities([{"type": "extract", "extract": step.extract}]) == ["read_caption"]


def test_a_value_found_by_its_own_words_takes_the_label():
    by_value = [_signal("role", 'internal:role=link[name="222-0002"]')]
    step = _read("222-0002", "Phone number", by_value)
    assert step.extract["caption"] == "Phone number" and step.value == "phone_number"


def test_an_element_with_an_identity_of_its_own_keeps_it():
    step = _read("799", "stars", [_signal("testid", '[data-testid="count"]')])
    assert "caption" not in step.extract


def test_a_menu_heading_never_names_a_read_and_the_step_meaning_does():
    step = _read("#6543", signals=[_signal("css-structural", "span.issueNumber")],
                 classes=("Header-module_issueNumberText",), section_heading="Repository navigation")
    assert step.value == "value"
    step.intent = "read_issue_number"
    build_reads._name_reads_from_intent([step], [])
    assert step.value == "issue_number"


def test_a_name_another_step_uses_is_not_changed():
    read = _read("#6543", section_heading="")
    read.intent = "read_issue_number"
    typed = SkillStep.model_validate({"step_id": "t", "action": "type", "intent": "x", "value": "{{value}}"})
    build_reads._name_reads_from_intent([read, typed], [])
    assert read.value == "value"


def test_a_clicked_records_name_never_finds_or_names_a_read():
    clicked = {"action": {"action": "click"}, "target": {"inner_text": "Acme Corp"}}
    step = SkillStep.model_validate({"step_id": "s", "action": "extract", "intent": "read_value",
                                     "identity_bundle": {"signals": [_signal("xpath", "//div[2]/strong[1]")]}})
    ev = {"action": {"action": "extract"}, "target": {"tag": "strong", "inner_text": "4,120"},
          "extras": {"extract": {"source": "text", "caption": "Acme Corp"}}}
    open_it = SkillStep.model_validate({"step_id": "c", "action": "click", "intent": "open"})
    build_reads._finish_extract_steps([open_it, step], [clicked, ev])
    assert "caption" not in step.extract
    step.intent = "read_acme_corp_balance"
    build_reads._name_reads_from_intent([open_it, step], [clicked, ev])
    assert "acme" not in step.value


def test_re_pointing_a_read_in_human_edit_drops_its_caption():
    from conxa_compile.editor.workflow_dto import compute_merged_display_target
    from handlers.workflow_editor import WorkflowEditorMixin

    step = _read("799", "stars").model_dump(mode="json")
    step["target"] = {"primary_selector": "//div[2]/strong[1]", "fallback_selectors": []}
    shown, others = compute_merged_display_target(step)
    patch = lambda primary, rest: WorkflowEditorMixin._apply_step_patch(  # noqa: E731
        WorkflowEditorMixin(), step, {"target": {"primary_selector": primary, "fallback_selectors": rest}})
    # The form sends the target back on every save: an untouched one keeps the caption.
    assert patch(shown, others)["extract"]["caption"] == "stars"
    assert "caption" not in patch("#total", [])["extract"]


def test_a_name_from_the_step_meaning_never_holds_page_data():
    step = _read("222-0002", signals=[_signal("css-structural", "span.contactPhoneNumber")], section_heading="")
    step.identity_bundle.fingerprint.css_class_tokens = ["contactPhoneNumber"]
    ev = {"action": {"action": "extract"}, "target": {"tag": "span", "inner_text": "222-0002",
          "classes": ["contactPhoneNumber"]}, "extras": {"extract": {"source": "text"}}}
    build_reads._finish_extract_steps([step], [ev])
    step.intent = "read_john_smith_phone"
    build_reads._name_reads_from_intent([step], [ev])
    assert "john" not in step.value
    step.intent = "read_phone_number"
    build_reads._name_reads_from_intent([step], [ev])
    assert step.value == "phone_number"
