"""Fixes from the 2026-12-11 live test (docs/archive/testing-history/Easy-Level-Live-Test-Findings-2026-12-11.md)."""

from __future__ import annotations

from conxa_core.models.skill_spec import EntityBinding, SkillStep

from conxa_compile.compiler import build_follow, build_reads
from conxa_compile.compiler.human_check import page_asks_if_human
from conxa_compile.conversation import clarify, completion_checks, lifecycle, step_naming
from conxa_compile.editor.proof_mutations import add_typed_proof
from conxa_compile.packaging import release_state


def _irreversible_doc():
    step = {"action": {"action": "click"}, "intent": "click_create", "consequence": "irreversible",
            "validation": {"effect": {"kind": "send", "checks": [
                {"id": "c1", "rung": "completed", "witness": "renderer", "role": "veto",
                 "probe": {"type": "failure_signal", "scope": "new_since_baseline"}, "plain": "no error"}]}}}
    return {"skills": [{"steps": [step]}], "inputs": []}


# BUG-15: the words the person typed are the step's proof
def test_typed_success_words_become_an_agreed_check_that_the_publish_rule_accepts():
    doc = _irreversible_doc()
    assert completion_checks.irreversible_without_proof(doc) == clarify.step_keys(step_naming._steps(doc))
    doc = add_typed_proof(doc, 0, ["Created", "Task"])
    checks = doc["skills"][0]["steps"][0]["validation"]["effect"]["checks"]
    assert [c["id"] for c in checks] == ["c2", "c1"]   # the failure signal stays last
    assert checks[0]["probe"] == {"type": "new_text", "words": ["created", "task"]} and checks[0]["confirmed"] is True
    assert completion_checks.irreversible_without_proof(doc) == []
    assert add_typed_proof(doc, 0, ["created", "task"]) == doc   # the same words are not added twice


# BUG-16: a long step name is cut at a word, with an ellipsis
def test_a_long_step_name_is_cut_at_a_word():
    name = step_naming.step_name({"action": {"action": "click"}, "semantic_description":
                              'Click "Only necessary" in the "Atlassian cookies and tracking notice, (opens new window) banner at the bottom'})
    assert name.endswith("…") and len(name) <= 81 and not name.endswith("(…")


# BUG-06: a cookie or notice banner button is asked about, a plain one is not
def test_banner_buttons_are_asked_about_as_dismiss_clicks():
    def click(label):
        return {"action": {"action": "click"}, "identity_bundle": {"fingerprint": {"inner_text": label, "tag": "button"}}}
    for label in ("Only necessary", "Dismiss", "Close notification", "Accept all cookies", "Got it"):
        assert step_naming.is_dismiss_click(click(label)), label
    for label in ("Create", "Close account and refund everyone now please thanks", "Save"):
        assert not step_naming.is_dismiss_click(click(label)), label


# BUG-14: a robot check is warned about, a normal page is not
def test_robot_check_words_are_noticed():
    assert page_asks_if_human({"page": {"title": "Check the box to continue", "url": "https://x.test"}})
    assert page_asks_if_human({"surface_context": {"items": [{"words": ["I", "am", "human"], "text": "I am human"}]}})
    assert not page_asks_if_human({"page": {"title": "Headphones", "url": "https://x.test/h"}})


# BUG-11 / BUG-14: the inspector rows
def _wf(**kw):
    class W:
        pass
    w = W()
    w.__dict__.update({"session_id": "s1", "skill_id": "k1", "last_test_status": "never", **kw})
    return w


def test_a_test_that_ran_but_was_not_proven_is_not_listed_as_not_tested():
    rows = {r["label"]: r for r in lifecycle._rows(
        _wf(last_test_outcome={"outcome": "done_please_check"}), False, {}, {}, True, True, "never", False, 0, 0)}
    assert rows["Test"]["note"] == "Ran — your check is needed" and rows["Test"]["kind"] == lifecycle.WARN


def test_a_recording_being_discarded_is_not_ready_to_compile():
    rows = {r["label"]: r for r in lifecycle._rows(
        _wf(skill_id=None), False, {"discarding": True}, {}, True, False, "never", False, 0, 0)}
    assert rows["Record"]["note"] == "Discarding" and rows["Compile"]["note"] == ""


# BUG-05: a click in the result row of the searched item follows the input
def _row_step(consequence=""):
    return SkillStep.model_validate({
        "step_id": "s2", "action": "click", "intent": "borrow", "consequence": consequence,
        "entity_binding": {"container_selector": "li.result", "identifier": "Dune Frank Herbert", "source": "literal"}})


def test_a_row_click_follows_the_input_typed_before_it():
    step = _row_step()
    assert build_follow._follow_searched_row(step, {("t1", "dune"): ("book", "Dune")}, "t1", [])
    eb = step.entity_binding
    assert (eb.identifier, eb.match, eb.confirmed, eb.source) == ("{{book}}", "contains", True, "input")


def test_a_row_click_that_cannot_be_undone_or_on_another_tab_is_left_alone():
    assert not build_follow._follow_searched_row(_row_step("irreversible"), {("t1", "dune"): ("book", "Dune")}, "t1", [])
    assert not build_follow._follow_searched_row(_row_step(), {("t1", "dune"): ("book", "Dune")}, "t2", [])


# BUG-12: an archived workflow is no longer "waiting for release"
def test_archived_workflows_are_read_from_the_cloud_reply(tmp_path, monkeypatch):
    from conxa_core.config import settings

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    reply = {"workflows": {"wf1": {"archived": True}, "wf2": {"archived": False}}}
    ids = release_state.archived_from_submissions(reply, [("wf1", "a"), ("wf2", "b")])
    assert ids == {"wf1"}
    release_state.replace_archived(ids)
    assert release_state.is_archived("wf1") and not release_state.is_archived("wf2")


# BUG-04: a name that is its owner and itself reads once
def test_a_repeated_output_name_reads_once():
    steps = [SkillStep.model_validate({"step_id": "s1", "action": "extract", "intent": "read"})]
    events = [{"action": {"value": "markdown it markdown it"}, "target": {"inner_text": "x"}, "extras": {"extract": {}}}]
    build_reads._finish_extract_steps(steps, events)
    assert steps[0].value == "markdown_it"
