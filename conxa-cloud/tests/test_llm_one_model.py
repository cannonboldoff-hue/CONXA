"""One multimodal model per provider entry (owner, 2026-12-20): no separate text or screenshot model anywhere."""

from __future__ import annotations

import json
from threading import Lock

import pytest

from conxa_core.llm.client import carries_images
from conxa_core.llm.router import LLMRouter, PoolEntry


@pytest.mark.parametrize("task, payload, pictures", [
    ("anchor_vision", {}, True), ("execute_chat", {}, True), ("intent_generation", {}, False),
    ("copilot_diagnose", {}, False), ("copilot_reply", {"image_base64": "x"}, True),
])
def test_which_calls_go_the_screenshot_way(task, payload, pictures):
    assert carries_images(task, payload) is pictures


def test_text_and_screenshot_calls_use_the_same_model(monkeypatch):
    router = LLMRouter.__new__(LLMRouter)
    router.pool = [PoolEntry(provider="p", endpoint="https://ai.example/v1", api_key="k", model="one-model")]
    router.cooldown_secs, router.max_retries, router.wait_ceiling_secs, router.total_budget_secs = 60, 1, 0.0, 75.0
    router._request_counter, router._last_lru_index, router._lru_lock = 0, -1, Lock()
    sent = []

    def stop(req, timeout=None):
        sent.append(json.loads(req.data)["model"])
        raise TimeoutError("stop after reading the request")

    monkeypatch.setattr("conxa_core.llm.router.request.urlopen", stop)
    router.route_text("copilot_diagnose", {}, 5_000)
    router.route_vision("copilot_diagnose", {"image_base64": "abc"}, 5_000)
    assert sent == ["one-model", "one-model"]
