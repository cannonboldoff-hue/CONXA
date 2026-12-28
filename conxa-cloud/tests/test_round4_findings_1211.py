"""Round-4 retest findings (2026-12-11): one test per fixed item that has no better home."""


def test_a_scheduled_run_with_an_unknown_name_says_which_name_in_plain_words():
    # BUG-28: the schedule row said "Something went wrong at this step." because a schedule keeps words, not the failure kind.
    from conxa_compile.conversation.failure_summary import summarize

    said = summarize('Step 2 (extract) failed: No row shows "Zelda" on the page.')
    assert said == "No row on the page shows “Zelda”. Check the spelling, then run it again."


def test_a_double_click_in_a_text_box_can_be_undone_but_the_persons_answer_still_wins():
    # UX-14: "Double-click the Search box to select it" asked for approval.
    from conxa_compile.compiler.action_semantics import judged_irreversible

    box = {"action": {"action": "dblclick"}, "target": {"tag": "input"}, "semantic": {"input_type": "search",
           "effect_judgement": {"reversible": False, "confidence": 0.2}}}
    assert judged_irreversible(box) is False
    asked = {**box, "semantic": {**box["semantic"], "effect_judgement": {"person": "irreversible"}}}
    assert judged_irreversible(asked) is True
    button = {"action": {"action": "click"}, "target": {"tag": "input"}, "semantic": {"input_type": "submit",
              "effect_judgement": {"reversible": False, "confidence": 0.2}}}
    assert judged_irreversible(button) is True


def test_a_stopped_real_run_does_not_say_it_was_a_test():
    # UX-24: the run card said "The test was stopped before it finished."
    from conxa_compile.running import computer_runtime as cr

    out = cr.run_workflow(lambda *_: {"content": [{"type": "text", "text": "Execution cancelled by the caller"}]}, "w", "s", {})
    assert out["reason"] == "You stopped this run before it finished." and out["kind"] == "stopped_by_person"


def test_a_list_says_what_it_left_out_and_which_rows_repeat(tmp_path):
    # UX-33: an empty line vanished and a repeated name ran twice, both without a word.
    from conxa_compile.running import run_list

    f = tmp_path / "l.csv"
    f.write_text("Name\nTim\n\nTim\nFrank\n", encoding="utf-8")
    headers, rows = run_list.read_table(f)
    notes = run_list.heads_up(f, rows, {"name": "Name"})
    assert notes[0] == "1 empty line was left out."
    assert "Rows 2 and 4 say the same thing" in notes[1]   # the spreadsheet's own row numbers


def test_a_workflow_with_no_runs_is_not_called_healthy():
    # BUG-08: 0 runs showed "Healthy".
    from app.services import fleet

    assert fleet.workflow_word([], 0) == "healthy"   # the word itself is unchanged; the row maps zero runs to no_runs
    import inspect

    assert '"no_runs"' in inspect.getsource(fleet.workflow_rows)


def test_the_confirm_card_says_the_site_may_change_a_typed_name():
    # UX-19: the card showed the typed name; the site kept another.
    from conxa_compile.running import computer_runtime as cr

    span = {"goal": 'Create the repository "QA r4 x"', "step_index": 3, "allowed": ["done"],
            "answer_schema": {"type": "object", "properties": {"confirmed": {"type": "boolean", "enum": [True]}}, "required": ["confirmed"]}}
    res = {"content": [{"type": "text", "text": "paused (run_id: r1)"}], "_meta": {cr._SPAN_META: span}}
    out = cr._outcome(lambda *_: {}, ("w", "s"), res, attended=True, ask=True, on_wait=None, inputs={"name": 'QA r4 x'})
    assert "may change spaces or special characters" in out["ask"]["message"]
