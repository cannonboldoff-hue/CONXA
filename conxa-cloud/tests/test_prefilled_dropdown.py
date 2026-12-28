"""EZ-87: a dropdown a dialog's form had already filled, and the person never used, is asked about; a ticked one becomes
a step that makes sure it shows that value before the form is sent."""

from __future__ import annotations

from unittest.mock import patch

from conxa_compile.conversation import answering, clarify, completion_checks, scoring, unknowns
from conxa_compile.editor.source_event import find_source_event
from conxa_compile.editor.workflow_mutations import add_shown_value_steps
from conxa_compile.packaging.skill_package_builder_output import execution_capabilities
from conxa_compile.packaging.skill_package_builder_saved_skill import _saved_step_to_execution_step

_DIALOG = {"container_signal": "[role=dialog]", "title": "Create"}
_PICKER = {
    "kind": "combobox", "label": "Space*", "value": "Demo Space", "engaged": False,
    "element": {"target": {"tag": "input", "id": "sp", "role": "combobox", "label_text": "Space", "inner_text": ""},
                "selectors": {"css": "#sp"}, "semantic": {"role": "combobox", "normalized_text": ""}, "anchors": []},
}


def _event(seq: int, **extra):
    return {"extras": {"sequence": seq, **extra.pop("extras", {})}, **extra}


def _in_box(seq: int, **extras):
    return _event(seq, extras={"dialog_ref": "box:1", **extras})


def _step(seq: int, action: str, **more):
    return {"action": action, "source_event": seq, "intent": f"i{seq}", "step_id": f"s{seq}", **more}


def _doc(*steps):
    return {"meta": {"source_session_id": "sess"}, "inputs": [], "skills": [{"name": "w", "steps": list(steps)}]}


def _world(*pickers):
    events = [
        _event(1),                                            # opens the box, outside it
        _in_box(2),                                           # types the title
        _in_box(3, dialog_pickers=list(pickers or [_PICKER])),                                      # Create
    ]
    return _doc(_step(1, "click"), _step(2, "fill", value="Broken printer"), _step(3, "click")), events


def _add(doc, events, at):
    with patch("conxa_core.storage.session_events.read_session_events", return_value=events):
        return add_shown_value_steps(doc, at)["skills"][0]["steps"]


def _pick(label: str = "Space", value: str = "Demo Space", **more):
    return {"label": label, "value": value, "element": _PICKER["element"], **more}


def _shape(steps):
    return [("check " if (s.get("handler_hints") or {}).get("choice", {}).get("check") else "set ")
            + s["value"] if s["action"] == "select_option" else s["intent"] for s in steps]


def _ask(doc, events):
    with patch("conxa_core.storage.session_events.read_session_events", return_value=events):
        return [q for q in clarify.generate_questions(doc, source_lookup=lambda s: find_source_event(s, doc), limit=None)
                if q["kind"] == "prefilled"]


def test_one_question_lists_the_untouched_dropdowns_and_skips_noise():
    used = {**_PICKER, "label": "Type", "engaged": True, "element": None}
    blank = {**_PICKER, "label": "Priority", "value": "", "element": None}
    doc, events = _world(_PICKER, used, blank)
    [q] = _ask(doc, events)
    assert q["multi"] and [c["label"] for c in q["choices"]] == ["Space: always “Demo Space”", "Space: different each time"]
    assert q["kind"] in unknowns.SAFETY_KINDS and scoring.decide(q, doc)["action"] == "ask"
    assert not unknowns.vacuous(q, doc)
    ops, receipt = answering.plan_answer(q, {"selected": []}, doc)          # none is an answer
    assert ops == [] and receipt == "Left to the page"
    assert _ask(*_world(used, blank)) == []


def test_a_ticked_dropdown_is_set_before_typing_and_checked_again_before_the_send():
    doc, events = _world()
    [q] = _ask(doc, events)
    [op], _ = answering.plan_answer(q, {"selected": [q["choices"][0]["id"]]}, doc)
    with patch("conxa_core.storage.session_events.read_session_events", return_value=events):
        new = add_shown_value_steps(doc, op["at"])
    steps = new["skills"][0]["steps"]
    assert _shape(steps) == ["i1", "set Demo Space", "i2", "check Demo Space", "i3"]
    assert [s["action"] for s in steps] == ["click", "select_option", "fill", "select_option", "click"]
    added = steps[1]
    assert added["value"] == "Demo Space" and added["consequence"] == "reversible"
    assert added["identity_bundle"]["signals"] and not added["identity_bundle"]["destructive"]
    built = _saved_step_to_execution_step(added)
    assert built["type"] == "select_option" and built["value"] == "Demo Space" and not built.get("destructive")
    assert built["handler_hints"]["choice"]["kind"] == "shown"
    assert execution_capabilities([built]) == ["shown_value"]       # an older engine refuses the pack
    assert completion_checks.irreversible_without_proof(new) == completion_checks.irreversible_without_proof(doc)
    assert _ask(new, events) == []                                   # settled: not asked twice


def test_a_dropdown_that_changes_each_run_becomes_an_input():
    doc, events = _world()
    [q] = _ask(doc, events)
    [op], receipt = answering.plan_answer(q, {"selected": ["ask:0"]}, doc)
    assert receipt == "Asks for Space each time"
    with patch("conxa_core.storage.session_events.read_session_events", return_value=events):
        new = add_shown_value_steps(doc, op["at"])
    assert new["skills"][0]["steps"][1]["value"] == "{{space}}"
    assert new["inputs"] == [{"id": "space", "type": "text", "default": "Demo Space", "options": []}]


def test_the_answer_is_applied_by_the_app_and_each_new_step_gets_its_own_id(tmp_path, monkeypatch):
    from conxa_core.config import settings
    from conxa_core.storage.json_store import read_skill, write_skill
    from handlers.compile_flow import CompileFlowMixin

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    doc, events = _world()
    [q] = _ask(doc, events)
    [op], _ = answering.plan_answer(q, {"selected": ["0"]}, doc)
    write_skill("sk", doc)
    app = CompileFlowMixin()
    monkeypatch.setattr(app, "_push_undo", lambda *a: None, raising=False)
    monkeypatch.setattr(app, "_log_edit", lambda *a, **k: None, raising=False)
    with patch("conxa_core.storage.session_events.read_session_events", return_value=events):
        assert app._apply_clarify_ops("sk", [op], "r") == 2
    ids = [s["step_id"] for s in read_skill("sk")["skills"][0]["steps"]]
    assert len(ids) == 5 and all(ids) and len(set(ids)) == 5


def test_a_pick_made_for_an_earlier_send_of_the_same_box_is_left_alone():
    events = [_event(1), _in_box(2), _in_box(3, dialog_pickers=[_PICKER]), _in_box(4), _in_box(5, dialog_pickers=[_PICKER])]
    doc = _doc(_step(1, "click"), _step(2, "click"), _step(3, "click", consequence="irreversible"),   # "create another"
               _step(4, "fill", value="two"), _step(5, "click", consequence="irreversible"))
    assert _shape(_add(doc, events, [{"event": 5, "pickers": [_pick()]}])) == [
        "i1", "i2", "i3", "set Demo Space", "i4", "check Demo Space", "i5"]


def test_setting_comes_before_the_persons_own_pick_and_every_ticked_one_is_checked_at_the_send():
    events = [_event(1), _in_box(2), _event(3), _in_box(4), _in_box(5, dialog_pickers=[_PICKER])]
    doc = _doc(_step(1, "click"), _step(2, "click"), _step(3, "click"),    # opens a list, its option outside the box
               _step(4, "fill", value="t"), _step(5, "click"))
    steps = _add(doc, events, [{"event": 5, "pickers": [_pick(), _pick("Team", "Demo Team", button=True)]}])
    assert _shape(steps) == ["i1", "set Demo Space", "set Demo Team", "i2", "i3", "i4",
                             "check Demo Space", "check Demo Team", "i5"]


def test_dropdowns_that_differ_each_time_never_share_a_name():
    items = [{"ref": str(n), "label": label, "value": value,
              "at": [{"event": e, "picker": _pick(label, value)} for e in events]}
             for n, (label, value, events) in enumerate([("Space", "A", [3, 5]), ("Space", "B", [3]), ("Priority", "P", [3])])]
    doc = _doc(_step(1, "fill", value="{{priority}}"))
    doc["inputs"] = [{"id": "space", "type": "text", "default": "", "options": []}]
    [op], _ = answering.plan_answer({"kind": "prefilled", "items": items}, {"selected": ["ask:0", "ask:1", "ask:2"]}, doc)
    by_event = {a["event"]: [p["input"] for p in a["pickers"]] for a in op["at"]}
    assert by_event == {3: ["space_2", "space_3", "priority_2"], 5: ["space_2"]}


def test_a_send_moved_into_a_repeated_list_is_still_asked_about_and_applied():
    doc, events = _world()
    opener, typed, create = doc["skills"][0]["steps"]
    doc["skills"][0]["steps"] = [opener, {"action": "for_each", "intent": "repeat", "step_id": "loop",
                                          "for_each": {"steps": [typed, create]}}]
    [q] = _ask(doc, events)
    [op], _ = answering.plan_answer(q, {"selected": ["0"]}, doc)
    steps = _add(doc, events, op["at"])
    assert _shape(steps[1]["for_each"]["steps"]) == ["set Demo Space", "i2", "check Demo Space", "i3"]
    assert _ask(_doc(*steps), events) == []


def test_an_old_tick_does_not_carry_to_another_dropdown():
    [first] = _ask(*_world())
    [other] = _ask(*_world({**_PICKER, "label": "Team"}))
    assert clarify.situation_sig(first) != clarify.situation_sig(other)


def test_a_recording_that_does_not_name_its_box_is_not_asked():
    # Its steps could only be placed right before the send, where they would reset the person's own picks.
    events = [_event(1), _event(2, extras={"dialog_pickers": [_PICKER]}, dialog_context=_DIALOG)]
    assert _ask(_doc(_step(1, "click"), _step(2, "click")), events) == []


def test_only_a_real_send_ends_the_box_a_setting_step_may_reach_back_into(tmp_path, monkeypatch):
    from conxa_core.config import settings

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    at = lambda seq, event: {**event, "timing": {"performance_now": 0}, "timestamp": f"2026-01-01T00:00:{seq:02d}Z"}
    events = [at(1, _event(1)), at(2, _in_box(2)), at(3, _event(3)),
              at(4, _in_box(4, dialog_pickers=[_PICKER])),                    # "More fields": a form button, sends nothing
              at(5, _in_box(5, dialog_pickers=[_PICKER]))]
    doc = _doc(_step(1, "click"), _step(2, "click"), _step(3, "click"), _step(4, "click"), _step(5, "click"))
    assert _shape(_add(doc, events, [{"event": 5, "pickers": [_pick()]}])) == [
        "i1", "set Demo Space", "i2", "i3", "i4", "check Demo Space", "i5"]


def test_a_request_after_a_click_in_a_field_is_no_send():
    events = [_event(1), _in_box(2), _in_box(3), _in_box(4, dialog_pickers=[_PICKER])]     # 3: the label box was clicked
    doc = _doc(_step(1, "click"), _step(2, "fill", value="t"), _step(3, "click"), _step(4, "click"))
    with patch("conxa_compile.editor.workflow_mutations._sent_sequences", return_value={3}):
        steps = _add(doc, events, [{"event": 4, "pickers": [_pick()]}])
    assert _shape(steps) == ["i1", "set Demo Space", "i2", "i3", "check Demo Space", "i4"]


def test_a_twice_listed_choice_is_put_to_the_person_watching_a_test_and_their_answer_goes_back():
    from handlers.workflows import _drive_runtime_pauses

    rows = ['Demo, under "Recent"', 'Demo, under "All"']
    paused = {"_meta": {"conxa/fork": {"step_index": 3, "title": "Which one did you mean?", "reason": "pick_tied",
                                       "requires_human": True, "choices": [{"id": r, "label": r} for r in rows]}}}
    asked, sent = [], []
    result, stopped = _drive_runtime_pauses(
        paused, {"skill": "s"}, call=lambda args: sent.append(args) or {"ok": True}, cancel_run=None, guard_hook=None,
        review_hook=None, guard_requested=False, previewed=False, mark=lambda *a: None,
        fork_hook=lambda fork: asked.append(fork) or rows[1])
    assert [c["label"] for c in asked[0]["choices"]] == rows and stopped is None
    assert sent[0]["resume_from"] == 3 and sent[0]["review_results"]["3"]["choice"] == rows[1]


def test_a_dropdown_that_could_not_be_set_is_said_by_its_name_and_value():
    from conxa_compile.conversation.failure_summary import summarize

    said = ('"Space" could not be set to "Team Astro (KAN)": the list shows it 2 times, so the run stopped before the '
            'form was sent.')
    for kind in ("dropdown_needs_choice", None):     # a scheduled run keeps only the words
        assert summarize(f"Step 3 (select_option) failed: {said}", kind) == said
