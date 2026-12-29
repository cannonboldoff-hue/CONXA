"""A click that opens the box typed into next is never "noise", and a left-out action can be put back from chat."""

from __future__ import annotations

import pytest

from conxa_compile.compiler.build_review import _box_opening_sequences
from conxa_compile.editor.copilot_proposals import gate_structural_proposals, proposal_summary
from conxa_compile.editor.workflow_mutations import restore_archived_step


def _ev(seq: int, action: str, ref: str, tag: str = "button") -> dict:
    return {"action": {"action": action}, "target": {"tag": tag}, "extras": {"sequence": seq, "element_ref": ref}}


def test_click_before_entry_into_another_box_is_kept() -> None:
    assert _box_opening_sequences([_ev(1, "click", "a"), _ev(2, "focus", "b", "input")]) == {1}
    assert _box_opening_sequences([_ev(1, "click", "a"), _ev(2, "scroll", "p"), _ev(3, "click", "b", "input")]) == {1}


def test_click_on_the_box_itself_or_before_another_click_is_not_protected() -> None:
    assert _box_opening_sequences([_ev(1, "click", "a", "input"), _ev(2, "type", "a", "input")]) == set()
    assert _box_opening_sequences([_ev(1, "click", "a"), _ev(2, "click", "b")]) == set()


def _doc() -> dict:
    def step(seq: int, action: str) -> dict:
        return {"action": {"action": action}, "source_event": seq, "intent": f"{action} {seq}"}

    return {
        "meta": {"version": 1},
        "skills": [{"steps": [step(1, "navigate"), step(3, "focus")]}],
        "compile_report": {"archived_steps": [{"step_key": "k#1", "step": step(2, "click"), "why": "x"}]},
    }


def test_left_out_step_goes_back_where_it_was_recorded() -> None:
    doc = restore_archived_step(_doc(), "k#1")
    assert [s["source_event"] for s in doc["skills"][0]["steps"]] == [1, 2, 3]
    assert doc["compile_report"]["archived_steps"] == []


def test_chat_offers_only_a_step_that_was_left_out() -> None:
    raw = [{"op": "restore_step", "step_key": key, "evidence_refs": [key]} for key in ("k#1", "nope#1")]
    cards = gate_structural_proposals(_doc(), raw)
    assert [c["step_key"] for c in cards] == ["k#1"]
    assert proposal_summary(cards[0]).startswith("Put back the action the build left out")


def test_putting_a_step_back_behind_a_free_span_is_refused() -> None:
    doc = _doc()
    doc["skills"][0]["steps"] = [{"action": {"action": "agent_span"}, "agent": {}, "source_event": 1}]
    doc["compile_report"]["archived_steps"][0]["step"]["consequence"] = "irreversible"
    with pytest.raises(ValueError):
        restore_archived_step(doc, "k#1")
