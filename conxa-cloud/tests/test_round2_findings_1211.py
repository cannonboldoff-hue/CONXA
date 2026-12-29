"""Fixes from the round-2 retest (docs/archive/testing-history/Easy-and-Medium-Retest-Findings-2026-12-11.md)."""

from __future__ import annotations


# BUG-23: a busy answer says when it is a sign-in window that holds the lock
def test_busy_message_names_an_open_sign_in():
    from handlers import my_workflows as mw

    mw._SIGN_IN_OPEN.clear()
    assert mw._busy("Another workflow is running.") == "Another workflow is running."
    mw._SIGN_IN_OPEN.set()
    try:
        assert "sign in" in mw._busy("Another workflow is running.")
    finally:
        mw._SIGN_IN_OPEN.clear()


# BUG-19: a value read from a table cell is named for its column, and a menu's whole text never names a value
def test_a_cell_is_named_for_its_column_and_not_for_page_menus():
    from conxa_compile.compiler.build_reads import _extract_label

    ev = {"extras": {"column_header": "Email"}, "anchors": [{"element": "Source code"}]}
    assert _extract_label(ev, {"inner_text": "fbach@yahoo.com"}) == "Email"
    menu = {"anchors": [{"element": "Page status my books browse search log in"}], "extras": {"section_heading": "Results"}}
    assert _extract_label(menu, {"inner_text": "12 books"}) == "Results"


# BUG-04: one item of a repeated list can be widened, by the person's answer, to the whole list
def _list_item_doc():
    step = {"action": {"action": "extract"}, "intent": "read", "value": "top_repo", "extract": {"source": "text"},
            "signals": {"extract_hint": {"list_item": True}}, "semantic_description": "Pick one repository",
            "entity_binding": {"container_selector": "div.search-results > div.result", "position": 1, "confirmed": False},
            "validation": {"assertions": []}, "identity_bundle": {"stable_hash": "c"}}
    return {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": [step]}]}


def test_a_list_item_read_can_be_widened_to_the_whole_list():
    from conxa_compile.conversation.clarify import generate_questions
    from conxa_compile.conversation.answering import plan_answer
    from conxa_compile.editor.proof_mutations import widen_read_to_rows
    from conxa_compile.packaging.skill_package_builder_saved_skill import _saved_step_to_execution_step

    doc = _list_item_doc()
    question = next(q for q in generate_questions(doc) if q["kind"] == "output")
    assert [c["id"] for c in question["choices"]] == ["keep", "list", "remove"]
    ops, _receipt = plan_answer(question, {"choice": "list"}, doc)
    assert ops == [{"op": "widen_read_to_rows", "step_key": question["step_keys"][0], "whole_list": True}]
    widened = widen_read_to_rows(doc, 0, whole_list=True)["skills"][0]["steps"][0]
    assert widened["extract"] == {"source": "text", "shape": "rows", "max_rows": 50, "whole_list": True,
                                  "rows_selector": "div.search-results > div.result"}
    exported = _saved_step_to_execution_step({**widened, "target": {"primary_selector": "a"}, "value": "top_repo"})
    assert exported["extract"]["whole_list"] is True and exported["extract"]["rows_selector"].startswith("div.search")
    import pytest

    no_rows = _list_item_doc()
    del no_rows["skills"][0]["steps"][0]["entity_binding"]
    with pytest.raises(ValueError, match="no_list_found"):
        widen_read_to_rows(no_rows, 0, whole_list=True)


# BUG-15: an approved workflow the admin's side never received is not "waiting for release"
def test_an_approved_workflow_the_admin_never_received_says_so(tmp_path, monkeypatch):
    from conxa_compile.packaging import release_state
    from conxa_compile.conversation.lifecycle import derive_lifecycle
    from conxa_core.config import settings

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    base = dict(target_url="https://a.example.com", session_id="s", recording_status="compiled", skill_id="k",
                last_test_status="passed", signed_off=True, compile_steps_with_warnings=0, compile_status=None)
    wf = {**base, "id": "wf1"}
    assert not release_state.is_unsent("wf1")   # before any sync has answered, nothing is called unsent
    assert "waiting for release" in derive_lifecycle(wf, runtime={})["note"]
    sent = release_state.sent_from_submissions({"workflows": {"wf2": {"latest_version": "1.0.1"}}}, [("wf1", "a"), ("wf2", "b")])
    assert sent == {"wf2"}
    release_state.replace_sent(sent)
    lc = derive_lifecycle(wf, runtime={"unsent": release_state.is_unsent("wf1")})
    assert "not with your admin" in lc["note"] and lc["glyph"] == "warn" and "test" in lc["allowed_actions"]
    release_state.note_sent("wf1")   # a send that just went through
    assert not release_state.is_unsent("wf1")
    assert release_state.sent_from_submissions({"error": "x"}, [("wf1", "a")]) is None


# BUG-22: a workflow's exact name is found by code when the model gave no usable answer
def test_an_exact_workflow_name_is_matched_by_code():
    from conxa_compile.running import run_chat

    flows = [{"name": "Search repos and read top names"}, {"name": "Search repos"}, {"name": "Create repository with README"}]
    assert run_chat.match_name("Run Search repos and read top names", flows) == 0
    assert run_chat.match_name("run create repository with readme!", flows) == 2
    assert run_chat.match_name("run search repos", flows) == 1
    assert run_chat.match_name("Schedule Create repository with README every day", flows) is None   # a schedule is not a run
    assert run_chat.match_name("run something else", flows) is None
    assert run_chat.read({"tool": "run", "workflow": 3}, [{**f, "workspace_id": "w", "skill": f["name"], "inputs": []} for f in flows])["tool"] == "run"


# UX-14 (owner, 2026-12-11): the submit button of a GET form (a search box) can be undone
def test_a_get_form_submit_is_reversible_but_the_persons_answer_still_wins():
    from conxa_compile.compiler.action_semantics import judged_irreversible
    from conxa_compile.compiler.destructive_semantics import classify_consequence

    unsure = {"reversible": False, "confidence": 0.2}
    get_search = {"action": {"action": "click"}, "semantic": {"get_form_submit": True, "llm_intent": "Search", "effect_judgement": unsure}}
    assert judged_irreversible(get_search) is False
    assert classify_consequence(get_search, {}) == "reversible"
    post = {"action": {"action": "click"}, "semantic": {"effect_judgement": unsure}}
    assert judged_irreversible(post) is True   # unsure still counts as cannot be undone
    asked = {"action": {"action": "click"}, "semantic": {"get_form_submit": True, "effect_judgement": {**unsure, "person": "irreversible"}}}
    assert judged_irreversible(asked) is True


# BUG-20: a cell read from a table is bound to its row by the row's other words, and carries its column
def _cell_read_event(column_header="Email"):
    rows = [
        '<tr><td>Smith</td><td>John</td><td>jsmith@gmail.com</td><td>$50.00</td><td>http://www.jsmith.com</td></tr>',
        '<tr><td>Bach</td><td>Frank</td><td>fbach@yahoo.com</td><td>$51.00</td><td>http://www.frank.com</td></tr>',
        '<tr><td>Doe</td><td>Jason</td><td>jdoe@hotmail.com</td><td>$100.00</td><td>http://www.jdoe.com</td></tr>',
    ]
    return {
        "action": {"action": "extract", "value": None},
        "target": {"inner_text": "fbach@yahoo.com", "tag": "td"},
        "semantic": {"final_intent": "read_cell"},
        "extras": {"column_header": column_header},
        "ancestors": [
            {"tag": "tr", "id": "", "classes": [], "outer_html": rows[1]},
            {"tag": "tbody", "id": "", "classes": [], "outer_html": "<tbody>" + "".join(rows) + "</tbody>"},
            {"tag": "table", "id": "", "classes": [], "outer_html": ""},
        ],
    }


def test_a_table_cell_read_is_bound_to_its_row_by_another_cell_not_by_itself():
    from conxa_compile.compiler.entity_binding import detect_entity_binding

    eb = detect_entity_binding(_cell_read_event())
    assert eb is not None and eb.container_selector == "tbody > tr"
    assert eb.identifier in ("Bach", "Frank")   # a name, never the cell's own e-mail, an address or a price
    assert "@" not in eb.identifier and "://" not in eb.identifier
    # Without a column (not a table cell) the old rule stands: a value only its own row shows needs no row words.
    plain = _cell_read_event(column_header="")
    del plain["extras"]
    assert detect_entity_binding(plain) is None or detect_entity_binding(plain).position  # a place binding at most, never words


def test_the_row_question_turns_the_rows_name_into_an_input_on_the_persons_answer():
    from conxa_compile.conversation.clarify import generate_questions
    from conxa_compile.conversation.answering import plan_answer
    from conxa_compile.editor.parameterize import parameterize_literal

    step = {"action": {"action": "extract"}, "intent": "read", "value": "email", "semantic_description": "Email",
            "extract": {"source": "text", "column": "Email"},
            "entity_binding": {"container_selector": "tbody > tr", "identifier": "Bach", "source": "literal", "confirmed": False},
            "validation": {"assertions": []}, "identity_bundle": {"stable_hash": "c"}}
    doc = {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": [step]}]}
    question = next(q for q in generate_questions(doc) if q.get("read_row"))
    assert [c["id"] for c in question["choices"]] == ["yes", "input"]
    ops, _ = plan_answer(question, {"choice": "input"}, doc)
    assert ops == [{"op": "parameterize", "literal": "Bach", "name": "row_name", "default": "Bach"}]
    new_doc, changed = parameterize_literal(doc, "Bach", "row_name", default="Bach")
    eb = new_doc["skills"][0]["steps"][0]["entity_binding"]
    assert changed >= 1 and eb["identifier"] == "{{row_name}}" and eb["source"] == "input"
    assert [i["id"] for i in new_doc["inputs"] if i.get("id") == "row_name"] == ["row_name"]
    ops, _ = plan_answer(question, {"choice": "yes"}, doc)
    assert ops[0]["patch"] == {"entity_binding": {"confirmed": True}}


def test_failure_sentence_is_cut_at_a_word():
    from conxa_compile.conversation.failure_summary import _after_failed_prefix

    long = "Step 3 (click) failed: " + "word " * 100
    said = _after_failed_prefix(long)
    assert said.endswith("…") and len(said) <= 301 and not said[:-1].endswith("wor")
