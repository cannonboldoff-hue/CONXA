"""EZ-22 / EZ-23 / EZ-21: "How can we tell it worked?" never offers a check a step cannot hold or one before its
input is typed; a download is not asked; "record it again" on a built workflow gets a plain answer."""
from conxa_compile.conversation import answering, clarify, completion_checks, harness, step_naming


def _step(action, **over):
    return {"action": {"action": action}, "validation": {"assertions": []}, **over}


def _changed():
    return {"assertions": [{"type": "state_changed", "required": False}]}


def _doc(*steps, inputs=()):
    return {"inputs": [{"id": i} for i in inputs], "skills": [{"steps": list(steps)}]}


def test_scroll_checks_are_not_offered_and_a_download_is_not_asked():
    doc = _doc(_step("click"), _step("scroll", validation=_changed()), _step("click", validation=_changed()),
               _step("download_observed"))
    choices, _ = completion_checks._done_when_choices(doc)
    assert [c["id"].endswith("#0") for c in choices] == [True]  # only the click's, never the scroll's
    assert completion_checks._ends_in_download(doc)


def test_an_old_question_with_a_scroll_check_can_still_be_answered():
    doc = _doc(_step("click"), _step("scroll", validation=_changed()))
    key = clarify.step_keys(step_naming._steps(doc))[1]
    ops, _ = answering.plan_answer({"kind": "done_when", "choices": [{"id": f"{key}#0"}]}, {"selected": []}, doc)
    assert not ops


def test_typed_words_are_not_checked_before_they_are_typed():
    before = _step("click", validation={"assertions": [{"type": "text_present", "target": "{{q}}", "required": False}]})
    doc = _doc(before, _step("fill", input_binding="q", value="{{q}}"), inputs=["q"])
    choices, _ = completion_checks._done_when_choices(doc)
    assert [c["id"] for c in choices if c["id"].endswith("#0")] == []


def test_record_it_again_wording():
    for yes in ("I want to record it again", "can you re-record this", "record again please", "record the task again"):
        assert harness._RECORD_AGAIN.search(yes), yes
    for no in ("build it again", "test it again", "re-record from step 3"):
        assert not harness._RECORD_AGAIN.search(no), no
