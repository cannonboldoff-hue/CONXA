"""The audit trail: one per workspace, only ever added to, with who ran what and how it ended."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings

from app.main import app
from app.services.saas import Principal, add_audit_event, audit_events_for, upsert_billing

sys.path.insert(0, str(Path(__file__).parent))
from test_access_approvals import ADMIN, ORG, RIA, SLUG, _as, _claims, _computer_sign_in, _live_skill  # noqa: E402

client = TestClient(app)


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    upsert_billing(ORG, {"plan": "pro"})


def _who(workspace_id: str) -> Principal:
    return Principal(user_id="u", email="u@x.test", name="u", workspace_id=workspace_id,
                     workspace_name="W", workspace_slug=workspace_id,
                     role="admin", auth_provider="clerk")


def test_one_workspaces_activity_never_pushes_out_anothers():
    add_audit_event(_who("org_small"), "publish", resource_type="workflow")
    for _ in range(600):
        add_audit_event(_who("org_busy"), "publish", resource_type="workflow")
    assert len(audit_events_for(_who("org_small"))) == 1
    ids = [e["id"] for e in audit_events_for(_who("org_busy"), limit=500)]
    assert len(set(ids)) == 500


def _report(events: list[dict], run_id: str = "r1", install: str = "install-ria-0001") -> None:
    grant = _computer_sign_in(RIA, install).json()
    r = client.post(
        grant["tracking"]["tracking_url"].split("testserver")[-1],
        headers={"X-Tracking-Token": grant["tracking"]["tracking_token"]},
        json={"v": 1, "cid": SLUG, "wfid": "quote", "wfv": "1.0.0", "rid": run_id, "uid": install, "evts": events},
    )
    assert r.status_code == 202, r.text


def _trail(query: str = "") -> list[dict]:
    r = client.get(f"/api/v1/audit-events{query}", headers=ADMIN)
    assert r.status_code == 200, r.text
    return r.json()["audit_events"]


def test_a_run_report_becomes_an_entry_naming_the_person_and_the_computer():
    _live_skill()
    _report([{"e": "wf_start"}, {"e": "wf_fail", "fsi": 3, "fc": "bad_input", "dur": 1200}])

    run = _trail("?outcome=failed")
    assert [(e["action"], e["actor"], e["resource_id"]) for e in run] == [("run_failed", RIA, "quote")]
    assert run[0]["metadata"] == {"run_id": "r1", "version": "1.0.0", "computer": "Laptop",
                                  "failed_step": 4, "reason": "bad_input", "kind": "input",
                                  "duration_ms": 1200}


def test_the_trail_filters_by_person_workflow_outcome_and_date():
    _live_skill()
    _report([{"e": "wf_ok", "oc": "done", "dur": 10}], "r1")
    _report([{"e": "wf_fail", "fc": "timeout"}], "r2")

    assert {e["metadata"]["run_id"] for e in _trail("?outcome=ok")} == {"r1"}
    assert {e["metadata"]["run_id"] for e in _trail("?person=ria&outcome=failed")} == {"r2"}
    assert [e["action"] for e in _trail("?workflow=quote&person=boss")] == ["release"]
    assert _trail("?since=4102444800") == []  # nothing after 2100
    assert _trail("?until=1") == []


def test_there_is_no_way_to_change_or_remove_an_entry():
    paths = {(m, r.path) for r in app.routes if "audit" in getattr(r, "path", "") for m in r.methods}
    assert {m for m, _ in paths} <= {"GET", "HEAD"}


def _computer_event(event_id: str, kind: str, **fields) -> None:
    r = client.post("/api/v1/events", headers=_as(RIA),
                    json={"events": [{"event_id": event_id, "kind": kind, "at": 1, "fields": fields}]})
    assert r.status_code == 200, r.text
    assert r.json()["accepted"] == [event_id]


@pytest.mark.parametrize("computer_first", [True, False])
def test_a_run_has_one_end_line_whichever_report_arrives_first(computer_first):
    _live_skill()
    send_computer = lambda: _computer_event("evt-computer-1", "run_finished",
                                            skill="quote", run_id="r7", result="failed", reason="sign_in")
    send_runtime = lambda: _report([{"e": "wf_fail", "fc": "auth_failure", "dur": 5}], "r7")
    for send in ((send_computer, send_runtime) if computer_first else (send_runtime, send_computer)):
        send()
    ends = [e for e in _trail("?limit=50") if e["action"] in ("run_finished", "run_failed", "run_ok")]
    assert len(ends) == 1
    # Either line counts as a failure for the "failed" filter.
    assert len(_trail("?outcome=failed")) == 1
