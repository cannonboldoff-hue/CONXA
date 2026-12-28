"""Gap analysis G4 / G5.2: a value read off the page (extract), reported as an output, and run_if."""

from __future__ import annotations

import copy
import shutil
from contextlib import ExitStack

import pytest

from conxa_compile.compiler.build import compile_skill_package
from conxa_compile.editor.patch_gate import validate_editor_patch
from conxa_compile.editor.action_registry import action_spec, manual_action_kinds
from conxa_compile.editor.mutation_common import _new_manual_step
from conxa_compile.pipeline.run import run_pipeline
from conxa_compile.packaging.skill_package_builder_saved_skill import _saved_step_to_execution_step
from handlers.workflows import capabilities_needed
from tests.test_second_opinion import _compile_fixture, _minimal_click_event

POLICY: dict = {}


def _extract_event(seq=1, value="", **extract):
    ev = _minimal_click_event()
    ev["action"]["action"] = "extract"
    ev["action"]["value"] = value
    ev["target"]["inner_text"] = "Order total"
    ev["extras"] = {"sequence": seq, "extract": extract}
    return ev


def _compile(events):
    evs = run_pipeline(events)
    data_dir, patchers = _compile_fixture("sess", evs)
    try:
        with ExitStack() as stack:
            for p in patchers:
                stack.enter_context(p)
            return compile_skill_package(evs, skill_id="skill_test", source_session_id="sess", title="t", version=1)
    finally:
        shutil.rmtree(data_dir, ignore_errors=True)


# ── compile ─────────────────────────────────────────────────────────────────────────────────


def test_a_recorded_capture_becomes_an_extract_step_with_a_unique_output_name():
    a = _extract_event(1, source="attribute", attribute="href")
    b = copy.deepcopy(_extract_event(2, source="text", pattern="([0-9]+)"))
    b["target"]["id"] = "other"
    b["selectors"]["css"] = "#other"
    pkg = _compile([a, b])
    steps = [s for s in pkg.skills[0].steps if (s.action if isinstance(s.action, str) else s.action.get("action")) == "extract"]
    assert [s.value for s in steps] == ["order_total", "order_total_2"]
    assert steps[0].extract == {"source": "attribute", "attribute": "href"} and steps[1].extract["pattern"] == "([0-9]+)"
    assert all(s.input_binding is None and not s.validation.assertions for s in steps)
    assert steps[0].identity_bundle.signals                         # found the way any click is found


def test_an_extract_output_is_never_offered_as_a_run_input():
    from conxa_compile.editor.input_mutations import reconcile_inputs_with_step_values

    doc = {"skills": [{"steps": [{"action": "extract", "value": "order_total", "extract": {"source": "text"}}]}], "inputs": []}
    assert reconcile_inputs_with_step_values(doc)[0]["inputs"] == []      # a bare name is not a {{placeholder}}


# ── package ─────────────────────────────────────────────────────────────────────────────────


def _saved(**kw):
    s = {"action": "extract", "intent": "read_total", "value": "order_total", "extract": {"source": "text", "pattern": "([0-9]+)"},
         "target": {"primary_selector": "#total"}}
    s.update(kw)
    return s


def test_the_packager_emits_what_the_runtime_reads():
    out = _saved_step_to_execution_step(_saved())
    assert out["type"] == "extract" and out["output_name"] == "order_total"
    assert out["extract"] == {"source": "text", "pattern": "([0-9]+)"} and out["selector"] == "#total"


def test_an_extract_with_no_name_or_no_target_is_not_exported():
    assert _saved_step_to_execution_step(_saved(value="")) is None
    assert _saved_step_to_execution_step(_saved(value="1 bad name")) is None
    assert _saved_step_to_execution_step(_saved(target={})) is None


def test_run_if_rides_into_the_execution_step_but_only_with_an_input():
    step = {"action": "click", "intent": "tick", "target": {"primary_selector": "#x"}, "run_if": {"input": "note", "op": "not_empty", "junk": 1}}
    assert _saved_step_to_execution_step(step)["run_if"] == {"input": "note", "op": "not_empty"}
    assert "run_if" not in _saved_step_to_execution_step({**step, "run_if": {"op": "not_empty"}})


# ── the editor ──────────────────────────────────────────────────────────────────────────────


def test_extract_is_a_registered_insertable_kind_with_a_scaffold():
    spec = action_spec("extract")
    assert spec.insertable and spec.selectors and spec.value and spec.recovery and "extract" in manual_action_kinds()
    step = _new_manual_step("extract", "https://x.test")
    assert step["action"] == {"action": "extract", "value": "extracted_value"}


@pytest.mark.parametrize("patch,code", [
    ({"value": "1 bad"}, "extract_output_name_invalid"),
    ({"extract": {"source": "magic"}}, "extract_source_invalid"),
    ({"extract": {"source": "attribute"}}, "extract_attribute_required"),
    ({"extract": {"source": "text", "pattern": "("}}, "extract_pattern_invalid"),
    ({"extract": "text"}, "extract_must_be_object"),
    ({"input_binding": "x"}, "extract_step_allows_only_target_output_name_and_extract_fields"),
])
def test_the_gate_refuses_a_malformed_extract_edit(patch, code):
    step = _saved()
    step["action"] = {"action": "extract"}
    with pytest.raises(ValueError, match=code):
        validate_editor_patch(step, patch, POLICY)


def test_the_gate_accepts_a_valid_extract_edit_and_a_run_if():
    step = _saved()
    step["action"] = {"action": "extract"}
    validate_editor_patch(step, {"value": "invoice_total", "extract": {"source": "attribute", "attribute": "data-total", "pattern": "([0-9]+)"}}, POLICY)
    validate_editor_patch(step, {"run_if": {"input": "note", "op": "not_empty"}}, POLICY)
    validate_editor_patch(step, {"run_if": {}}, POLICY)                      # clears it


@pytest.mark.parametrize("run_if,code", [
    ({"input": "1x", "op": "not_empty"}, "run_if_input_invalid"),
    ({"input": "note", "op": "teleport"}, "run_if_op_invalid"),
    ({"input": "note", "op": "equals"}, "run_if_value_required"),
    ("yes", "run_if_must_be_object"),
])
def test_the_gate_refuses_a_malformed_run_if(run_if, code):
    with pytest.raises(ValueError, match=code):
        validate_editor_patch({"action": {"action": "click"}, "intent": "x", "target": {"primary_selector": "#x"}}, {"run_if": run_if}, POLICY)


def test_a_confirmation_or_hand_over_can_never_be_switched_off_by_an_input():
    """If an input could skip the agent span that guards a destructive step, the guard would be optional."""
    for kind in ("agent_span", "handover"):
        with pytest.raises(ValueError):
            validate_editor_patch({"action": {"action": kind}, "intent": "x", "value": "answer"}, {"run_if": {"input": "note"}}, POLICY)


# ── the engine check ────────────────────────────────────────────────────────────────────────


def test_a_skill_that_reads_values_or_skips_by_input_needs_the_matching_engine_capability():
    assert capabilities_needed([{"action": "click"}]) == set()
    assert capabilities_needed([{"action": {"action": "extract"}}]) == {"outputs"}
    assert capabilities_needed([{"action": "click", "run_if": {"input": "n"}}]) == {"run_if"}
    nested = [{"action": "for_each", "for_each": {"steps": [{"action": "extract"}]}}, {"action": "if_present", "branch": {"steps": [{"action": "click", "run_if": {"input": "n"}}]}}]
    assert capabilities_needed(nested) == {"outputs", "run_if"}


# ── the recorder side ───────────────────────────────────────────────────────────────────────


def test_capture_mode_is_applied_on_the_recorders_own_thread_to_every_frame():
    from types import SimpleNamespace

    from conxa_compile.recorder.session import RecordingSession

    calls: list[tuple[str, bool]] = []
    frame = lambda name: SimpleNamespace(evaluate=lambda js, arg: calls.append((name, arg[0], arg[1])))  # noqa: E731
    page = SimpleNamespace(frames=[frame("main"), frame("iframe")])
    fake = SimpleNamespace(_capture_pending=None, _capture_shape="value", _context=SimpleNamespace(pages=[page]))
    RecordingSession.request_capture(fake, True)
    assert fake._capture_pending is True and calls == []          # queued, not applied from the caller's thread
    RecordingSession._apply_capture_mode_sync(fake)
    assert calls == [("main", True, "value"), ("iframe", True, "value")] and fake._capture_pending is None
    RecordingSession._apply_capture_mode_sync(fake)                # nothing pending: no second round
    assert len(calls) == 2
    RecordingSession.request_capture(fake, True, "rows")           # a whole table or list is asked for the same way
    RecordingSession._apply_capture_mode_sync(fake)
    assert calls[-1] == ("iframe", True, "rows")


def test_the_capture_command_only_works_during_a_recording(monkeypatch):
    import importlib.util
    import os
    import sys

    from handlers.protocol import _CommandError

    py = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python"))
    spec = importlib.util.spec_from_file_location("cbackend_capture", os.path.join(py, "backend.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    b = mod.Backend()
    seen: list[bool] = []
    session = SimpleNamespaceCapture(seen)
    monkeypatch.setattr(b, "_flow_workflow", lambda payload: SimpleNamespaceId("w1"))
    monkeypatch.setattr(b, "_flow_card", lambda wid, cid: {"state": "recording", "refs": {"session_id": "s"}})
    monkeypatch.setattr(b, "_flow_session", lambda card: ("s", session))
    assert b.cmd_flow_capture_value({"workflow_id": "w1", "card_id": "c"}, "r") == {"ok": True, "capturing": True, "shape": "value"}
    assert b.cmd_flow_capture_value({"workflow_id": "w1", "card_id": "c", "on": False}, "r") == {"ok": True, "capturing": False, "shape": "value"}
    assert seen == [True, False]
    monkeypatch.setattr(b, "_flow_card", lambda wid, cid: {"state": "paused", "refs": {}})
    with pytest.raises(_CommandError):
        b.cmd_flow_capture_value({"workflow_id": "w1", "card_id": "c"}, "r")


class SimpleNamespaceId:
    def __init__(self, id_):
        self.id = id_


class SimpleNamespaceCapture:
    def __init__(self, seen):
        self.seen = seen

    def request_capture(self, on, shape="value"):
        self.seen.append(on)


# ── the question and the recording row ──────────────────────────────────────────────────────


def test_a_captured_value_is_confirmed_once_and_removal_deletes_just_that_step():
    from conxa_compile.conversation.clarify import generate_questions
    from conxa_compile.conversation.answering import plan_answer
    from conxa_compile.recorder.plain import describe_event

    doc = {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": [
        {"action": {"action": "navigate"}, "intent": "open", "url": "https://x.test", "validation": {"assertions": []}, "identity_bundle": {"stable_hash": "a"}},
        {"action": {"action": "extract"}, "intent": "read_total", "value": "order_total", "extract": {"source": "text"},
         "semantic_description": "Order total", "validation": {"assertions": []}, "identity_bundle": {"stable_hash": "b"}},
    ]}]}
    qs = [q for q in generate_questions(doc) if q["kind"] == "output"]
    assert len(qs) == 1 and qs[0]["title"] == "Show \u201cOrder total\u201d to the user when it finishes?"
    assert plan_answer(qs[0], {"choice": "keep"}, doc) == ([], "Shown to the user as \u201cOrder total\u201d")
    ops, receipt = plan_answer(qs[0], {"choice": "remove"}, doc)
    assert ops == [{"op": "delete_step", "step_key": qs[0]["step_keys"][0]}] and receipt == "Not shown to the user"
    row = describe_event({"action": {"action": "extract"}, "target": {"inner_text": "Order total"}, "extras": {"sequence": 3}, "page": {}})
    assert row["text"] == "Will read \u201cOrder total\u201d back to whoever runs this"


def test_a_tests_outputs_are_read_back_from_the_runtimes_success_text():
    from handlers.workflows import outputs_from_message

    text = "Done. URL: https://x.test/\n\nOutputs:\n  ticket_id: T-9\n  total: $42.10: incl. tax\n\nWarning:\n  something\n(run_id: r1)"
    assert outputs_from_message(text) == {"ticket_id": "T-9", "total": "$42.10: incl. tax"}
    assert outputs_from_message("Done. URL: https://x.test/\n(run_id: r1)") == {}


# ── on_missing ──────────────────────────────────────────────────────────────────────────────

_BOUND = {"container_selector": "tr.row", "identifier": "{{invoice}}", "source": "input", "confirmed": True}


def test_on_missing_skip_ships_only_on_a_step_bound_to_a_record():
    base = {"action": "click", "intent": "open_invoice", "target": {"primary_selector": "#open"}, "on_missing": "skip"}
    assert _saved_step_to_execution_step({**base, "entity_binding": _BOUND})["on_missing"] == "skip"
    assert _saved_step_to_execution_step({**base, "entity_binding": _BOUND, "on_missing": "ask"})["on_missing"] == "ask"
    assert "on_missing" not in _saved_step_to_execution_step(base)                    # nothing to be missing from
    assert "on_missing" not in _saved_step_to_execution_step({**base, "entity_binding": _BOUND, "on_missing": "teleport"})


def test_the_gate_only_lets_a_bound_step_choose_to_skip_when_its_record_is_missing():
    bound = {"action": {"action": "click"}, "intent": "x", "target": {"primary_selector": "#x"}, "entity_binding": _BOUND}
    validate_editor_patch(bound, {"on_missing": "skip"}, POLICY)
    validate_editor_patch(bound, {"on_missing": "fail"}, POLICY)
    validate_editor_patch(bound, {"on_missing": "ask"}, POLICY)
    with pytest.raises(ValueError, match="on_missing_invalid"):
        validate_editor_patch(bound, {"on_missing": "teleport"}, POLICY)
    with pytest.raises(ValueError, match="on_missing_needs_a_bound_record"):
        validate_editor_patch({"action": {"action": "click"}, "intent": "x", "target": {"primary_selector": "#x"}}, {"on_missing": "skip"}, POLICY)


# ── a confirmation guarding a destructive step cannot be edited into a free-form span ────


def _confirm_span():
    from conxa_compile.editor.patch_gate import CONFIRM_ONLY_SPAN_SCHEMA

    return {"action": {"action": "agent_span"}, "intent": "confirm_send", "value": "Send?", "agent_span_allowed": [],
            "agent_span_answer_schema": dict(CONFIRM_ONLY_SPAN_SCHEMA), "agent_span_on_failure": "abort"}


def test_a_confirm_only_span_in_front_of_an_irreversible_step_cannot_be_loosened():
    nxt = {"action": {"action": "click"}, "intent": "send_invoice", "consequence": "irreversible"}
    loosened = {"agent_span_answer_schema": {"type": "object", "properties": {"answer": {"type": "string"}}, "required": ["answer"]}}
    with pytest.raises(ValueError, match="confirmation_guards_a_destructive_step"):
        validate_editor_patch(_confirm_span(), loosened, POLICY, next_step=nxt)
    with pytest.raises(ValueError, match="confirmation_guards_a_destructive_step"):
        validate_editor_patch(_confirm_span(), {"agent_span_on_failure": "use_default", "agent_span_default_value": {"confirmed": True}}, POLICY, next_step=nxt)
    with pytest.raises(ValueError, match="confirmation_guards_a_destructive_step"):
        validate_editor_patch(_confirm_span(), {"agent_span_allowed": ["click"]}, POLICY, next_step=nxt)
    # the goal is free text for the person; wording changes stay allowed
    validate_editor_patch(_confirm_span(), {"value": "Really send it?"}, POLICY, next_step=nxt)
    # nothing destructive behind it, or no neighbour known: loosening is fine (a plain question)
    validate_editor_patch(_confirm_span(), loosened, POLICY, next_step={"action": {"action": "click"}, "intent": "next"})
    validate_editor_patch(_confirm_span(), loosened, POLICY)


# ── a captured value is never found by its own words (BUILD-101 (7)) ────────────────────────────────────────────


def test_a_captured_value_is_not_found_by_its_words_but_a_captured_label_still_is():
    from conxa_compile.compiler.content_free_identity import strip_value_from_identity
    from conxa_core.models.skill_spec import ElementFingerprint, IdentityBundle, IdentitySignal, SkillStep

    def step(text):
        sigs = [IdentitySignal(engine="text_based", selector=f'text="{text}"', durability=0.85, orthogonality_class="visible-text"),
                IdentitySignal(engine="css-id", selector="#price", durability=0.45, orthogonality_class="structural")]
        return SkillStep(action={"action": "extract"}, identity_bundle=IdentityBundle(
            signals=sigs, fingerprint=ElementFingerprint(tag="span", inner_text=text, section_heading="Results")))

    value = step("Rs. 400")
    assert strip_value_from_identity(value, {"tag": "span", "inner_text": "Rs. 400"})
    assert value.identity_bundle.fingerprint.inner_text == "" and value.identity_bundle.fingerprint.section_heading == "Results"
    assert [s.selector for s in value.identity_bundle.signals] == ["#price"]

    label = step("Order total")
    assert not strip_value_from_identity(label, {"tag": "span", "inner_text": "Order total"})
    assert label.identity_bundle.fingerprint.inner_text == "Order total" and len(label.identity_bundle.signals) == 2

    # never a step with no way to be found: every address names the words, so they all stay
    only = SkillStep(action={"action": "extract"}, identity_bundle=IdentityBundle(
        signals=[IdentitySignal(engine="text_based", selector='text="Rs. 400"', durability=0.85, orthogonality_class="visible-text")],
        fingerprint=ElementFingerprint(tag="span", inner_text="Rs. 400")))
    strip_value_from_identity(only, {"tag": "span", "inner_text": "Rs. 400"})
    assert len(only.identity_bundle.signals) == 1


def _priced_event(text="₹5,914", aria="5914 Indian rupees"):
    # MD-43, as recorded: the price's accessible name is the price again, written without its sign and comma.
    ev = _extract_event(1, source="text")
    ev["target"].update({"tag": "span", "id": None, "classes": ["hXU5Ud"], "inner_text": text, "role": "text", "aria_label": aria,
                         "attributes": {"role": "text"}, "label_nearby": True})
    ev["semantic"].update({"normalized_text": text, "role": "text"})
    ev["selectors"].update({"css": "span.hXU5Ud", "text_based": f'text="{text}"', "aria": f'[aria-label="{aria}"]'})
    ev["extras"]["section_heading"] = "Search results"
    return ev


def _read_step(ev):
    return next(s for s in _compile([ev]).skills[0].steps if s.extract)


def test_a_read_is_not_found_by_a_name_that_repeats_the_value():
    # MD-43: "₹5,914" was taken out but the name "5914 Indian rupees" stayed, so another day's price was "another element".
    step = _read_step(_priced_event())
    assert step.identity_bundle.fingerprint.aria_label == "" and step.identity_bundle.fingerprint.section_heading == "Search results"
    assert [s.selector for s in step.identity_bundle.signals if "5914" in s.selector or "5,914" in s.selector] == []
    assert step.identity_bundle.signals and "5914" not in str(step.target)
    # A recovery search must not lean on the old price either: another flight may cost that today.
    assert not any("914" in str(a) for a in step.recovery.anchors)
    assert step.value == "indian_rupees"

    # Words beside it that show the value go too; other ones stay.
    ev = _priced_event()
    ev["anchors"] = [{"element": "₹5,914 round trip", "relation": "above"}, {"element": "Cheapest", "relation": "above"}]
    assert _read_step(ev).identity_bundle.fingerprint.anchor_phrases == ["Cheapest"]


def test_a_click_keeps_a_name_with_numbers_and_a_list_row_read_by_its_words_keeps_them():
    ev = _priced_event()
    ev["action"]["action"] = "click"
    ev["extras"].pop("extract")
    click = _compile([ev]).skills[0].steps[-1]
    assert click.identity_bundle.fingerprint.aria_label == "5914 Indian rupees"
    row = _read_step(_priced_event(text="Order total", aria="Order total"))
    assert row.identity_bundle.fingerprint.aria_label == row.identity_bundle.fingerprint.inner_text == "Order total"


def test_a_value_named_only_by_itself_is_found_by_the_words_beside_it():
    ev = _extract_event(1, source="text", caption="Cheapest from")
    ev["target"].update({"tag": "a", "id": None, "classes": [], "inner_text": "₹5,914", "role": "link", "aria_label": "5914 Indian rupees"})
    ev["semantic"].update({"normalized_text": "₹5,914", "role": "link"})
    ev["selectors"].update({"css": "", "text_based": 'text="₹5,914"', "aria": '[aria-label="5914 Indian rupees"]', "xpath": "//div[2]/a[1]"})
    assert _read_step(ev).extract["caption"] == "Cheapest from"


def test_a_repeated_name_only_rules_out_an_address_that_quotes_it():
    # A name "5" is not part of the class "tier-5": taken for it, every address "named the value", so text="₹5.00" stayed
    # and could read whatever costs that today.
    ev = _priced_event(text="₹5.00", aria="5")
    ev["selectors"]["css"] = "span.tier-5"
    step = _read_step(ev)
    assert [s.selector for s in step.identity_bundle.signals] == ["span.tier-5"]
    assert step.identity_bundle.fingerprint.aria_label == ""

    # The caption check uses the same rule: an address by class does find the read, so no caption is needed.
    ev["extras"]["extract"]["caption"] = "Price from"
    assert "caption" not in _read_step(ev).extract


@pytest.mark.parametrize("value,heading,kept", [
    ("10", "Top 10 gainers", True), ("3 days", "Step 3 Delivery", True), ("₹5", "₹50 plans", True), ("3 days", "13 days left", True),
    ("1234", "Order 1234", False), ("₹5,914", "Fares from 5914", False), ("4.5", "Rated 4.5", False), ("3 days", "Delivery in 3 days", False),
])
def test_words_beside_a_read_go_only_when_they_really_show_its_value(value, heading, kept):
    ev = _priced_event(text=value, aria="")
    ev["extras"]["section_heading"] = heading
    ev["anchors"] = [{"element": heading, "relation": "above"}, {"element": "Cheapest", "relation": "above"}]
    step = _read_step(ev)
    fp = step.identity_bundle.fingerprint
    assert fp.section_heading == (heading if kept else "")
    assert fp.anchor_phrases == ([heading, "Cheapest"] if kept else ["Cheapest"])


def test_a_read_never_loses_the_last_thing_it_is_recognised_by():
    # A plain span has no role to compare: without its heading nothing could be scored and the read would always be refused.
    ev = _priced_event(text="1234", aria="")
    ev["target"].update({"role": "span", "attributes": {}})
    ev["semantic"]["role"] = "span"
    ev["extras"]["section_heading"] = "Order 1234"
    assert _read_step(ev).identity_bundle.fingerprint.section_heading == "Order 1234"
    ev["extras"]["section_heading"] = ""
    ev["anchors"] = [{"element": "Order 1234", "relation": "above"}]
    assert _read_step(ev).identity_bundle.fingerprint.anchor_phrases == ["Order 1234"]


def test_a_name_that_is_not_the_value_still_finds_a_read():
    assert _read_step(_priced_event(aria="Price")).identity_bundle.fingerprint.aria_label == "Price"
    assert _read_step(_priced_event(aria="Total for order 77")).identity_bundle.fingerprint.aria_label == "Total for order 77"
    assert _read_step(_priced_event(text="Approved", aria="Status 3")).identity_bundle.fingerprint.aria_label == "Status 3"


@pytest.mark.parametrize("value,name,same", [
    ("₹5,914", "5914 Indian rupees", True), ("$42.50", "42.5 dollars", True), ("₹1,00,000.00", "100000 rupees", True),
    ("5 914 €", "5914 euros", True), ("2 h 10 min", "Total duration 2 hr 10 min.", True), ("4.5", "Rated 4.5 out of 5", True),
    ("5,914", "15914 rupees", False), ("5,914", "Order 77", False), ("2 h 10 min", "Flight 10", False),
    ("5,000", "5 seats", False), ("Approved", "Approved 3", False), ("4.5", "45 reviews", False),
])
def test_a_name_repeats_a_value_only_when_it_holds_all_its_numbers(value, name, same):
    from conxa_compile.compiler.content_free_identity import repeats_value

    assert repeats_value(name, value) is same


def test_a_read_is_never_described_as_picking_or_opening_something():
    # BUG-05: reading the first result's name was worded "Pick one repository from the search results list".
    from conxa_compile.compiler.build_review import _prose_contradicts_action

    assert _prose_contradicts_action("Pick one repository from the search results list", "extract")
    assert _prose_contradicts_action("Open the first result", "extract")
    assert not _prose_contradicts_action("Read the name of the first result", "extract")
    assert not _prose_contradicts_action("Pick one repository", "click")


def test_a_whole_table_is_compiled_as_a_rows_read_and_a_heading_read_gets_a_warning():
    # UX-06 / BUG-03: "Capture a table or list" compiles to a rows step; a one-word heading read is warned about.
    from conxa_compile.conversation.clarify import generate_questions

    pkg = _compile([_extract_event(1, "", shape="rows", label="7-day forecast")])
    step = next(s for s in pkg.skills[0].steps if s.extract)
    assert step.extract == {"source": "text", "shape": "rows", "max_rows": 50}
    assert step.value == "day_forecast" and "expect" not in step.extract
    doc = {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": [
        {"action": {"action": "extract"}, "intent": "read", "value": "forecast", "extract": step.extract, "signals": {"extract_hint": {"rows": True}},
         "semantic_description": "7-day forecast", "validation": {"assertions": []}, "identity_bundle": {"stable_hash": "b"}},
        {"action": {"action": "extract"}, "intent": "read", "value": "heading", "extract": {"source": "text"}, "signals": {"extract_hint": {"short": True}},
         "semantic_description": "Extended Forecast", "validation": {"assertions": []}, "identity_bundle": {"stable_hash": "c"}},
    ]}]}
    qs = [q for q in generate_questions(doc) if q["kind"] == "output"]
    assert "table or list" in qs[0]["title"]
    assert "table" in [c["id"] for c in qs[1]["choices"]]


def test_a_list_capture_keeps_the_link_button_classes_the_person_pressed():
    # EZ-53: pressing "Borrow" while picking the list marks that column; it reaches the package the runtime reads.
    marked = _compile([_extract_event(1, "", shape="rows", label="Books", button_classes=["cta-btn", 7, ""])])
    step = next(s for s in marked.skills[0].steps if s.extract)
    assert step.extract == {"source": "text", "shape": "rows", "max_rows": 50, "button_classes": ["cta-btn"]}
    exported = _saved_step_to_execution_step({"action": {"action": "extract"}, "value": "books", "extract": step.extract, "target": {"primary_selector": "ul"}})
    assert exported["extract"]["button_classes"] == ["cta-btn"]
    plain = _compile([_extract_event(1, "", shape="rows", label="Books")])
    assert "button_classes" not in next(s for s in plain.skills[0].steps if s.extract).extract


def test_a_list_named_by_a_count_heading_is_named_by_what_follows_the_count():
    # EZ-56: "370k results" was cut at its digits and became "K results".
    from conxa_compile.compiler.build_reads import _list_label

    assert _list_label({"label": "370k results"}) == "results"
    assert _list_label({"label": "1,204 Repositories"}) == "Repositories"
    assert _list_label({"label": "7-day forecast"}) == "7-day forecast"
    assert _list_label({"label": "2024"}) == "2024"
    assert _list_label({"label": "2024 filings"}) == "2024 filings"
    assert _list_label({"label": "10 largest clients"}) == "10 largest clients"
    assert _list_label({"label": "12 results"}) == "results"
    assert _list_label({"label": "1,00,000+ Items"}) == "Items"
    assert _list_label({}) == ""
    step = next(s for s in _compile([_extract_event(1, "", shape="rows", label="370k results")]).skills[0].steps if s.extract)
    assert step.value == "results" and step.signals["extract_hint"]["label"] == "results"


def test_a_whole_list_read_is_never_bound_to_a_row_of_the_page_container():
    # EZ-49: a list captured after a search showing the typed words got a "row" binding on the page's results container,
    # so the read later returned that container's two children instead of the books.
    typed = _minimal_click_event()
    typed["action"].update({"action": "type", "value": "dracula"})
    typed["extras"] = {"sequence": 1}
    cap = _extract_event(2, "", shape="rows", label="Results")
    cap["target"].update({"tag": "ul", "id": None, "classes": ["list-books"], "inner_text": "Dracula"})
    cap["selectors"]["css"] = "ul.list-books"
    cap["ancestors"] = [
        {"tag": "div", "id": None, "classes": ["resultsContainer", "search-results-container"], "outer_html": '<div class="resultsContainer search-results-container"><ul>Dracula by Bram Stoker</ul><div>Filter</div></div>'},
        {"tag": "div", "id": "contentBody", "classes": [], "outer_html": ""},
    ]
    pkg = _compile([typed, cap])
    step = next(s for s in pkg.skills[0].steps if s.extract)
    assert step.extract["shape"] == "rows" and step.entity_binding is None


def test_the_gate_checks_a_rows_read():
    base = {"source": "text", "shape": "rows", "max_rows": 20}
    from conxa_compile.editor.patch_gate import _validate_extract_spec

    _validate_extract_spec(base)
    for bad in ({**base, "shape": "grid"}, {**base, "max_rows": 0}, {**base, "max_rows": 9999}, {**base, "max_rows": True}):
        with pytest.raises(ValueError):
            _validate_extract_spec(bad)


def test_a_table_comes_back_from_the_runtimes_text_as_rows():
    from handlers.workflows import outputs_from_message

    msg = 'Done.\n\nOutputs:\n  forecast: [{"Day":"Mon","High":"54"}]\n  note: hello'
    assert outputs_from_message(msg) == {"forecast": [{"Day": "Mon", "High": "54"}], "note": "hello"}


def test_a_heading_read_can_be_widened_to_the_table_below_it_by_the_authors_answer():
    from conxa_compile.conversation.clarify import generate_questions
    from conxa_compile.conversation.answering import plan_answer
    from conxa_compile.editor.proof_mutations import widen_read_to_rows

    step = {"action": {"action": "extract"}, "intent": "read", "value": "forecast_for", "extract": {"source": "text"},
            "signals": {"extract_hint": {"short": True}}, "semantic_description": "Extended Forecast for",
            "validation": {"assertions": []}, "identity_bundle": {"stable_hash": "c"}}
    doc = {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": [step]}]}
    question = next(q for q in generate_questions(doc) if q["kind"] == "output")
    assert [c["id"] for c in question["choices"]] == ["keep", "table", "remove"]
    ops, receipt = plan_answer(question, {"choice": "table"}, doc)
    assert ops == [{"op": "widen_read_to_rows", "step_key": question["step_keys"][0]}] and "table or list" in receipt
    widened = widen_read_to_rows(doc, 0)["skills"][0]["steps"][0]
    assert widened["extract"] == {"source": "text", "shape": "rows", "max_rows": 50, "below_heading": True}
    assert widened["signals"]["extract_hint"] == {"rows": True, "label": ""}
    assert widened["value"] == "forecast_for"   # the output name stays, so later steps still find it
    exported = _saved_step_to_execution_step({**widened, "target": {"primary_selector": "h2"}, "value": "forecast_for"})
    assert exported and exported["extract"]["below_heading"] is True   # it survives into the package the runtime reads
    # Only a text read can be widened; a table read or another kind of step refuses.
    with pytest.raises(ValueError, match="step_is_not_a_text_read"):
        widen_read_to_rows({"skills": [{"steps": [widened]}]}, 0)
    with pytest.raises(ValueError, match="step_is_not_a_text_read"):
        widen_read_to_rows({"skills": [{"steps": [{"action": {"action": "click"}}]}]}, 0)


def test_keeping_a_short_heading_read_lets_a_page_with_only_that_heading_be_the_answer():
    # BUG-31: "New Window" has nothing under it; the read must not be called "only the title".
    from conxa_compile.conversation.clarify import generate_questions
    from conxa_compile.conversation.answering import plan_answer
    from conxa_compile.editor.proof_mutations import keep_heading_read

    step = {"action": {"action": "extract"}, "intent": "read", "value": "new_window", "extract": {"source": "text"},
            "signals": {"extract_hint": {"short": True}}, "semantic_description": "New Window",
            "validation": {"assertions": []}, "identity_bundle": {"stable_hash": "c"}}
    doc = {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": [step]}]}
    question = next(q for q in generate_questions(doc) if q["kind"] == "output")
    ops, _ = plan_answer(question, {"choice": "keep"}, doc)
    assert ops == [{"op": "keep_heading_read", "step_key": question["step_keys"][0]}]
    kept = keep_heading_read(doc, 0)["skills"][0]["steps"][0]
    assert kept["extract"] == {"source": "text", "heading_ok": True}
    exported = _saved_step_to_execution_step({**kept, "target": {"primary_selector": "h3"}, "value": "new_window"})
    assert exported and exported["extract"]["heading_ok"] is True
    with pytest.raises(ValueError, match="step_is_not_a_text_read"):
        keep_heading_read({"skills": [{"steps": [{"action": {"action": "click"}}]}]}, 0)


def test_a_value_read_back_never_takes_the_name_of_an_input_on_the_same_page():
    # BUG-32: reading the Date field back as "date" made {{date}} look "produced by the run", so no input was declared.
    from types import SimpleNamespace
    from conxa_compile.compiler.build_reads import _finish_extract_steps

    date_step = SimpleNamespace(action="date_pick", input_binding="date")
    read = SimpleNamespace(action="extract", input_binding=None, signals={}, entity_binding=None, value=None, extract={},
                           validation=None)
    ev = {"action": {"value": "date"}, "target": {"inner_text": "11/17/2026", "tag": "input"}, "extras": {"extract": {"source": "value"}}}
    _finish_extract_steps([date_step, read], [{}, ev])
    assert read.value == "date_shown"


def test_words_joined_only_by_reading_across_boxes_are_not_pre_ticked_as_a_check(monkeypatch):
    # BUG-30: "Today High" read across two boxes was ticked for the person and could never be found on the real page.
    import conxa_core.storage.snapshots as snapshots
    from conxa_compile.conversation.page_evidence import words_in_one_run

    monkeypatch.setattr(snapshots, "read_dom_snapshot", lambda session, h: "<div><p>Today</p><p>High: 51 F</p><b>Done</b>!</div>")
    doc = {"meta": {"source_session_id": "s"}}
    memo = {"events": [{"snapshot": {"dom_hash": "h1"}}]}
    assert words_in_one_run(doc, "Today High", memo) is False
    assert words_in_one_run(doc, "High: 51 F", memo) is True
    assert words_in_one_run(doc, "Today High", {}) is True   # no recording to read keeps the old offer


def test_a_search_result_read_on_a_new_build_is_not_tied_to_the_recorded_result():
    # BUG-43 / UX-37: the repository that was read is data, not the way to find it, and not the value's name.
    from conxa_compile.compiler.build_reads import _unpin_searched_reads
    from conxa_core.models.skill_spec import SkillStep

    step = SkillStep.model_validate({
        "action": {"action": "extract"}, "value": "result", "extract": {"source": "text"},
        "target": {"primary_selector": 'a[href="/younghz/Markdown"]'},
        "identity_bundle": {"signals": [{"engine": "attr", "selector": 'a[href="/younghz/Markdown"]', "durability": 0.9, "orthogonality_class": "named-attr"},
                                        {"engine": "xpath", "selector": "//div[4]/h3[1]/a[1]", "durability": 0.01, "orthogonality_class": "structural"}],
                            "fingerprint": {"tag": "a", "inner_text": "younghz/Markdown"}}})
    steps = [step]
    _unpin_searched_reads(steps, ["markdown"])
    assert [s.selector for s in steps[0].identity_bundle.signals] == ["//div[4]/h3[1]/a[1]"]
    assert steps[0].target["primary_selector"] == "//div[4]/h3[1]/a[1]"


def test_a_list_capture_keeps_the_row_count_the_person_saw_at_the_pick():
    # EZ-51: the count seen when the list was picked reaches the exported read, so a run that returns fewer can be flagged.
    marked = _compile([_extract_event(1, "", shape="rows", label="Forecast", recorded_rows=14)])
    step = next(s for s in marked.skills[0].steps if s.extract)
    assert step.extract["recorded_rows"] == 14
    exported = _saved_step_to_execution_step({"action": {"action": "extract"}, "value": "forecast", "extract": step.extract, "target": {"primary_selector": "table"}})
    assert exported["extract"]["recorded_rows"] == 14 and exported["extract"]["shape"] == "rows"


def test_md_25_the_number_check_survives_packaging():
    # Without `expect` the installed step accepts words ("Details") as the phone number it read.
    exported = _saved_step_to_execution_step({"action": {"action": "extract"}, "value": "phone", "target": {"primary_selector": "a"},
                                              "extract": {"source": "text", "caption": "Phone number", "expect": "number"}})
    assert exported["extract"]["expect"] == "number"
