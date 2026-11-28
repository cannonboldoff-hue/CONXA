"""Model-specific request fields live in one table, and every task's output ceiling in another."""
from __future__ import annotations

from app.llm.router import _model_request_extras
from conxa_core.llm.client import TASK_OUTPUT_BUDGET, _openai_body_dict


def test_kimi_on_openrouter_prefers_one_provider_and_falls_back_to_the_next() -> None:
    extras = _model_request_extras("https://openrouter.ai/api/v1", "moonshotai/Kimi-K3")
    assert extras["reasoning"] == {"enabled": True}
    assert extras["provider"] == {
        "only": ["sail-research/fp4", "moonshotai"],
        "order": ["sail-research/fp4", "moonshotai"],
        "allow_fallbacks": True,
    }


def test_compile_tasks_keep_reasoning_short_and_chat_tasks_do_not() -> None:
    url, model = "https://openrouter.ai/api/v1", "moonshotai/kimi-k3"
    assert _model_request_extras(url, model, "workflow_review")["reasoning"] == {"enabled": True, "effort": "low"}
    for chat in ("copilot_reply", "execute_chat", "studio_chat_reply"):
        assert _model_request_extras(url, model, chat)["reasoning"] == {"enabled": True}


def test_other_models_and_hosts_get_nothing_extra() -> None:
    assert _model_request_extras("https://openrouter.ai/api/v1", "some/other-model") == {}
    assert _model_request_extras("https://api.groq.com/openai/v1", "kimi-k3") == {}


def test_budget_table_feeds_the_request_body() -> None:
    body = _openai_body_dict("timeline_understanding", {"model": "m", "messages": []}, json_mode=False)
    assert body["max_tokens"] == TASK_OUTPUT_BUDGET["timeline_understanding"] == 16384
    unlisted = _openai_body_dict("some_new_task", {"model": "m", "messages": []}, json_mode=False)
    assert "max_tokens" not in unlisted
