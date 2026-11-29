"""Every task's output ceiling lives in one table."""
from __future__ import annotations

from conxa_core.llm.client import TASK_OUTPUT_BUDGET, _openai_body_dict


def test_budget_table_feeds_the_request_body() -> None:
    body = _openai_body_dict("timeline_understanding", {"model": "m", "messages": []}, json_mode=False)
    assert body["max_tokens"] == TASK_OUTPUT_BUDGET["timeline_understanding"] == 16384
    unlisted = _openai_body_dict("some_new_task", {"model": "m", "messages": []}, json_mode=False)
    assert "max_tokens" not in unlisted
