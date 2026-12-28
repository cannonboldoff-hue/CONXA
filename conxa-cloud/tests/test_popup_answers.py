"""A person's answer to a popup nobody recorded is kept in the workflow (owner, 2026-12-11), never one that changes data."""
import base64
import json

import pytest
from fastapi.testclient import TestClient

from app.api import skillpack_storage, skillpack_update_routes
from app.main import app
from app.services import release_channel
from conxa_core.config import settings
from conxa_core.db import db_list_kv
from conxa_compile.running import computer_runtime as cr
from conxa_compile.compiler.outcome_fork import may_replay
from conxa_compile.editor.workflow_mutations import add_popup_answer, remove_popup_answer

client = TestClient(app)


def _b64(obj) -> str:
    return base64.b64encode(json.dumps(obj).encode()).decode()


RATE = {"title": "Rate us?", "button_labels": ["Not now", "Rate"], "field_labels": [], "message_tokens": ["how"]}
REASON = {"title": "Why?", "button_labels": ["Continue"], "field_labels": ["Reason"], "message_tokens": []}


def test_one_answer_per_popup_newest_wins():
    doc = add_popup_answer({}, RATE, "Rate")
    doc = add_popup_answer(doc, RATE, "Not now")
    doc = add_popup_answer(doc, REASON, "Continue", {"Reason": "audit", "Other": "dropped"})
    assert [a["choice"] for a in doc["popup_answers"]] == ["Continue", "Not now"]
    assert doc["popup_answers"][0]["fills"] == {"Reason": "audit"}
    assert [a["choice"] for a in remove_popup_answer(doc, 0)["popup_answers"]] == ["Not now"]


@pytest.mark.parametrize("signature,choice", [
    ({"title": "File exists", "button_labels": ["Replace", "Cancel"]}, "Replace"),
    ({"title": "Ready?", "button_labels": ["Send", "Not now"]}, "Not now"),
    ({"title": "Delete this item?", "button_labels": ["OK", "Cancel"]}, "OK"),
])
def test_an_answer_that_changes_or_sends_something_is_refused(signature, choice):
    assert may_replay(signature, choice) is False
    with pytest.raises(ValueError, match="popup_choice_cannot_be_repeated"):
        add_popup_answer({}, signature, choice)


def test_a_choice_that_was_not_on_the_popup_is_refused():
    with pytest.raises(ValueError, match="popup_choice_not_on_popup"):
        add_popup_answer({}, RATE, "Something else")


def test_the_run_passes_what_was_typed_and_returns_the_boxes():
    calls = []

    def call(name, args):
        calls.append(args)
        return {"content": [], "_meta": {"conxa/fork": {
            "step_index": 2, "title": "Why?", "message": "", "choices": [{"id": "Continue", "label": "Continue"}],
            "fields": [{"label": "Reason", "kind": "text"}], "signature": REASON}}}

    out = cr.run_workflow(call, "ws", "wf", {}, answer=(1, "Continue"), fills={"Reason": "audit"})
    assert calls[0]["review_results"] == {"1": {"choice": "Continue", "by": "person", "fills": {"Reason": "audit"}}}
    assert out["ask"]["fields"] == [{"label": "Reason", "kind": "text"}] and out["ask"]["signature"] == REASON


def test_an_answer_given_during_a_test_is_built_into_what_approve_uploads(monkeypatch):
    from types import SimpleNamespace

    from conxa_core.storage import json_store
    from handlers.test_flow import TestFlowMixin

    saved, built = {}, []
    monkeypatch.setattr(json_store, "read_skill", lambda skill_id: {"skills": []})
    monkeypatch.setattr(json_store, "write_skill", lambda skill_id, doc, keep_test=False: saved.update(doc=doc, keep=keep_test))
    handler = SimpleNamespace(cmd_build_skill_package=lambda payload, rid: built.append((payload, bool(saved))))
    workflow = SimpleNamespace(skill_id="s1", slug="wf")
    kept = TestFlowMixin._tf_keep_popup_answers(handler, workflow, [{"signature": RATE, "choice": "Not now"}], "r")
    assert kept == 1 and saved["keep"] is True
    assert built == [({"skill_slug": "wf", "for_test": True}, True)]   # built after the answer was saved


# -- a normal run: the answer waits on the cloud for the admin ---------------------------------------------------

def _released_workflow(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    r = client.post("/api/v1/workflows/publish", json={
        "skill_slug": "pay", "group_id": "_default", "display_name": "T", "skill_pack_version": "1.0.0",
        "files": [{"path": "execution.json", "content_base64": _b64([])},
                  {"path": "manifest.json", "content_base64": _b64({"version": "1.0.0"})}]})
    assert r.status_code == 200, r.text
    assert client.post("/api/v1/workflows/v2/releases/1.0.0/release?skill_slug=pay").status_code == 200


def _send(signature, choice, fills=None):
    return client.post("/api/v1/workflows/v2/popup-answers",
                       json={"skill_slug": "pay", "signature": signature, "choice": choice, "fills": fills or {}})


def _versions():
    return {r["version"]: r for _k, r in db_list_kv(skillpack_storage.skillpack_versions_ns("wrk_local", "pay"))}


def _manifest(version):
    return json.loads(skillpack_storage.read_release_snapshot("wrk_local", "pay", version)["manifest.json"])


def test_an_answer_from_a_run_becomes_a_new_version_only_when_the_admin_releases(monkeypatch, tmp_path):
    _released_workflow(monkeypatch, tmp_path)
    assert _send(RATE, "Not now").json() == {"version": "1.0.1", "status": "waiting_for_admin"}
    assert release_channel.get_stable_version("wrk_local", "pay") == "1.0.0"
    assert _send(RATE, "Not now").json()["status"] == "already_waiting"
    assert _send(REASON, "Continue", {"Reason": "audit"}).json()["version"] == "1.0.2"   # added to the waiting one
    manifest = _manifest("1.0.2")
    assert manifest["version"] == "1.0.2"
    assert [a["choice"] for a in manifest["popup_answers"]] == ["Continue", "Not now"]
    rows = _versions()
    assert (rows["1.0.1"]["status"], rows["1.0.2"]["status"]) == ("superseded", "ready")
    assert 'type "audit" in "Reason"' in rows["1.0.2"]["popup_notes"][1]
    assert client.post("/api/v1/workflows/v2/releases/1.0.2/release?skill_slug=pay").status_code == 200
    assert release_channel.get_stable_version("wrk_local", "pay") == "1.0.2"
    assert _send(RATE, "Not now").json()["status"] == "already_live"


def _told_to_forget():
    entry = skillpack_update_routes._build_delta("wrk_local", {})["skills"][0]
    return [a["choice"] for a in entry.get("forget_popups", [])]


def test_a_rejected_or_rolled_back_answer_is_sent_to_computers_to_forget(monkeypatch, tmp_path):
    _released_workflow(monkeypatch, tmp_path)
    _send(RATE, "Not now")
    assert _told_to_forget() == []
    r = client.post("/api/v1/workflows/v2/releases/1.0.1/reject?skill_slug=pay", json={"reason": "no"})
    assert r.status_code == 200, r.text
    assert _told_to_forget() == ["Not now"]
    version = _send(REASON, "Continue", {"Reason": "audit"}).json()["version"]
    assert client.post(f"/api/v1/workflows/v2/releases/{version}/release?skill_slug=pay").status_code == 200
    r = client.post("/api/v1/workflows/v2/releases/1.0.0/rollback?skill_slug=pay")
    assert r.status_code == 200, r.text
    assert _told_to_forget() == ["Continue", "Not now"]


def test_the_cloud_refuses_an_answer_that_may_not_be_repeated(monkeypatch, tmp_path):
    _released_workflow(monkeypatch, tmp_path)
    assert _send({"title": "File exists", "button_labels": ["Replace", "Cancel"]}, "Replace").status_code == 422
    assert _send({"title": "x", "button_labels": 5}, "OK").status_code == 422
    assert list(_versions()) == ["1.0.0"]


def test_the_app_sends_an_answer_once_the_run_got_past_the_popup():
    from handlers.my_workflows import MyWorkflowsMixin

    sent = []

    class App:
        def _cloud_json(self, path, method="GET", body=None):
            sent.append((path, body))
            return {"status": "waiting_for_admin"}

    assert MyWorkflowsMixin._send_popup_answer(App(), "pay", RATE, "Not now", None) is True
    assert sent == [("/api/v1/workflows/v2/popup-answers",
                     {"skill_slug": "pay", "signature": RATE, "choice": "Not now", "fills": {}, "often": "sometimes", "step_key": ""})]
    assert MyWorkflowsMixin._send_popup_answer(App(), "pay", {"button_labels": ["Delete"]}, "Delete", None) is False
    assert len(sent) == 1


EXACT = "a" * 64


def test_the_same_title_with_other_words_is_another_popup_and_every_time_names_its_step():
    from conxa_core.popup_answers import with_answer

    have = with_answer([], {**RATE, "exact": EXACT}, "Rate")
    have = with_answer(have, {**RATE, "exact": "b" * 64}, "Not now", None, "always", "s4")
    assert [(a["choice"], a.get("often"), a.get("step_key")) for a in have] == [("Not now", "always", "s4"), ("Rate", None, None)]
    assert have[0]["signature"]["exact"] == "b" * 64


def test_what_was_done_by_hand_waits_for_the_admin_and_a_rejection_is_forgotten(monkeypatch, tmp_path):
    _released_workflow(monkeypatch, tmp_path)

    def send(entry):
        return client.post("/api/v1/workflows/v2/learned-steps", json={"skill_slug": "pay", "entry": entry})

    pay = {"type": "click", "label": "Pay fee", "destructive": True, "selector": 'internal:role=button[name="Pay fee"]', "identity_bundle": {
        "signals": [{"engine": "role", "selector": 'internal:role=button[name="Pay fee"]'}],
        "fingerprint": {"role": "button", "inner_text": "Pay fee"}, "frame_chain": [], "shadow_path": []}}
    entry = {"id": "e1", "often": "sometimes", "step_key": "s2", "signature": {"title": "Fee due", "button_labels": ["Pay"], "exact": EXACT},
             "steps": [pay]}
    assert send(entry).json() == {"version": "1.0.1", "status": "waiting_for_admin"}
    assert release_channel.get_stable_version("wrk_local", "pay") == "1.0.0"
    assert _manifest("1.0.1")["learned_steps"][0]["id"] == "e1"
    note = _versions()["1.0.1"]["popup_notes"][0]
    assert 'On the popup "Fee due"' in note and "may not be possible to undo" in note
    # Typed text and page words stay on the computer, a risk is always declared, nothing but plain page actions gets in.
    for bad in ({**pay, "destructive": False}, {**pay, "label": "Pay fee for Asha Traders"}, {**pay, "intent": "pay_asha"}):
        assert send({**entry, "steps": [bad]}).status_code == 422
    assert send({**entry, "steps": [{"type": "type", "value": "private"}]}).status_code == 422
    assert send({**entry, "steps": [{"type": "navigate", "url": "https://x.test"}]}).status_code == 422
    assert client.post("/api/v1/workflows/v2/releases/1.0.1/reject?skill_slug=pay", json={"reason": "no"}).status_code == 200
    delta = skillpack_update_routes._build_delta("wrk_local", {})["skills"][0]
    assert delta["forget_learned"] == [{"id": "e1"}]
