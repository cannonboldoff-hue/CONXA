"""AI limits per person and channel, and the per-compile record of what the models used."""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from conxa_core.config import settings

from app.api import llm_proxy_routes
from app.llm.router import usage_report
from app.main import app
from app.services import access, usage_reports
from app.services.entitlements import current_entitlements
from app.services.saas import Principal, upsert_billing

client = TestClient(app)
STUDIO = {"X-Conxa-Client": "build-studio"}
ADMIN = Principal(user_id="user_local", workspace_id="wrk_local", workspace_slug="local", workspace_name="Local")


class _Router:
    """Stands in for the provider pool and reports token counts the way a provider does."""

    def __init__(self, usage: bool = True):
        self.usage = usage

    def route_text(self, task, payload, timeout_ms, **kwargs):
        if self.usage:
            usage_report.get().append(
                {"model": "deepseek/deepseek-v4.1-flash-1017", "input_tokens": 1000, "output_tokens": 300, "reasoning_tokens": 200}
            )
        if kwargs.get("on_delta"):
            kwargs["on_delta"]("hello")
        return {"text": "hello"}

    route_vision = route_text


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(llm_proxy_routes, "get_router", lambda: _Router())
    upsert_billing("wrk_local", {"plan": "starter"})


def _call(path: str = "text", usage_class: str = "ai_credits", headers: dict | None = None):
    return client.post(
        f"/api/v1/llm/proxy/{path}",
        json={"task": "copilot_reply", "payload": {"prompt": "hi"}, "usage_class": usage_class},
        headers={**STUDIO, **(headers or {})},
    )


def test_provider_counts_are_metered_not_the_estimate():
    assert _call().status_code == 200
    assert current_entitlements(ADMIN)["meters"]["ai_usage_credits"]["used"] == 1300
    rows = usage_reports.breakdown("wrk_local", "channel")["rows"]
    assert rows == [{"key": "studio", "tokens": 1300}]


def test_compile_calls_are_recorded_per_compile_and_not_taken_from_the_allowance():
    headers = {"X-Conxa-Compile": "cmp_1", "X-Conxa-Workflow": "wf_9", "X-Conxa-Group": "grp"}
    assert _call("text", "compile", headers).status_code == 200
    assert _call("vision", "compile", headers).status_code == 200
    record = usage_reports.get_compile("wrk_local", "cmp_1")
    assert record["workflow_id"] == "wf_9" and record["group_id"] == "grp"
    assert record["text"]["input_tokens"] == 1000 and record["text"]["reasoning_tokens"] == 200
    assert record["multimodal"]["calls"] == 1 and record["multimodal"]["model"] == "deepseek/deepseek-v4.1-flash-1017"
    assert record["est_cost_usd"] > 0 and "includes_estimates" not in record
    assert current_entitlements(ADMIN)["meters"]["ai_usage_credits"]["used"] == 0
    listed = client.get("/api/v1/usage/compiles?workflow_id=wf_9").json()["compiles"]
    assert [r["compile_id"] for r in listed] == ["cmp_1"]


def test_channel_limit_set_by_the_admin_blocks_blocking_and_streaming_calls():
    access.save_settings("wrk_local", {"channel_limits": {"studio": 1}})
    for path in ("text", "text/stream"):
        res = _call(path)
        assert res.status_code == 402, res.text
        assert res.json()["detail"] == "ai_channel_limit_exceeded"
    assert _call("text", "compile").status_code == 200  # compiling is paid by compile credits


def test_personal_limit_blocks_only_that_person():
    who = ADMIN.user_id
    access._save_person("wrk_local", access._new_person(who, ai_monthly_limit=1))
    with pytest.raises(Exception) as blocked:
        usage_reports.ensure_ai_allowed("wrk_local", who, "studio", 10)
    assert "ai_user_limit_exceeded" in str(blocked.value)
    usage_reports.ensure_ai_allowed("wrk_local", "someone@else.test", "studio", 10)


def test_every_pool_takes_its_model_from_env_and_defaults_to_openrouter(monkeypatch):
    from conxa_core.config import Settings

    for tier in ("STANDARD", "ENTERPRISE"):
        monkeypatch.setenv(f"LLM_{tier}_API_KEYS", "k")
        monkeypatch.setenv(f"LLM_{tier}_MULTIMODAL_MODEL", "vendor/model")
    pools = Settings(_env_file=None).enabled_llm_providers()
    assert {p.pool for p in pools} >= {"standard", "enterprise"}
    assert {p.text_model for p in pools if p.pool in ("standard", "enterprise")} == {"vendor/model"}
    assert {p.endpoint for p in pools} == {"https://openrouter.ai/api/v1"}


def test_video_analysed_before_the_compile_is_folded_into_it():
    usage_reports.add_compile_call(
        "wrk_local", "rec_s1", "video", model="pegasus1.6", input_tokens=0, output_tokens=400, seconds=90,
    )
    usage_reports.start_compile("wrk_local", "cmp_s1", who="u", workflow_id="wf", session_id="s1")
    record = usage_reports.get_compile("wrk_local", "cmp_s1")
    assert record["video"]["seconds"] == 90 and record["video"]["output_tokens"] == 400
    assert [r["compile_id"] for r in usage_reports.compiles("wrk_local")] == ["cmp_s1"]


def test_my_usage_counts_only_my_builds_and_ai_credits():
    assert _call().status_code == 200  # 1300 credits, mine
    usage_reports.record("wrk_local", "someone_else", "studio", input_tokens=5000, output_tokens=0)
    for who, cid in ((ADMIN.user_id, "cmp_mine"), ("someone_else", "cmp_other")):
        usage_reports.start_compile("wrk_local", cid, who=who, workflow_id="wf")
        usage_reports.finish_compile("wrk_local", cid, "commit")
    mine = client.get("/api/v1/usage/me", headers=STUDIO).json()
    assert mine["builds_used"] == 1 and mine["ai_credits_used"] == 1300


def test_person_workflow_and_group_views_count_the_allowance_only_so_they_agree_with_the_meter():
    """UX-41: "By person" showed 0.9M while the allowance meter said 0.5M: compiling was added to the people only."""
    headers = {"X-Conxa-Compile": "cmp_1", "X-Conxa-Workflow": "wf_9", "X-Conxa-Group": "grp"}
    assert _call().status_code == 200
    assert _call("text", "compile", headers).status_code == 200
    used = current_entitlements(ADMIN)["meters"]["ai_usage_credits"]["used"]
    people = usage_reports.breakdown("wrk_local", "user")["rows"]
    assert sum(r["tokens"] for r in people) == used == 1300
    assert usage_reports.breakdown("wrk_local", "workflow")["rows"] == []
    assert usage_reports.breakdown("wrk_local", "group")["rows"] == []
    assert {r["key"] for r in usage_reports.breakdown("wrk_local", "channel")["rows"]} == {"studio", "compile"}
