"""Build Studio's LLM call dispatcher.

The compile pipeline (recorder/compiler/selector generators) calls call_llm()
for every LLM task. Build Studio has no provider keys of its own — it always
routes through whatever router is installed via conxa_core.llm.set_router()
(the cloud-proxy client, wired at startup by backend.py). The shared
conxa_core.llm.client module holds the OpenAI-compatible HTTP/prompt-building
engine that the cloud's concrete provider router uses to actually call LLM
providers on the pipeline's behalf.
"""

from __future__ import annotations

from typing import Any

from conxa_core.llm.client import carries_images


def call_llm(
    task: str,
    payload: dict[str, Any],
    timeout_ms: int,
    *,
    error_detail: list[str] | None = None,
) -> dict[str, Any] | None:
    """Route all LLM calls through the multi-provider router. No legacy fallback.

    Raises RuntimeError if no providers are configured (via router).
    """
    from conxa_core.llm import get_router
    router = get_router()
    if carries_images(task, payload):
        return router.route_vision(task, payload, timeout_ms, error_detail=error_detail)
    return router.route_text(task, payload, timeout_ms, error_detail=error_detail)


def stream_llm(
    task: str,
    payload: dict[str, Any],
    timeout_ms: int,
    *,
    on_delta: Any,
    error_detail: list[str] | None = None,
) -> dict[str, Any] | None:
    """Same routing as call_llm(), but for a task whose reply should stream to the caller as it
    generates — `on_delta(text_chunk)` fires for each piece of text as it arrives. Only
    `copilot_reply` uses this today; every other task keeps the blocking call_llm() path."""
    from conxa_core.llm import get_router
    router = get_router()
    if carries_images(task, payload):
        return router.route_vision(task, payload, timeout_ms, error_detail=error_detail, on_delta=on_delta)
    return router.route_text(task, payload, timeout_ms, error_detail=error_detail, on_delta=on_delta)
