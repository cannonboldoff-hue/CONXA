"""MD-36 / EZ-99: a "can this be undone?" answer counts only for the step it describes. Steps and keys below are the
flight search recording's own; the reply is the one the model really gave (it wrote `rec` + the step's place)."""

from __future__ import annotations

import json

import pytest

from conxa_compile.compiler import second_opinion
from conxa_compile.llm import step_codes, workflow_review
from conxa_compile.llm.workflow_semantics import _validate_effects
from conxa_core import llm
from conxa_core.models.skill_spec import SkillStep
from services.llm_proxy_client import EntitlementBlocked, LLMProxyClient, QuotaExceeded

STEPS = [{"index": i, "key": k, "action": a, "target_text": t} for i, (k, a, t) in enumerate([
    ("rec11", "select_option", "New Delhi"), ("rec13", "date_pick", "Departure"), ("rec15", "click", "Done"),
    ("rec17", "click", "Search"), ("rec19", "extract", "price")])]


def _yes(key, **extra):
    return {"step_key": key, "reversible": True, "kind": "opens", "confidence": 0.9, "reason": f"about {key}", **extra}


def _no(key, **extra):
    return {**_yes(key, **extra), "reversible": False, "kind": "sends"}


def _reply(effects):
    return {"goal": "g", "steps": [], "suggestions": [], "effects": effects}


@pytest.fixture
def model(monkeypatch):
    """The real client with a stand-in model behind it: `model.answer(steps, nth call)` gives the effects."""
    class Model:
        calls: list = []
        pinned: list = []

    m = Model()
    m.calls, m.pinned = [], []

    def post(self, kind, task, payload, timeout_ms, **k):
        m.calls.append(payload)
        return _reply(m.answer(payload["input"]["steps"], len(m.calls)))

    monkeypatch.setattr(LLMProxyClient, "_post", post)
    monkeypatch.setattr(llm, "get_router", lambda: LLMProxyClient("http://cloud.local", token_provider=lambda: "t"))
    monkeypatch.setattr(workflow_review, "read_cached", lambda *a, **k: None)
    monkeypatch.setattr(workflow_review, "write_cached", lambda *a, **k: m.pinned.append(1))
    return m


def _judged(steps=STEPS):
    out: dict = {}
    workflow_review.build_workflow_review([dict(s) for s in steps], page_urls=[], extras_out=out)
    return {e["step_key"]: e for e in out["effects"]}


def test_a_key_the_model_counted_never_lands_on_another_step(model):
    # steps 1, 2, 3 answered as rec1x: "rec11" and "rec13" exist, on other steps
    model.answer = lambda steps, n: [_yes("rec10"), _yes("rec11"), _yes("rec13"), _yes("rec15")]
    got = _judged()
    assert not any(e["reversible"] for e in got.values())
    assert got["rec15"]["reversible"] is None and got["rec17"]["reversible"] is None
    assert model.pinned == [], "a build with missing answers is not remembered: Build again asks again"


def test_copied_codes_reach_their_own_steps_and_the_model_never_sees_a_countable_key(model):
    model.answer = lambda steps, n: [_yes(s["key"], index=s["index"], reason=s["target_text"]) for s in steps[:4]]
    got = _judged()
    assert {k: e["reason"] for k, e in got.items()} == {"rec11": "New Delhi", "rec13": "Departure", "rec15": "Done", "rec17": "Search"}
    assert "rec1" not in json.dumps(model.calls) and len(model.calls) == 1 and model.pinned == [1]


def test_a_missing_answer_is_asked_for_once_more_and_only_that_one_is_taken(model):
    def answer(steps, n):
        return [_yes(s["key"]) for s in steps[:3]] if n == 1 else [_no(steps[2]["key"]), _yes(steps[3]["key"])]
    model.answer = answer
    got = _judged()
    assert len(model.calls) == 2 and "effects" in model.calls[1]["input"]["retry"]
    assert got["rec15"]["reversible"] is True and got["rec17"]["reversible"] is True and model.pinned == [1]


def test_a_second_reply_cannot_clear_a_cannot_be_undone_that_named_no_step(model):
    model.answer = lambda steps, n: [_no("rec17")] if n == 1 else [_yes(s["key"]) for s in steps[:4]]
    assert not any(e["reversible"] for e in _judged().values()) and model.pinned == []
    model.answer = lambda steps, n: [_no("rec17")] if n == 3 else [*(_yes(s["key"]) for s in steps[:3]), _no(steps[3]["key"])]
    assert {k: e["reversible"] for k, e in _judged().items()} == {"rec11": True, "rec13": True, "rec15": True, "rec17": False}


def test_a_can_be_undone_needs_a_clean_tie_and_a_cannot_never_does():
    def judge(*effects):
        return {e["step_key"]: e["reversible"] for e in _validate_effects(list(effects), steps_context=STEPS)}
    assert judge(_yes("rec15", index=2))["rec15"] is True
    assert judge(_yes("rec15", index=3))["rec15"] is None      # place and key name different steps
    assert judge(_yes("rec15", index=-3))["rec15"] is None
    assert judge(_no("rec15", index=3))["rec15"] is False
    assert judge(_yes("rec15"), _yes("rec15"))["rec15"] is None  # one of the two describes another step
    assert judge(_yes("rec15"), _no("rec15"))["rec15"] is False
    assert judge(_no("rec15"), _yes("rec15"))["rec15"] is False
    assert "rec11" not in judge(_yes("?x"))                      # a field nobody answered for stays a field
    assert judge(_no("?x"))["rec11"] is None                     # unless a "cannot be undone" belongs to someone
    assert judge(_no("rec15", index=0)) == {"rec15": False, "rec11": None, "rec13": None, "rec17": None}
    assert judge(_no("rec19", index=0))["rec11"] is None         # put on a step that is never judged


def test_the_steps_place_is_checked_across_windows(model):
    model.answer = lambda steps, n: [_yes(s["key"], index=s["index"]) for s in steps]   # the step's own place, as sent
    workflow_review.WINDOW_STEPS, before = 2, workflow_review.WINDOW_STEPS
    try:
        merged, _ = workflow_review._review_in_windows([dict(s) for s in STEPS], {"page_urls": [], "sibling_bindings": {}}, None)
    finally:
        workflow_review.WINDOW_STEPS = before
    assert [(e["index"], e["step_key"]) for e in merged["effects"]] == [(i, s["key"]) for i, s in enumerate(STEPS)]


def _in_windows(monkeypatch, effects):
    """The whole review with its first reply cut off, so it is done in windows of two steps."""
    pins = []

    def infer(steps, error_detail, window=None, **k):
        if window is None:
            error_detail.append(workflow_review.TRUNCATED_MARKER)
            return None
        return _reply(effects(steps))

    monkeypatch.setattr(workflow_review, "infer_workflow_review", infer)
    monkeypatch.setattr(workflow_review, "read_cached", lambda *a, **k: None)
    monkeypatch.setattr(workflow_review, "write_cached", lambda *a, **k: pins.append(1))
    monkeypatch.setattr(workflow_review, "WINDOW_STEPS", 2)
    return _judged(), pins


def test_answers_after_the_first_window_count_and_a_windowed_gap_is_not_remembered(monkeypatch):
    got, pins = _in_windows(monkeypatch, lambda steps: [_yes(s["key"], index=s["index"]) for s in steps])
    assert [got[k]["reversible"] for k in ("rec11", "rec13", "rec15", "rec17")] == [True] * 4 and pins == [1]
    got, pins = _in_windows(monkeypatch, lambda steps: [_yes(s["key"], index=s["index"]) for s in steps if s["key"] != "rec17"])
    assert got["rec17"]["reversible"] is None and pins == []


@pytest.mark.parametrize("error", [QuotaExceeded, EntitlementBlocked, RuntimeError])
def test_a_second_ask_that_fails_keeps_the_first_reply(monkeypatch, model, error):
    def answer(steps, n):
        if n == 2:
            raise error.__new__(error)
        return [_no(steps[2]["key"])]
    model.answer = answer
    got = _judged()
    assert len(model.calls) == 2 and model.pinned == []
    assert got["rec15"]["reversible"] is False and got["rec17"]["reversible"] is None


def _counted_from_one(monkeypatch, effects, first_step=1):
    monkeypatch.setattr(workflow_review, "read_cached", lambda *a, **k: None)
    monkeypatch.setattr(workflow_review, "write_cached", lambda *a, **k: None)
    reply = {**_reply(effects), "steps": [{"index": i + first_step, "intent": "x"} for i in range(len(STEPS))]}
    monkeypatch.setattr(workflow_review, "infer_workflow_review", lambda **k: reply)
    return {k: e["reversible"] for k, e in _judged().items()}


def test_a_reply_that_counts_from_one_is_moved_back_before_the_tie_check(monkeypatch):
    ones = [_yes(s["key"], index=s["index"] + 1) for s in STEPS[:4]]
    assert _counted_from_one(monkeypatch, ones) == dict.fromkeys(("rec11", "rec13", "rec15", "rec17"), True)
    # only its steps counted from 1: the effects were copied right and stay as they are
    assert _counted_from_one(monkeypatch, [_yes(s["key"], index=s["index"]) for s in STEPS[:4]])["rec17"] is True
    # the steps say it counted from 0, so every key here is the step before the one described
    assert not any(_counted_from_one(monkeypatch, ones, first_step=0).values())


def test_the_last_step_of_a_date_group_is_swapped_back_too():
    coded, names = step_codes.encode("workflow_review", {"input": {"steps": STEPS}})
    first, last = coded["input"]["steps"][0]["key"], coded["input"]["steps"][2]["key"]
    group = lambda end: {"suggestions": [{"kind": "group_steps", "step_key": first, "proposed": json.dumps({"group": "date_pick", "last_step_key": end})}]}  # noqa: E731
    back = step_codes.decode("workflow_review", group(last), names)["suggestions"][0]
    assert back["step_key"] == "rec11" and json.loads(back["proposed"])["last_step_key"] == "rec15"
    guessed = step_codes.decode("workflow_review", group("rec15"), names)["suggestions"][0]
    assert json.loads(guessed["proposed"])["last_step_key"] == "?rec15"


# ── the second question ─────────────────────────────────────────────────────────────────────


def _press(text):
    return SkillStep(action={"action": "click"}, intent=text, signals={
        "semantic": {"effect_judgement": {"reversible": True, "confidence": 0.9}}, "click_facts": {"form_method": "post"}})


@pytest.mark.parametrize("answers", [
    lambda refs: [{"ref": "1", "changes": "no"}, {"ref": "2", "changes": "yes"}],            # counted from 1
    lambda refs: [{"ref": refs[1], "changes": "yes"}, {"ref": refs[1], "changes": "no"}],     # two for one press
])
def test_a_counted_or_doubled_second_answer_never_clears_a_create_press(monkeypatch, answers):
    def post(self, kind, task, payload, timeout_ms, **k):
        return {"answers": answers([p["ref"] for p in payload["input"]["presses"]])}
    monkeypatch.setattr(LLMProxyClient, "_post", post)
    monkeypatch.setattr(llm, "get_router", lambda: LLMProxyClient("http://cloud.local", token_provider=lambda: "t"))
    steps = [_press("Open"), _press("Create")]
    second_opinion.check_effects(steps)
    assert steps[1].signals["semantic"]["effect_judgement"]["reversible"] is False


def test_a_popup_press_whose_answer_cannot_be_placed_is_unsure_not_left_to_the_words(monkeypatch):
    from conxa_compile.llm import openapi_client

    monkeypatch.setattr(openapi_client, "call_llm", lambda *a, **k: {"answers": [{"ref": "?0", "changes": "yes"}]})
    assert openapi_client.check_step_effects([{"ref": "0"}])["0"]["changes"] == "unsure"
    monkeypatch.setattr(openapi_client, "call_llm", lambda *a, **k: {"answers": []})
    assert openapi_client.check_step_effects([{"ref": "0"}]) == {}   # nothing came back: as before
