"""Who used the AI, where, and on what: per-person limits, monthly rollups and one record per compile.

The organization's pool is still counted by ``entitlements``. This adds the limits an admin
sets on a person or a channel, and the breakdowns the Usage page shows. Compile calls are
paid for by Compile Credits: they are recorded here and never taken from the AI allowance.

Channels: ``studio`` (Builder chat and workflow edits), ``chat`` (the Running AI: chat and
reading a list), ``compile``. A job on the company's own AI is not metered here.
"""

from __future__ import annotations

import time
from typing import Any

from conxa_core.db import db_list
from conxa_core.workspace import workspace_dir_slug

from app.services import access
from app.services.entitlements import EntitlementError, _locked_store, usage_window_for_billing
from app.services.saas import billing_for_workspace

_ROLLUP = "ai_usage"
_COMPILES = "compile_usage"

CHANNELS = ("studio", "chat", "compile")

# USD per 1M tokens (input, output) and per video hour, checked 2026-11-28. See docs/cost_model.md.
_DEFAULT_TOKEN_PRICE = (0.364, 17.49)
_VIDEO_TOKEN_PRICE = (0.0, 7.50)
_VIDEO_USD_PER_HOUR = 1.75


def _ns(base: str, workspace_id: str) -> str:
    return f"{base}__{workspace_dir_slug(workspace_id)}"


def period_for(workspace_id: str) -> str:
    return usage_window_for_billing(billing_for_workspace(workspace_id))[0]


def _rollup_key(period: str, who: str) -> str:
    return f"{period}|{who}"


def person_usage(workspace_id: str, who: str, period: str | None = None) -> dict[str, Any]:
    period = period or period_for(workspace_id)
    with _locked_store(f"ai-usage:{workspace_id}") as store:
        row = store.get(_ns(_ROLLUP, workspace_id), _rollup_key(period, who))
    return row if isinstance(row, dict) else {}


def _channel_used(workspace_id: str, channel: str, period: str) -> int:
    return sum(
        int((r.get("by_channel") or {}).get(channel, 0))
        for r in db_list(_ns(_ROLLUP, workspace_id))
        if isinstance(r, dict) and r.get("period") == period
    )


def ensure_ai_allowed(workspace_id: str, who: str, channel: str, estimate: int) -> None:
    """The admin's own limits (the organization pool is checked separately). Compile is exempt."""
    if channel == "compile":
        return
    person = access.get_person(workspace_id, who) or {}
    org_limit = (access.get_settings(workspace_id).get("channel_limits") or {}).get(channel)
    own_total = person.get("ai_monthly_limit")
    own_channel = (person.get("channel_limits") or {}).get(channel)
    if org_limit is None and own_total is None and own_channel is None:
        return
    period = period_for(workspace_id)
    mine = person_usage(workspace_id, who, period)
    used_total = sum(v for k, v in (mine.get("by_channel") or {}).items() if k != "compile")
    if own_total is not None and used_total + estimate > int(own_total):
        raise EntitlementError("ai_user_limit_exceeded", 402)
    if own_channel is not None and int((mine.get("by_channel") or {}).get(channel, 0)) + estimate > int(own_channel):
        raise EntitlementError("ai_user_limit_exceeded", 402)
    if org_limit is not None and _channel_used(workspace_id, channel, period) + estimate > int(org_limit):
        raise EntitlementError("ai_channel_limit_exceeded", 402)


def _add(bucket: dict[str, int], key: str, tokens: int) -> None:
    if key:
        bucket[key] = int(bucket.get(key, 0)) + tokens


def record(
    workspace_id: str, who: str, channel: str, *, input_tokens: int, output_tokens: int,
    workflow_id: str = "", group_id: str = "",
) -> None:
    period = period_for(workspace_id)
    tokens = max(0, input_tokens) + max(0, output_tokens)
    with _locked_store(f"ai-usage:{workspace_id}") as store:
        ns = _ns(_ROLLUP, workspace_id)
        row = store.get(ns, _rollup_key(period, who))
        row = row if isinstance(row, dict) else {"period": period, "who": who}
        # What a compile used is its own record ("What each compile used") and is not part of the AI allowance: the
        # person, workflow and group views count the allowance only, so they agree with the meter (UX-41).
        for bucket, key in (("by_channel", channel), ("by_workflow", workflow_id), ("by_group", group_id)):
            if bucket != "by_channel" and channel == "compile":
                continue
            row.setdefault(bucket, {})
            _add(row[bucket], key, tokens)
        store.set(ns, _rollup_key(period, who), row)


def breakdown(workspace_id: str, by: str, period: str | None = None) -> dict[str, Any]:
    period = period or period_for(workspace_id)
    totals: dict[str, int] = {}
    for row in db_list(_ns(_ROLLUP, workspace_id)):
        if not isinstance(row, dict) or row.get("period") != period:
            continue
        channels = row.get("by_channel") or {}
        if by == "user":
            _add(totals, str(row.get("who") or "unknown"), sum(v for k, v in channels.items() if k != "compile"))
        else:
            for key, tokens in (row.get({"channel": "by_channel", "group": "by_group"}.get(by, "by_workflow")) or {}).items():
                _add(totals, key, tokens)
    rows = [{"key": k, "tokens": v} for k, v in sorted(totals.items(), key=lambda kv: -kv[1]) if v > 0]
    if by == "user":   # the person's name beside the address, when the company's list has one (BUG-09)
        from app.services import access

        named = {str(p.get("email")): str(p.get("name") or "").strip() for p in access.list_people(workspace_id)}
        named.update({str(p.get("user_id")): str(p.get("name") or "").strip() for p in access.list_people(workspace_id) if p.get("user_id")})
        for r in rows:
            if named.get(r["key"]):
                r["name"] = named[r["key"]]
    return {"period": period, "by": by, "rows": rows}


# ── one record per compile ──────────────────────────────────────────────────


def _estimate_cost(row: dict[str, Any]) -> float:
    total = 0.0
    for part in ("text", "multimodal", "video"):
        bucket = row.get(part) or {}
        price_in, price_out = _VIDEO_TOKEN_PRICE if part == "video" else _DEFAULT_TOKEN_PRICE
        total += (bucket.get("input_tokens", 0) * price_in + bucket.get("output_tokens", 0) * price_out) / 1e6
    total += (row.get("video") or {}).get("seconds", 0) * _VIDEO_USD_PER_HOUR / 3600
    return round(total, 4)


def _update_compile(workspace_id: str, compile_id: str, change: Any) -> None:
    compile_id = str(compile_id or "").strip()[:256]
    if not compile_id:
        return
    with _locked_store(f"compile-usage:{workspace_id}:{compile_id}") as store:
        ns = _ns(_COMPILES, workspace_id)
        row = store.get(ns, compile_id)
        row = row if isinstance(row, dict) else {"compile_id": compile_id, "started_at": time.time()}
        change(row)
        row["est_cost_usd"] = _estimate_cost(row)
        store.set(ns, compile_id, row)


def start_compile(
    workspace_id: str, compile_id: str, *, who: str, workflow_id: str, group_id: str = "", session_id: str = "",
) -> None:
    # Video analysis of the recording happened before this compile; show it with the first compile of it.
    video = None
    if session_id:
        recording = get_compile(workspace_id, f"rec_{session_id}")
        if recording and recording.get("video") and not recording.get("folded_into"):
            video = recording["video"]
            _update_compile(workspace_id, f"rec_{session_id}", lambda row: row.update(folded_into=compile_id))

    def change(row: dict[str, Any]) -> None:
        row.update(who=who, workflow_id=workflow_id, group_id=group_id or row.get("group_id", ""))
        if video:
            row["video"] = video

    _update_compile(workspace_id, compile_id, change)


def finish_compile(workspace_id: str, compile_id: str, outcome: str) -> None:
    _update_compile(workspace_id, compile_id, lambda row: row.update(outcome=outcome, finished_at=time.time()))


def add_compile_call(
    workspace_id: str, compile_id: str, part: str, *, model: str, input_tokens: int, output_tokens: int,
    reasoning_tokens: int = 0, seconds: float = 0.0, estimated: bool = True, workflow_id: str = "",
    group_id: str = "", who: str = "",
) -> None:
    """``part`` is "text", "multimodal" (screenshots) or "video"."""

    def change(row: dict[str, Any]) -> None:
        bucket = row.setdefault(part, {"calls": 0, "input_tokens": 0, "output_tokens": 0, "reasoning_tokens": 0})
        bucket["calls"] += 1
        bucket["model"] = model or bucket.get("model", "")
        bucket["input_tokens"] += max(0, input_tokens)
        bucket["output_tokens"] += max(0, output_tokens)
        bucket["reasoning_tokens"] += max(0, reasoning_tokens)
        if seconds:
            bucket["seconds"] = round(bucket.get("seconds", 0.0) + seconds, 2)
        if estimated:
            row["includes_estimates"] = True
        for key, value in (("workflow_id", workflow_id), ("group_id", group_id), ("who", who)):
            if value and not row.get(key):
                row[key] = value

    _update_compile(workspace_id, compile_id, change)


def compiles(
    workspace_id: str, *, workflow_id: str = "", group_id: str = "", who: str = "", limit: int = 100
) -> list[dict[str, Any]]:
    wanted = {"workflow_id": workflow_id, "group_id": group_id, "who": who}
    rows = [
        r for r in db_list(_ns(_COMPILES, workspace_id))
        if isinstance(r, dict) and not r.get("folded_into")
        and all(not v or r.get(k) == v for k, v in wanted.items())
    ]
    rows.sort(key=lambda r: float(r.get("started_at") or 0), reverse=True)
    return rows[:limit]


def get_compile(workspace_id: str, compile_id: str) -> dict[str, Any] | None:
    with _locked_store(f"compile-usage:{workspace_id}:{compile_id}") as store:
        row = store.get(_ns(_COMPILES, workspace_id), compile_id)
    return row if isinstance(row, dict) else None
