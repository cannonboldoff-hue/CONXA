"""EZ-64: words the workflow itself types (a label "QA-EZ" inside the ticket title "QA-EZ-F-W8b ...") are on the screen
whether or not the step worked, so they are never the agreed check. Words equal to an input's own value still are."""
from conxa_compile.conversation import answering, clarify, completion_checks, page_evidence

SEND = {"action": {"action": "click"}, "intent": "click_create", "consequence": "irreversible",
        "validation": {"assertions": [], "effect": {"kind": "send", "checks": [
            {"id": "c1", "rung": "completed", "witness": "renderer", "role": "veto",
             "probe": {"type": "failure_signal", "scope": "new_since_baseline"}, "plain": "no error"}]}}}


def _ticket():
    steps = [{"action": {"action": "fill"}, "input_binding": "summary", "value": "{{summary}}"},
             {"action": {"action": "fill"}, "input_binding": "labels", "value": "{{labels}}"}, dict(SEND)]
    inputs = [{"id": "summary", "default": "QA-EZ-F-W8b rec ticket"}, {"id": "labels", "default": "QA-EZ"}]
    return {"inputs": inputs, "skills": [{"steps": steps}]}


def _search():
    steps = [{"action": {"action": "fill"}, "input_binding": "query", "value": "{{query}}"}, dict(SEND)]
    return {"inputs": [{"id": "query", "default": "acme"}], "skills": [{"steps": steps}]}


def test_words_inside_another_typed_value_are_not_proof():
    doc = _ticket()
    assert page_evidence.typed_in_workflow(doc, "QA-EZ", skip="labels")
    assert page_evidence.typed_in_workflow(doc, "qa-ez")  # typed words answer, any case: the title still holds them
    assert not page_evidence.typed_in_workflow(doc, "Created Task")


def test_words_equal_to_the_only_input_that_holds_them_are_proof():
    doc = _search()  # the results show "Acme Corp"; "Acme" is the search term itself
    assert not page_evidence.typed_in_workflow(doc, "Acme")
    assert not page_evidence.typed_in_workflow(doc, "Acme", skip="query")


def test_file_paths_and_web_addresses_are_never_page_text():
    doc = {"inputs": [{"id": "file_path", "default": "C:/in/QA-EZ-report.csv"}, {"id": "site", "default": "https://qa-ez.example.com"}],
           "skills": [{"steps": []}]}
    assert not page_evidence.typed_in_workflow(doc, "QA-EZ")


def test_the_input_tick_is_not_offered_when_its_words_are_in_the_title():
    doc = _ticket()
    q = {"recorded": {"labels": "QA-EZ", "summary": "QA-EZ-F-W8b rec ticket"}}
    choices, _ = completion_checks._done_when_choices(doc, q["recorded"])
    assert "input:labels" not in {c["id"] for c in choices}


def test_a_ticked_input_whose_words_are_in_the_title_adds_no_check_and_says_so():
    doc = _ticket()
    q = {"kind": "done_when", "choices": [{"id": "input:labels", "label": "The screen shows what you typed for “Labels”"}],
         "recorded": {"labels": "QA-EZ", "summary": "QA-EZ-F-W8b rec ticket"}}
    ops, receipt = answering.plan_answer(q, {"selected": ["input:labels"]}, doc)
    assert not any(op.get("op") == "patch" for op in ops)
    assert "also inside something else you typed" in receipt


def test_a_ticked_input_that_is_only_itself_still_adds_its_check():
    doc = _search()
    doc["skills"][0]["steps"][1]["validation"]["assertions"] = [{"type": "state_changed", "required": False}]
    q = {"kind": "done_when", "choices": [{"id": "input:query", "label": "The screen shows what you typed for “Query”"}],
         "recorded": {"query": "acme"}}
    ops, receipt = answering.plan_answer(q, {"selected": ["input:query"]}, doc)
    assert any(op.get("op") == "patch" for op in ops)
    assert "also inside" not in receipt


def test_typed_answer_inside_the_title_adds_no_proof_but_other_words_do():
    doc = _ticket()
    assert completion_checks.irreversible_without_proof(doc)  # a send step with no agreed check
    q = {"kind": "done_when", "choices": []}
    ops, receipt = answering.plan_answer(q, {"selected": [], "custom_text": "QA-EZ"}, doc)
    assert not any(op.get("op") == "add_typed_proof" for op in ops)
    assert "part of what you typed" in receipt
    ops, _ = answering.plan_answer(q, {"selected": [], "custom_text": "Created Task"}, doc)
    assert any(op.get("op") == "add_typed_proof" for op in ops)
    ops, _ = answering.plan_answer(q, {"selected": [], "custom_text": "Acme"}, _search())
    assert any(op.get("op") == "add_typed_proof" for op in ops)


def test_typed_words_still_become_a_check_when_a_recorded_check_was_already_agreed_ez84():
    doc = _ticket()
    effect = doc["skills"][0]["steps"][2]["validation"]["effect"]
    effect["checks"].insert(0, {"id": "c0", "rung": "completed", "witness": "renderer", "role": "support", "confirmed": True,
                                "probe": {"type": "new_text", "words": ["created", "task", "dismiss", "view"]}})
    assert not completion_checks.irreversible_without_proof(doc)  # nothing "unproven", yet the typed words must still count
    ops, _ = answering.plan_answer({"kind": "done_when", "choices": []}, {"selected": [], "custom_text": "Created Task"}, doc)
    assert any(op.get("op") == "add_typed_proof" for op in ops)


def test_typed_words_go_on_the_ticked_step_even_when_it_is_judged_undoable_ez84():
    doc = _ticket()
    step = doc["skills"][0]["steps"][2]
    step["consequence"] = "reversible"
    step["semantic"] = {"effect_judgement": {"reversible": True, "confidence": 0.9}}
    key = clarify.step_keys(doc["skills"][0]["steps"])[2]
    q = {"kind": "done_when", "choices": [{"id": f"effect:{key}", "label": "x"}]}
    ops, _ = answering.plan_answer(q, {"selected": [f"effect:{key}"], "custom_text": "Created Task"}, doc)
    assert [o["step_key"] for o in ops if o["op"] == "add_typed_proof"] == [key]
