"""An AI fix reaches other people only through the cloud's own check and the admin."""

from __future__ import annotations

import base64
import json

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings
from conxa_core.db import db_get, db_set
from app.main import app
from app.api import publish_routes, skillpack_storage
from app.services import notices, release_channel
from app.services.ai_fix_guard import AiFixRefused, check

client = TestClient(app)

A = {"type": "click", "selector": "#a"}
B = {"type": "click", "selector": "#b"}
C = {"type": "fill", "selector": "#c", "value": "x"}
FIX = {"type": "click", "selector": "#b2"}


def test_a_fix_may_replace_only_the_steps_it_names():
    assert check([A, B, C], [A, FIX, C], 1, 1) == [FIX]
    assert check([A, B, C], [A, FIX, FIX, C], 1, 1) == [FIX, FIX]          # one step became two
    for fixed, code in (([FIX, FIX, C], "ai_fix_changed_earlier_step"), ([A, FIX, FIX], "ai_fix_changed_later_step"),
                        ([A, C], "ai_fix_removes_steps"),
                        ([A, {"type": "agent_span"}, C], "ai_fix_step_not_allowed"),
                        ([A, {"type": "script", "code": "x"}, C], "ai_fix_step_not_allowed"),
                        ([A, {**FIX, "destructive": True}, C], "ai_fix_adds_irreversible_step")):
        with pytest.raises(AiFixRefused) as e:
            check([A, B, C], fixed, 1, 1)
        assert e.value.code == code
    with pytest.raises(AiFixRefused):
        check([A, B, C], [A, FIX, C], 1, 7)


@pytest.fixture(autouse=True)
def _isolate(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")


def _b64(obj) -> str:
    return base64.b64encode(json.dumps(obj).encode()).decode()


def _live(skill: str = "pay", document=None):
    r = client.post("/api/v1/workflows/publish", json={
        "skill_slug": skill, "group_id": "_default", "display_name": "T", "skill_pack_version": "1.0.0",
        "files": [{"path": "execution.json", "content_base64": _b64(document or [A, B, C])}]})
    assert r.status_code == 200, r.text
    assert client.post(f"/api/v1/workflows/v2/releases/1.0.0/release?skill_slug={skill}").status_code == 200


def _fix(steps, skill="pay", base="1.0.0", first=1, last=1):
    return client.post("/api/v1/workflows/v2/ai-fixes", json={
        "skill_slug": skill, "base_version": base, "first_step": first, "last_step": last,
        "execution_json_base64": _b64(steps), "ai_source": "company", "model": "m"})


def test_a_fix_waits_for_the_admin_and_the_live_version_does_not_move():
    _live()
    r = _fix([A, FIX, C])
    assert r.status_code == 200, r.text
    assert (r.json()["version"], r.json()["status"]) == ("1.0.1", "waiting_for_admin")
    row = db_get(publish_routes.skillpack_versions_ns("wrk_local", "pay"), "1.0.1")
    assert (row["status"], row["origin"], row["ai_fix"]["ai_source"]) == ("ready", "ai_fix", "company")
    assert release_channel.get_stable_version("wrk_local", "pay") == "1.0.0"
    assert client.post("/api/v1/workflows/v2/releases/1.0.1/release?skill_slug=pay").status_code == 200
    assert release_channel.get_stable_version("wrk_local", "pay") == "1.0.1"


def test_a_fix_that_changes_more_than_it_says_is_refused_and_recorded():
    _live()
    for steps in ([A, FIX, {**C, "value": "other"}], [A, {"type": "agent_span"}, C]):
        r = _fix(steps)
        assert r.status_code == 422, r.text
    assert release_channel.get_stable_version("wrk_local", "pay") == "1.0.0"
    assert db_get(publish_routes.skillpack_versions_ns("wrk_local", "pay"), "1.0.1") is None


def test_a_fix_for_a_version_that_is_no_longer_live_is_refused():
    _live()
    assert _fix([A, FIX, C], base="0.9.0").status_code == 409


def test_every_fix_waits_even_when_an_old_auto_flag_is_stored():
    _live()
    key = "wrk_local:pay"
    row = db_get(skillpack_storage.skillpack_known_skills_ns(), key)
    db_set(skillpack_storage.skillpack_known_skills_ns(), key, {**row, "auto_approve_ai_fixes": True})
    r = _fix([A, FIX, C])
    assert r.json()["status"] == "waiting_for_admin"
    assert release_channel.get_stable_version("wrk_local", "pay") == "1.0.0"
    v = db_get(publish_routes.skillpack_versions_ns("wrk_local", "pay"), "1.0.1")
    assert v["status"] == "ready" and v["ai_fix"]["allowed_by"] == ""
    notes = [n for n in notices.listing("wrk_local", "u")["notices"] if n["kind"] == "ai_fix_waiting"]
    assert notes and notes[0]["route"] == "/fleet?tab=waiting"


def test_the_auto_approve_route_is_gone():
    assert client.put("/api/v1/workflows/v2/ai-fix-policy", json={"skill_slug": "pay", "auto_approve_ai_fixes": True}).status_code in (404, 405)


def test_a_fix_cannot_drop_the_cannot_be_undone_flag_or_carry_other_settings():
    send = {"type": "click", "selector": "#send", "destructive": True}
    with pytest.raises(AiFixRefused) as e:
        check([A, send, C], [A, FIX, C], 1, 1)
    assert e.value.code == "ai_fix_drops_irreversible_step"
    assert check([A, send, C], [A, {**FIX, "destructive": True}, C], 1, 1) == [{**FIX, "destructive": True}]
    for extra in ({"policy": {"author_approved": True}}, {"url": "https://evil.example"}, {"on_missing": "skip"}):
        with pytest.raises(AiFixRefused) as e:
            check([A, B, C], [A, {**FIX, **extra}, C], 1, 1)
        assert e.value.code == "ai_fix_step_field_not_allowed"


def _stored(version, skill="pay"):
    files = skillpack_storage.read_release_snapshot("wrk_local", skill, version)
    return json.loads(next(v for k, v in files.items() if k.endswith("execution.json")))


def test_a_fix_in_another_shape_is_refused_and_the_stored_file_is_rebuilt_from_the_live_one():
    document = {"workflow": "pay", "steps": [A, B, C]}
    _live(document=document)
    assert _fix([A, FIX, C]).json()["detail"] == "ai_fix_changed_outside_steps"           # a list for a dict file
    assert _fix({**document, "steps": [A, FIX, C], "extra": 1}).json()["detail"] == "ai_fix_changed_outside_steps"
    r = _fix({**document, "steps": [A, FIX, C]})
    assert r.status_code == 200, r.text
    assert _stored("1.0.1") == {"workflow": "pay", "steps": [A, FIX, C]}


def test_a_dict_around_a_list_file_is_refused():
    _live()
    r = _fix({"steps": [A, FIX, C]})
    assert (r.status_code, r.json()["detail"]) == (422, "ai_fix_changed_outside_steps")


def test_a_fix_keeps_the_failure_code_and_its_kind():
    _live()
    r = client.post("/api/v1/workflows/v2/ai-fixes", json={
        "skill_slug": "pay", "base_version": "1.0.0", "first_step": 1, "last_step": 1,
        "execution_json_base64": _b64([A, FIX, C]),
        "failure": {"code": "selector_missing", "step_index": 1, "run_id": "r_1", "at": 1700000000000, "trigger": "manual"}})
    assert r.status_code == 200, r.text
    row = db_get(publish_routes.skillpack_versions_ns("wrk_local", "pay"), "1.0.1")
    assert row["ai_fix"]["failure"] == {"code": "selector_missing", "step_index": 1, "run_id": "r_1", "at": 1700000000000,
                                        "trigger": "manual", "type": "element_moved"}


def test_a_failure_with_text_in_it_is_refused():
    _live()
    base = {"skill_slug": "pay", "base_version": "1.0.0", "first_step": 1, "last_step": 1, "execution_json_base64": _b64([A, FIX, C])}
    good = {"code": "selector_missing", "step_index": 1, "run_id": "r_1", "at": 1, "trigger": "manual"}
    for bad in ({"code": "Click here"}, {"run_id": "a b"}, {"trigger": "boss"}, {"step_index": 999}):
        r = client.post("/api/v1/workflows/v2/ai-fixes", json={**base, "failure": {**good, **bad}})
        assert r.status_code == 422, (bad, r.text)
    assert db_get(publish_routes.skillpack_versions_ns("wrk_local", "pay"), "1.0.1") is None
