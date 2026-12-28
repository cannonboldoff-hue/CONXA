"""The compile report a person reads about each step."""

from __future__ import annotations

from typing import Any

from conxa_compile.compiler.action_policy import recovery_enabled_for_action
from conxa_compile.compiler.selector_score import has_usable_unique_signal
from conxa_core.models.skill_spec import SkillStep


def _signal_rows(step: SkillStep) -> list[dict[str, Any]]:
    bundle = getattr(step, "identity_bundle", None)
    return [
        {
            "durability": getattr(sig, "durability", 0.0),
            "unique_at_compile": getattr(sig, "unique_at_compile", False),
        }
        for sig in (getattr(bundle, "signals", None) or [])
    ]


def _build_compile_report(
    steps: list[SkillStep], *, degraded: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    """Aggregate per-step selector confidence + LLM router stats into a single report.

    Status:
    - "ok" if all confidence >= 0.90 and no warnings, and nothing degraded
    - "review_needed" if any step is less certain, or an optional pass genuinely failed
      (see `degraded`) — a reviewer should look, but nothing here blocks the compile
    - "failed" only if a step has no unique, lasting way to find its element (or no selector)

    `degraded`: entries for an optional, non-primary pass (second opinion, vision-anchor
    prefetch, …) that failed outright rather than being cleanly disabled or finding
    nothing — each `{"pass": str, "reason": str, "detail": str}`. This is metadata about
    the report only; it never changes a compiled step's target/selectors/identity_bundle,
    so the Key Invariant that the LLM never writes selector strings on the primary path is
    unaffected. Its only effect is that a genuine failure is no longer indistinguishable
    from a disabled pass in the report a reviewer sees.
    """
    step_reports: list[dict[str, Any]] = []
    min_confidence = 1.0
    has_warnings = False
    steps_without_unique = 0

    for i, step in enumerate(steps):
        target = step.target or {}
        selector = str(target.get("primary_selector") or "")

        if not recovery_enabled_for_action(step.action):
            # Steps like scroll/navigate/wait/frame_enter/frame_exit have no element to select —
            # there's nothing here to score. Without this, an empty target reads as
            # selector_confidence=0.0 and both drags min_confidence to 0% and raises a spurious
            # "low_selector_confidence"/"empty_selector" warning on a step that was never
            # supposed to have a selector in the first place.
            step_reports.append({
                "index": i,
                "intent": step.intent,
                "selector": selector,
                "confidence": None,
                "source": str(target.get("selector_source") or "heuristic"),
                "reasoning": "",
                "input_binding": step.input_binding,
                "warnings": [],
            })
            continue

        confidence = float(target.get("selector_confidence") or 0.0)
        source = str(target.get("selector_source") or "heuristic")
        rationale = str(target.get("selector_rationale") or "")

        signal_rows = _signal_rows(step)
        # A step whose bundle was saved is judged on whether its element can be found uniquely;
        # one with no bundle (older packages) is still judged on its confidence number.
        no_unique = (not has_usable_unique_signal(signal_rows)) if signal_rows else confidence < 0.75
        if no_unique:
            steps_without_unique += 1

        warnings: list[dict[str, str]] = []
        if (no_unique if signal_rows else confidence < 0.50):
            warnings.append({
                "code": "low_selector_confidence",
                "message": f"Selector confidence {confidence:.2f} is below 0.50 — runtime may need to fall back to vision recovery",
            })
            has_warnings = True

        if not selector:
            warnings.append({
                "code": "empty_selector",
                "message": "No selector could be generated — step may fail at runtime",
            })
            has_warnings = True
            steps_without_unique += 1

        if confidence < min_confidence:
            min_confidence = confidence

        step_reports.append({
            "index": i,
            "intent": step.intent,
            "selector": selector,
            "confidence": round(confidence, 3),
            "source": source,
            "reasoning": rationale,
            "input_binding": step.input_binding,
            "warnings": warnings,
        })

    degraded_list = list(degraded or [])

    # "failed" means a step has no unique, lasting way to find its element (or no selector at all);
    # a step that is merely less certain is "review_needed".
    if steps_without_unique:
        status = "failed"
    elif min_confidence >= 0.90 and not has_warnings and not degraded_list:
        status = "ok"
    else:
        status = "review_needed"

    from conxa_core.llm import get_router
    router = get_router()
    if hasattr(router, "pool"):
        if not router.pool:
            raise RuntimeError(
                "LLM router has no providers configured. Compile cannot produce a "
                "trustworthy report without LLM verification. Set at least one "
                "*_API_KEYS + *_ENABLED=true in .env."
            )
        router_stats = router.stats()
    else:
        # Proxy client (Build Studio) — no local provider pool; stats not applicable.
        router_stats = {"provider": "cloud_proxy"}

    report: dict[str, Any] = {
        "status": status,
        "steps_total": len(steps),
        "steps_with_warnings": sum(1 for sr in step_reports if sr["warnings"]),
        "min_confidence": round(min_confidence, 3),
        "steps": step_reports,
        "llm_router_stats": router_stats,
    }
    if degraded_list:
        report["degraded"] = degraded_list
    return report
