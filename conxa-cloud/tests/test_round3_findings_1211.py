"""Round-3 retest findings (docs/archive/testing-history/Easy-and-Medium-Retest-Findings-2026-12-11-round3.md)."""
import json

from fastapi.testclient import TestClient

from app.api import skillpack_storage, skillpack_update_routes
from app.main import app
from app.services import fleet
from conxa_compile.running import run_chat, run_files, run_list
from conxa_compile.conversation.clarify import generate_questions
from conxa_compile.conversation.answering import plan_answer
from conxa_compile.conversation.failure_summary import summarize
from conxa_compile.recorder.plain import _page_name
from tests.test_popup_answers import _manifest, _released_workflow, _versions

client = TestClient(app)


def test_a_list_row_keeps_what_it_read_and_says_why_it_failed():
    done = {"ok": True, "message": "Done, please check. URL: https://x.test\n\nOutputs:\n  email: jsmith@gmail.com\n"}
    assert run_list._details(done) == "email: jsmith@gmail.com"
    failed = {"ok": False, "message": "Execution failed at step 2: Step 2 (extract) failed", "reason": "No row on the page shows “Zed”."}
    assert run_list._details(failed) == "No row on the page shows “Zed”."


def test_every_name_in_a_file_is_a_list_not_a_schedule():
    flows = [{"name": "QA Table row email"}]
    assert run_chat.match_name("Run QA Table row email for every name in this file", flows) == 0
    assert run_chat.match_name("Run QA Table row email every day", flows) is None


def test_the_list_offer_counts_its_rows(tmp_path):
    path = tmp_path / "names.csv"
    path.write_text("name\nJohn\nFrank\n", encoding="utf-8")
    offer, _ = run_files.plan([str(path)], {"inputs": [{"name": "name"}]}, {})
    assert offer["rows"] == 2


def test_a_missing_row_and_a_title_only_read_are_said_plainly():
    said = summarize('Step 2 (extract) failed: No row shows "Zelda" on the page.', "bad_input")
    assert "Zelda" in said and "test" not in said
    assert "Extended Forecast for" in summarize('This step only read the title "Extended Forecast for", not what is under it.', "bad_input")


def test_two_values_from_one_row_are_one_question():
    def step(column):
        return {"action": {"action": "extract"}, "intent": "read", "value": column.lower(), "semantic_description": column,
                "extract": {"source": "text", "column": column},
                "entity_binding": {"container_selector": "tbody > tr", "identifier": "Bach", "source": "literal", "confirmed": False},
                "validation": {"assertions": []}, "identity_bundle": {"stable_hash": column}}

    doc = {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": [step("Email"), step("Due")]}]}
    (question,) = [q for q in generate_questions(doc) if q.get("read_row")]
    ops, _ = plan_answer(question, {"choice": "yes"}, doc)
    assert len(ops) == 2


def test_a_number_alone_never_names_a_page():
    assert _page_name("https://x.test/dynamic_loading/2") == "dynamic loading 2"


def test_couldnt_confirm_is_not_counted_as_worked():
    assert fleet.classify({"summary": {"status": "ok", "outcome": "couldnt_confirm"}}) == "failed"
    assert fleet.classify({"summary": {"status": "ok", "outcome": "done_please_check"}}) == "worked"


def test_a_skipped_step_waits_for_the_admin_and_a_rejection_is_forgotten(monkeypatch, tmp_path):
    _released_workflow(monkeypatch, tmp_path)
    body = {"skill_slug": "pay", "step_key": "abc", "name": "Dismiss"}
    send = lambda: client.post("/api/v1/workflows/v2/skippable-steps", json=body).json()
    assert send() == {"version": "1.0.1", "status": "waiting_for_admin"}
    assert send()["status"] == "already_waiting"
    assert _manifest("1.0.1")["skippable_steps"] == [{"step_key": "abc", "name": "Dismiss"}]
    assert "Dismiss" in _versions()["1.0.1"]["popup_notes"][0]
    r = client.post("/api/v1/workflows/v2/releases/1.0.1/reject?skill_slug=pay", json={"reason": "no"})
    assert r.status_code == 200, r.text
    entry = skillpack_update_routes._build_delta("wrk_local", {})["skills"][0]
    assert [e["name"] for e in entry["forget_skips"]] == ["Dismiss"] and "forget_popups" not in entry
    assert skillpack_storage.forgotten_popup_answers("wrk_local", "pay") == []
