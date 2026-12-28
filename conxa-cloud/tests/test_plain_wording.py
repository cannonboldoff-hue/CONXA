"""BUILD-78: what a person reads goes through display_text in the four places that still had their own wording. What
matching and replay use (the literal, the selectors) stays exactly as recorded."""

from __future__ import annotations

from conxa_compile.app_graph.scrub import safe_element_name
from conxa_compile.compiler.build_review import _apply_workflow_review_to_steps
from conxa_compile.conversation.understanding import extract_candidates
from conxa_compile.editor.describe import describe_step
from conxa_core.models.skill_spec import SkillStep, WorkflowIntentGraph

RAW = "New folder Alt+C then F"


def test_the_compile_time_goal_and_step_words_drop_machine_words():
    graph = WorkflowIntentGraph.model_validate({
        "goal": "Open https://app.test/x?pli=1",
        "steps": [{"index": 0, "intent": "Click the #submit-btn element"}, {"index": 1, "intent": "Save the   report"},
                  {"index": 2, "intent": "Write to kiran@example.com"}],
    })
    steps = [SkillStep(action={"action": "click"}, intent=f"click_{n}") for n in "abc"]
    _apply_workflow_review_to_steps(steps, graph)
    assert graph.goal == ""
    assert steps[0].semantic_description == "click_a", "a selector fragment is dropped for the step's own wording"
    assert steps[1].semantic_description == "Save the report"
    assert "@" not in steps[2].semantic_description


def test_a_click_candidate_is_shown_clean_and_matched_raw():
    doc = {"skills": [{"steps": [{"action": {"action": "click"}, "identity_bundle": {"fingerprint": {"inner_text": RAW}}}]}]}
    (candidate,) = extract_candidates(doc)
    assert candidate["recorded"] == "New folder" and candidate["literal"] == RAW


def test_the_editor_description_uses_the_clean_name():
    step = {"action": {"action": "click"}, "signals": {"dom": {"inner_text": "Report.pdf, (File)"}}}
    assert describe_step(step, 0) == 'Step 1: Click on "Report.pdf"'
    long = {"action": {"action": "click"}, "signals": {"dom": {"inner_text": "word " * 30}}}
    assert describe_step(long, 0).endswith('word…"'), "cut at a word, never mid-word"


def test_the_app_map_keeps_a_label_without_its_shortcut_hint():
    step = {"identity_bundle": {"fingerprint": {"inner_text": RAW}}}
    assert safe_element_name(step) == "New folder"
    assert safe_element_name({"identity_bundle": {"fingerprint": {"inner_text": "Report.pdf, (File)"}}}) is None
