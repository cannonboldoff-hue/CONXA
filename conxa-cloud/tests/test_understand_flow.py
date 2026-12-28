"""Understanding-first flow: watch the recording, ask one round, store decisions, then compile."""

from __future__ import annotations

import json

import pytest

from conxa_compile.conversation import clarify_store, decisions, runtime_state
from conxa_compile.conversation import timeline_understanding as tu
from conxa_compile.conversation.lifecycle import lifecycle_for_workflow, not_watched
from conxa_compile.video import track_a, track_b
from conxa_core.config import settings
from conxa_core.storage.json_store import read_skill, write_skill
from conxa_core.storage.workflow_store import get_workflow, save_workflow
from services.video_analysis_client import VideoUnavailable
from tests.test_compile_flow import _cards, _texts, env  # noqa: F401 -- env is a fixture


def _event(n, action, target="", value=None, url="https://billing.example.test/new"):
    return {"action": {"action": action, "value": value}, "target": {"inner_text": target}, "semantic": {"role": "button"},
            "page": {"url": url}, "tab": {"id": "tab_0"}, "visual": {"timestamp_ms": n * 1000}, "extras": {"sequence": n}}


TIMED = [{"ev": _event(1, "manual_navigate", value=json.dumps({"to_url": "https://billing.example.test/acme/invoices"})),
          "tab": "tab_0", "wall": 100_500},
         {"ev": _event(2, "click", "Send invoice"), "tab": "tab_0", "wall": 102_000}]
RAW = {
    "goal": "Create and send an invoice", "short_summary": "Types the PO number and sends the invoice.",
    "values": [{"ref": "url:1", "verdict": "varies", "name": "customer", "literal": "acme"}],
    "questions": [{"kind": "confirm_before", "row": "r2", "prompt": "Check before sending?", "best_guess": "confirm", "cost_rank": 1}],
}


@pytest.fixture()
def flow(env, monkeypatch, tmp_path):  # noqa: F811
    b, wf, _out = env
    (settings.data_dir / "sessions" / "sess1").mkdir(parents=True, exist_ok=True)
    monkeypatch.setattr("conxa_compile.conversation.lifecycle.not_watched", not_watched)   # the real gate, not env's stub
    monkeypatch.setattr(b, "_blur_all_typed_values", lambda: False)
    monkeypatch.setattr(b, "_building_ai", lambda: None)   # Conxa's AI
    monkeypatch.setattr(b, "_install_proxy_router", lambda *a, **k: None)
    monkeypatch.setattr(track_a, "run_track_a", lambda d, c, blur_all=False, job=None, no_video=False: {"rows": [], "splice_map": []})
    monkeypatch.setattr("handlers.understand_flow._sleep", lambda s: None)       # the wait between video tries
    monkeypatch.setattr(track_b, "run_track_b", lambda d: TIMED)
    monkeypatch.setattr(tu, "_default_call", lambda task, payload, ms: RAW)
    compiled: list[str] = []
    monkeypatch.setattr(b, "_flow_start_compile", lambda wid: compiled.append(wid))
    return b, wf, compiled


def _answer(b, wf, card, action="choose", **payload):
    return b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": action, "payload": payload}, "r")


def _open_cards(wf):
    return [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"]


def test_watching_then_one_round_of_questions_and_no_compile_yet(flow):
    b, wf, compiled = flow
    b._flow_understand(wf.id, "rid")
    watching = _cards(wf.id, "watching_video")
    assert [c["state"] for c in watching] == ["done"]
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert (lc["stage"], lc["substate"]) == ("understand", "open")
    assert lc["allowed_actions"] == ["answer_clarify", "re_record"]
    data = clarify_store.load(wf.id)
    assert data["stage"] == "understand" and all(q["phase"] == "pre_compile" for q in data["questions"])
    assert [c["question_kind"] for c in _open_cards(wf)] == ["confirm_before"]        # one at a time, most costly first
    assert {q["kind"] for q in data["questions"]} == {"confirm_before", "value"}      # no fixed summary/coverage card
    said = _texts(wf.id, "assistant_message")[-1]
    assert said.startswith("I watched your recording. Types the PO number and sends the invoice.") and "A few things to check" in said
    assert runtime_state.get_flags(wf.id) == {} and compiled == []
    session = settings.data_dir / "sessions" / "sess1"
    assert (session / "understanding.json").is_file() and (session / "merged_timeline.json").is_file()


def test_answers_are_stored_as_decisions_and_the_last_one_starts_the_compile_once(flow):
    b, wf, compiled = flow
    b._flow_understand(wf.id, "rid")
    answers = {"value": {"choice": "varies"}, "confirm_before": {"choice": "confirm"}}
    for _ in range(10):
        pending = _open_cards(wf)
        if not pending:
            break
        _answer(b, wf, pending[0], **answers[pending[0]["question_kind"]])
    session = settings.data_dir / "sessions" / "sess1"
    stored = {d["qid"]: d for d in decisions.load(session)}
    assert [v["name"] for v in stored["value:url:1"]["values"]] == ["customer"]
    assert stored["value:url:1"]["values"][0]["event_ids"] == [1]
    assert stored["confirm_before:r2"]["choice"] == "confirm" and stored["confirm_before:r2"]["event_ids"] == [2]
    assert compiled == [wf.id]                                               # exactly once
    assert clarify_store.load(wf.id)["stage"] == "building"
    assert runtime_state.get_flags(wf.id).get("compiling") is True


def test_nothing_to_ask_builds_at_once_and_a_free_description_comes_from_the_summary(flow, monkeypatch):
    b, wf, compiled = flow
    monkeypatch.setattr(tu, "_default_call", lambda task, payload, ms: {**RAW, "values": [], "questions": []})
    b._flow_understand(wf.id, "rid")
    assert not _open_cards(wf) and compiled == [wf.id]
    assert "building it now" in " ".join(_texts(wf.id, "assistant_message"))


def test_video_service_down_is_waited_on_with_the_same_job_and_then_continues(flow, monkeypatch):
    from conxa_compile.video import job as video_job

    b, wf, compiled = flow
    session = settings.data_dir / "sessions" / "sess1"
    tries: list[str | None] = []
    waits: list[float] = []

    def flaky(d, c, blur_all=False, job=None, no_video=False):
        tries.append(job.resume_id("fp1"))
        if len(tries) == 1:
            job.submitted("fp1", "vj_1")                    # the upload happened and the job id was saved
        if len(tries) < 3:
            raise VideoUnavailable("cloud answered 503")
        job.done()
        return {"rows": [], "splice_map": []}

    monkeypatch.setattr(track_a, "run_track_a", flaky)
    monkeypatch.setattr("handlers.understand_flow._sleep", waits.append)
    b._flow_understand(wf.id, "rid")
    assert tries == [None, "vj_1", "vj_1"]                  # later tries poll the saved job, no new upload
    assert waits == [60.0, 120.0]                           # the schedule, not a dead end
    assert [c["state"] for c in _cards(wf.id, "watching_video")] == ["done"]
    assert video_job.load(session)["state"] == "done" and video_job.load(session)["attempts"] == 2
    assert lifecycle_for_workflow(get_workflow(wf.id))["substate"] == "open" and runtime_state.get_flags(wf.id) == {}


def test_video_wait_gives_up_after_the_deadline_with_a_retry_card(flow, monkeypatch):
    from conxa_compile.video import job as video_job

    b, wf, compiled = flow
    monkeypatch.setattr(video_job, "GIVE_UP_AFTER_S", 0)

    def down(d, c, blur_all=False, job=None, no_video=False):
        raise VideoUnavailable("cloud answered 503")

    monkeypatch.setattr(track_a, "run_track_a", down)
    b._flow_understand(wf.id, "rid")
    card = _cards(wf.id, "watching_video")[0]
    assert card["state"] == "failed" and "24 hours" in card["reason"] and card["actions"] == ["retry_video", "re_record"]
    assert video_job.load(settings.data_dir / "sessions" / "sess1")["state"] == "failed" and compiled == []


def test_a_restart_resumes_a_waiting_video_job_and_a_finished_one_is_left_alone(flow, monkeypatch):
    from conxa_compile.video import job as video_job

    b, wf, _ = flow
    session = settings.data_dir / "sessions" / "sess1"
    started: list[str] = []
    monkeypatch.setattr(b, "_flow_start_understand", lambda wid: started.append(wid))
    b._resume_video_jobs()
    assert started == []                                     # no record: nothing to resume
    j = video_job.VideoJob(session)
    j.submitted("fp1", "vj_1")
    j.waiting("cloud answered 503")
    b._resume_video_jobs()
    assert started == [wf.id]
    runtime_state.set_flags(wf.id, watching=True)
    b._resume_video_jobs()
    assert started == [wf.id]                                # already being watched in this process
    runtime_state.set_flags(wf.id, watching=False)
    (session / "understanding.json").write_text("{}")
    b._resume_video_jobs()
    assert started == [wf.id]                                # the understanding is already written
    (session / "understanding.json").unlink()
    j.done()
    b._resume_video_jobs()
    assert started == [wf.id]                                # a finished job is never restarted


def test_a_restarted_watch_with_a_live_job_record_is_not_marked_failed(flow, monkeypatch):
    import time

    from conxa_compile.conversation import harness
    from conxa_compile.video import job as video_job

    b, wf, _ = flow
    harness.post_card(f"wf:{wf.id}", "watching_video", "watching", elapsed_s=0, reason="", actions=[])
    j = video_job.VideoJob(settings.data_dir / "sessions" / "sess1")
    j.submitted("fp1", "vj_1")
    real = time.time
    monkeypatch.setattr(time, "time", lambda: real() + 120)
    b._reconcile_interrupted(wf.id)
    assert _cards(wf.id, "watching_video")[0]["state"] == "watching"


def test_video_blocked_stops_at_once_and_retry_resumes(flow, monkeypatch):
    from conxa_compile.video import job as video_job
    from services.video_analysis_client import VideoBlocked

    b, wf, compiled = flow

    def down(d, c, blur_all=False, job=None, no_video=False):
        raise VideoBlocked("trial_expired")

    monkeypatch.setattr(track_a, "run_track_a", down)
    b._flow_understand(wf.id, "rid")
    card = _cards(wf.id, "watching_video")[0]
    assert card["state"] == "failed" and card["actions"] == ["retry_video", "re_record"]
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert (lc["stage"], lc["substate"]) == ("understand", "video_failed")
    assert lc["allowed_actions"] == ["retry_video", "re_record"]       # no compile on offer
    assert clarify_store.load(wf.id) is None and compiled == []
    assert video_job.load(settings.data_dir / "sessions" / "sess1")["state"] == "blocked"   # only a person can fix it

    restarted: list[str] = []
    monkeypatch.setattr(b, "_flow_start_understand", lambda wid: restarted.append(wid))
    assert _answer(b, wf, card, action="retry_video")["ok"] and restarted == [wf.id]

    monkeypatch.setattr(track_a, "run_track_a", lambda d, c, blur_all=False, job=None, no_video=False: {"rows": [], "splice_map": []})
    b._flow_understand(wf.id, "rid2")                                     # what the retry thread runs
    assert lifecycle_for_workflow(get_workflow(wf.id))["substate"] == "open"
    assert runtime_state.get_flags(wf.id) == {}


def test_a_server_with_no_video_service_ends_in_a_card_with_buttons(flow, monkeypatch):
    from services.video_analysis_client import VideoBlocked

    b, wf, _ = flow

    def down(d, c, blur_all=False, job=None, no_video=False):
        raise VideoBlocked("video_unavailable")

    monkeypatch.setattr(track_a, "run_track_a", down)
    b._flow_understand(wf.id, "rid")
    card = _cards(wf.id, "watching_video")[0]
    assert (card["state"], card["actions"]) == ("failed", ["retry_video", "re_record"])
    assert "The video service isn’t set up on this server yet." in json.dumps(card, ensure_ascii=False)


def test_a_failed_watch_is_still_offered_again_after_a_restart_and_nothing_builds_unwatched(flow, monkeypatch):
    from handlers.protocol import _CommandError
    from services.video_analysis_client import VideoBlocked

    b, wf, compiled = flow
    working = track_a.run_track_a

    def down(d, c, blur_all=False, job=None, no_video=False):
        raise VideoBlocked("video_unavailable")

    monkeypatch.setattr(track_a, "run_track_a", down)
    b._flow_understand(wf.id, "rid")
    runtime_state.clear_all()                                             # the app restarted: memory is gone
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert (lc["stage"], lc["substate"]) == ("understand", "not_watched")
    assert lc["allowed_actions"] == ["retry_video", "re_record"]
    assert not any(r["note"] == "Ready to compile" for r in lc["rows"])
    with pytest.raises(_CommandError) as refused:                          # the Compile command cannot skip the video
        b.cmd_flow_compile({"workflow_id": wf.id}, "rid")
    assert refused.value.code == "not_watched"

    card = _cards(wf.id, "watching_video")[0]
    restarted: list[str] = []
    monkeypatch.setattr(b, "_flow_start_understand", lambda wid: restarted.append(wid))
    assert _answer(b, wf, card, action="retry_video")["ok"] and restarted == [wf.id]

    monkeypatch.setattr(track_a, "run_track_a", working)
    b._flow_understand(wf.id, "rid2")                                     # what the retry thread runs
    old, fresh = _cards(wf.id, "watching_video")
    assert old["actions"] == [] and fresh["state"] == "done"              # no dead button left on the old card
    assert lifecycle_for_workflow(get_workflow(wf.id))["substate"] == "open"


def test_a_failure_left_over_from_an_earlier_take_never_hides_try_again(flow, monkeypatch):
    from services.video_analysis_client import VideoBlocked

    b, wf, _ = flow
    runtime_state.set_flags(wf.id, compile_error="boom", out_of_credits=True)   # the last take's build failed
    lc = lifecycle_for_workflow(get_workflow(wf.id))                            # recorded again, watch not started yet
    assert lc["substate"] == "not_watched" and "retry_video" in lc["allowed_actions"]
    assert not any(r["note"] in ("Didn’t finish", "Waiting for credits") for r in lc["rows"])

    def down(d, c, blur_all=False, job=None, no_video=False):
        raise VideoBlocked("video_unavailable")

    monkeypatch.setattr(track_a, "run_track_a", down)
    b._flow_understand(wf.id, "rid")
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert lc["substate"] == "video_failed" and lc["allowed_actions"] == ["retry_video", "re_record"]


@pytest.mark.parametrize("action", ["compile", "rebuild"])
def test_a_build_asked_for_in_chat_waits_for_the_answers_too(flow, monkeypatch, action):
    b, wf, _ = flow
    b._flow_understand(wf.id, "rid")
    monkeypatch.delattr(b, "_flow_start_compile")                                # the real one, which holds the gate
    built: list[str] = []
    monkeypatch.setattr(b, "_flow_compile_safe", lambda wid, rid: built.append(wid))
    monkeypatch.setattr(b, "_require_allowed", lambda *a: None)                  # offered by a stale state or card
    result = b._run_flow_action(wf.id, action, {}, "r", None)
    assert not result["ok"] and "Answer the questions first" in result["message"] and built == []


def test_a_built_workflow_is_never_taken_back_to_the_watch(flow, monkeypatch):
    from conxa_compile.video import job as video_job
    from conxa_core.storage.workflow_store import set_recording

    b, wf, _ = flow
    stored = get_workflow(wf.id)
    stored.skill_id, stored.signed_off, stored.last_test_status = "skill_old", True, "passed"
    save_workflow(stored)
    session = settings.data_dir / "sessions" / "sess1"
    video_job.VideoJob(session).waiting("down")                                  # a watch that never finished
    runtime_state.set_flags(wf.id, video_error="The app closed while it was watching the recording.")
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert (lc["stage"], lc["substate"]) == ("approve", "approved")
    assert {"test", "edit", "rebuild"} <= set(lc["allowed_actions"]) and "retry_video" not in lc["allowed_actions"]
    started: list[str] = []
    monkeypatch.setattr(b, "_flow_start_understand", lambda wid: started.append(wid))
    b._resume_video_jobs()
    assert started == []                                                         # it would rebuild over the person's edits

    runtime_state.clear_all()
    set_recording(wf.id, "sess2")                                                # recorded again: a new, unwatched take
    assert lifecycle_for_workflow(get_workflow(wf.id))["substate"] == "not_watched"


def test_a_failed_model_call_still_asks_about_the_value_it_could_not_judge(flow, monkeypatch):
    b, wf, _ = flow

    def boom(task, payload, ms):
        raise RuntimeError("proxy down")

    monkeypatch.setattr(tu, "_default_call", boom)
    stored = get_workflow(wf.id)
    stored.task_description = "Create and send an invoice"
    save_workflow(stored)
    b._flow_understand(wf.id, "rid")
    assert [c["question_kind"] for c in _open_cards(wf)] == ["value"]
    assert _open_cards(wf)[0]["choices"] and not any(c.get("selected") for c in _open_cards(wf)[0]["choices"])
    assert clarify_store.load(wf.id)["understanding"]["source"] == "fallback"
    # plain questions after a failed read: "watch the video again" is on offer, and typing it works
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert lc["substate"] == "open" and "retry_video" in lc["allowed_actions"]
    from conxa_compile.conversation.actions import ACTIONS
    assert "watch the video again" in ACTIONS["retry_video"].phrases
    # a re-watch closes the old round of question cards
    old_ids = [c["card_id"] for c in _open_cards(wf)]
    monkeypatch.setattr(tu, "_default_call", lambda t, p, ms: None)
    b._flow_understand(wf.id, "rid2")
    assert not set(old_ids) & {c["card_id"] for c in _open_cards(wf)}


def test_a_watch_cut_short_by_a_restart_is_marked_failed_with_retry(flow, monkeypatch):
    import time

    from conxa_compile.conversation import harness

    b, wf, _ = flow
    harness.post_card(f"wf:{wf.id}", "watching_video", "watching", elapsed_s=0, reason="", actions=[])
    real = time.time
    monkeypatch.setattr(time, "time", lambda: real() + 120)      # long enough to be a dead attempt, not a new one
    b._reconcile_interrupted(wf.id)
    assert _cards(wf.id, "watching_video")[0]["state"] == "failed"
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert lc["substate"] == "video_failed" and lc["allowed_actions"] == ["retry_video", "re_record"]


# --- replay after the compile -------------------------------------------------------------

def _write_session(decs):
    session = settings.data_dir / "sessions" / "sess1"
    session.mkdir(parents=True, exist_ok=True)
    (session / "understanding.json").write_text(json.dumps({"goal": "Create invoice", "source": "model", "gaps": []}))
    (session / "decisions.json").write_text(json.dumps(decs))


def _compile(b, wf, monkeypatch):
    from tests.test_compile_flow import SOURCES, _fake_compile

    sources = {**SOURCES, "send_invoice": {"action": {"value": None}, "extras": {"sequence": 7}, "snapshot": {"dom_hash": "saved"}}}
    monkeypatch.setattr("conxa_compile.editor.source_event.find_source_event", lambda step, doc: sources.get(step.get("intent")))
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid")
    return clarify_store.load(wf.id)


def test_decisions_are_replayed_onto_the_compiled_steps_and_not_asked_again(env, monkeypatch):
    b, wf, _ = env
    _write_session([
        {"qid": "confirm_before:r7", "kind": "confirm_before", "event_ids": [7], "skipped": False, "choice": "confirm"},
        {"qid": "value:url:1", "kind": "value", "event_ids": [1], "skipped": False, "choice": "varies",
         "values": [{"ref": "url:1", "name": "customer", "literal": "no-such-text", "kind": "url", "event_ids": [1]}]},
    ])
    data = _compile(b, wf, monkeypatch)
    by_kind = {q["kind"]: q for q in data["questions"]}
    assert by_kind["confirm"]["status"] == "answered" and by_kind["confirm"]["receipt"] == "Someone approves it first"
    assert data["added_steps"] == 1                                               # the confirm step the answer inserted
    # a value that could not be made different each time is a question of its own (PG-17), never only a chat line
    assert "chosen_values" not in by_kind and "upload" not in by_kind and "coverage" not in by_kind
    assert by_kind["not_variable"]["status"] == "open" and "“no-such-text”" in by_kind["not_variable"]["body"]
    # what Q1 cannot ask (typed text, here) is asked after the build; the three kinds Q1 did ask are not repeated
    assert "values" in by_kind
    assert {q["kind"] for q in data["questions"]} <= {"fork", "fork_then", "known_popup", "popup", "confirm", "values", "relative_date",
                                                      "skip_when_empty", "missing_item", "output", "done_when", "dropped_value", "not_variable"}


def test_a_different_one_each_time_that_could_not_be_built_blocks_test_and_approve(env, monkeypatch):
    """PG-17: the workflow could be approved, and a later run saved the older mail's file as done."""
    from conxa_compile.conversation import answering, scoring, typed_answers, unknowns

    b, wf, _ = env
    mail = "Inbox QA A - a message. Attachment: QA-A.txt"
    _write_session([{"qid": "value:click:7", "kind": "value", "event_ids": [7], "skipped": False, "choice": "varies",
                     "values": [{"ref": "click:7", "name": "email", "literal": mail, "kind": "click", "event_ids": [7]}]}])
    data = _compile(b, wf, monkeypatch)
    q = next(q for q in data["questions"] if q["kind"] == "not_variable")
    assert q["status"] in ("open", "queued") and q["step_keys"] and mail in q["body"]
    # Never pre-answered, never kept from an earlier build, and typed words never land on its only option.
    assert "not_variable" in unknowns.SAFETY_KINDS and scoring.decide(q, {})["action"] == "ask"
    for words in ("different every time", "no", "the newest one", "yes, the newest"):
        assert typed_answers.answer_from_words(q, words)[0] is None
    clarify_store.mutate(wf.id, lambda d: d.update(questions=[{**q, "status": "open"}]))
    allowed = lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]
    assert "answer_clarify" in allowed and not {"test", "approve"} & set(allowed)
    clarify_store.answer_question(wf.id, q["id"], answer={"choice": "fixed"}, receipt="", added_steps=0)
    assert "test" in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]
    assert answering.plan_answer(q, {"choice": "fixed"}, {}) == ([], "Always the one you recorded")


def _blocked_question(b, wf, monkeypatch):
    """A built workflow whose third step could not change each time, its question on screen and nothing else open."""
    from conxa_compile.conversation import harness

    _write_session([{"qid": "value:click:7", "kind": "value", "event_ids": [7], "skipped": False, "choice": "varies",
                     "values": [{"ref": "click:7", "name": "email", "literal": "QA mail A", "kind": "click", "event_ids": [7]}]}])
    data = _compile(b, wf, monkeypatch)
    q = next(q for q in data["questions"] if q["kind"] == "not_variable")
    skill_id = get_workflow(wf.id).skill_id
    doc = read_skill(skill_id)
    steps = doc["skills"][0]["steps"]
    for i, s in enumerate(steps):
        s["step_id"] = f"rec{i}"
    target = next(i for i, s in enumerate(steps) if s.get("intent") == "send_invoice")
    write_skill(skill_id, doc)
    card = harness.post_card(f"wf:{wf.id}", "clarify_question", "open", question_id=q["id"], refs={"question_id": q["id"]}, actions=["choose"])
    card_id = card["card_id"]
    clarify_store.mutate(wf.id, lambda d: d.update(questions=[{**q, "status": "open", "card_id": card_id, "step_keys": [f"rec{target}"], "inputs_before": {}}]))
    return q["id"], card_id, skill_id, target


def _edit(skill_id, change):
    doc = read_skill(skill_id)
    change(doc["skills"][0]["steps"])
    write_skill(skill_id, doc)


def _blocked(wf):
    return not {"test", "approve"} & set(lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"])


def test_an_unrelated_wish_never_closes_the_question_about_the_recorded_item(env, monkeypatch):
    """PG-17 review: any applied wish, even a new description, closed it and unblocked test and approve."""
    from conxa_compile.conversation import thread_store as ts

    b, wf, _ = env
    qid, card_id, skill_id, at = _blocked_question(b, wf, monkeypatch)
    wish = {"refs": {"question_id": qid, "question_card_id": card_id}, "summaries": ["Reworded"], "own_text": "the newest"}
    _edit(skill_id, lambda steps: steps[at].update(semantic_description="Send {{po_number}}"))   # words about the step, not how it acts
    b._close_question_by_wish(wf.id, wish, "r", None)
    card = ts.get_card(f"wf:{wf.id}", card_id)
    assert clarify_store.get_question(wf.id, qid)["status"] == "open" and _blocked(wf)
    assert card["state"] == "open" and "still uses the one you recorded" in card["note"]
    # One of the step's values follows an input, but the recorded item is still in its address: not settled.
    _edit(skill_id, lambda steps: steps[at].update(url="https://x.test/QA%20mail%20A?d={{po_number}}"))
    b._close_question_by_wish(wf.id, wish, "r", None)
    assert _blocked(wf)
    # The change the person needed: the step acts by an input.
    _edit(skill_id, lambda steps: steps[at].update(url="https://x.test/{{email}}"))
    b._close_question_by_wish(wf.id, wish, "r", None)
    assert clarify_store.get_question(wf.id, qid)["status"] == "answered"
    assert ts.get_card(f"wf:{wf.id}", card_id)["state"] == "answered"


def test_the_question_follows_the_workflow_when_the_step_is_changed_elsewhere(env, monkeypatch):
    from conxa_compile.conversation import thread_store as ts

    b, wf, _ = env
    qid, card_id, skill_id, at = _blocked_question(b, wf, monkeypatch)
    before = read_skill(skill_id)
    inside = {"action": {"action": "for_each"}, "step_id": "loop", "for_each": {"steps": [before["skills"][0]["steps"][at]]}}
    _edit(skill_id, lambda steps: steps.__setitem__(at, inside))
    clarify_store.mark_stale(wf.id, {"loop"})
    b._close_superseded_cards(wf.id, None)
    assert ts.get_card(f"wf:{wf.id}", card_id)["state"] == "open"
    assert _blocked(wf)                                  # inside a repeated step it still uses the recorded item
    _edit(skill_id, lambda steps: steps.pop(at))
    assert not _blocked(wf)
    b._close_superseded_cards(wf.id, None)
    assert ts.get_card(f"wf:{wf.id}", card_id)["state"] == "answered"
    write_skill(skill_id, before)                        # Undo
    assert _blocked(wf)
    b._close_superseded_cards(wf.id, None)
    assert ts.get_card(f"wf:{wf.id}", card_id)["state"] == "open"
    # The person's own "always the recorded one" is never taken back by code.
    clarify_store.answer_question(wf.id, qid, answer={"choice": "fixed"}, receipt="", added_steps=0)
    assert not _blocked(wf)


def test_always_the_first_row_binds_the_step_and_opens_again_when_that_is_undone(env, monkeypatch):
    """PG-09 / PG-17 (owner, 2026-12-25)."""
    b, wf, _ = env
    qid, card_id, skill_id, at = _blocked_question(b, wf, monkeypatch)
    row = {"container_selector": "table > tbody > tr:visible", "target": ":scope > td:nth-of-type(2)",
           "like": {"tag": "td", "role": "", "controls": 0, "cells": 2}}
    clarify_store.mutate(wf.id, lambda d: d["questions"][0].update(first_row=row))
    press = {"thread_id": f"wf:{wf.id}", "card_id": card_id, "action": "choose", "payload": {"choice": "first_row"}}
    # "Send invoice" cannot be undone: refused, and the question stays.
    assert b.cmd_card_action(press, "r")["ok"] is False
    assert clarify_store.get_question(wf.id, qid)["status"] == "open" and _blocked(wf)
    _edit(skill_id, lambda steps: steps[at].update(intent="open_mail", semantic_description="Open the mail", consequence="reversible",
                                                   signals={"semantic": {"effect_judgement": {"reversible": True, "confidence": 0.95}}}))
    before = read_skill(skill_id)
    assert b.cmd_card_action(press, "r")["ok"] is True
    eb = read_skill(skill_id)["skills"][0]["steps"][at]["entity_binding"]
    assert (eb["position"], eb["spot"]) == (1, row["target"])
    assert clarify_store.get_question(wf.id, qid)["status"] == "answered"
    lifecycle_for_workflow(get_workflow(wf.id))          # every read looks at the workflow again
    assert clarify_store.get_question(wf.id, qid)["status"] == "answered"
    write_skill(skill_id, before)                        # Undo
    assert _blocked(wf) and clarify_store.get_question(wf.id, qid)["status"] == "open"


def test_the_first_row_answer_that_fits_no_step_is_asked_again(env, monkeypatch):
    b, wf, _ = env
    for event in (7, 99):       # "Send invoice" cannot be undone; nothing was built from event 99
        _write_session([{"qid": f"value:click:{event}", "kind": "value", "event_ids": [event], "skipped": False, "choice": "first_row",
                         "first_row": {"container_selector": "tr:visible", "target": ""}}])
        q = next(q for q in _compile(b, wf, monkeypatch)["questions"] if q["kind"] == "not_variable")
        assert q["status"] in ("open", "queued") and [c["id"] for c in q["choices"]] == ["fixed"]


def test_a_new_build_reads_the_first_row_again_and_keeps_the_answer(env, monkeypatch):
    """PG-39: "Build again" bound what an older version had read off the page, so its fix never reached the workflow."""
    from conxa_compile.compiler import first_row
    from conxa_compile.conversation import replay

    b, wf, _ = env
    old = {"container_selector": "tr:visible", "target": "", "like": {"tag": "a"}}
    seen = []
    plan = replay.plan
    monkeypatch.setattr(replay, "plan", lambda stored, *a, **k: seen.append(stored[0]["first_row"]) or plan(stored, *a, **k))
    new = {**old, "like": {"tag": "a", "lead": "Download PDF for"}}
    # The page is read again; a page that no longer proves a first row gives none (the person is asked again); only a page
    # that is not on this computer leaves what was stored.
    for page, fresh, want in (("<html>", new, new), ("<html>", None, None), (None, None, old)):
        monkeypatch.setattr("conxa_core.storage.snapshots.read_dom_snapshot", lambda sid, h, page=page: page)
        monkeypatch.setattr(first_row, "offered", lambda ev, sid, fresh=fresh: fresh)
        _write_session([{"qid": "value:click:7", "kind": "value", "event_ids": [7], "skipped": False, "choice": "first_row", "first_row": old}])
        _compile(b, wf, monkeypatch)
        assert seen.pop() == want


def test_always_the_same_file_that_was_never_learned_is_asked_again(env):
    """PG-20: the answer wrote the file's name and size into the step, and every run then missed its file."""
    _write_session([{"qid": "upload:r1", "kind": "upload", "event_ids": [6], "skipped": False, "choice": "fixed_path"}])
    from conxa_compile.conversation import replay, step_naming

    q = {**step_naming._question("upload", "upload:rec1", "t", "b", [{"id": "input", "label": "x"}], step_keys_=["rec1"]), "status": "queued"}
    doc = {"skills": [{"steps": [{"step_id": "rec1", "action": "upload", "value": "{{file_path}}"}]}]}
    out = replay.plan(decisions.load(settings.data_dir / "sessions" / "sess1"), doc, [q], lambda _k: 6)
    assert out["groups"] == [] and q["held"] is True and q["status"] == "queued"


def test_a_recording_without_decisions_compiles_as_before(env, monkeypatch):
    b, wf, _ = env
    data = _compile(b, wf, monkeypatch)
    assert data["added_steps"] == 0 and {q["kind"] for q in data["questions"]} >= {"confirm"}
    assert all(q["status"] != "answered" for q in data["questions"])


def test_a_skipped_or_unmatched_decision_changes_nothing(env, monkeypatch):
    b, wf, _ = env
    _write_session([
        {"qid": "confirm_before:r9", "kind": "confirm_before", "event_ids": [7], "skipped": True},
        {"qid": "upload:r1", "kind": "upload", "event_ids": [99], "skipped": False, "choice": "fixed_path"},
    ])
    data = _compile(b, wf, monkeypatch)
    assert data["added_steps"] == 0 and next(q for q in data["questions"] if q["kind"] == "confirm")["status"] == "open"


# --- replay.plan on its own --------------------------------------------------------------

def _doc_with_click():
    step = {"intent": "open_file", "action": {"action": "click"}, "identity_bundle": {
        "fingerprint": {"inner_text": "Report.gitignore", "aria_label": "Report.gitignore, (File)"},
        "signals": [{"engine": "role", "selector": "internal:role=link[name=\"Report.gitignore\"i]"}]}}
    return {"skills": [{"steps": [step]}], "inputs": []}


def test_a_clicked_value_replays_with_the_label_the_compiled_step_is_known_by():
    from conxa_compile.compiler.step_key import step_keys
    from conxa_compile.conversation import replay

    doc = _doc_with_click()
    key = step_keys(doc["skills"][0]["steps"])[0]
    stored = [{"qid": "value:click:1", "kind": "value", "event_ids": [1], "skipped": False, "choice": "varies",
               "values": [{"ref": "click:1", "name": "target_file", "kind": "click", "event_ids": [1],
                           "literal": "Report.gitignore, (File)"}]}]    # what the timeline called it
    groups = replay.plan(stored, doc, [], lambda k: 1 if k == key else None)["groups"]
    assert groups[0]["ops"][0]["literal"] == "Report.gitignore"


def test_the_same_text_chosen_as_a_click_and_in_an_address_becomes_one_input():
    from conxa_compile.compiler.step_key import step_keys
    from conxa_compile.conversation import replay

    doc = _doc_with_click()
    key = step_keys(doc["skills"][0]["steps"])[0]
    stored = [
        {"qid": "value:click:1", "kind": "value", "event_ids": [1], "skipped": False, "choice": "varies",
         "values": [{"ref": "click:1", "name": "target_file", "kind": "click", "event_ids": [1],
                     "literal": "Report.gitignore, (File)"}]},
        {"qid": "value:url:2", "kind": "value", "event_ids": [2], "skipped": False, "choice": "varies",
         "values": [{"ref": "url:2", "name": "target_file_url", "kind": "url", "event_ids": [2],
                     "literal": "Report.gitignore"}]},
    ]
    groups = replay.plan(stored, doc, [], lambda k: 1 if k == key else None)["groups"]
    assert [g["ops"][0]["name"] for g in groups] == ["target_file", "target_file"]


def _fork_question(event_step_key):
    return {"id": "fork:k:dialog_upload_options", "kind": "fork", "title": "A popup", "status": "open",
            "step_keys": [event_step_key], "fork_state_id": "dialog_upload_options",
            "choices": [{"id": "option:replace", "label": "Replace"}, {"id": "option:keep_both", "label": "Keep both"},
                        {"id": "by_input", "label": "Let whoever uses it decide each time"}]}


def test_always_click_a_button_becomes_that_option_as_an_approved_automatic_choice():
    from conxa_compile.conversation import replay

    q = _fork_question("k")
    stored = [{"qid": "fork:r7", "kind": "fork", "event_ids": [7], "skipped": False, "choice": "btn:Keep both"}]
    groups = replay.plan(stored, {"skills": [{"steps": []}]}, [q], lambda k: 7 if k == "k" else None)["groups"]
    assert [g["ops"] for g in groups] == [[{"op": "set_fork_policy", "step_key": "k", "state_id": "dialog_upload_options",
                                            "policy": {"mode": "auto", "option_id": "keep_both"}}]]


def test_a_button_the_compiled_popup_does_not_have_is_left_to_be_asked_after_the_compile():
    from conxa_compile.conversation import replay

    q = _fork_question("k")
    stored = [{"qid": "fork:r7", "kind": "fork", "event_ids": [7], "skipped": False, "choice": "btn:Cancel"}]
    out = replay.plan(stored, {"skills": [{"steps": []}]}, [q], lambda k: 7 if k == "k" else None)
    assert out["groups"] == [] and out["unapplied"] == []


def test_a_generic_popup_answer_still_replays_as_before():
    from conxa_compile.conversation import replay

    q = _fork_question("k")
    stored = [{"qid": "fork:r7", "kind": "fork", "event_ids": [7], "skipped": False, "choice": "by_input"}]
    groups = replay.plan(stored, {"skills": [{"steps": []}]}, [q], lambda k: 7 if k == "k" else None)["groups"]
    assert groups[0]["ops"][0]["policy"]["mode"] == "by_input"


def test_a_step_finds_its_own_event_when_a_snapshot_is_shared(monkeypatch):
    from conxa_compile.editor.source_event import find_source_event

    events = [{"extras": {"sequence": 1}, "action": {"action": "scroll"}, "snapshot": {"ref": "snap"}},
              {"extras": {"sequence": 2}, "action": {"action": "click"}, "snapshot": {"ref": "snap"}}]
    monkeypatch.setattr("conxa_core.storage.session_events.read_session_events", lambda _sid: events)
    doc = {"meta": {"source_session_id": "s"}}
    assert find_source_event({"snapshot_ref": "snap", "source_event": 2}, doc) is events[1]
    assert find_source_event({"source_event": 1}, doc) is events[0]       # no snapshot recorded
    assert find_source_event({"snapshot_ref": "snap"}, doc) is events[0]  # older steps: by ref


def test_a_fork_answer_is_never_applied_to_a_popup_it_does_not_trace_back_to():
    from conxa_compile.conversation import replay

    forks = [{"id": "fork:s1", "kind": "fork", "status": "open", "title": "Upload options", "step_keys": ["s1"], "choices": []}]
    stored = [{"qid": "fork:r2", "kind": "fork", "event_ids": [1], "skipped": False, "choice": "ask_human"}]
    assert replay.plan(stored, {"skills": [{"steps": []}]}, forks, lambda k: 10)["groups"] == []


# ── Phase 0: the model is told what the person typed in chat ────────────────────────────────


def test_the_chat_the_person_typed_reaches_the_understanding_call(flow, monkeypatch):
    from conxa_compile.conversation import thread_store as ts

    b, wf, _compiled = flow
    ts.append(f"wf:{wf.id}", "user_message", text="the invoice number changes every month")
    ts.append(f"wf:{wf.id}", "assistant_message", text="Got it.")
    seen: list[dict] = []
    monkeypatch.setattr(tu, "_default_call", lambda task, payload, ms: seen.append(payload) or RAW)
    b._flow_understand(wf.id, "rid")
    assert seen and seen[0]["chat"] == "the invoice number changes every month"      # the assistant's own words are not "chat"


# ── Phase 0: the pencil (nothing guarded it before) ─────────────────────────────────────────


def test_the_pencil_before_the_build_reopens_a_question_and_forgets_its_answer(flow):
    b, wf, compiled = flow
    b._flow_understand(wf.id, "rid")
    first = _open_cards(wf)[0]                                  # confirm_before: the most costly, asked first
    _answer(b, wf, first, choice="confirm")
    session = settings.data_dir / "sessions" / "sess1"
    assert any(d["qid"] == "confirm_before:r2" for d in decisions.load(session))
    assert _answer(b, wf, first, action="reopen")["ok"]
    assert not any(d["qid"] == "confirm_before:r2" for d in decisions.load(session))
    again = next(c for c in _cards(wf.id, "clarify_question") if c["card_id"] == first["card_id"])
    assert again["state"] == "open" and compiled == []          # asked again; nothing was built meanwhile


# ── Phase 1: the slot ledger ────────────────────────────────────────────────────────────────


def test_each_answer_is_remembered_by_slot_and_the_pencil_forgets_it(flow):
    b, wf, _compiled = flow
    b._flow_understand(wf.id, "rid")
    assert clarify_store.load(wf.id)["questions"][0]["unknown"]["facet"] == "consequence"
    first = _open_cards(wf)[0]
    _answer(b, wf, first, choice="confirm")
    ledger = clarify_store.load(wf.id)["ledger"]
    assert ledger["consequence/confirm:2"] == {"qid": "confirm_before:r2", "kind": "confirm_before", "facet": "consequence",
                                               "phase": "pre_compile", "status": "answered", "choice": "confirm"}
    assert _answer(b, wf, first, action="reopen")["ok"]
    assert "consequence/confirm:2" not in (clarify_store.load(wf.id).get("ledger") or {})


def test_what_the_questions_before_the_build_settled_is_still_known_after_it(env, monkeypatch):
    b, wf, _ = env
    _write_session([])
    clarify_store.save(wf.id, {"stage": "building", "questions": [], "ledger": {"consequence/confirm:7": {"qid": "q", "status": "answered"}}})
    data = _compile(b, wf, monkeypatch)
    assert data["ledger"] == {"consequence/confirm:7": {"qid": "q", "status": "answered"}}
    assert all(q["unknown"]["slot"] for q in data["questions"])             # every compiled question names its slot


# ── Phase 3: words typed to a question reach the chat once the build is done ────────────────


def test_a_note_typed_before_the_build_is_handed_to_the_chat_once_nothing_is_left_to_answer(env, monkeypatch):
    import threading

    b, wf, _ = env
    _write_session([{"qid": "note:r1", "kind": "note", "event_ids": [1], "skipped": True, "note": "If nothing matches, stop"}])
    sent: list[dict] = []
    done = threading.Event()
    monkeypatch.setattr(b, "cmd_thread_turn", lambda payload, rid: (sent.append(payload), done.set()))
    _compile(b, wf, monkeypatch)
    for _ in range(10):                                                                  # answer what the build asked, one at a time
        pending = [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"]
        if not pending:
            break
        q = clarify_store.get_question(wf.id, pending[0]["question_id"])
        pick = {"selected": []} if q.get("multi") else {"choice": q["choices"][0]["id"]}
        b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": pending[0]["card_id"], "action": "choose",
                           "payload": pick}, "r")
    assert done.wait(5) and len(sent) == 1
    assert sent[0]["thread_id"] == f"wf:{wf.id}" and "If nothing matches, stop" in sent[0]["message"]
    b._flow_route_notes(wf.id)                                                           # said once, never repeated
    assert len(sent) == 1


# ── Phase 3: "does this cover what you said?" is asked again ────────────────────────────────


def test_the_coverage_question_comes_back_when_the_compiles_own_review_says_a_part_is_missing(env, monkeypatch):
    from conxa_core.config import settings as cfg

    b, wf, _ = env
    _write_session([])
    (cfg.data_dir / "sessions" / "sess1" / "understanding.json").write_text(json.dumps({"goal": "g", "short_summary": "s", "source": "model"}), encoding="utf-8")
    fresh = get_workflow(wf.id)
    fresh.task_description = "create the invoice and send it"
    save_workflow(fresh)
    monkeypatch.setattr("conxa_compile.conversation.understanding.understand",
                        lambda doc, task, **kw: {"candidates": [], "goal_summary": "", "source": "model",
                                                 "coverage": {"ok": False, "note": "You said send it, but the recording stops at Save."}})
    data = _compile(b, wf, monkeypatch)
    cov = next(q for q in data["questions"] if q["kind"] == "coverage")
    assert "stops at Save" in cov["body"] and data["questions"][0]["kind"] == "coverage"        # asked first, before the rest


# ── Phase 4: what happened to each question is logged, value-free ───────────────────────────


def test_each_question_leaves_a_value_free_trail_of_shown_answered_and_reopened(flow):
    from conxa_compile.conversation import clarify_events

    b, wf, _compiled = flow
    b._flow_understand(wf.id, "rid")
    first = _open_cards(wf)[0]
    _answer(b, wf, first, choice="confirm")
    _answer(b, wf, first, action="reopen")
    events = clarify_events.read(wf.id)
    assert [e["event"] for e in events][:4] == ["shown", "answered", "shown", "reopened"]
    answered = events[1]
    assert answered["qid"] == "confirm_before:r2" and answered["facet"] == "consequence" and answered["choice"] == "confirm"
    assert answered["guess"] == "confirm" and answered["kept_guess"] is True          # the pre-selected guess was the answer kept
    assert not any("text" in e or "value" in e or "literal" in e for e in events)


def test_questions_past_the_cap_are_all_asked_before_the_build_starts(flow, monkeypatch):
    b, wf, compiled = flow
    monkeypatch.setattr(tu, "MAX_QUESTIONS", 1)          # RAW holds two questions: one is shown, one is held back
    b._flow_understand(wf.id, "rid")
    data = clarify_store.load(wf.id)
    assert sorted(q["status"] for q in data["questions"]) == ["open", "queued"]
    answers = {"value": {"choice": "varies"}, "confirm_before": {"choice": "confirm"}}
    asked = 0
    for _ in range(10):
        pending = _open_cards(wf)
        if not pending:
            break
        assert compiled == []                           # the held-back one still blocks the build
        _answer(b, wf, pending[0], **answers[pending[0]["question_kind"]])
        asked += 1
    assert asked == 2                                   # it came forward on its own: none was left unasked
    assert compiled == [wf.id]                          # and only then did the build start, once


def test_a_wish_before_the_build_stays_open_and_says_what_to_do(flow, monkeypatch):
    """Nothing is built yet, so there is no change to apply: the question stays open, the model never decides it."""
    from conxa_compile.conversation import harness

    b, wf, _compiled = flow
    b._flow_understand(wf.id, "rid")
    monkeypatch.setattr(harness, "map_free_text_to_choice", lambda q, t: pytest.fail("never on a step that can't be undone"))
    card = _open_cards(wf)[0]
    assert card["question_kind"] == "confirm_before"
    r = _answer(b, wf, card, action="own", custom_text="only ask on the first run")
    assert r["ok"] is False and "chat" in r["message"]
    assert clarify_store.get_question(wf.id, card["question_id"])["status"] == "open"


@pytest.mark.parametrize("own,sent_nowhere", [({"source": "company", "video": "skip"}, True),
                                              ({"source": "company", "video": "conxa"}, False), (None, False)])
def test_a_company_on_its_own_ai_decides_whether_the_video_is_watched(flow, monkeypatch, own, sent_nowhere):
    b, wf = flow[0], flow[1]
    seen: list[bool] = []
    monkeypatch.setattr(b, "_building_ai", lambda: own)
    monkeypatch.setattr(track_a, "run_track_a", lambda d, c, blur_all=False, job=None, no_video=False:
                        seen.append(no_video) or {"rows": [], "splice_map": []})
    b._flow_understand(wf.id, "r1")
    assert seen == [sent_nowhere]



def test_what_came_before_signing_in_ended_is_left_out_without_asking(flow, monkeypatch):
    """HubSpot "new contact", 2026-12-19: the sign-up was kept as steps, then the person was asked how it signs in."""
    b, wf, _compiled = flow
    start = _event(3, "click", "Contacts", url="https://app.crm.example/home")
    timed = [{"ev": _event(1, "click", "Log in", url="https://crm.example/"), "tab": "tab_0", "wall": 100_500},
             {"ev": _event(2, "click", "Continue", url="https://app.crm.example/signup?step=1"), "tab": "tab_0", "wall": 101_000},
             {"ev": start, "tab": "tab_0", "wall": 102_000}]
    monkeypatch.setattr(track_b, "run_track_b", lambda d: timed)
    monkeypatch.setattr("conxa_core.storage.session_events.read_session_events", lambda s: [t["ev"] for t in timed])
    monkeypatch.setattr(tu, "_default_call", lambda task, payload, ms: {
        "goal": "Add a contact", "short_summary": "You added a contact.", "values": [], "task_starts_at": "r3",
        "decided": [{"row": "r2", "text": "You sign in with your work account", "reason": "x"}],
        "questions": [{"kind": "note", "row": "r2", "prompt": "Will you already be signed in each time?",
                       "choices": [{"label": "Yes"}, {"label": "No"}], "cost_rank": 1}]})
    b._flow_understand(wf.id, "rid")
    assert clarify_store.load(wf.id)["questions"] == [] and not _open_cards(wf)
    assert "start on the page you reached after signing in, so the 2 clicks" in " ".join(_texts(wf.id, "assistant_message"))
    from conxa_compile import before_task
    assert before_task.chosen_start(settings.data_dir / "sessions" / "sess1") == 3
    saved = json.loads((settings.data_dir / "sessions" / "sess1" / "understanding.json").read_text(encoding="utf-8"))
    assert saved["questions"] == [] and not any(d.get("row") == "r2" for d in saved["decided"])


def test_a_refused_cut_is_told_not_hidden(flow, monkeypatch):
    """Salesforce, 2026-12-28: the chat said "you skip signing in" and then every sign-in step was kept."""
    b, wf, _compiled = flow
    timed = [{"ev": _event(1, "type", "Company", "Acme", url="https://app.crm.example/leads"), "tab": "tab_0", "wall": 100_500},
             {"ev": _event(2, "click", "Continue", url="https://app.crm.example/signup"), "tab": "tab_0", "wall": 101_000},
             {"ev": _event(3, "click", "Contacts", url="https://app.crm.example/home"), "tab": "tab_0", "wall": 102_000}]
    monkeypatch.setattr(track_b, "run_track_b", lambda d: timed)
    monkeypatch.setattr("conxa_core.storage.session_events.read_session_events", lambda s: [t["ev"] for t in timed])
    monkeypatch.setattr(tu, "_default_call", lambda task, payload, ms: {
        "goal": "Add a contact", "short_summary": "You added a contact.", "values": [], "questions": [],
        "task_starts_at": payload["rows"][-1]["ref"] if "ref" in payload["rows"][-1] else payload["rows"][-1]["row_ref"],
        "decided": [{"row": "r2", "text": "You skip signing in", "reason": "x"}]})
    b._flow_understand(wf.id, "rid")
    said = " ".join(_texts(wf.id, "assistant_message"))
    assert "couldn’t safely leave out" in said and "You skip signing in" not in said


def test_the_pencil_before_the_build_forgets_every_answer_given_after_it(flow):
    b, wf, _compiled = flow
    b._flow_understand(wf.id, "rid")
    first = _open_cards(wf)[0]
    _answer(b, wf, first, choice="confirm")
    later = {"done_when": {"qid": "done_when", "kind": "done_when", "phase": "post_compile", "status": "answered"},
             "values": {"qid": "values", "kind": "values", "phase": "post_compile", "status": "answered"},
             "approve": {"qid": "confirm:rec9", "kind": "confirm", "phase": "post_compile", "status": "answered",
                         "answer": {"choice": "yes"}}}
    clarify_store.mutate(wf.id, lambda data: data.setdefault("ledger", {}).update(later))
    assert _answer(b, wf, first, action="reopen")["ok"]
    assert set(clarify_store.load(wf.id).get("ledger") or {}) == {"approve"}   # "ask me first" is never forgotten
