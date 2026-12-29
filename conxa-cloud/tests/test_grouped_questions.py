"""One card for repeated questions of one kind, and the three choices (owner, 2026-12-26)."""

from __future__ import annotations

import pytest

from conxa_compile.conversation import answering, clarify, clarify_store, typed_answers
from conxa_compile.conversation.lifecycle import lifecycle_for_workflow
from conxa_core.storage.json_store import read_skill
from conxa_core.storage.workflow_store import get_workflow
from tests.test_understand_flow import _event, flow  # noqa: F401 -- flow is a fixture
from tests.test_compile_flow import _cards, _fake_compile, _step, _step_actions, env  # noqa: F401 -- env is a fixture

SITE = "https://www.shop.example.test"


def _presses(*names, **kw):
    def doc(skill_id):
        steps = [_step("navigate", "open")] + [_step("click", n, consequence="irreversible", url=f"{SITE}/{n}?id=7", **kw) for n in names]
        return {"meta": {"id": skill_id, "title": "Many", "version": 1}, "skills": [{"id": skill_id, "steps": steps}], "inputs": [],
                "compile_report": {"status": "ok", "steps": [{"warnings": []}] * len(steps)}}
    return doc


def _popups(skill_id):
    steps = [_step("navigate", "open")] + [_step("click", n, url=SITE, optional_hint={"container_signal": "." + n}) for n in ("tour", "offer", "news")]
    return {"meta": {"id": skill_id, "title": "Popups", "version": 1}, "skills": [{"id": skill_id, "steps": steps}], "inputs": [],
            "compile_report": {"status": "ok", "steps": [{"warnings": []}] * 4}}


def _built(env, doc_fn):  # noqa: F811
    b, wf, _out = env
    _fake_compile(b, wf, doc_fn=doc_fn)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    (card,) = [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"]
    return b, wf, card


def _act(b, wf, card, action="choose", **payload):
    return b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": action, "payload": payload}, "r")


def _doc_of(wf):
    return read_skill(get_workflow(wf.id).skill_id)


def test_three_steps_are_one_card_with_a_ticked_row_each_naming_button_and_page(env):  # noqa: F811
    _b, _wf, card = _built(env, _presses("send", "pay", "remove"))
    assert card["title"] == "These steps can’t be undone. Which should ask permission before they happen?" and card["multi"] is True
    assert [c["selected"] for c in card["choices"]] == [True] * 3
    assert [c["detail"] for c in card["choices"]] == ["shop.example.test/send", "shop.example.test/pay", "shop.example.test/remove"]
    assert (card["index"], card["total"]) == (1, 1)


def test_ticked_steps_wait_for_a_yes_and_unticked_ones_do_not(env):  # noqa: F811
    b, wf, card = _built(env, _presses("send", "pay", "remove"))
    ids = [c["id"] for c in card["choices"]]
    assert _act(b, wf, card, selected=[ids[0], ids[2]])["ok"]
    assert _step_actions(_doc_of(wf)) == ["navigate", "agent_span", "click", "click", "agent_span", "click"]
    assert [q["answer"]["choice"] for q in clarify_store.load(wf.id)["questions"]] == ["yes", "no", "yes"]
    assert "test" in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]


def test_a_reply_without_its_rows_is_never_read_as_nothing_ticked(env):  # noqa: F811
    b, wf, card = _built(env, _presses("send", "pay"))
    assert _act(b, wf, card, choice="no")["ok"] is False
    assert {q["status"] for q in clarify_store.load(wf.id)["questions"]} == {"open"}


def test_one_step_is_never_asked_twice_and_a_single_question_keeps_its_own_card(env):  # noqa: F811
    b, wf, card = _built(env, _presses("send"))
    assert not card["multi"] and [c["id"] for c in card["choices"]] == ["yes", "no"]
    assert _act(b, wf, card, choice="yes")["ok"]
    b._flow_reevaluate(wf.id)
    assert len([q for q in clarify_store.load(wf.id)["questions"] if q["kind"] == "confirm"]) == 1


def test_popups_get_one_card_with_three_choices_each_and_every_row_needs_one(env):  # noqa: F811
    b, wf, card = _built(env, _popups)
    assert [c["label"] for c in card["choices"][:3]] == ["Just once", "Sometimes", "Every time"] and len(card["choices"]) == 9
    rows = list(dict.fromkeys(c["row"] for c in card["choices"]))
    assert _act(b, wf, card, selected=[f"{rows[0]}=drop", f"{rows[1]}=dismiss"])["ok"] is False
    assert _act(b, wf, card, selected=[f"{rows[0]}=drop", f"{rows[1]}=dismiss", f"{rows[2]}=every"])["ok"]
    steps = _doc_of(wf)["skills"][0]["steps"]
    assert _step_actions(_doc_of(wf)) == ["navigate", "try_dismiss", "click"]
    assert steps[2]["intent"] == "news" and steps[2]["may_be_missing"] is True


def test_reopening_the_card_brings_back_every_row_and_the_workflow_as_it_was(env):  # noqa: F811
    b, wf, card = _built(env, _popups)
    before = _step_actions(_doc_of(wf))
    rows = list(dict.fromkeys(c["row"] for c in card["choices"]))
    assert _act(b, wf, card, selected=[f"{r}=drop" for r in rows])["ok"]
    assert _step_actions(_doc_of(wf)) == ["navigate"]
    done = next(c for c in _cards(wf.id, "clarify_question") if c["card_id"] == card["card_id"])
    assert _act(b, wf, done, "reopen")["ok"]
    assert _step_actions(_doc_of(wf)) == before
    (again,) = [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"]
    assert len(again["choices"]) == 9


@pytest.mark.parametrize("text,ticked", [
    ("all of them", ["a", "b", "c"]), ("none", []), ("only Send", ["a"]), ("all except Pay", ["a", "c"]), ("only Send and Remove", ["a", "c"]), ("Send and Remove", None), ("Send", None), ("just Pay", ["b"]),
    ("no", None), ("not Send", None), ("the second one", None), ("Send the money to Ravi", None), ("everything but maybe Pay", None),
    ("don't ask for Send", None), ("", None),
])
def test_typed_answers_are_read_only_when_plain(text, ticked):
    members = [{"id": i, "kind": "confirm", "step_name": n, "title": n, "choices": []} for i, n in (("a", "Send"), ("b", "Pay"), ("c", "Remove"))]
    assert typed_answers.rows_from_words(members, text) == ticked


def test_typing_in_chat_reaches_the_same_result_as_the_card(env):  # noqa: F811
    b, wf, card = _built(env, _presses("send", "pay"))
    assert _act(b, wf, card, "own", custom_text="hmm maybe")["ok"] is False
    assert _act(b, wf, card, "own", custom_text="all of them")["ok"]
    assert _step_actions(_doc_of(wf)) == ["navigate", "agent_span", "click", "agent_span", "click"]


def test_questions_before_the_build_are_grouped_answered_and_reopened_together(flow, monkeypatch):  # noqa: F811
    from conxa_compile.conversation import decisions
    from conxa_compile.conversation import timeline_understanding as tu
    from conxa_compile.video import track_b
    from conxa_core.config import settings

    b, wf, compiled = flow
    rows = [{"ev": _event(n, "click", name), "tab": "tab_0", "wall": 100_000 + n * 1500} for n, name in ((1, "Send invoice"), (2, "Delete draft"))]
    monkeypatch.setattr(track_b, "run_track_b", lambda d: rows)
    ask = [{"kind": "confirm_before", "row": f"r{n}", "prompt": "Check first?", "best_guess": "confirm", "cost_rank": n} for n in (1, 2)]
    monkeypatch.setattr(tu, "_default_call", lambda task, payload, ms: {"goal": "g", "short_summary": "s", "values": [], "questions": ask})
    b._flow_understand(wf.id, "rid")
    (card,) = [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"]
    assert [c["label"] for c in card["choices"]] == ["“Send invoice”", "“Delete draft”"] and card["choices"][0]["detail"]
    ids = [c["id"] for c in card["choices"]]
    assert _act(b, wf, card, selected=ids[:1])["ok"]
    session = settings.data_dir / "sessions" / "sess1"
    assert [d["choice"] for d in decisions.load(session)] == ["confirm", "no_confirm"] and len(compiled) == 1


def test_the_model_may_only_doubt_a_click_and_the_person_decides():
    from conxa_compile.compiler.second_opinion import apply_second_opinion
    from conxa_compile.compiler.step_key import step_keys
    from conxa_core.models.skill_spec import SkillStep

    step = SkillStep(action={"action": "click"}, target={"primary_selector": "#offer"})
    assert apply_second_opinion([step], [{"step_key": step_keys([step])[0], "kind": "suggest_optional", "proposed": "true"}]) == []
    raw = {**step.model_dump(), "intent": "see_offer"}
    doc = {"skills": [{"id": "s", "steps": [raw]}]}
    (q,) = [q for q in clarify.generate_questions(doc) if q["kind"] == "popup"]
    assert answering.plan_answer(q, {"choice": "dismiss"}, doc)[0][0]["may_be_missing"] is True
    assert answering.plan_answer(q, {"choice": "every"}, doc)[0][0]["may_be_missing"] is False
    raw["consequence"] = "irreversible"      # never left out by itself, so never asked
    assert [q for q in clarify.generate_questions(doc) if q["kind"] == "popup"] == []


@pytest.mark.parametrize("every_id", ["every", "once"])   # "once": the id a card asked before today carries for "Every time"
def test_once_typed_in_any_way_means_just_once(every_id):
    from conxa_compile.conversation.harness import map_free_text_to_choice

    choices = [{"id": i, "label": n} for i, n in (("drop", "Just once"), ("dismiss", "Sometimes"), (every_id, "Every time"))]
    q = {"id": "p1", "kind": "popup", "title": "How often?", "choices": choices}
    for text, choice in (("once", "drop"), ("Just once.", "drop"), ("only once", "drop"), ("one time", "drop"), ("sometimes", "dismiss"), ("every time", every_id), ("always", every_id)):
        assert typed_answers.answer_from_words(q, text)[0] == {"choice": choice}, text
        assert map_free_text_to_choice(q, text) == choice
        assert typed_answers.rows_from_words([q, {**q, "id": "p2"}], f"all {text}") == [f"p1={choice}", f"p2={choice}"], text


def test_a_name_inside_another_name_ticks_only_its_own_row():
    members = [{"id": i, "kind": "confirm", "step_name": n, "title": n, "choices": []} for i, n in (("a", "Send"), ("b", "Send invoice"), ("c", "Pay"))]
    assert typed_answers.rows_from_words(members, "only Send invoice") == ["b"]
    assert typed_answers.rows_from_words(members, "all except Send invoice") == ["a", "c"]
    assert typed_answers.rows_from_words(members, "only Send") == ["a"]
