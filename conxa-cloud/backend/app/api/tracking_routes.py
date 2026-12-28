"""Telemetry ingestion and query routes for company-scoped tracking.

POST /api/v1/tracking/{company}/events     — called by runtime, HMAC-authenticated
POST /api/v1/tracking/{company}/events  — same ingest endpoint for v1 API bases
GET  /api/v1/tracking/{company}/runs    — paginated run summaries (Clerk-authenticated)
GET  /api/v1/tracking/{company}/runs/{run_id} — single run event timeline

Aggregation logic lives in ``app.services.tracking``.
"""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request

from conxa_core.db import db_append, db_get, db_list_kv
from app.api.deps import current_principal, entitlement_http_error, own_workspace_slug
from app.api.product_ownership import validate_installer_version
from app.services import agent_auth
from app.services.failure_types import kind_of
from app.services.entitlements import ensure_ops_tier
from app.services.rbac import require_admin
from app.services.saas import Principal, record_audit
from app.services.tracking import (
    PolicyValidationError,
    _batches_for_principal,
    _cap_events,
    _drift_review_queue,
    _pre_exec_drift_queue,
    _run_summary,
    _tracking_company_rows,
    _tracking_diagnostics,
    _verify_chain_link,
    _verify_token,
    _visible_run_records,
    read_governance_policy,
    write_governance_policy,
)
from app.services import mailer, saas, tracking_analytics

router = APIRouter(prefix="/tracking", tags=["tracking"])
# Versioned equivalent of the ingest route below, nested under /workflows — see
# publish_routes.py for the sibling publish/delta endpoints.
versioned_router = APIRouter(prefix="/workflows", tags=["tracking"])


def _audit_runs(report: dict[str, Any]) -> None:
    """A finished run becomes an audit entry: who, which computer, which workflow, how it ended.
    The report comes from the computer, so it is as trustworthy as that computer; only codes and
    numbers are taken from it."""
    ends = [e for e in report["events"] if isinstance(e, dict) and e.get("e") in ("wf_ok", "wf_fail")]
    # A scheduled run has no app open to say it started, so its own report does (PA-13).
    started = any(isinstance(e, dict) and e.get("e") == "wf_start" and e.get("trig") == "scheduled" for e in report["events"])
    if not ends and not started:
        return
    workspace_id = str(report.get("workspace_id") or "")
    who = agent_auth.find_install(workspace_id, str(report.get("uid") or "")) or {}

    def code(value: Any) -> str:
        return str(value or "")[:64]

    actor = str(who.get("email") or "A computer with no one signed in")
    if started and saas.claim_run_end(workspace_id, f"start-{code(report.get('run_id'))}"):
        record_audit(workspace_id, "run_started", resource_type="workflow", user_id=code(who.get("user_id")), actor=actor,
                     resource_id=code(report.get("workflow_id")),
                     metadata={k: v for k, v in (("run_id", code(report.get("run_id"))), ("computer", code(who.get("device_name"))),
                                                 ("trigger", "scheduled")) if v})

    for end in ends:
        if not saas.claim_run_end(workspace_id, code(report.get("run_id"))):
            continue   # the computer already reported how this run ended
        failed = end["e"] == "wf_fail" or end.get("oc") == "couldnt_confirm"
        step = end.get("fsi")
        details = {
            "run_id": code(report.get("run_id")),
            "version": code(report.get("workflow_ver")),
            "computer": code(who.get("device_name")),
            "failed_step": step + 1 if isinstance(step, int) else None,
            "reason": code(end.get("fc")),
            "kind": kind_of(code(end.get("fc") or end.get("oc"))) if failed else "",
            "outcome": code(end.get("oc")),
            "duration_ms": end.get("dur") if isinstance(end.get("dur"), int) else None,
        }
        if failed and end.get("trig") == "sched":
            mailer.scheduled_run_stopped(workspace_id, code(report.get("workflow_id")), str(who.get("email") or ""),
                                         str(report.get("workflow_name") or report.get("workflow_id") or "workflow"),
                                         details["kind"])
        record_audit(
            workspace_id, "run_failed" if failed else "run_ok", resource_type="workflow",
            user_id=code(who.get("user_id")), actor=actor,
            resource_id=code(report.get("workflow_id")),
            metadata={k: v for k, v in details.items() if v not in (None, "")},
        )


async def _ingest_events_impl(workspace_id: str, request: Request) -> dict[str, Any]:
    """Accept a compact event batch from the runtime. Fast 202 — never blocks execution."""
    token = request.headers.get("x-tracking-token", "")
    token_record = _verify_token(workspace_id, token)
    if token_record is None:
        raise HTTPException(status_code=401, detail="invalid_tracking_token")

    body = await request.json()

    run_id = body.get("rid", "")
    if not run_id:
        return {"ok": True}  # drop malformed batches silently

    evts = body.get("evts", [])
    if not isinstance(evts, list):
        evts = []
    # PROD-18: verify the chain HMAC on the RAW events, before _cap_events truncates any
    # field — a post-truncation hash can never match what the runtime actually signed.
    chain = _verify_chain_link(token, body, evts)
    capped_evts = _cap_events(evts, workspace_id)

    enriched: dict[str, Any] = {
        "run_id":      run_id,
        "company":     workspace_id,
        "workflow_id":  body.get("wfid", ""),
        "workflow_ver": body.get("wfv", ""),
        "runtime_ver": body.get("rv", ""),
        "uid":         body.get("uid", ""),
        "wid":         body.get("wid", ""),
        "workspace_id": token_record.get("workspace_id", ""),
        "owner_user_id": token_record.get("owner_user_id", ""),
        "server_ts":   time.time(),
        "events":      capped_evts,
        "schema_v":    body.get("sv", 1),
        "chain":       chain,
    }
    db_append(f"tracking/{workspace_id}", run_id, [enriched])
    _audit_runs(enriched)
    return {"ok": True}


@router.post("/{workspace_id}/events", status_code=202)
async def ingest_events(workspace_id: str, request: Request) -> dict[str, Any]:
    """Unversioned ingest route. See ``ingest_events_v2`` for the versioned equivalent."""
    return await _ingest_events_impl(workspace_id, request)


@versioned_router.post("/{installer_version}/{workspace_id}/tracking/events", status_code=202)
async def ingest_events_v2(installer_version: str, workspace_id: str, request: Request) -> dict[str, Any]:
    validate_installer_version(installer_version)
    return await _ingest_events_impl(workspace_id, request)



def _ensure_dashboard_access(principal: Principal) -> None:
    """Free's ops_tier is "none" — the pilot feedback's own reasoning for why:
    Free has zero analytics retention, so there'd be nothing to show anyway.

    Admin only: runs cover every group, and a Builder sees only their own groups."""
    require_admin(principal)
    try:
        ensure_ops_tier(principal, "basic")
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc


@router.get("/companies")
def list_tracking_companies(
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return companies with workspace-visible tracking or workflow metadata.

    Not ops_tier-gated — this is a lightweight workspace-scoped lookup used by
    navigation (e.g. Workflows, publish flows), not analytics content."""
    companies = _tracking_company_rows(principal)
    return {
        "companies": companies,
        "total": len(companies),
        "workspace_id": principal.workspace_id,
    }


@router.get("/diagnostics")
def tracking_diagnostics(
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return safe workspace-scoping diagnostics for dashboard visibility.

    Not ops_tier-gated — this reports scoping/auth health, not analytics content."""
    return _tracking_diagnostics(principal)


@router.get("/dashboard")
def tracking_dashboard(
    range: str = "7d",
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return the full operations payload: adoption, reliability, recovery, health, ROI, insights.

    Accepts ``24h``, ``7d``, ``30d``, ``90d``; anything else falls back to ``7d``.
    """
    _ensure_dashboard_access(principal)
    return tracking_analytics.dashboard(principal, range)


@router.get("/activity")
def tracking_activity(
    limit: int = 50,
    before: int | None = None,
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return recent runs across every visible company for the live activity feed."""
    _ensure_dashboard_access(principal)
    return tracking_analytics.activity_feed(principal, limit=limit, before=before)


@router.get("/roi-assumptions")
def get_roi_assumptions(
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return the workspace's ROI assumptions, defaulted where unset."""
    _ensure_dashboard_access(principal)
    return tracking_analytics.read_assumptions(principal.workspace_id)


@router.put("/roi-assumptions")
def put_roi_assumptions(
    payload: dict[str, Any],
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Update the workspace's ROI assumptions. Admin only — this drives a reported figure."""
    require_admin(principal)
    _ensure_dashboard_access(principal)
    return tracking_analytics.write_assumptions(
        principal.workspace_id, payload, user_id=principal.user_id
    )


@router.get("/workflows/{company}/{slug}")
def tracking_workflow_detail(
    company: str,
    slug: str,
    range: str = "7d",
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return step-level analytics for a single skill."""
    _ensure_dashboard_access(principal)
    return tracking_analytics.workflow_detail(principal, company, slug, range)


@router.get("/drift")
def tracking_drift_queue(
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return the admin drift-review queue derived from runtime repair_event signals.

    Surfaces detected drift for manual review only — publishing a re-signed version is
    always an explicit admin action, never automatic. Drift detection is a "full"
    ops_tier capability (Pro/Enterprise) — see docs/cost_model.md §2's capability ladder.
    """
    require_admin(principal)
    try:
        ensure_ops_tier(principal, "full")
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc
    records = _visible_run_records(principal)
    queue = _drift_review_queue(records)
    pre_exec = _pre_exec_drift_queue(records)
    return {
        "queue": queue,
        "total": len(queue),
        "pre_exec": pre_exec,
        "pre_exec_total": len(pre_exec),
    }


@router.put("/{workspace_id}/policy")
def put_governance_policy(
    workspace_id: str,
    payload: dict[str, Any],
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Write and sign this workspace's PROD-18 execution policy (time windows,
    platform deny-list). Admin only — this is a control-plane change, audited like any
    other (see app.services.saas.record_audit). `enforce: false` (the default) ships
    the policy audit-only: the runtime records what it would have blocked without
    actually blocking, the recommended rollout before flipping enforcement on."""
    require_admin(principal)
    # The runtime reads the policy by slug, so it is always stored under the slug.
    slug = own_workspace_slug(principal, workspace_id)
    try:
        ensure_ops_tier(principal, "full")
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc
    try:
        return write_governance_policy(slug, payload)
    except PolicyValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


@router.get("/{workspace_id}/policy")
def get_governance_policy(workspace_id: str, request: Request) -> dict[str, Any]:
    """Return this workspace's signed governance policy for the runtime to fetch and
    cache. Token-authenticated (X-Tracking-Token) the same way ingest is — the runtime
    already carries this token for any workspace with telemetry enabled, and PROD-18
    deliberately makes policy gating require telemetry: you cannot govern what you
    cannot audit. No signing happens on this read path; signing happened once at PUT
    time (app.services.tracking.write_governance_policy)."""
    token = request.headers.get("x-tracking-token", "")
    if _verify_token(workspace_id, token) is None:
        raise HTTPException(status_code=401, detail="invalid_tracking_token")
    doc = read_governance_policy(workspace_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="no_policy_for_workspace")
    return doc


@router.get("/{workspace_id}/reconcile")
def tracking_reconcile(
    workspace_id: str,
    range: str = "30d",
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """PROD-18 audit surface: runs started vs. evidence actually received, plus per-run
    hash-chain integrity. This is what answers "can the executor delete its own evidence
    and get away with it?" — a run whose local logs are deleted still shows up here with
    an intact chain, and a run that never reported a terminal event shows up as abandoned
    rather than silently vanishing. Gated at the same "full" ops_tier as /drift — this is
    an audit capability, not a basic metric.
    """
    require_admin(principal)
    try:
        ensure_ops_tier(principal, "full")
    except Exception as exc:  # noqa: BLE001
        raise entitlement_http_error(exc) from exc
    spec = tracking_analytics.range_spec(range)
    now_ms = int(time.time() * 1000)
    window_ms = spec["days"] * tracking_analytics._DAY_MS
    scoped = [r for r in _visible_run_records(principal) if r.get("company") == workspace_id]
    records = tracking_analytics.window_records(scoped, now_ms - window_ms, now_ms + 1)
    return {"range": spec["token"], "workspace_id": workspace_id, **tracking_analytics.reconciliation(records, now_ms=now_ms)}


@router.get("/{workspace_id}/runs")
def list_runs(
    workspace_id: str,
    limit: int = 50,
    offset: int = 0,
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return paginated run summaries for a workspace."""
    _ensure_dashboard_access(principal)
    pairs = db_list_kv(f"tracking/{workspace_id}")
    summaries = []
    hidden_workspace_runs = 0
    for run_id, batches in pairs:
        scoped = _batches_for_principal(batches, principal)
        if scoped:
            summaries.append(_run_summary(run_id, scoped))
        else:
            hidden_workspace_runs += 1

    # newest first by server_ts
    summaries.sort(key=lambda s: s.get("server_ts", 0), reverse=True)
    return {
        "runs": summaries[offset : offset + limit],
        "total": len(summaries),
        "workspace_id": principal.workspace_id,
        "total_all_workspaces": len(pairs),
        "hidden_workspace_runs": hidden_workspace_runs,
    }


@router.get("/{workspace_id}/runs/{run_id}")
def get_run_timeline(
    workspace_id: str,
    run_id: str,
    principal: Principal = Depends(current_principal),
) -> dict[str, Any]:
    """Return the flattened event timeline for a single run."""
    _ensure_dashboard_access(principal)
    data = db_get(f"tracking/{workspace_id}", run_id)
    if not data:
        raise HTTPException(status_code=404, detail="run_not_found")

    batches = _batches_for_principal(data, principal)
    if not batches:
        raise HTTPException(status_code=404, detail="run_not_found_for_workspace")
    events: list[dict] = []
    for b in batches:
        events.extend(b.get("events", []))
    events.sort(key=lambda e: e.get("ts", 0))

    meta = batches[-1] if batches else {}
    summary = _run_summary(run_id, batches)
    return {
        "run_id":      run_id,
        "company":     workspace_id,
        "workflow_id":  meta.get("workflow_id", ""),
        "workflow_ver": meta.get("workflow_ver", ""),
        "runtime_ver": meta.get("runtime_ver", ""),
        "uid":         meta.get("uid", ""),
        "wid":         meta.get("wid", ""),
        "workspace_id": meta.get("workspace_id", ""),
        "timeline":    events,
        "summary":     summary,
        # Step-by-step outcome, derived server-side so the run view and the dashboard
        # aggregates classify recoveries the same way.
        "steps": tracking_analytics.run_step_flow(
            {"company": workspace_id, "summary": summary, "events": events}
        ),
    }
