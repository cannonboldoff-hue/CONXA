"""High-level LLM helper for the compile-time workflow review.

Wraps conxa_compile.llm.client.call_llm with task-specific helpers.
call_llm internally uses the multi-provider router (if available) or falls back to single-endpoint config.
"""

from __future__ import annotations

from typing import Any

from conxa_core.config import settings
from conxa_core.llm.client import TRUNCATED_MARKER
from conxa_compile.llm.client import call_llm
from services.llm_proxy_client import CloudUnreachable


def _call_llm_or_none(task: str, payload: dict[str, Any], timeout_ms: int, *, error_detail: list[str] | None) -> dict[str, Any] | None:
    """call_llm, but an infra failure (ProxyUnavailable/CloudUnreachable — the
    proxy client and cloud router already retried/failed-over before raising)
    degrades to None like every other failure mode these functions document,
    instead of propagating past callers that don't expect an exception here."""
    try:
        data = call_llm(task, payload, timeout_ms, error_detail=error_detail)
        if data and data.pop("_truncated", False) and error_detail is not None:
            error_detail.append(TRUNCATED_MARKER)
        return data
    except CloudUnreachable:
        if error_detail is not None:
            error_detail.append("cloud_unreachable")
        return None


def infer_workflow_review(
    *,
    steps: list[dict[str, Any]],
    page_urls: list[str],
    sibling_bindings: dict[str, list[str]],
    model: str | None = None,
    error_detail: list[str] | None = None,
    task_description: str = "",
    review_inputs: dict[str, Any] | None = None,
    loop_candidates: list[dict[str, Any]] | None = None,
    understanding: dict[str, Any] | None = None,
    retry: str = "",
    window: dict[str, Any] | None = None,
) -> dict[str, Any] | None:
    """Single multimodal whole-workflow LLM call producing BOTH the workflow
    intent graph (goal + per-step intent) AND BUILD-25's compile-time review
    suggestions — merges what used to be two text-only calls
    (workflow_intent, workflow_semantics) into one. Each step in `steps` may
    carry `image_base64`/`image_mime` (the frame the vision-anchor stage
    already chose for that step) alongside its text context. Never selectors,
    never a change to compiled behavior.

    BUILD-55: the same call also answers the description check (`review_inputs`:
    candidate values + how the run ends, asked only when there is a description)
    and writes the wording for download-then-upload loop suggestions
    (`loop_candidates`), so neither is a call of its own."""
    payload = {
        "task": "workflow_review",
        "model": model,
        "input": {
            "steps": steps,
            "page_urls": page_urls,
            "sibling_bindings": sibling_bindings,
            **({"task_description": task_description} if task_description else {}),
            **({"candidates": review_inputs["candidates"], "ends_with_checks": review_inputs.get("ends_with_checks") or []}
               if task_description and review_inputs and review_inputs.get("candidates") else {}),
            **({"loop_candidates": loop_candidates} if loop_candidates else {}),
            # What the pre-compile check already settled, and (retry) why the last reply was not usable.
            **({"understanding": understanding} if understanding else {}),
            **({"retry": retry} if retry else {}),
            # A long workflow is sent in windows (see workflow_review.py): this window's place in
            # it, and what the earlier windows already said, so wording stays consistent.
            **({"window": window} if window else {}),
        },
    }
    data = _call_llm_or_none(
        "workflow_review",
        payload,
        settings.llm_vision_timeout_ms,
        error_detail=error_detail,
    )
    if data is None:
        return None
    # A field of the wrong type (the model answered a sentence where an object belongs) is dropped on its own:
    # dict("a sentence") raises, and list("a sentence") quietly becomes a list of letters.
    return {
        "goal": str(data.get("goal") or ""),
        "steps": _as_list(data.get("steps")),
        "decision_points": _as_list(data.get("decision_points")),
        "expected_end_state": _as_dict(data.get("expected_end_state")),
        "suggestions": _as_list(data.get("suggestions")),
        "effects": _as_list(data.get("effects")),
        "understanding": dict(data["understanding"]) if isinstance(data.get("understanding"), dict) else None,
        "loop_copy": [r for r in _as_list(data.get("loop_copy")) if isinstance(r, dict)],
    }


def _as_dict(value: Any) -> dict[str, Any]:
    return dict(value) if isinstance(value, dict) else {}


def _as_list(value: Any) -> list[Any]:
    return list(value) if isinstance(value, list) else []


def check_step_effects(items: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """``{ref: {"changes": "yes"|"no"|"unsure", "reason": str}}`` for compiler/second_opinion.py::check_effects.
    Empty when the call fails, which the caller reads as "cannot be undone". An answer that cannot be tied to one
    press is "unsure": two answers for a press cancel each other, and an answer for a press that was not asked about
    belongs to one that has none. A press left without a usable answer is asked about once more, by itself: a reply that
    mixed up its names said "cannot be undone" about buttons that only open a form (PG-24). Never when one of the answers
    that could not be placed was anything but "no": it may be about this very press, and a second "no" must not undo it."""
    out, only_no = _ask_step_effects(items)
    left = [i for i in items if (out.get(str(i["ref"])) or _UNMATCHED) is _UNMATCHED]
    if left and out and only_no:   # a call that failed outright is not made again here
        out.update(_ask_step_effects(left)[0])
    return out


_UNMATCHED = {"changes": "unsure", "reason": "the answer could not be matched to this step"}


def _ask_step_effects(items: list[dict[str, Any]]) -> tuple[dict[str, dict[str, Any]], bool]:
    """The answers by press, and whether every answer that could not be tied to one press said "no"."""
    data = _call_llm_or_none("effect_check", {"task": "effect_check", "input": {"presses": items}},
                             settings.llm_vision_timeout_ms, error_detail=None)
    asked = {str(i["ref"]) for i in items}
    unsure = _UNMATCHED
    out: dict[str, dict[str, Any]] = {}
    given: dict[str, list[Any]] = {}
    for a in _as_list((data or {}).get("answers")):
        if not isinstance(a, dict):
            continue
        ref = str(a.get("ref"))
        given.setdefault(ref, []).append(a.get("changes"))
        out[ref] = unsure if ref in out else a
    stray = any(ref not in asked for ref in given)
    only_no = all(said == "no" for ref, all_said in given.items() if ref not in asked or len(all_said) > 1 for said in all_said)
    return {**{ref: unsure for ref in asked if stray}, **{ref: a for ref, a in out.items() if ref in asked}}, only_no
