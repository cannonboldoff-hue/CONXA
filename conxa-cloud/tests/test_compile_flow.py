"""BUILD-39 / BUILD-32: compile and Clarify driven from a workflow's conversation, end to end through
the real editor commands (no model, no network)."""

from __future__ import annotations

import importlib.util
import json
import os
import sys
import threading
import time

import pytest

_PY_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python"))
sys.path.insert(0, _PY_DIR)

from conxa_core.config import settings  # noqa: E402
from conxa_compile.conversation import clarify_store, compile_queue, runtime_state, thread_store as ts  # noqa: E402
from conxa_compile.conversation.lifecycle import lifecycle_for_workflow  # noqa: E402
from handlers.protocol import _CommandError, _event_sink  # noqa: E402

SOURCES = {
    "enter_po_number": {"action": {"value": "PO-44821"}, "extras": {"sequence": 4}},
    "enter_description": {"action": {"value": "Annual license"}, "extras": {"sequence": 5}},
}


def _step(action, intent, **kw):
    s = {
        "action": {"action": action}, "intent": intent, "semantic_description": "", "value": None, "input_binding": None,
        "target": {"primary_selector": f"#{intent}", "fallback_selectors": []}, "signals": {},
        "validation": {"wait_for": {"type": "none"}, "assertions": []},
    }
    s.update(kw)
    return s


def _doc(skill_id):
    steps = [
        _step("navigate", "open_new_invoice"),
        _step("type", "enter_po_number", value="{{po_number}}", input_binding="po_number"),
        _step("type", "enter_description", value="{{description}}", input_binding="description"),
        _step("click", "send_invoice", consequence="irreversible"),
    ]
    return {
        "meta": {"id": skill_id, "title": "Create invoice", "version": 1},
        "skills": [{"id": skill_id, "steps": steps}],
        "inputs": [{"id": "po_number", "type": "text"}, {"id": "description", "type": "text"}],
        "compile_report": {"status": "ok", "steps": [{"warnings": []}, {"warnings": []}, {"warnings": []}, {"warnings": ["low confidence"]}]},
    }


@pytest.fixture()
def env(monkeypatch, tmp_path):
    # compile_recap binds `call_llm` when first imported; a test that patches `llm.client.call_llm` first would make it
    # bind the patch, so these tests passed or failed by import order (and failed when run alone).
    import conxa_compile.llm.compile_recap  # noqa: F401

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    runtime_state.clear_all()
    compile_queue.reset()
    spec = importlib.util.spec_from_file_location("cbackend_cflow", os.path.join(_PY_DIR, "backend.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    from handlers import protocol

    out: list[dict] = []
    mod._write = out.append
    protocol._write = out.append
    b = mod.Backend()
    monkeypatch.setattr("conxa_compile.editor.source_event.find_source_event", lambda step, doc: SOURCES.get(step.get("intent")))
    from conxa_core.storage.group_store import create_group
    from conxa_core.storage.workflow_store import create_workflow, get_workflow, save_workflow

    g = create_group("Finance Ops")
    wf = create_workflow("Create invoice", "https://billing.example.test/new", group_id=g.id)
    w = get_workflow(wf.id)
    w.session_id, w.recording_status = "sess1", "recorded"
    save_workflow(w)
    # These tests are about the build, so every recording counts as watched (the gate: test_understand_flow.py).
    monkeypatch.setattr("conxa_compile.conversation.lifecycle.not_watched", lambda _workflow: False)
    return b, wf, out


def _fake_compile(b, wf, *, doc_fn=_doc, hold=None, fail=None):
    from conxa_core.storage.json_store import write_skill
    from conxa_core.storage.workflow_store import get_workflow, save_workflow

    def cmd_compile(payload, rid):
        sink = _event_sink(rid)
        sink({"phase": "pipeline_start"})
        if hold is not None:
            hold.wait(5)
        if fail is not None:
            raise fail
        sink({"phase": "quota", "status": "committed", "remaining": 37})
        sink({"phase": "pipeline_done", "event_count": 14})
        sink({"phase": "compiler_start"})
        for n in range(1, 5):
            sink({"phase": "compile_log", "message": f"Compiled step {n}.", "step_index": n - 1})
        sink({"phase": "compile_log", "message": "Asking for a second opinion on the whole workflow."})
        sink({"phase": "compile_log", "message": "Second opinion finished."})
        skill_id = f"skill_{payload['session_id']}_{payload['workflow_id'][:4]}"
        write_skill(skill_id, doc_fn(skill_id))
        w = get_workflow(payload["workflow_id"])
        w.skill_id, w.recording_status, w.compile_steps_with_warnings = skill_id, "compiled", 1
        save_workflow(w)
        sink({"phase": "compiler_done", "step_count": 4})
        sink({"phase": "compile_done", "skill_id": skill_id, "version": 1, "step_count": 4})
        return {"skill_id": skill_id, "version": 1, "step_count": 4, "compile_status": "ok", "compile_steps_with_warnings": 1}

    b.cmd_compile = cmd_compile


def _cards(wf_id, card_type):
    return [i for i in ts.load(f"wf:{wf_id}", limit=200)["items"] if i["kind"] == "card" and i["card_type"] == card_type]


def _texts(wf_id, kind):
    return [i["text"] for i in ts.load(f"wf:{wf_id}", limit=200)["items"] if i["kind"] == kind]


def test_the_compile_card_mirrors_the_compilers_own_events_then_questions_begin(env, monkeypatch):
    b, wf, _out = env
    monkeypatch.setattr("conxa_compile.llm.compile_recap.call_llm", lambda t, p, ms, **k: {
        "message": "Your workflow has 4 steps. I'm not sure about " + " and ".join(json.loads(p["user_text"])["unsure_steps"]) + ". I have a few quick questions."})
    _fake_compile(b, wf)
    res = b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    assert res["ok"] and res["step_count"] == 4
    card = _cards(wf.id, "compile")[0]
    assert card["state"] == "done" and card["credits_left"] == 37 and card["step_count"] == 4
    assert [(r["key"], r["status"]) for r in card["rows"]] == [("clean", "done"), ("find", "done"), ("meaning", "done"), ("save", "done")]
    assert card["rows"][0]["detail"] == "14 recorded actions" and card["rows"][1]["detail"] == "4 of 4"
    assert "Compiled" not in _texts(wf.id, "event")  # the card carries it
    assert "Your workflow has 4 steps." in _texts(wf.id, "assistant_message")[0]
    assert "send invoice" in _texts(wf.id, "assistant_message")[0].lower()  # the uncertain step is named, not numbered
    # lifecycle follows: clarify questions are open
    from conxa_core.storage.workflow_store import get_workflow

    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert (lc["stage"], lc["substate"]) == ("clarify", "open")
    assert runtime_state.get_flags(wf.id) == {}  # nothing left "compiling"


def test_questions_are_asked_one_at_a_time_and_never_blocking(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    qs = _cards(wf.id, "clarify_question")
    assert len(qs) == 1 and qs[0]["state"] == "open" and qs[0]["index"] == 1
    assert qs[0]["question_kind"] == "confirm"  # the irreversible step outranks everything but uploads
    data = clarify_store.load(wf.id)
    assert [q["kind"] for q in data["questions"]] == ["confirm", "values"]
    assert qs[0]["total"] == 2


def test_no_test_is_offered_between_the_compile_ending_and_the_questions_existing(env, monkeypatch):
    b, wf, _out = env
    _fake_compile(b, wf)
    seen: list[list[str]] = []
    from conxa_compile.conversation import understanding as understanding_mod

    real = understanding_mod.understand

    def spy(doc, task, **kw):  # the check after the compile: the compile card already says "done" by now
        from conxa_core.storage.workflow_store import get_workflow

        seen.append(lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"])
        return real(doc, task, **kw)

    monkeypatch.setattr(understanding_mod, "understand", spy)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    assert seen and "test" not in seen[0]
    assert runtime_state.get_flags(wf.id) == {}


def test_a_failing_question_generator_ends_checking_and_tells_the_thread(env, monkeypatch):
    b, wf, out = env
    _fake_compile(b, wf)
    from conxa_compile.conversation import clarify

    def boom(*a, **k):
        raise RuntimeError("model down")

    monkeypatch.setattr(clarify, "generate_questions", boom)
    res = b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    assert res["ok"]
    assert runtime_state.get_flags(wf.id) == {}
    assert "Couldn’t prepare the questions" in _texts(wf.id, "event")
    # the event is the last thing posted, so the renderer's refetch sees the settled lifecycle
    from conxa_core.storage.workflow_store import get_workflow

    assert "test" in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]


def test_a_test_cannot_be_started_while_questions_are_open_whatever_the_entry_point(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    assert clarify_store.summary(wf.id)["open"] > 0
    with pytest.raises(_CommandError) as exc:
        b.cmd_flow_test_prepare({"workflow_id": wf.id}, "r")
    assert exc.value.code == "not_allowed_now"
    res = b._run_flow_action(wf.id, "test", {}, "r", lambda e: None)
    assert res["ok"] is False and res["message"].startswith("Not yet")


def test_answering_applies_existing_mutations_and_the_counts_add_up(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    q1 = _cards(wf.id, "clarify_question")[0]
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")
    assert r["ok"] and r["receipt"] == "Someone approves it first"
    steps = read_skill(skill_id)["skills"][0]["steps"]
    assert [s["action"] if isinstance(s["action"], str) else s["action"]["action"] for s in steps][-2:] == ["agent_span", "click"]
    review = steps[-2]
    assert review["agent_span_answer_schema"]["required"] == ["confirmed"] and review["agent_span_on_failure"] == "abort"
    assert review["agent_span_allowed"] == []
    assert "send invoice" in review["value"].lower()
    assert _cards(wf.id, "clarify_question")[0]["state"] == "answered"

    # the next question appears only now
    qs = _cards(wf.id, "clarify_question")
    assert len(qs) == 2 and qs[1]["question_kind"] == "values" and qs[1]["index"] == 2 and qs[1]["state"] == "open"
    r2 = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": qs[1]["card_id"], "action": "choose", "payload": {"selected": ["po_number"]}}, "r")
    assert r2["ok"]
    after = read_skill(skill_id)
    desc = next(s for s in after["skills"][0]["steps"] if s["intent"] == "enter_description")
    assert desc["value"] == "Annual license" and not desc.get("input_binding")  # restored to the recorded literal through the gated patch
    assert [i["id"] for i in after["inputs"]] == ["po_number"]  # the orphaned input is gone
    # the destructive step still carries its flag (nothing the answers did touched it)
    assert after["skills"][0]["steps"][-1]["consequence"] == "irreversible"

    # the summary card: counts add up (4 steps compiled → 1 added by answers → 5 now)
    summary = _cards(wf.id, "workflow_summary")[0]["summary"]
    assert (summary["recorded_actions"], summary["steps"], summary["added_steps"], summary["inputs"]) == (0, 5, 1, 1) or summary["steps"] == 5
    assert summary["added_steps"] == 1 and summary["name"] == "Create invoice"
    assert "That’s everything. Your answers added 1 step." in _texts(wf.id, "assistant_message")[-1]
    # every answer was edit-logged with its own source
    from conxa_compile.editor.edit_log import edits_path

    log = edits_path(skill_id).read_text(encoding="utf-8")
    assert '"source": "clarify"' in log
    # a skill write revoked any approval and reset tests: still not approved
    assert get_workflow(wf.id).signed_off is False


def test_a_question_cannot_be_skipped_and_typing_your_own_words_answers_it(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    before = read_skill(skill_id)
    q = [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"][0]
    with pytest.raises(_CommandError) as exc:
        b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "skip"}, "r")
    assert exc.value.code == "card_action_unsupported"
    assert clarify_store.get_question(wf.id, q["question_id"])["status"] == "open"   # nothing ended it
    assert read_skill(skill_id) == before
    # Words that name no single choice leave it open, and the card says why (WF-5 5.2: 5,000 "a"s answered it).
    for text in ("a" * 5000, "   ", "😀😀🎉", "yes, don't"):
        r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",
                               "payload": {"custom_text": text}}, "r")
        assert r["ok"] is False and r["code"] == "answer_unclear"
        assert clarify_store.get_question(wf.id, q["question_id"])["status"] == "open"
        card = next(c for c in _cards(wf.id, "clarify_question") if c["card_id"] == q["card_id"])
        assert card["state"] == "failed" and card["error"]
    assert read_skill(skill_id) == before
    # Words code can read as one choice answer it, and code applies that choice like a picked one.
    yes = next(c for c in clarify_store.get_question(wf.id, q["question_id"])["choices"] if c["label"].startswith("Yes"))
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",
                           "payload": {"custom_text": "हाँ"}}, "r")
    assert r["ok"] and clarify_store.get_question(wf.id, q["question_id"])["answer"]["choice"] == yes["id"]
    assert clarify_store.get_question(wf.id, q["question_id"])["status"] == "answered"


def _wish_env(b, wf, monkeypatch, proposals, mapped=None):
    from conxa_compile.conversation import harness
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    monkeypatch.setattr(b, "_install_proxy_router", lambda **kw: None)
    monkeypatch.setattr(harness, "map_free_text_to_choice", lambda q, t: mapped)      # what the model maps it to
    monkeypatch.setattr(harness, "_propose", lambda **kw: proposals)
    monkeypatch.setattr(b, "_thread_context", lambda kind, ident, sink: {
        "skill_id": skill_id, "load_digest": lambda: None, "gate_proposals": lambda raw: raw})

    def apply(sid, props, rid):                                                        # stands in for the gated edit path
        doc = read_skill(sid)
        doc["skills"][0]["steps"][1]["semantic_description"] = "changed by the wish"
        write_skill(sid, doc)
    monkeypatch.setattr(b, "_apply_change_set", apply)
    q = next(c for c in _cards(wf.id, "clarify_question") if c["state"] == "open")
    assert clarify_store.get_question(wf.id, q["question_id"])["kind"] == "confirm"
    return skill_id, q


def test_a_typed_wish_becomes_a_change_and_the_question_closes_only_once_it_is_applied(env, monkeypatch):
    from conxa_core.storage.json_store import read_skill

    b, wf, _out = env
    skill_id, q = _wish_env(b, wf, monkeypatch, [{"id": "p1", "command": "patch_step", "step_key": "k", "field": "note",
                                                   "patch": {"semantic_description": "x"}}])
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",
                           "payload": {"custom_text": "ask my manager by email first"}}, "r")
    assert r["ok"] and r["pending_change"]
    assert clarify_store.get_question(wf.id, q["question_id"])["status"] == "open"     # nothing applied yet
    change = _cards(wf.id, "pending_change")[-1]
    assert change["refs"]["question_id"] == q["question_id"]
    assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": change["card_id"], "action": "apply"}, "r")["ok"]
    got = clarify_store.get_question(wf.id, q["question_id"])
    assert got["status"] == "answered" and got["receipt"].startswith("Changed:")
    steps = read_skill(skill_id)["skills"][0]["steps"]
    assert steps[1]["semantic_description"] == "changed by the wish"
    # A typed wish on a step that can't be undone never drops the approval before it.
    assert "still approves" in got["receipt"]
    assert any((s.get("action") or {}).get("action") == "agent_span" for s in steps)


def test_a_wish_no_safe_change_can_carry_leaves_the_question_open(env, monkeypatch):
    b, wf, _out = env
    _skill_id, q = _wish_env(b, wf, monkeypatch, [])                                   # the gate refused every change
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",
                           "payload": {"custom_text": "do it the other way"}}, "r")
    assert r["ok"] is False and r["code"] == "wish_not_applied"
    assert clarify_store.get_question(wf.id, q["question_id"])["status"] == "open"
    card = next(c for c in _cards(wf.id, "clarify_question") if c["card_id"] == q["card_id"])
    assert card["state"] == "failed" and "still open" in card["error"]


def test_a_dismissed_wish_change_leaves_the_question_open(env, monkeypatch):
    b, wf, _out = env
    _skill_id, q = _wish_env(b, wf, monkeypatch, [{"id": "p1", "command": "patch_step", "step_key": "k", "field": "note",
                                                    "patch": {"semantic_description": "x"}}])
    b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",
                       "payload": {"custom_text": "ask my manager by email first"}}, "r")
    change = _cards(wf.id, "pending_change")[-1]
    b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": change["card_id"], "action": "dismiss"}, "r")
    assert clarify_store.get_question(wf.id, q["question_id"])["status"] == "open"
    card = next(c for c in _cards(wf.id, "clarify_question") if c["card_id"] == q["card_id"])
    assert card["state"] == "failed" and "dismissed" in card["error"]


def test_a_workflow_edited_in_human_edit_meanwhile_fails_the_answer_cleanly(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    doc = read_skill(skill_id)
    doc["skills"][0]["steps"] = [s for s in doc["skills"][0]["steps"] if s["intent"] != "send_invoice"]
    write_skill(skill_id, doc)
    q1 = _cards(wf.id, "clarify_question")[0]
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")
    assert r["ok"] is False and r["code"] == "proposal_stale"
    card = _cards(wf.id, "clarify_question")[0]
    assert card["state"] == "failed" and "changed in Human Edit" in card["error"] and card["actions"] == ["choose"]


def test_out_of_credits_and_failures_are_their_own_states(env):
    b, wf, _out = env
    _fake_compile(b, wf, fail=_CommandError("compile_credit_limit_exceeded", "Monthly compile credits are exhausted for this workspace."))
    res = b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    assert res["ok"] is False
    card = _cards(wf.id, "compile")[0]
    assert card["state"] == "out_of_credits" and card["actions"] == ["add_credits", "compile_later"]
    from conxa_core.storage.workflow_store import get_workflow

    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert (lc["stage"], lc["substate"]) == ("compile", "out_of_credits")

    _fake_compile(b, wf, fail=_CommandError("cloud_unreachable", "Conxa Cloud is unreachable."))
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid2")
    failed = _cards(wf.id, "compile")[1]
    assert failed["state"] == "failed" and failed["refunded"] is True and failed["actions"] == ["retry", "details"]
    assert lifecycle_for_workflow(get_workflow(wf.id))["substate"] == "failed"

    # a failure that is not infrastructure must not claim the credit came back
    _fake_compile(b, wf, fail=_CommandError("vision_anchors_failed", "Couldn't read the page."))
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid3")
    assert _cards(wf.id, "compile")[2]["refunded"] is False


def test_a_second_compile_waits_its_turn_with_a_real_position(env):
    b, wf, _out = env
    from conxa_core.storage.group_store import list_groups
    from conxa_core.storage.workflow_store import create_workflow, get_workflow, save_workflow

    other = create_workflow("Assign training", "https://hr.example.test/x", group_id=list_groups()[0].id)
    w = get_workflow(other.id)
    w.session_id, w.recording_status = "sess2", "recorded"
    save_workflow(w)

    hold = threading.Event()
    _fake_compile(b, wf, hold=hold)
    first = threading.Thread(target=lambda: b.cmd_flow_compile({"workflow_id": wf.id}, "ridA")); first.start()
    deadline = time.time() + 3
    while time.time() < deadline and compile_queue.running() != wf.id:
        time.sleep(0.02)
    second = threading.Thread(target=lambda: b.cmd_flow_compile({"workflow_id": other.id}, "ridB")); second.start()
    deadline = time.time() + 3
    while time.time() < deadline and not (_cards(other.id, "compile") and _cards(other.id, "compile")[0].get("position")):
        time.sleep(0.02)
    queued = _cards(other.id, "compile")[0]
    assert queued["state"] == "queued" and queued["position"] == 1 and queued["ahead_name"] == "Create invoice"
    assert lifecycle_for_workflow(get_workflow(other.id))["substate"] == "queued"
    hold.set(); first.join(10); second.join(10)
    assert _cards(other.id, "compile")[0]["state"] == "done"  # it started on its own once the first finished


def test_finishing_a_recording_starts_watching_it_and_says_so(env, monkeypatch):
    b, wf, _out = env
    started: list[str] = []
    monkeypatch.setattr(b, "_flow_start_compile", lambda wid: (_ for _ in ()).throw(AssertionError("compile waits for the questions")))
    monkeypatch.setattr(b, "_flow_start_understand", lambda wid: started.append(wid))
    from handlers import workflow_flow

    class Sess:
        browser_open = True
        def snapshot_events(self): return []

    class Reg:
        def get(self, sid): return Sess()

    monkeypatch.setattr(workflow_flow, "_recorder_registry", Reg())
    monkeypatch.setattr(b, "cmd_stop_recording", lambda p, r: {"event_count": 14})
    card = ts.append_card(f"wf:{wf.id}", "recording", "recording", refs={"session_id": "s"})
    b.cmd_flow_finish_recording({"workflow_id": wf.id, "card_id": card["card_id"]}, "r")
    assert started == [wf.id]
    assert "Got it — 14 actions." in _texts(wf.id, "assistant_message")[-1]
    # opting out (used when the caller wants to compile later) starts nothing
    started.clear()
    card2 = ts.append_card(f"wf:{wf.id}", "recording", "recording", refs={"session_id": "s"})
    b.cmd_flow_finish_recording({"workflow_id": wf.id, "card_id": card2["card_id"], "auto_compile": False}, "r")
    assert started == []


# ── understanding: a recording with nothing typed (GitHub file → Drive) ─────────────────────


def _github_doc(skill_id):
    steps = [
        _step("navigate", "open_repo", url="https://github.com/github/gitignore"),
        _step("click", "open_file", identity_bundle={"stable_hash": "open_file", "fingerprint": {"inner_text": "Android.gitignore"}}),
        _step("click", "download_file", identity_bundle={"stable_hash": "download_file", "fingerprint": {"inner_text": "Download raw file"}}),
        _step("navigate", "open_drive", url="https://drive.google.com/"),
    ]
    return {
        "meta": {"id": skill_id, "title": "Github to Drive Handoff", "version": 1},
        "skills": [{"id": skill_id, "steps": steps}], "inputs": [],
        "compile_report": {"status": "ok", "steps": [{"warnings": []}] * 4},
    }


def test_a_recording_with_nothing_typed_still_asks_what_changes_and_blocks_the_test_until_answered(env, monkeypatch):
    b, wf, _out = env
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow, save_workflow
    from conxa_compile.conversation import understanding

    task = "Download a gitignore file from GitHub and upload it to Google Drive"
    w = get_workflow(wf.id)
    w.task_description = task
    save_workflow(w)

    # The compile's own review call judged the candidates (BUILD-55): the repository changes, the download button doesn't.
    # No separate model call is made after the compile.
    def doc_with_review(skill_id):
        doc = _github_doc(skill_id)
        cands = understanding.extract_candidates(doc)
        doc["compile_report"]["understanding"] = {
            "goal_summary": "Copy a file from a GitHub repository to Google Drive.", "coverage": {"ok": True}, "for_task": task,
            "values": [{"ref": c["ref"], "verdict": "varies" if c["kind"] == "url" else "fixed", "name": "repository"} for c in cands]}
        return doc

    monkeypatch.setattr("conxa_compile.llm.client.call_llm",
                        lambda *a, **k: pytest.fail("the question flow must not make a model call to check the description"))
    _fake_compile(b, wf, doc_fn=doc_with_review)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")

    data = clarify_store.load(wf.id)
    assert [q["kind"] for q in data["questions"]] == ["chosen_values"]          # not "nothing to ask"
    assert data["understanding"]["goal_summary"].startswith("Copy a file")
    assert "nothing needs deciding" not in " ".join(_texts(wf.id, "assistant_message"))
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert lc["stage"] == "clarify" and "test" not in lc["allowed_actions"]     # understood first, tested after

    q = _cards(wf.id, "clarify_question")[0]
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "choose",
                           "payload": {"selected": [data["questions"][0]["choices"][0]["id"]]}}, "r")
    assert r["ok"] and r["receipt"] == "Repository"
    doc = read_skill(get_workflow(wf.id).skill_id)
    assert doc["skills"][0]["steps"][0]["url"] == "https://github.com/{{repository}}"
    assert [(i["id"], i["default"]) for i in doc["inputs"]] == [("repository", "github/gitignore")]
    assert "test" in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]
    summary = _cards(wf.id, "workflow_summary")[0]["summary"]
    assert summary["goal"].startswith("Copy a file") and summary["input_names"] == ["repository"]

    # the test card offers the input, pre-filled with what was recorded
    prep = b.cmd_flow_test_prepare({"workflow_id": wf.id}, "r")
    card = next(c for c in _cards(wf.id, "test_inputs") if c["card_id"] == prep["card_id"])
    assert [(i["id"], i["value"]) for i in card["inputs"]] == [("repository", "github/gitignore")]


def test_a_compile_with_no_review_answer_still_asks_the_likely_values_unticked(env, monkeypatch):
    b, wf, _out = env
    from conxa_core.storage.workflow_store import get_workflow, save_workflow

    w = get_workflow(wf.id)
    w.task_description = "Copy a file"
    save_workflow(w)

    # The review call failed or was disabled: the compile carries no understanding, and none is invented.
    monkeypatch.setattr("conxa_compile.llm.client.call_llm",
                        lambda *a, **k: pytest.fail("the question flow must not make a model call to check the description"))
    _fake_compile(b, wf, doc_fn=_github_doc)
    assert b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")["ok"]
    q = clarify_store.load(wf.id)["questions"][0]
    assert q["kind"] == "chosen_values" and [c["selected"] for c in q["choices"]] == [False]  # asked, but nothing pre-ticked


# ── driving the flow from conversation (gap analysis G2 / G9) ───────────────────────────────


def test_a_confirmed_action_runs_the_same_command_the_button_runs(env, monkeypatch):
    b, wf, _out = env
    from conxa_compile.conversation import harness

    started: list[str] = []
    monkeypatch.setattr(b, "_flow_start_compile", lambda workflow_id: started.append(workflow_id))
    card = harness.post_card(f"wf:{wf.id}", "confirm_action", "open", action="compile", label="Compile", slots={}, actions=["confirm", "cancel"])
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "confirm"}, "r")
    assert r["ok"] and started == [wf.id]
    done = next(c for c in _cards(wf.id, "confirm_action") if c["card_id"] == card["card_id"])
    assert done["state"] == "done" and done["receipt"] == "Compiling the recording."
    # a second press does nothing
    again = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "confirm"}, "r")
    assert again["ok"] is False and started == [wf.id]


def test_cancelling_a_confirmation_runs_nothing(env, monkeypatch):
    b, wf, _out = env
    from conxa_compile.conversation import harness

    monkeypatch.setattr(b, "_flow_start_compile", lambda workflow_id: (_ for _ in ()).throw(AssertionError("must not run")))
    card = harness.post_card(f"wf:{wf.id}", "confirm_action", "open", action="compile", label="Compile", slots={}, actions=["confirm", "cancel"])
    assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "cancel"}, "r")["ok"]
    assert _cards(wf.id, "confirm_action")[0]["state"] == "dismissed"


def test_an_action_that_cannot_run_becomes_a_sentence_not_an_exception(env):
    b, wf, _out = env
    res = b._run_flow_action(wf.id, "approve", {}, "r", lambda e: None)
    # not offered by the lifecycle right now, so refused with the lifecycle's own reason
    assert res["ok"] is False and res["message"].startswith("Not yet")
    assert b._run_flow_action(wf.id, "teleport", {}, "r", lambda e: None)["ok"] is False


def test_test_inputs_stated_in_chat_prefill_the_card_but_never_start_a_run(env, monkeypatch):
    b, wf, _out = env
    from conxa_core.storage.workflow_store import get_workflow, save_workflow

    w = get_workflow(wf.id)
    task = "Copy a file from a repository"
    w.task_description = task
    save_workflow(w)

    def doc_with_review(skill_id):  # the compile's review call said the repository changes each run
        from conxa_compile.conversation import understanding

        doc = _github_doc(skill_id)
        doc["compile_report"]["understanding"] = {"goal_summary": "g", "for_task": task, "values": [
            {"ref": c["ref"], "verdict": "varies", "name": "repository"} for c in understanding.extract_candidates(doc) if c["kind"] == "url"]}
        return doc

    _fake_compile(b, wf, doc_fn=doc_with_review)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    q = clarify_store.load(wf.id)["questions"][0]
    b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": _cards(wf.id, "clarify_question")[0]["card_id"], "action": "choose",
                       "payload": {"selected": [q["choices"][0]["id"]]}}, "r")
    ran: list = []
    monkeypatch.setattr(b, "cmd_flow_test_run", lambda *a, **k: ran.append(1))
    res = b._run_flow_action(wf.id, "test", {"inputs": {"repository": "templates"}}, "r", lambda e: None)
    assert res["ok"] and "nothing has run yet" in res["message"] and ran == []
    card = _cards(wf.id, "test_inputs")[0]
    assert [(i["id"], i["value"]) for i in card["inputs"]] == [("repository", "templates")]


def test_general_chat_can_see_the_persons_workflows_and_groups_read_only(env):
    b, wf, _out = env
    ctx = b._chat_context()
    assert ctx["group_names"] == ["Finance Ops"]
    assert [(w["id"], w["name"], w["group"]) for w in ctx["workflows"]] == [(wf.id, "Create invoice", "Finance Ops")]
    titles = [t for t, _ in ctx["context_sections"]]
    assert "The person's workflows (read-only)" in titles


def test_questions_past_the_cap_are_queued_then_asked_without_being_requested(env):
    b, wf, _out = env

    def many(skill_id):
        steps = [_step("navigate", "open")] + [_step("click", f"send_{i}", consequence="irreversible") for i in range(1, 9)]
        return {"meta": {"id": skill_id, "title": "Many", "version": 1}, "skills": [{"id": skill_id, "steps": steps}], "inputs": [],
                "compile_report": {"status": "ok", "steps": [{"warnings": []}] * 9}}

    _fake_compile(b, wf, doc_fn=many)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    data = clarify_store.load(wf.id)
    assert [q["status"] for q in data["questions"]] == ["open"] * 5 + ["queued"] * 3
    assert clarify_store.summary(wf.id)["unanswered"] == 8        # held back is not answered
    first = _cards(wf.id, "clarify_question")[0]
    assert first["total"] == 8  # every question still to answer, held-back ones too: the header counts the same
    from conxa_core.storage.workflow_store import get_workflow

    for _ in range(5):
        assert "test" not in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]
        card = [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"][0]
        b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose", "payload": {"choice": "no"}}, "r")
    # nothing was asked for: the held-back three come forward on their own, and still block the test
    assert [q["status"] for q in clarify_store.load(wf.id)["questions"]][5:] == ["open"] * 3
    assert "test" not in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]
    for _ in range(3):
        card = [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"][0]
        b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose", "payload": {"choice": "no"}}, "r")
    assert clarify_store.summary(wf.id)["unanswered"] == 0
    assert "test" in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]


# ── BUILD-55 B2: an answer is all-or-nothing and never applied twice ───────────────────────


def _step_actions(doc):
    return [s["action"] if isinstance(s["action"], str) else s["action"]["action"] for s in doc["skills"][0]["steps"]]


def test_an_answer_whose_second_edit_fails_restores_the_workflow_and_a_retry_applies_it_once(env, monkeypatch):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    before = read_skill(skill_id)
    q1 = _cards(wf.id, "clarify_question")[0]
    real_patch = b.cmd_patch_step

    def boom(payload, rid):
        raise _CommandError("patch_failed", "The second edit failed.")

    monkeypatch.setattr(b, "cmd_patch_step", boom)   # the review step is inserted, then its fill-in fails
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")
    assert r["ok"] is False and r["code"] == "patch_failed"
    assert read_skill(skill_id) == before                       # the half-applied insert was rolled back
    card = _cards(wf.id, "clarify_question")[0]
    assert card["state"] == "failed" and card["actions"] == ["choose"]
    assert clarify_store.get_question(wf.id, q1["question_id"])["status"] == "open"

    monkeypatch.setattr(b, "cmd_patch_step", real_patch)
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")
    assert r["ok"]
    assert _step_actions(read_skill(skill_id)).count("agent_span") == 1   # not two


def _mark_applying(wf, q, *, since, base_version):
    from conxa_compile.conversation import harness

    clarify_store.update_question(wf.id, q["question_id"], status="applying", base_version=base_version, applying_since=since)
    harness.update_card(f"wf:{wf.id}", q["card_id"], state="applying", actions=[])


def test_an_attempt_that_died_after_changing_the_workflow_is_not_run_again(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    before = read_skill(skill_id)
    q1 = _cards(wf.id, "clarify_question")[0]
    _mark_applying(wf, q1, since=1.0, base_version=0)           # old, and the workflow has moved on from version 0
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")
    assert r["ok"] is False and r["code"] == "interrupted"
    assert read_skill(skill_id) == before
    card = _cards(wf.id, "clarify_question")[0]
    assert card["state"] == "failed" and card["actions"] == ["checked"]


def test_a_dead_attempt_that_changed_nothing_can_be_tried_again(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    version = (read_skill(skill_id).get("meta") or {}).get("version")
    q1 = _cards(wf.id, "clarify_question")[0]
    _mark_applying(wf, q1, since=1.0, base_version=version)
    assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")["ok"]
    assert _step_actions(read_skill(skill_id)).count("agent_span") == 1


def test_an_answer_that_could_not_be_saved_is_never_shown_as_answered(env, monkeypatch):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    q1 = _cards(wf.id, "clarify_question")[0]
    monkeypatch.setattr(clarify_store, "answer_question", lambda *a, **k: False)
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")
    assert r["ok"] is False
    card = _cards(wf.id, "clarify_question")[0]
    assert card["state"] == "failed" and card["actions"] == ["checked"]
    # "I checked it" is an answer too: not saved, it is not shown as answered either.
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "checked"}, "r2")
    card = _cards(wf.id, "clarify_question")[0]
    assert r["ok"] is False and card["state"] == "failed" and card["actions"] == ["checked"]


def test_a_live_attempt_is_refused_so_a_double_click_cannot_apply_twice(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    q1 = _cards(wf.id, "clarify_question")[0]
    _mark_applying(wf, q1, since=time.time(), base_version=1)
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")
    assert r["ok"] is False and r["code"] == "not_open"


def test_two_writers_to_the_question_file_do_not_lose_each_others_change(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    qs = clarify_store.load(wf.id)["questions"]
    a, c = qs[0]["id"], qs[1]["id"]

    def hammer(qid, tag):
        for n in range(40):
            clarify_store.update_question(wf.id, qid, receipt=f"{tag}{n}")

    threads = [threading.Thread(target=hammer, args=(a, "a")), threading.Thread(target=hammer, args=(c, "c"))]
    [t.start() for t in threads]
    [t.join() for t in threads]
    got = {q["id"]: q["receipt"] for q in clarify_store.load(wf.id)["questions"]}
    assert got[a] == "a39" and got[c] == "c39"


# ── BUILD-93 (4): a question card is posted in its final wording (it replaced BUILD-55 A4's reword-in-place) ──


def test_the_first_question_is_posted_already_reworded_and_never_changes_wording_on_screen(env, monkeypatch):
    b, wf, _out = env

    def fake(task, payload, timeout_ms, **k):
        return {"questions": [{"id": q["id"], "title": "Friendly: " + q["title"]} for q in payload["input"]["questions"]]}

    monkeypatch.setattr("conxa_compile.llm.clarify_question_copy.call_llm", fake)
    _fake_compile(b, wf)
    assert b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")["ok"]
    card = _cards(wf.id, "clarify_question")[0]
    assert card["title"].startswith("Friendly:") and card["state"] == "open"
    # every revision of the card on record carries the final wording: it never showed the template first
    revisions = [r for r in ts.read_raw(f"wf:{wf.id}") if r.get("card_id") == card["card_id"] and "title" in r]
    assert revisions and all(r["title"].startswith("Friendly:") for r in revisions)
    assert all(q["title"].startswith("Friendly:") for q in clarify_store.load(wf.id)["questions"])  # later ones too


def test_a_failed_wording_call_leaves_the_plain_wording_and_the_questions_still_come(env, monkeypatch):
    b, wf, _out = env

    def fake(task, payload, timeout_ms, **k):
        raise RuntimeError("cloud_unreachable")

    monkeypatch.setattr("conxa_compile.llm.clarify_question_copy.call_llm", fake)
    _fake_compile(b, wf)
    assert b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")["ok"]
    card = _cards(wf.id, "clarify_question")[0]
    assert card["state"] == "open" and not card["title"].startswith("Friendly")


# ── BUILD-55 B5: a check cut short by a restart is rebuilt when the workflow is opened ─────


def _wait_for(cond, seconds=5.0):
    deadline = time.time() + seconds
    while time.time() < deadline and not cond():
        time.sleep(0.05)
    return cond()


def test_questions_lost_to_a_restart_are_rebuilt_when_the_workflow_opens_and_without_a_model_call(env, monkeypatch):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    # what a restart mid-check leaves behind: the durable marker only; every in-memory flag is gone
    clarify_store.save(wf.id, {"skill_id": skill_id, "version": 1, "building": True, "questions": []})
    runtime_state.clear_all()
    monkeypatch.setattr("conxa_compile.llm.client.call_llm", lambda *a, **k: pytest.fail("a rebuild must not call a model"))

    page = b.cmd_thread_load({"thread_id": f"wf:{wf.id}"}, "r")
    assert page["lifecycle"]["stage"] == "clarify"              # checking, or already asking: never "ready to test"
    assert _wait_for(lambda: (clarify_store.load(wf.id) or {}).get("questions"))
    data = clarify_store.load(wf.id)
    assert not data.get("building") and data["skill_id"] == skill_id
    assert _wait_for(lambda: runtime_state.get_flags(wf.id) == {})
    assert lifecycle_for_workflow(get_workflow(wf.id))["stage"] == "clarify"


def test_a_workflow_compiled_before_questions_existed_is_left_alone(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    clarify_store.clear(wf.id)                                  # no file at all: not an interrupted check
    b.cmd_thread_load({"thread_id": f"wf:{wf.id}"}, "r")
    time.sleep(0.3)
    assert clarify_store.load(wf.id) is None and runtime_state.get_flags(wf.id) == {}


def test_a_rebuild_that_fails_clears_the_marker_so_opening_it_again_does_not_repeat_the_failure(env, monkeypatch):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    clarify_store.save(wf.id, {"skill_id": skill_id, "version": 1, "building": True, "questions": []})
    runtime_state.clear_all()
    monkeypatch.setattr(b, "_flow_after_compile", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("disk full")))
    b.cmd_thread_load({"thread_id": f"wf:{wf.id}"}, "r")
    assert _wait_for(lambda: clarify_store.load(wf.id) is None and runtime_state.get_flags(wf.id) == {})
    assert "Couldn’t prepare the questions" in _texts(wf.id, "event")
    assert "test" in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]


# ── Phase 0: the pencil after the build ──


def test_the_pencil_after_the_build_restores_the_workflow_and_asks_the_question_again(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    skill_id = get_workflow(wf.id).skill_id
    before = read_skill(skill_id)
    q1 = _cards(wf.id, "clarify_question")[0]
    assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "choose", "payload": {"choice": "yes"}}, "r")["ok"]
    assert len(read_skill(skill_id)["skills"][0]["steps"]) == len(before["skills"][0]["steps"]) + 1       # the confirm step was added
    assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q1["card_id"], "action": "reopen"}, "r")["ok"]
    assert read_skill(skill_id)["skills"][0]["steps"] == before["skills"][0]["steps"]                      # the answer is undone
    first = next(c for c in _cards(wf.id, "clarify_question") if c["card_id"] == q1["card_id"])
    assert first["state"] == "open"


def test_a_rebuild_does_not_ask_again_what_was_already_settled_including_approve_before_an_irreversible_step(env):
    from conxa_compile.conversation import clarify_store

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    for _ in range(6):                                           # answer everything the first build asked
        open_cards = [c for c in _cards(wf.id, "clarify_question") if c["state"] == "open"]
        if not open_cards:
            break
        c = open_cards[0]
        payload = {"selected": [x["id"] for x in c["choices"] if x.get("selected")]} if c.get("multi") else {"choice": c["choices"][0]["id"]}
        assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": c["card_id"], "action": "choose", "payload": payload}, "r")["ok"]
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid2")           # a rebuild, as after the pencil on an earlier question
    by_kind = {q["kind"]: q for q in clarify_store.load(wf.id)["questions"]}
    assert by_kind["values"]["status"] == "answered" and by_kind["values"]["carried"] is True
    # "Approve before it happens" is about one exact step: the same question about the same step keeps its answer.
    assert by_kind["confirm"]["status"] == "answered" and by_kind["confirm"]["carried"] is True


# ── Phase 2: scoring on ──


def test_scoring_on_keeps_asking_what_it_must_and_lists_what_it_was_sure_about(env, monkeypatch):
    from conxa_compile.conversation import clarify_store
    from conxa_core.config import settings

    monkeypatch.setattr(settings, "clarify_scoring", "on")
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    data = clarify_store.load(wf.id)
    by_kind = {q["kind"]: q for q in data["questions"]}
    assert by_kind["confirm"]["status"] == "open" and by_kind["confirm"]["decision"]["action"] == "ask"       # the safety floor still asks
    assert by_kind["values"]["status"] == "open" and by_kind["values"]["decision"]["action"] == "confirm"
    assert "assumptions" not in data                                                # nothing here was cheap enough to assume
    # an assumed question is listed in the summary and comes back on "ask me"
    clarify_store.mutate(wf.id, lambda d: (d["questions"].append({"id": "q_assumed", "kind": "done_when", "title": "How can we tell it worked?",
                                                                 "status": "assumed", "assumed": True, "body": "", "choices": [], "step_keys": []}),
                                           d.__setitem__("assumptions", [{"qid": "q_assumed", "kind": "done_when", "title": "How can we tell it worked?",
                                                                          "default": "No checks needed"}])))
    b._flow_post_summary(wf.id, lambda e: None)
    summary = _cards(wf.id, "workflow_summary")[-1]["summary"]
    assert summary["assumptions"] == [{"qid": "q_assumed", "kind": "done_when", "title": "How can we tell it worked?", "default": "No checks needed"}]
    # what the harness was sure about is not a question: it blocks nothing, and "ask me" brings it forward
    from conxa_core.storage.workflow_store import get_workflow

    assert clarify_store.summary(wf.id)["assumed"] == 1
    assert clarify_store.summary(wf.id)["unanswered"] == len([q for q in clarify_store.load(wf.id)["questions"] if q["status"] == "open"])
    for q in clarify_store.load(wf.id)["questions"]:
        if q["status"] == "open":
            clarify_store.update_question(wf.id, q["id"], status="answered")
    assert "test" in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]
    b._flow_post_next_question(wf.id, lambda e: None, promote_assumed=True)
    assert clarify_store.get_question(wf.id, "q_assumed")["status"] == "open"


# ── Phase 3: re-evaluation after an answer ──


def test_an_answer_that_changes_the_workflow_raises_the_question_it_newly_makes_possible_once(env):
    from conxa_compile.conversation import clarify_store
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    before = {q["id"] for q in clarify_store.load(wf.id)["questions"]}
    assert not any(k.startswith("missing_item") for k in before)
    doc = read_skill(skill_id)                       # as if an earlier answer turned a clicked item into a run input
    doc["skills"][0]["steps"].append({"action": {"action": "click"}, "intent": "Delete row",
                                      "entity_binding": {"container_selector": "tr", "identifier": "{{row}}"}})
    write_skill(skill_id, doc)
    b._flow_reevaluate(wf.id)
    added = [q for q in clarify_store.load(wf.id)["questions"] if q["id"] not in before]
    assert [q["kind"] for q in added] == ["missing_item"] and added[0]["status"] in ("open", "queued")
    b._flow_reevaluate(wf.id)                        # asked now: never asked twice
    assert len([q for q in clarify_store.load(wf.id)["questions"] if q["kind"] == "missing_item"]) == 1


# ── Every question is a hard blocker, and an unanswered one keeps coming back ───────────────


def test_an_unanswered_question_blocks_testing_approval_publishing_and_an_early_build(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    from conxa_core.storage.workflow_store import get_workflow

    allowed = lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]
    assert "test" not in allowed and "approve" not in allowed and "publish" not in allowed
    with pytest.raises(_CommandError) as e:
        b._require_no_unanswered_questions([get_workflow(wf.id)])      # the publish / installer gate
    assert e.value.code == "unanswered_questions"
    # a question still open while the recording is being understood also holds the build, whichever door is used
    clarify_store.mutate(wf.id, lambda d: d.__setitem__("stage", "understand"))
    with pytest.raises(_CommandError) as e:
        b.cmd_flow_compile({"workflow_id": wf.id}, "rid2")
    assert e.value.code == "unanswered_questions"


def test_every_direct_door_refuses_a_workflow_with_an_unanswered_question(env):
    """WF-5 5.1: the Publish page's Run test went straight to cmd_test_workflow and ran. Every door that
    tests, approves or builds a release must refuse on its own, not rely on the lifecycle strip."""
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    wf = get_workflow(wf.id)
    doors = [
        lambda: b.cmd_test_workflow({"workflow_id": wf.id}, "t"),                          # Publish / group page Run test
        lambda: b.cmd_sign_off_workflow({"skill_id": wf.skill_id}, "s"),                   # direct approval
        lambda: b.cmd_build_skill_package({"skill_slug": wf.slug}, "b"),                    # release build
    ]
    for door in doors:
        with pytest.raises(_CommandError) as e:
            door()
        assert e.value.code == "unanswered_questions"
    assert not get_workflow(wf.id).signed_off
    # A sign-in that expired mid-test offers "test" again, but never past an open question.
    runtime_state.set_flags(wf.id, sign_in_expired=True)
    assert "test" not in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]


def test_a_test_of_a_workflow_missing_from_the_built_copy_says_so_plainly(env, monkeypatch):
    """Not the runtime's "Skill not found: <slug>. Call list_skills." (WF-5 5.1)."""
    from conxa_core.models.workflow import SkillPack, SkillPackBuild
    from conxa_core.storage.workflow_store import get_workflow, save_workflow

    b, wf, _out = env
    wf = get_workflow(wf.id)
    wf.skill_id, wf.edited_at = "skill_x", 1.0
    save_workflow(wf)
    pack = SkillPack(workspace_id="ws", company_slug="c", company_name="C", created_at=0.0, updated_at=0.0,
                     build=SkillPackBuild(last_built_at=2.0, output_path=str(settings.data_dir / "skill-packs" / "c"), version="0.1.0"))
    monkeypatch.setattr("conxa_core.storage.skill_pack_store.get_skill_pack", lambda _ws: pack)
    monkeypatch.setattr(b, "_tf_ensure_built", lambda *_a: None)  # a build that still left it out (BUILD-104 (3))
    with pytest.raises(_CommandError) as e:
        b.cmd_test_workflow({"workflow_id": wf.id}, "t")
    assert e.value.code == "workflow_not_built"
    assert "list_skills" not in e.value.message and wf.name in e.value.message


def test_opening_the_conversation_asks_an_unanswered_question_again_but_never_stacks_a_second_card(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    before = len(_cards(wf.id, "clarify_question"))
    b._reask_unanswered(wf.id, lambda e: None)
    assert len(_cards(wf.id, "clarify_question")) == before          # its card is still on screen: nothing added
    first = [q for q in clarify_store.load(wf.id)["questions"] if q["status"] == "open"][0]
    clarify_store.update_question(wf.id, first["id"], card_id=None)  # as if the card had been lost
    b._reask_unanswered(wf.id, lambda e: None)
    assert len(_cards(wf.id, "clarify_question")) == before + 1


def test_a_defer_decision_leaves_the_question_open(env, monkeypatch):
    from conxa_compile.conversation import question_plan
    from conxa_core.config import settings as cfg

    monkeypatch.setattr(cfg, "clarify_scoring", "on")
    qs = [{"id": "d", "kind": "relative_date", "status": "open", "decision": {"action": "defer"}, "step_keys": [], "choices": []}]
    monkeypatch.setattr("conxa_compile.conversation.scoring.decide", lambda q, doc: {"action": "defer"})
    out, _ = question_plan.apply_scoring(qs, {"skills": [{"steps": []}]}, "post_compile")
    assert out[0]["status"] == "open"


# ── the "workflow ready" message is written by a model over code-built facts ──────────────────


def _first_message(env, monkeypatch, fake):
    b, wf, _out = env
    monkeypatch.setattr("conxa_compile.llm.compile_recap.call_llm", fake)
    _fake_compile(b, wf)
    assert b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")["ok"]
    return _texts(wf.id, "assistant_message")[0]


def test_the_ready_message_uses_the_models_wording_when_it_checks_out(env, monkeypatch):
    seen = {}

    def fake(task, payload, timeout_ms, **k):
        seen.update(json.loads(payload["user_text"]))
        names = " and ".join(seen["unsure_steps"])
        return {"message": f"Your workflow has {seen['step_count']} steps. I'm not sure about {names}, so please check it. I have a few quick questions first."}

    text = _first_message(env, monkeypatch, fake)
    assert text.startswith("Your workflow has 4 steps.")
    assert seen["step_count"] == 4 and seen["unsure_steps"]
    assert "target" not in json.dumps(seen["left_out"])  # kinds and counts only, never page text


def test_an_unsure_step_whose_name_ends_in_a_quote_is_not_wrapped_in_a_second_quote(env, monkeypatch):
    """EZ-77: 'Choose in “Team managed”' wrapped again became '““…””', which the plain-words check refused every time."""
    def doc_fn(skill_id):
        doc = _doc(skill_id)
        doc["skills"][0]["steps"][3] = _step("select_option", "choose_team_managed", identity_bundle={"fingerprint": {"aria_label": "Team managed"}})
        return doc

    seen = {}

    def fake(task, payload, timeout_ms, **k):
        seen.update(json.loads(payload["user_text"]))
        return {"message": f"Your workflow has {seen['step_count']} steps. I'm not sure about " + " and ".join(seen["unsure_steps"]) + ". Please check it."}

    b, wf, _out = env
    monkeypatch.setattr("conxa_compile.llm.compile_recap.call_llm", fake)
    _fake_compile(b, wf, doc_fn=doc_fn)
    assert b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")["ok"]
    assert seen["unsure_steps"] == ["Choose in “Team managed”"]
    assert _texts(wf.id, "assistant_message")[0].startswith("Your workflow has 4 steps.")


def test_a_recap_that_drops_a_fact_is_retried_with_the_reason(env, monkeypatch):
    calls = []

    def fake(task, payload, timeout_ms, **k):
        facts = json.loads(payload["user_text"])
        calls.append(facts.get("previous_answer_rejected_because"))
        if len(calls) == 1:
            return {"message": "All done, everything looks great and is ready for you to use now."}
        return {"message": f"Your workflow has {facts['step_count']} steps. " + " ".join(facts["unsure_steps"]) + " needs a check."}

    assert _first_message(env, monkeypatch, fake).startswith("Your workflow has 4 steps.")
    assert calls[0] is None and "number of steps" in calls[1]


def test_when_the_recap_never_works_no_stand_in_is_posted_and_a_warning_shows(env, monkeypatch):
    b, wf, _out = env

    def boom(*a, **k):
        raise RuntimeError("cloud down")

    monkeypatch.setattr("conxa_compile.llm.compile_recap.call_llm", boom)
    _fake_compile(b, wf)
    assert b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")["ok"]
    assert not any("ready" in t for t in _texts(wf.id, "assistant_message"))
    assert "Couldn’t write the summary of what was built" in _texts(wf.id, "event")
    assert _cards(wf.id, "clarify_question")  # the questions still follow


def test_a_missing_model_answer_has_one_plain_cause():
    # BUILD-91 (1), BUILD-99 (4): the recorded cause, said in words a person understands; never a stand-in summary.
    from conxa_compile.conversation.plain_words import plain_ok
    from conxa_compile.llm.compile_recap import plain_cause

    assert plain_cause([]) == "" and plain_cause(None) == ""
    offline = plain_cause(["cloud_unreachable"])
    assert "couldn't reach Conxa Cloud" in offline and plain_cause(["URLError: <urlopen error timed out>"]) == offline
    assert "wording" in plain_cause(["answer rejected: it must say the number of steps (4)", "answer rejected: x"])
    busy = plain_cause(["proxy HTTP 502: llm_all_providers_failed; HTTPError 403 auth_failed"])
    assert busy and busy != offline
    assert all(plain_ok(m) and "_" not in m for m in (offline, busy))


def test_saving_a_step_with_nothing_edited_writes_nothing(env):
    """WF-5: Human Edit's "Save step" on an untouched step turned a bare action kind into its object form, bumped
    the version and reset the test and approval."""
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    doc = read_skill(skill_id)
    doc["skills"][0]["steps"][0].update(action="navigate", url="https://billing.example.test/new")
    write_skill(skill_id, doc)
    before = read_skill(skill_id)
    b.cmd_patch_step({"skill_id": skill_id, "step_index": 0,
                      "patch": {"action": {"action": "navigate"}, "url": "https://billing.example.test/new"}}, "r")
    assert read_skill(skill_id) == before


def test_a_human_edit_link_keeps_element_addresses_behind_details(env):
    from conxa_compile.conversation import harness

    b, wf, _out = env
    card = harness.post_editor_hint_card(f"wf:{wf.id}", None, {"reason": 'Use #userEmail, not role=textbox[name="x"]'}, None)
    assert "role=" not in card["title"] and "#userEmail" in card["detail"]
    plain = harness.post_editor_hint_card(f"wf:{wf.id}", None, {"reason": "The email box moved"}, None)
    assert plain["title"] == "Open a step in Human Edit" and plain["detail"] == "The email box moved"



@pytest.mark.parametrize("text,mapped", [
    ("wait ten seconds, then continue on its own", "no"),   # WF-5 E: closed as "no", the approval gone
    ("only ask on the first run", "yes"),                   # WF-5 D: closed as "yes", "first run" dropped
])
def test_a_wish_on_a_step_that_cant_be_undone_is_never_read_as_an_option(env, monkeypatch, text, mapped):
    b, wf, _out = env
    _skill_id, q = _wish_env(b, wf, monkeypatch, [{"id": "p1", "command": "patch_step", "step_key": "k", "field": "note",
                                                    "patch": {"semantic_description": "x"}}], mapped=mapped)
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",
                           "payload": {"custom_text": text}}, "r")
    assert r.get("pending_change") is True
    got = clarify_store.get_question(wf.id, q["question_id"])
    assert got["status"] == "open" and got.get("answer") is None


def test_how_can_we_tell_it_worked_refuses_words_with_no_letters(env):
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    q = {"id": "done_when", "kind": "done_when", "multi": True, "title": "How can we tell it worked?", "choices": [],
         "step_keys": [], "status": "open", "answer": None, "receipt": ""}
    clarify_store.mutate(wf.id, lambda d: d["questions"].append(dict(q)))
    from conxa_compile.conversation import harness

    card = harness.post_card(f"wf:{wf.id}", "clarify_question", "open", sink=None, refs={"question_id": q["id"]},
                             question_id=q["id"], choices=q["choices"], actions=["choose"])
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose",
                           "payload": {"selected": [], "custom_text": "😀😀🎉"}}, "r")
    assert r["ok"] is False and r["code"] == "answer_unclear"
    assert clarify_store.get_question(wf.id, q["id"])["status"] == "open"



def test_a_new_typed_attempt_or_a_failed_one_leaves_no_stale_change_card(env, monkeypatch):
    """WF-5 F: a failed attempt left the earlier change card open; chat called it waiting and Test it was refused."""
    from conxa_compile.conversation import harness

    b, wf, _out = env
    props = [{"id": "p1", "command": "patch_step", "step_key": "k", "field": "note", "patch": {"semantic_description": "x"}}]
    _skill_id, q = _wish_env(b, wf, monkeypatch, props)
    send = lambda t: b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",  # noqa: E731
                                        "payload": {"custom_text": t}}, "r")
    send("ask my manager by email first")
    send("ask my manager by text first")
    assert len([c for c in _cards(wf.id, "pending_change") if c["state"] == "open"]) == 1   # one wish, one live card
    monkeypatch.setattr(harness, "_propose", lambda **kw: [])
    assert send("do it some other way")["code"] == "wish_not_applied"
    assert not [c for c in _cards(wf.id, "pending_change") if c["state"] == "open"]          # a failed attempt leaves none
    send_choice = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "choose",
                                     "payload": {"choice": "yes"}}, "r")
    assert send_choice["ok"]


def test_a_failed_proposal_is_tried_once_more(env, monkeypatch):
    from conxa_compile.conversation import harness

    b, wf, _out = env
    _skill_id, q = _wish_env(b, wf, monkeypatch, [])
    calls = []
    props = [{"id": "p1", "command": "patch_step", "step_key": "k", "field": "note", "patch": {"semantic_description": "x"}}]
    monkeypatch.setattr(harness, "_propose", lambda **kw: (calls.append(1), props if len(calls) == 2 else [])[1])
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",
                           "payload": {"custom_text": "ask my manager by email first"}}, "r")
    assert r.get("pending_change") and len(calls) == 2


def test_summary_cards_never_count_as_waiting():
    from conxa_compile.conversation import thread_store as ts

    items = [{"kind": "card", "card_type": "workflow_summary", "state": "open"},
             {"kind": "card", "card_type": "test_inputs", "state": "open"}]
    assert [c["card_type"] for c in ts.open_cards(items)] == ["test_inputs"]


def test_a_check_change_reads_in_plain_words():
    from conxa_compile.editor.copilot_proposals import proposal_summary

    p = {"command": "patch_step", "field": "validation.assertions", "step_label": "“Submit”",
         "preview": {"before": [{"type": "state_changed"}],
                     "after": [{"type": "state_changed"}, {"type": "text_present", "target": "{{user_email}}"}]}}
    text = proposal_summary(p)
    assert text == "After “Submit”, also check that the page shows the user email you entered"
    assert "validation" not in text


def test_a_described_check_is_a_wish_and_long_screen_words_are_refused(env, monkeypatch):
    """WF-5 F: "check the output shows the email I typed" was saved as words to look for, and 5,000 characters were
    cut to 120."""
    from conxa_compile.conversation import harness

    b, wf, _out = env
    props = [{"id": "p1", "command": "patch_step", "step_key": "k", "field": "note", "patch": {"semantic_description": "x"}}]
    _wish_env(b, wf, monkeypatch, props)
    q = {"id": "done_when", "kind": "done_when", "multi": True, "title": "How can we tell it worked?", "choices": [],
         "step_keys": [], "status": "open", "answer": None, "receipt": ""}
    clarify_store.mutate(wf.id, lambda d: d["questions"].append(dict(q)))
    card = harness.post_card(f"wf:{wf.id}", "clarify_question", "open", sink=None, refs={"question_id": "done_when"},
                             question_id="done_when", choices=[], actions=["choose"])
    pick = lambda t: b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose",  # noqa: E731
                                        "payload": {"selected": [], "custom_text": t}}, "r")
    assert pick("x" * 300)["code"] == "answer_too_long"
    r = pick("check the output shows the email I typed")
    assert r.get("pending_change") and clarify_store.get_question(wf.id, "done_when")["status"] == "open"


def test_undoing_a_wishs_change_opens_its_question_again(env, monkeypatch):
    """BUILD-104 (4): a question is closed only while the change that answered it is applied."""
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    props = [{"id": "p1", "command": "patch_step", "step_key": "k", "field": "note", "patch": {"semantic_description": "x"}}]
    skill_id, q = _wish_env(b, wf, monkeypatch, props)
    before = read_skill(skill_id)

    def apply(sid, _props, rid):        # through a real command, so it leaves an undo entry like the real path
        b.cmd_patch_step({"skill_id": sid, "step_index": 1, "patch": {"semantic_description": "changed by the wish"}}, rid)
    monkeypatch.setattr(b, "_apply_change_set", apply)
    b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "own",
                       "payload": {"custom_text": "ask my manager by email first"}}, "r")
    change = _cards(wf.id, "pending_change")[-1]
    b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": change["card_id"], "action": "apply"}, "r")
    assert clarify_store.get_question(wf.id, q["question_id"])["status"] == "answered"
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": change["card_id"], "action": "undo"}, "r")
    assert r["ok"], r
    assert clarify_store.get_question(wf.id, q["question_id"])["status"] == "open"
    assert read_skill(skill_id)["skills"][0]["steps"] == before["skills"][0]["steps"]     # change and approval both gone
    assert "test" not in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]
    card = next(c for c in _cards(wf.id, "clarify_question") if c["card_id"] == q["card_id"])
    assert card["state"] == "open" and "undone" in card["note"]


def test_a_check_wish_lands_on_the_questions_step_even_with_an_approval_step_before_it(env, monkeypatch):
    """WF-5 H/G: with an approval (agent) step inserted before Submit, the wish never became a change, or changed the
    approval step's goal instead. The check goes on the question's own step, and no wish touches an agent step."""
    from conxa_compile.compiler.step_key import step_keys
    from conxa_compile.conversation import harness
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    b.cmd_insert_step({"skill_id": skill_id, "action_kind": "agent_span", "insert_after": 2, "confirm_only": True}, "r")
    steps = read_skill(skill_id)["skills"][0]["steps"]
    keys = step_keys(steps)
    send_key = keys[-1]
    assert steps[-2]["action"]["action"] == "agent_span" and steps[-1]["intent"] == "send_invoice"
    monkeypatch.setattr(b, "_install_proxy_router", lambda **kw: None)
    monkeypatch.setattr(harness, "_propose", lambda **kw: pytest.fail("the template needs no model"))
    q = {"id": "done_when", "kind": "done_when", "multi": True, "title": "How can we tell it worked?", "choices": [],
         "step_keys": [send_key], "status": "open", "answer": None, "receipt": ""}
    clarify_store.mutate(wf.id, lambda d: d["questions"].append(dict(q)))
    card = harness.post_card(f"wf:{wf.id}", "clarify_question", "open", sink=None, refs={"question_id": "done_when"},
                             question_id="done_when", choices=[], actions=["choose"])
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose",
                           "payload": {"selected": [], "custom_text": "after Submit, also check the page shows the description I typed"}}, "r")
    assert r.get("pending_change"), r
    change = _cards(wf.id, "pending_change")[-1]
    assert [p["step_key"] for p in change["proposals"]] == [send_key]
    assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": change["card_id"], "action": "apply"}, "r")["ok"]
    after = read_skill(skill_id)["skills"][0]["steps"]
    assert {"type": "text_present", "target": "{{description}}", "required": True} in after[-1]["validation"]["assertions"]
    assert after[-2] == steps[-2]                                                     # the approval step is untouched
    assert clarify_store.get_question(wf.id, "done_when")["status"] == "answered"


def test_a_wish_never_changes_an_agent_or_approval_step():
    from handlers.compile_flow import _without_agent_steps

    doc = {"skills": [{"steps": [{"action": {"action": "agent_span"}, "identity_bundle": {"stable_hash": "a"}},
                                 {"action": {"action": "click"}, "identity_bundle": {"stable_hash": "c"}}]}]}
    props = [{"step_key": "a#1", "field": "value", "is_agent_goal": True}, {"step_key": "a#1", "field": "agent_span_allowed"},
             {"op": "delete_step", "step_key": "a#1"}, {"step_key": "c#1", "field": "validation.assertions"}]
    assert _without_agent_steps(props, doc) == [props[-1]]


def test_an_unedited_save_of_a_navigate_step_with_no_action_object_writes_nothing(env):
    """WF-5 I: the step stored `action: "navigate"` (so `action.action` was null); Human Edit's Save sent the shown
    defaults (action with its url, the same checks, an empty check list for an absent one), which bumped the version, revoked the approval
    and changed an address key."""
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    u = "https://billing.example.test/new"
    doc = read_skill(skill_id)
    doc["skills"][0]["steps"][0].update(
        action="navigate", url=u, semantic_description="Open the invoice page",
        validation={"wait_for": {"type": "url_change", "target": u, "timeout": 60000}, "success_conditions": {"url": u}})
    write_skill(skill_id, doc)
    before = read_skill(skill_id)
    shown = {"semantic_description": "Open the invoice page", "url": u, "action": {"action": "navigate", "url": u},
             "validation": {"wait_for": {"type": "url_change", "target": u, "timeout": 60000},
                            "success_conditions": {"url": u}, "assertions": []}}
    b.cmd_patch_step({"skill_id": skill_id, "step_index": 0, "patch": shown}, "r")
    assert read_skill(skill_id) == before
    b.cmd_patch_step({"skill_id": skill_id, "step_index": 0, "patch": {**shown, "semantic_description": "Open it"}}, "r")
    assert read_skill(skill_id)["meta"]["version"] == before["meta"]["version"] + 1      # a real edit still saves


def test_a_chat_change_leaves_every_address_key_as_it_was(env):
    """WF-5 5.8: renaming an input through chat re-derived an empty `recovery.intent` on the step (an address key)."""
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow
    from conxa_compile.editor.capability_manifest import ADDRESS_KEYS

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    doc = read_skill(skill_id)
    doc["skills"][0]["steps"][1]["recovery"] = {"intent": "", "final_intent": "", "anchors": [], "strategies": []}
    write_skill(skill_id, doc)
    before = read_skill(skill_id)["skills"][0]["steps"][1]

    def rename(payload, rid):           # an edit command that re-derives shadows, as cmd_patch_step does
        d = read_skill(skill_id)
        s = d["skills"][0]["steps"][1]
        s.update(value="{{contact}}", input_binding="contact")
        s["recovery"] = {**s["recovery"], "intent": "enter_po_number", "final_intent": "enter_po_number"}
        write_skill(skill_id, d)
        return {}
    b.cmd_accept_copilot_proposal = rename
    b._apply_change_set(skill_id, [{"id": "p1"}], "r")
    after = read_skill(skill_id)["skills"][0]["steps"][1]
    assert after["value"] == "{{contact}}"                                        # the change itself stands
    assert {k: after.get(k) for k in ADDRESS_KEYS} == {k: before.get(k) for k in ADDRESS_KEYS}


def test_an_address_check_names_the_address():
    from conxa_compile.editor.copilot_proposals import proposal_summary

    p = {"command": "patch_step", "field": "validation.assertions", "step_label": "“Open”",
         "preview": {"before": [], "after": [{"type": "url_pattern", "expected": "demoqa.com/text-box"}]}}
    assert "text-box" in proposal_summary(p)


def test_always_send_this_file_keeps_the_path_out_of_what_syncs(env):
    """PG-20: the saved workflow, the questions and the conversation go to the cloud; the test card and the run know the file."""
    from conxa_compile.compiler.upload_binding import remember_picked_paths
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow
    from handlers.protocol import _CommandError
    from handlers.workflows import _with_recorded_files

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    folder = settings.data_dir / "sessions" / "ses1"
    folder.mkdir(parents=True)
    file = settings.data_dir / "private place" / "a.txt"
    file.parent.mkdir()
    file.write_text("x", encoding="utf-8")
    ref = f"ses1/{remember_picked_paths(folder, [str(file)])}"
    doc = read_skill(skill_id)
    doc["skills"][0]["steps"].append({"step_id": "up1", "action": {"action": "upload"}, "intent": "attach", "value": "{{file_path}}",
                                      "input_binding": "file_path"})
    write_skill(skill_id, doc)
    from conxa_compile.compiler.step_key import step_keys

    key = step_keys(doc["skills"][0]["steps"])[-1]
    with pytest.raises(_CommandError):   # nothing says where the file is: the question stays open
        b._run_clarify_ops(skill_id, [{"op": "send_recorded_file", "step_key": key, "recorded_file": "", "label": "x"}], "r")
    b._run_clarify_ops(skill_id, [{"op": "send_recorded_file", "step_key": key, "recorded_file": ref, "label": "File to send"}], "r")
    after = read_skill(skill_id)
    step = after["skills"][0]["steps"][-1]
    assert step["value"] == "{{recorded_file}}" and step["input_binding"] == "recorded_file"
    assert "private place" not in json.dumps(after)
    assert _with_recorded_files(skill_id, {"a": "1", "recorded_file": ""}) == {"a": "1", "recorded_file": str(file)}


def test_dropping_an_input_names_its_row_by_the_recorded_value_and_removes_the_input(env):
    """WF-7: a row bound to {{search_by_name}} kept the unticked input alive, so the run still asked for it."""
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    doc = read_skill(skill_id)
    doc["inputs"] = list(doc.get("inputs") or []) + [{"id": "search_by_name", "type": "text"}]
    doc["skills"][0]["steps"].append({"action": {"action": "click"}, "intent": "Edit row",
                                      "entity_binding": {"container_selector": "tbody > tr",
                                                         "identifier": "{{search_by_name}}", "source": "input"}})
    write_skill(skill_id, doc)
    b._apply_clarify_ops(skill_id, [{"op": "drop_inputs", "ids": ["search_by_name"],
                                     "literals": {"search_by_name": "Carol"}}], "rid2")
    after = read_skill(skill_id)
    assert after["skills"][0]["steps"][-1]["entity_binding"]["identifier"] == "Carol"
    assert after["skills"][0]["steps"][-1]["entity_binding"]["source"] == "literal"
    assert not any(i.get("id") == "search_by_name" for i in after.get("inputs") or [])


def _nothing_changes_for_a_pick(env, *, between=False, typed="SBI"):
    """MD-22 through the real path: the question "Which of these change each time?" answered "Nothing changes" (plan_answer),
    its ops run by the handler (_apply_clarify_ops). Returns the pick step as saved."""
    from conxa_compile.compiler.step_key import step_keys
    from conxa_compile.conversation.clarify import plan_answer
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    doc = read_skill(skill_id)
    doc["inputs"] = [{"id": "select_mutual_fund", "type": "text", "default": typed}]
    typing = {"action": {"action": "type"}, "intent": "Type the fund house", "value": "{{select_mutual_fund}}", "input_binding": "select_mutual_fund"}
    pick = {"action": {"action": "click"}, "intent": "Pick the fund house", "handler_hints": {"suggestion_input": "select_mutual_fund"}}
    doc["skills"][0]["steps"] = [typing, *([{"action": {"action": "wait"}, "intent": "Wait"}] if between else []), pick]
    write_skill(skill_id, doc)
    keys = step_keys(doc["skills"][0]["steps"])
    question = {"kind": "values", "step_keys": keys[:1], "choices": [{"id": "select_mutual_fund", "label": "Fund"}], "recorded": {"select_mutual_fund": typed}}
    ops, _receipt = plan_answer(question, {"selected": []}, read_skill(skill_id))
    b._apply_clarify_ops(skill_id, ops, "rid2")
    after = read_skill(skill_id)
    assert not any(i.get("id") == "select_mutual_fund" for i in after.get("inputs") or [])
    return after["skills"][0]["steps"][-1], after["skills"][0]["steps"][0]


def test_md_22_nothing_changes_leaves_the_pick_reading_the_typing_step_as_it_is_built(env):
    pick, typing = _nothing_changes_for_a_pick(env)
    assert typing["value"] == "SBI"
    hints = pick["handler_hints"]
    assert hints["suggestion_input"] == "" and hints["suggestion_after_typed"] is True


def test_md_22_nothing_changes_with_a_step_between_keeps_the_typing_steps_own_words(env):
    pick, _typing = _nothing_changes_for_a_pick(env, between=True, typed="HDFC")
    hints = pick["handler_hints"]
    assert hints["suggestion_input"] == "" and hints["suggestion_text"] == "HDFC"


def test_the_robot_check_answer_inserts_a_hand_over_step_by_code(env):
    """WF-8 8.13: "Add a hand-over step" puts one where the robot check was, worded for the person who does it."""
    from conxa_compile.compiler.step_key import step_keys
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    steps = read_skill(skill_id)["skills"][0]["steps"]
    added = b._apply_clarify_ops(skill_id, [{"op": "insert_handover", "after_step_key": step_keys(steps)[0],
                                             "message": "Please do the robot check, then continue."}], "rid2")
    after = read_skill(skill_id)["skills"][0]["steps"]
    assert added == 1 and len(after) == len(steps) + 1
    hand = after[1]
    assert (hand["action"] if isinstance(hand["action"], str) else hand["action"]["action"]) == "handover"
    assert hand["value"] == "Please do the robot check, then continue."


# ── E2E16-6a: question cards and answers ────────────────────────────────────────────────────


def test_a_partly_failed_build_says_the_cause_in_plain_words_and_keeps_the_detail_behind_it(env):
    """BUILD-99 (4): a second opinion that could not reach the cloud named no cause the person could read."""
    b, wf, _out = env

    def degraded(skill_id):
        d = _doc(skill_id)
        d["compile_report"]["degraded"] = [{"pass": "second_opinion", "reason": "llm_call_failed",
                                            "detail": "URLError: cloud_unreachable"}]
        return d

    _fake_compile(b, wf, doc_fn=degraded)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    card = _cards(wf.id, "compile")[0]
    assert card["state"] == "partial"
    assert card["cause"] == "Studio couldn't reach Conxa Cloud. Check your internet connection, then build again."
    assert "llm_call_failed" in card["error"]          # the technical line stays behind "Show details"


def test_a_missing_summary_says_why_in_one_plain_sentence_and_writes_no_stand_in(env, monkeypatch):
    """BUILD-91 (1): "Couldn't write the summary" never said why."""
    b, wf, _out = env

    def refuse(task, payload, timeout_ms, **k):
        raise RuntimeError("cloud_unreachable")

    monkeypatch.setattr("conxa_compile.llm.compile_recap.call_llm", refuse)
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    banner = next(i for i in ts.load(f"wf:{wf.id}", limit=200)["items"]
                  if i["kind"] == "event" and i["text"] == "Couldn’t write the summary of what was built")
    assert "Studio couldn't reach Conxa Cloud." in banner["subject"]
    assert not _texts(wf.id, "assistant_message")      # no stand-in summary (BUILD-98 (2))


def test_a_part_is_missing_keeps_the_answer_and_opens_the_chat_and_the_editor(env):
    """BUILD-110 (4): "No, a part is missing" changed nothing and offered no way on."""
    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    clarify_store.mutate(wf.id, lambda d: d["questions"].append(
        {"id": "coverage", "kind": "coverage", "status": "answered", "answer": {"choice": "incomplete"}}))
    b._flow_post_summary(wf.id, _event_sink("r"))
    summary = _cards(wf.id, "workflow_summary")[-1]
    assert summary["summary"]["missing_part"] is True
    assert "tell me here what it is" in _texts(wf.id, "assistant_message")[-1]
    assert clarify_store.get_question(wf.id, "coverage")["answer"] == {"choice": "incomplete"}   # the answer is kept


_ROWS = ("E1", "E2", "E3", "E4", "E5")


def _repeat_doc(skill_id):
    """Five records entered the same way (WF-3 A, demoqa Web Tables): add, first name, last name, submit."""
    steps = [{"action": {"action": "navigate"}, "url": "https://x.test/", "intent": "open", "validation": {"assertions": []}}]
    for r in range(len(_ROWS)):
        sfx = "" if r == 0 else f"_{r + 1}"
        base = 100 * (r + 1)
        for element, binding, seq in (("add", None, base), ("first", f"first_name{sfx}", base + 1),
                                      ("last", f"last_name{sfx}", base + 2), ("submit", None, base + 3)):
            s = {"action": {"action": "type" if binding else "click"}, "identity_bundle": {"stable_hash": element},
                 "intent": f"{element}_{r}", "source_event": seq, "target": {"primary_selector": f"#{element}"},
                 "validation": {"assertions": []}}
            if binding:
                s["value"], s["input_binding"] = "{{" + binding + "}}", binding
            steps.append(s)
    inputs = [{"id": s["input_binding"], "type": "text"} for s in steps if s.get("input_binding")]
    return {"meta": {"id": skill_id, "title": "Add records", "version": 1}, "skills": [{"id": skill_id, "steps": steps}],
            "inputs": inputs, "compile_report": {"status": "ok", "steps": [{"warnings": []} for _ in steps]}}


def _repeat_sources(monkeypatch):
    typed = {}
    for r, last in enumerate(_ROWS):
        typed[100 * (r + 1) + 1], typed[100 * (r + 1) + 2] = "Conxa", last
    by_seq = {seq: {"action": {"value": typed.get(seq)}, "extras": {"sequence": seq}}
              for r in range(len(_ROWS)) for seq in range(100 * (r + 1), 100 * (r + 1) + 4)}
    monkeypatch.setattr("conxa_compile.editor.source_event.find_source_event",
                        lambda step, doc: by_seq.get(step.get("source_event")))


def _kinds(steps):
    return [s["action"] if isinstance(s["action"], str) else s["action"]["action"] for s in steps]


def test_the_list_answer_runs_end_to_end_through_compile_test_inputs_and_packaging(env, monkeypatch):
    """BUILD-93 (21), unit-proven only (no live Studio): record five entries, answer "Yes, enter each row of a list";
    the test card offers the five recorded rows, a test runs with them and with a changed list, and the package is a
    table loop."""
    from conxa_compile.skill_package_builder_saved_skill import _saved_for_each_step
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _repeat_sources(monkeypatch)
    _fake_compile(b, wf, doc_fn=_repeat_doc)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    q = _cards(wf.id, "clarify_question")[0]
    assert q["question_kind"] == "repeat_rows"
    assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": q["card_id"], "action": "choose",
                              "payload": {"choice": "list"}}, "r")["ok"]
    doc = read_skill(get_workflow(wf.id).skill_id)
    loop = next(s for s in doc["skills"][0]["steps"] if _kinds([s]) == ["for_each"])
    assert loop["for_each"]["items_rows"] == "entries" and loop["for_each"]["columns"] == ["last_name"]
    assert _saved_for_each_step(loop)["type"] == "for_each_rows"
    assert [i["id"] for i in doc["inputs"]] == ["entries"]
    assert clarify_store.summary(wf.id)["unanswered"] == 0

    captured = []
    monkeypatch.setattr(b, "_tf_background", lambda wid, values, *a: captured.append(values))
    card_id = b.cmd_flow_test_prepare({"workflow_id": wf.id}, "r")["card_id"]
    entries = next(i for i in _cards(wf.id, "test_inputs")[-1]["inputs"] if i["id"] == "entries")
    assert entries["value"].splitlines() == list(_ROWS)     # the five recorded rows, one per line
    b.cmd_flow_test_run({"workflow_id": wf.id, "card_id": card_id, "inputs": {"entries": entries["value"]}}, "r")
    card_id = b.cmd_flow_test_prepare({"workflow_id": wf.id}, "r")["card_id"]
    b.cmd_flow_test_run({"workflow_id": wf.id, "card_id": card_id, "inputs": {"entries": "Ada\nGrace"}}, "r")
    assert captured[0]["entries"] == [{"last_name": v} for v in _ROWS]
    assert captured[1]["entries"] == [{"last_name": "Ada"}, {"last_name": "Grace"}]


def _understood_before(session_dir, choice, facet="repeat"):
    """What the understanding before the build kept and the person answered: "How many entries each time?"."""
    session_dir.mkdir(parents=True, exist_ok=True)
    note = {"kind": "note", "row": "r3", "event_id": 202, "prompt": "How many entries should it add each time?",
            "choices": [{"id": "c1", "label": "Five, like this recording", "means": "same"},
                        {"id": "c2", "label": "A number given each time", "means": "list"}]}
    if facet:
        note["facet"] = facet
    (session_dir / "understanding.json").write_text(json.dumps({"source": "model", "goal": "Add records",
                                                                "questions": [note]}), encoding="utf-8")
    (session_dir / "decisions.json").write_text(json.dumps([{
        "qid": "note:r3", "kind": "note", "event_ids": [202], "row_ref": "r3", "skipped": False, "choice": choice,
        "note": "How many entries should it add each time? x"}]), encoding="utf-8")


@pytest.mark.parametrize("choice,answer", [("c2", "list"), ("c1", "same")])
def test_the_repeat_answered_before_the_build_settles_the_builds_repeat_question(env, monkeypatch, choice, answer):
    """BUILD-93 (19): the answer to the understanding's repeat note is mapped by code (the option's `means` tag, never
    its words) onto the build's own repeat question: the person is not asked twice and chat is not handed it."""
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _repeat_sources(monkeypatch)
    _understood_before(settings.data_dir / "sessions" / "sess1", choice)
    turns = []
    monkeypatch.setattr(b, "cmd_thread_turn", lambda p, r: turns.append(p))
    _fake_compile(b, wf, doc_fn=_repeat_doc)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    assert not [c for c in _cards(wf.id, "clarify_question") if c["question_kind"] == "repeat_rows"]
    q = next(x for x in clarify_store.load(wf.id)["questions"] if x["kind"] == "repeat_rows")
    assert q["status"] == "answered" and q["answer"] == {"choice": answer}
    steps = read_skill(get_workflow(wf.id).skill_id)["skills"][0]["steps"]
    if answer == "list":
        assert _kinds(steps) == ["navigate", "for_each"]
    else:
        assert "for_each" not in _kinds(steps) and steps[3]["value"] == "E1"      # the recorded value is kept
    time.sleep(0.2)
    assert not turns            # the settled note is never routed to chat as well


def test_a_repeat_note_without_its_facet_is_left_to_the_builds_own_question(env, monkeypatch):
    b, wf, _out = env
    _repeat_sources(monkeypatch)
    _understood_before(settings.data_dir / "sessions" / "sess1", "c2", facet="")
    monkeypatch.setattr(b, "cmd_thread_turn", lambda p, r: None)
    _fake_compile(b, wf, doc_fn=_repeat_doc)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    assert _cards(wf.id, "clarify_question")[0]["question_kind"] == "repeat_rows"


def test_a_no_match_note_on_a_row_the_code_question_covers_is_not_sent_to_chat(env, monkeypatch):
    """BUILD-108 (2): "What should happen if no one matches?" went to chat, which could prepare no change, although
    the code question "what if the item can't be found?" covers that row."""
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    sd = settings.data_dir / "sessions" / "sess1"
    sd.mkdir(parents=True, exist_ok=True)
    (sd / "understanding.json").write_text(json.dumps({"source": "model", "questions": [
        {"kind": "note", "row": "r2", "event_id": 4, "facet": "alternatives"},
        {"kind": "note", "row": "r9", "event_id": 77, "facet": "timing"}]}), encoding="utf-8")
    (sd / "decisions.json").write_text(json.dumps([
        {"qid": "note:r2", "kind": "note", "event_ids": [4], "choice": "c1", "note": "What should happen if no one matches? Stop"},
        {"qid": "note:r9", "kind": "note", "event_ids": [77], "choice": "c1", "note": "Wait for the page? Yes"}]), encoding="utf-8")
    skill_id = get_workflow(wf.id).skill_id
    doc = read_skill(skill_id)
    # the send step acts on the row the typed PO number names (typed at recorded event 4), and "what if it can't be
    # found?" is already answered on it
    doc["skills"][0]["steps"][3]["entity_binding"] = {"container_selector": "tbody > tr", "identifier": "{{po_number}}"}
    doc["skills"][0]["steps"][3]["on_missing"] = "skip"
    write_skill(skill_id, doc)
    turns = []
    monkeypatch.setattr(b, "cmd_thread_turn", lambda p, r: turns.append(p))
    clarify_store.mutate(wf.id, lambda d: [q.update(status="answered") for q in d["questions"]] and None)
    clarify_store.mutate(wf.id, lambda d: d.pop("notes_routed", None))
    b._flow_route_notes(wf.id)
    time.sleep(0.2)
    assert len(turns) == 1
    assert "Wait for the page" in turns[0]["message"] and "no one matches" not in turns[0]["message"]


def test_an_unticked_completion_check_is_retired_through_the_answer_path(env):
    """BUILD-103 (2): the op an untick plans runs through the answer path and the check stops counting."""
    from conxa_compile.compiler.effects import has_real_proof
    from conxa_compile.compiler.step_key import step_keys
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    skill_id = get_workflow(wf.id).skill_id
    doc = read_skill(skill_id)
    doc["skills"][0]["steps"][3]["validation"]["effect"] = {"kind": "send", "checks": [
        {"id": "c1", "rung": "completed", "witness": "renderer", "probe": {"type": "new_text", "words": ["Sent"]}}]}
    write_skill(skill_id, doc)
    key = step_keys(doc["skills"][0]["steps"])[3]
    b._apply_clarify_ops(skill_id, [{"op": "retire_effect", "step_key": key}], "r")
    effect = read_skill(skill_id)["skills"][0]["steps"][3]["validation"]["effect"]
    assert effect["checks"][0]["calibrated"] is False and effect["checks"][0]["calibration_basis"] == ["author_unticked"]
    assert not has_real_proof(effect)


def test_approve_first_is_kept_when_a_rebuild_judges_the_step_undoable_and_no_longer_asks(env, monkeypatch):
    # BUILD-111 (3): the person's "yes" lives on the step; a rebuild whose model says "can be undone" cannot drop it.
    from conxa_compile.conversation import clarify
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    card = _cards(wf.id, "clarify_question")[0]
    assert b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose",
                              "payload": {"choice": "yes"}}, "r")["ok"]

    def guarded_step():
        steps = read_skill(get_workflow(wf.id).skill_id)["skills"][0]["steps"]
        marked = [i for i, s in enumerate(steps)
                  if ((s.get("signals") or {}).get("semantic") or {}).get("effect_judgement", {}).get("person") == "irreversible"]
        assert len(marked) == 1 and steps[marked[0]]["consequence"] == "irreversible"
        assert "agent_span" in str(steps[marked[0] - 1]["action"])

    guarded_step()
    real = clarify.generate_questions
    monkeypatch.setattr(clarify, "generate_questions", lambda *a, **k: [q for q in real(*a, **k) if q["kind"] != "confirm"])
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid2")
    guarded_step()


def test_typed_proof_words_inside_another_typed_value_are_refused_but_an_inputs_own_value_is_not(env):
    """EZ-64: "QA-EZ" is inside the title the workflow types, so it proves nothing; the search term itself is real proof."""
    from conxa_compile.conversation import harness
    from conxa_core.storage.json_store import read_skill, write_skill
    from conxa_core.storage.workflow_store import get_workflow

    b, wf, _out = env
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    sid = get_workflow(wf.id).skill_id
    doc = read_skill(sid)
    doc["inputs"] = [{"id": "summary", "default": "QA-EZ-F-W8b rec ticket"}, {"id": "labels", "default": "QA-EZ"}]
    write_skill(sid, doc)
    q = {"id": "done_when", "kind": "done_when", "multi": True, "title": "How can we tell it worked?", "choices": [],
         "step_keys": [], "status": "open", "answer": None, "receipt": ""}
    clarify_store.mutate(wf.id, lambda d: d["questions"].append(dict(q)))
    card = harness.post_card(f"wf:{wf.id}", "clarify_question", "open", sink=None, refs={"question_id": "done_when"},
                             question_id="done_when", choices=[], actions=["choose"])
    pick = lambda t: b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose",  # noqa: E731
                                        "payload": {"selected": [], "custom_text": t}}, "r")
    r = pick("QA-EZ")
    assert r["ok"] is False and r["code"] == "answer_already_shown"
    assert "part of what you typed" in r["message"]
    assert clarify_store.get_question(wf.id, "done_when")["status"] == "open"
    doc["inputs"] = [{"id": "query", "default": "acme"}]
    write_skill(sid, doc)
    assert pick("Acme").get("code") != "answer_already_shown"



# ── MD-38: an answer never lands on a build it was not about ──


def _built_with_open_question(b, wf):
    _fake_compile(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    return _cards(wf.id, "clarify_question")[0]


def _choose(b, wf, card, choice="yes"):
    return b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose", "payload": {"choice": choice}}, "r")


def test_a_question_takes_no_answer_while_the_workflow_is_built_again(env):
    b, wf, _out = env
    card = _built_with_open_question(b, wf)
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    before = read_skill(get_workflow(wf.id).skill_id)
    for flags in ({"compiling": True}, {"queued": 1}):
        runtime_state.set_flags(wf.id, **flags)
        r = _choose(b, wf, card)
        assert r["ok"] is False and r["code"] == "building" and "built again" in r["message"]
        runtime_state.set_flags(wf.id, compiling=False, queued=0)
    assert read_skill(get_workflow(wf.id).skill_id) == before
    assert _cards(wf.id, "clarify_question")[0]["state"] == "open"
    assert _choose(b, wf, card)["ok"]                          # the build failed or was cancelled: it still works


def test_an_answer_worked_out_before_a_rebuild_ended_changes_nothing_after_it(env, monkeypatch):
    b, wf, _out = env
    card = _built_with_open_question(b, wf)
    from conxa_compile.conversation import clarify
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    real, seen = clarify.plan_answer, {}

    def slow(question, answer, doc):
        out = real(question, answer, doc)
        if not seen:                                           # the rebuild starts and ends while this answer is worked out
            seen["rebuilt"] = True
            b.cmd_flow_compile({"workflow_id": wf.id}, "rid2")
            seen["doc"] = read_skill(get_workflow(wf.id).skill_id)
        return out

    monkeypatch.setattr(clarify, "plan_answer", slow)
    r = _choose(b, wf, card)
    assert r["ok"] is False and r["code"] == "replaced"
    assert read_skill(get_workflow(wf.id).skill_id) == seen["doc"]
    old, new = _cards(wf.id, "clarify_question")[:2]
    assert old["card_id"] == card["card_id"] and old["state"] == "reverted" and new["state"] == "open"
    assert clarify_store.get_question(wf.id, new["question_id"])["status"] == "open"
    assert _choose(b, wf, old)["code"] == "not_open"


def test_two_answers_worked_out_at_once_apply_only_one(env, monkeypatch):
    b, wf, _out = env
    card = _built_with_open_question(b, wf)
    from conxa_compile.conversation import clarify
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    real, seen = clarify.plan_answer, {}

    def slow(question, answer, doc):
        out = real(question, answer, doc)
        if not seen:
            seen["first"] = True
            seen["inner"] = _choose(b, wf, card)
        return out

    monkeypatch.setattr(clarify, "plan_answer", slow)
    assert _choose(b, wf, card)["ok"] is False and seen["inner"]["ok"]
    assert _step_actions(read_skill(get_workflow(wf.id).skill_id)).count("agent_span") == 1


def test_a_replaced_question_card_is_never_opened_again(env):
    from conxa_compile.conversation import harness

    b, wf, _out = env
    card = _built_with_open_question(b, wf)
    harness.update_card(f"wf:{wf.id}", card["card_id"], state="reverted", actions=[])
    for state in ("open", "failed", "answered"):
        harness.update_card(f"wf:{wf.id}", card["card_id"], state=state, error="late", actions=["choose"])
        got = _cards(wf.id, "clarify_question")[0]
        assert got["state"] == "reverted" and got["actions"] == []


def test_words_a_step_already_checks_are_not_added_a_second_time():
    from conxa_compile.conversation import clarify

    doc = _doc("s")
    last = doc["skills"][0]["steps"][-1]
    last["validation"]["assertions"] = [{"type": "text_present", "target": "Cheapest", "required": False}]
    ops, _ = clarify.plan_answer({"kind": "done_when", "choices": []}, {"selected": [], "custom_text": "Cheapest"}, doc)
    checks = [o["patch"]["validation"]["assertions"] for o in ops if o["op"] == "patch"][-1]
    assert [(c["target"], c["required"], c.get("goal")) for c in checks] == [("Cheapest", True, True)]
    ops, _ = clarify.plan_answer({"kind": "done_when", "choices": []}, {"selected": [], "custom_text": "Best price"}, doc)
    checks = [o["patch"]["validation"]["assertions"] for o in ops if o["op"] == "patch"][-1]
    assert [c["target"] for c in checks] == ["Cheapest", "Best price"]


def test_an_old_typed_wish_applied_after_a_rebuild_does_not_answer_the_new_question(env, monkeypatch):
    from conxa_compile.conversation import harness

    b, wf, _out = env
    old = _built_with_open_question(b, wf)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid2")
    new = _cards(wf.id, "clarify_question")[1]
    assert new["question_id"] == old["question_id"]
    b._close_question_by_wish(wf.id, {"refs": {"question_id": old["question_id"], "question_card_id": old["card_id"]}}, "r", None)
    assert clarify_store.get_question(wf.id, new["question_id"])["status"] == "open"
    # The model was still working on the old typed answer when the build ended: no change card is offered for it.
    monkeypatch.setattr(b, "_install_proxy_router", lambda **kw: None)
    monkeypatch.setattr(harness, "map_free_text_to_choice", lambda *a: None)
    monkeypatch.setattr(harness, "_propose", lambda **kw: [{"id": "p1", "step_key": "x"}])
    r = b._own_wish(f"wf:{wf.id}", old, clarify_store.get_question(wf.id, new["question_id"]), "wait for the banner", "r", None)
    assert r["ok"] is False and r["code"] == "replaced" and not _cards(wf.id, "pending_change")


# ── MD-37: a rebuild leaves the last draft's failure behind ──


def test_the_chat_is_told_where_the_workflow_was_built_again():
    from conxa_compile.conversation.harness import thread_turns

    def say(i, text):
        return {"id": i, "kind": "assistant_message", "text": text}

    def build(i, state):
        return {"id": i, "kind": "card", "card_type": "compile", "state": state}

    items = [say("a", "Recorded."), build("c1", "done"), say("b", "The Done button changed."), build("c2", "failed"),
             say("c", "It could not be built."), build("c3", "partial"), say("d", "Built.")]
    turns = thread_turns(items)
    assert [t["role"] for t in turns] == ["assistant", "assistant", "assistant", "studio", "assistant"]   # first and failed builds: no mark
    assert "built again" in turns[3]["text"] and turns[4]["text"] == "Built."
    # A summary that stops at the mark is still found in the thread the next time.
    assert [t["text"] for t in thread_turns(items, after_id=turns[3]["id"])][-1] == "Built."


# ── MD-38, review round: the app can stop between claiming a question and marking its card ──


@pytest.mark.parametrize("card_state", ["open", "failed", "applying"])
def test_an_answer_whose_app_died_right_after_claiming_can_be_given_again_once(env, monkeypatch, card_state):
    b, wf, _out = env
    card = _built_with_open_question(b, wf)
    from conxa_compile.conversation import clarify, harness
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    version = read_skill(get_workflow(wf.id).skill_id)["meta"]["version"]
    qid = card["question_id"]
    harness.update_card(f"wf:{wf.id}", card["card_id"], state=card_state)
    clarify_store.update_question(wf.id, qid, status="applying", base_version=version, applying_since=time.time())
    assert _choose(b, wf, card)["code"] == "not_open"           # still being applied
    assert clarify_store.get_question(wf.id, qid)["status"] == "applying"
    clarify_store.update_question(wf.id, qid, applying_since=1.0)
    real, seen = clarify.plan_answer, {}

    def slow(question, answer, doc):
        out = real(question, answer, doc)
        if not seen:
            seen["first"] = True
            seen["inner"] = _choose(b, wf, card)                # both presses saw the same dead attempt
        return out

    monkeypatch.setattr(clarify, "plan_answer", slow)
    outer = _choose(b, wf, card)
    assert seen["inner"]["ok"] and outer["code"] == "not_open"
    assert _step_actions(read_skill(get_workflow(wf.id).skill_id)).count("agent_span") == 1
    assert clarify_store.get_question(wf.id, qid)["status"] == "answered"


def test_a_late_press_on_a_dead_attempt_never_reopens_an_answered_question(env, monkeypatch):
    b, wf, _out = env
    card = _built_with_open_question(b, wf)
    from conxa_compile.conversation import clarify
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    version = read_skill(get_workflow(wf.id).skill_id)["meta"]["version"]
    _mark_applying(wf, card, since=1.0, base_version=version)
    real, seen = clarify_store.get_question, {}

    def read(workflow_id, qid):
        q = real(workflow_id, qid)
        if not seen:                                            # another press answers it before this one reads the workflow
            seen["first"] = True
            seen["inner"] = _choose(b, wf, card)
        return q

    monkeypatch.setattr(clarify_store, "get_question", read)
    outer = _choose(b, wf, card)
    assert seen["inner"]["ok"] and outer["code"] == "not_open"
    assert real(wf.id, card["question_id"])["status"] == "answered"
    assert _cards(wf.id, "clarify_question")[0]["state"] == "answered"


def test_the_built_again_mark_is_kept_when_a_summary_covers_every_turn_before_it():
    from conxa_compile.conversation.harness import thread_turns

    items = [{"id": "a", "kind": "assistant_message", "text": "The Done button changed."},
             {"id": "c1", "kind": "card", "card_type": "compile", "state": "done"},
             {"id": "b", "kind": "user_message", "text": "Fix it."},
             {"id": "s", "kind": "summary", "covers_through": "b"},
             {"id": "c2", "kind": "card", "card_type": "compile", "state": "done"}]
    turns = thread_turns(items, after_id="b")
    assert [t["role"] for t in turns] == ["studio"] and "built again" in turns[0]["text"]
    assert turns[0]["id"] == "b"                                # a summary that stops at the mark is still found
    items.append({"id": "d", "kind": "user_message", "text": "Is it fine now?"})
    assert [t["role"] for t in thread_turns(items, after_id="b")] == ["studio", "user"]
    assert thread_turns(items[1:2]) == [] and [t["id"] for t in thread_turns(items, after_id="d")] == []


def test_a_card_left_on_applying_when_the_app_closed_can_be_pressed_again(env):
    b, wf, _out = env
    card = _built_with_open_question(b, wf)
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow

    version = read_skill(get_workflow(wf.id).skill_id)["meta"]["version"]
    _mark_applying(wf, card, since=time.time(), base_version=version)
    b._reconcile_interrupted(wf.id)
    assert _cards(wf.id, "clarify_question")[0]["state"] == "applying"      # a live one is left alone
    clarify_store.update_question(wf.id, card["question_id"], applying_since=1.0)
    b._reconcile_interrupted(wf.id)
    got = _cards(wf.id, "clarify_question")[0]
    assert got["state"] == "failed" and got["actions"] == ["choose"]
    assert _choose(b, wf, card)["ok"]


@pytest.mark.parametrize("url,code", [("https://www.conxa.in/practice/crm/contacts/new", None),
                                      ("https://billing.example.test/new", "answer_needs_words")])
def test_a_practice_demo_owes_no_proof_words(env, url, code):
    """The tour locks the boxes and the typing box, so a demo that asked for proof words could never be finished."""
    from conxa_compile.compiler.step_key import step_keys
    from conxa_compile.conversation import harness
    from conxa_core.storage.json_store import read_skill
    from conxa_core.storage.workflow_store import get_workflow, save_workflow

    b, wf, _out = env
    w = get_workflow(wf.id)
    w.target_url = w.protected_url = url
    save_workflow(w)

    def doc_fn(skill_id):
        doc = _doc(skill_id)
        doc["skills"][0]["steps"][-1]["validation"]["effect"] = {"type": "none"}
        return doc

    _fake_compile(b, wf, doc_fn=doc_fn)
    b.cmd_flow_compile({"workflow_id": wf.id}, "rid1")
    send_key = step_keys(read_skill(get_workflow(wf.id).skill_id)["skills"][0]["steps"])[-1]
    q = {"id": "done_when", "kind": "done_when", "multi": True, "title": "How can we tell it worked?", "choices": [],
         "step_keys": [send_key], "needs_proof": True, "status": "open", "answer": None, "receipt": ""}
    clarify_store.mutate(wf.id, lambda d: d["questions"].append(dict(q)))
    card = harness.post_card(f"wf:{wf.id}", "clarify_question", "open", sink=None, refs={"question_id": "done_when"},
                             question_id="done_when", choices=[], actions=["choose"])
    clarify_store.update_question(wf.id, "done_when", card_id=card["card_id"])
    r = b.cmd_card_action({"thread_id": f"wf:{wf.id}", "card_id": card["card_id"], "action": "choose",
                           "payload": {"selected": []}}, "r")
    assert r.get("code") == code, r
