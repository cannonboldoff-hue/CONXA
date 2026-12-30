"""Filesystem JSON persistence for Workflow entities.

Layout:
  data/workflows/{workflow_id}.json  — one file per workflow
"""

from __future__ import annotations

import json
import shutil
import time
import uuid
import warnings
from pathlib import Path
from typing import Any

from conxa_core.redact import MASK, mask_secret_inputs
from conxa_core.config import settings
from conxa_core.db import db_get, db_set, db_delete, db_list
from conxa_core.models.workflow import Workflow
from conxa_core.workspace import LOCAL_WORKSPACE_ID


def _workflows_dir() -> Path:
    p = settings.data_dir / "workflows"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _workflow_path(workflow_id: str) -> Path:
    return _workflows_dir() / f"{workflow_id}.json"


def _without_masked_inputs(data: dict[str, Any] | None) -> dict[str, Any] | None:
    """A secret test input is saved as a mask (``_write_raw``); read back, it is simply absent, so nothing ever types
    the mask into a page. A re-run asks for it again."""
    if isinstance(data, dict) and isinstance(data.get("last_test_inputs"), dict):
        data = {**data, "last_test_inputs": {k: v for k, v in data["last_test_inputs"].items() if v != MASK}}
    return data


def _read_raw(workflow_id: str) -> dict[str, Any] | None:
    data = db_get("workflows", workflow_id)
    if data is not None:
        return _without_masked_inputs(data)
    path = _workflow_path(workflow_id)
    if not path.is_file():
        return None
    try:
        return _without_masked_inputs(json.loads(path.read_text(encoding="utf-8")))
    except (OSError, json.JSONDecodeError) as exc:
        warnings.warn(f"Corrupt workflow file {path}: {exc}", stacklevel=2)
        return None


def _write_raw(workflow: Workflow) -> None:
    d = workflow.model_dump(mode="json")
    # A password or token typed into a test is never written down (WF-8 secrets check).
    d["last_test_inputs"] = mask_secret_inputs(d.get("last_test_inputs"))
    db_set("workflows", workflow.id, d)
    try:
        path = _workflow_path(workflow.id)
        path.write_text(json.dumps(d, indent=2, ensure_ascii=False), encoding="utf-8")
    except OSError:
        pass


def _migrate_workspace(raw: dict) -> dict:
    if not raw.get("workspace_id"):
        raw["workspace_id"] = LOCAL_WORKSPACE_ID
    if not raw.get("group_id"):
        from conxa_core.storage.group_store import ensure_default_group

        raw["group_id"] = ensure_default_group(raw["workspace_id"]).id
    return raw


def _heal_workflow_slug(workflow: Workflow) -> Workflow:
    """Truncate overlong slugs (cloud publish caps at MAX_SLUG_LEN) and rename built output."""
    from conxa_core.slugs import MAX_SLUG_LEN, fit_slug

    if len(workflow.slug) <= MAX_SLUG_LEN:
        return workflow
    import re

    slug_base = re.sub(r"[^a-z0-9]+", "-", workflow.name.lower()).strip("-") or "workflow"
    new_slug = fit_slug(slug_base, workflow.id[:8], "-")
    if new_slug == workflow.slug:
        return workflow
    old_slug = workflow.slug
    workflow = workflow.model_copy(update={"slug": new_slug, "updated_at": time.time()})
    _write_raw(workflow)
    _rename_workflow_skill_dirs(workflow.workspace_id, old_slug, new_slug)
    return workflow


def _rename_workflow_skill_dirs(workspace_id: str, old_slug: str, new_slug: str) -> None:
    """Move built skill folders when a workflow slug is shortened."""
    if old_slug == new_slug:
        return
    from conxa_core.storage.skill_pack_store import get_skill_pack
    from conxa_core.storage.skill_packages import bundle_root_dir
    from conxa_core.workspace import workspace_dir_slug

    pack = get_skill_pack(workspace_id)
    if pack is None:
        return
    pack_slug = workspace_dir_slug(pack.workspace_id)
    packs_root = settings.data_dir / "skill-packs" / pack_slug
    if packs_root.is_dir():
        for group_dir in packs_root.iterdir():
            if not group_dir.is_dir():
                continue
            old_path = group_dir / old_slug
            new_path = group_dir / new_slug
            if old_path.is_dir() and not new_path.exists():
                old_path.rename(new_path)
        pack_json = packs_root / "pack.json"
        if pack_json.is_file():
            try:
                data = json.loads(pack_json.read_text(encoding="utf-8"))
                groups = data.get("skill_groups") or {}
                if old_slug in groups:
                    groups[new_slug] = groups.pop(old_slug)
                    data["skill_groups"] = groups
                    pack_json.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
            except (OSError, json.JSONDecodeError, TypeError):
                pass
    bundle = bundle_root_dir(pack_slug)
    if bundle is not None:
        old_skill = bundle / "skills" / old_slug
        new_skill = bundle / "skills" / new_slug
        if old_skill.is_dir() and not new_skill.exists():
            old_skill.rename(new_skill)


def create_workflow(
    name: str,
    target_url: str,
    protected_url: str = "",
    protected_url_marker_text: str = "",
    workspace_id: str = "",
    owner_user_id: str = "local",
    group_id: str = "",
    task_description: str = "",
    auto_name: bool = False,
) -> Workflow:
    import re
    from conxa_core.storage.group_store import ensure_default_group

    from conxa_core.slugs import fit_slug

    slug_base = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-") or "workflow"
    workflow_id = str(uuid.uuid4())
    now = time.time()
    workspace_id = workspace_id or LOCAL_WORKSPACE_ID
    workflow = Workflow(
        id=workflow_id,
        slug=fit_slug(slug_base, workflow_id[:8], "-"),
        name=name,
        auto_name=auto_name,
        owner_user_id=owner_user_id,
        workspace_id=workspace_id,
        group_id=group_id or ensure_default_group(workspace_id).id,
        target_url=target_url,
        protected_url=protected_url,
        protected_url_marker_text=protected_url_marker_text,
        task_description=task_description,
        status="needs_auth",
        created_at=now,
        updated_at=now,
    )
    _write_raw(workflow)
    return workflow


def get_workflow(workflow_id: str, workspace_id: str = "") -> Workflow | None:
    raw = _read_raw(workflow_id)
    if raw is None:
        return None
    try:
        raw = _migrate_workspace(raw)
        workflow = Workflow.model_validate(raw)
        if workspace_id and workflow.workspace_id != workspace_id:
            return None
        return _heal_workflow_slug(workflow)
    except Exception:
        return None


def list_workflows(workspace_id: str = "") -> list[Workflow]:
    db_items = db_list("workflows")
    if db_items:
        out: list[Workflow] = []
        for raw in db_items:
            try:
                raw = _migrate_workspace(_without_masked_inputs(raw))
                workflow = Workflow.model_validate(raw)
                if workspace_id and workflow.workspace_id != workspace_id:
                    continue
                out.append(_heal_workflow_slug(workflow))
            except Exception as exc:
                # A corrupt/unvalidatable record can't be returned as a Workflow, but
                # silently excluding it from the list is indistinguishable from the
                # workflow having been deleted — warn so it's diagnosable rather than
                # just vanishing.
                warnings.warn(
                    f"Dropping corrupt workflow record {raw.get('id') if isinstance(raw, dict) else '?'!r} "
                    f"from list_workflows: {type(exc).__name__}: {exc}",
                    stacklevel=2,
                )
                continue
        return sorted(out, key=lambda w: w.updated_at, reverse=True)
    # File fallback for local dev
    out = []
    base = _workflows_dir()
    paths = sorted(base.glob("*.json"), key=lambda p: p.stat().st_mtime_ns, reverse=True)
    for path in paths:
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
            raw = _migrate_workspace(_without_masked_inputs(raw))
            workflow = Workflow.model_validate(raw)
            if workspace_id and workflow.workspace_id != workspace_id:
                continue
            out.append(_heal_workflow_slug(workflow))
        except Exception as exc:
            warnings.warn(f"Dropping corrupt workflow file {path} from list_workflows: {exc}", stacklevel=2)
            continue
    return out


def save_workflow(workflow: Workflow) -> Workflow:
    workflow = workflow.model_copy(update={"updated_at": time.time()})
    _write_raw(workflow)
    return workflow


def delete_workflow(workflow_id: str) -> bool:
    workflow = get_workflow(workflow_id)
    workflow_dir = _workflows_dir() / workflow_id
    db_delete("workflows", workflow_id)
    path = _workflow_path(workflow_id)
    existed = workflow is not None or path.is_file() or workflow_dir.exists()
    if path.is_file():
        path.unlink()
    if workflow_dir.is_dir():
        shutil.rmtree(workflow_dir)
    return existed


def set_workflow_status_from_group_auth(workflow_id: str, group_ready: bool) -> Workflow | None:
    """Recompute status from the owning group's auth readiness — auth is now
    captured once per group (see group_store.py), not per workflow."""
    workflow = get_workflow(workflow_id)
    if workflow is None:
        return None
    workflow.status = "ready" if group_ready else "needs_auth"
    return save_workflow(workflow)


def set_recording(workflow_id: str, session_id: str) -> Workflow | None:
    """Attach the workflow's single recording (was add_workflow onto Plugin.workflows[]).

    A new recording invalidates any compile/human-edit/test status left over from a
    previous take of this workflow — otherwise the stage rail keeps showing "ready"
    against a skill compiled from the discarded recording.
    """
    workflow = get_workflow(workflow_id)
    if workflow is None:
        return None
    workflow.session_id = session_id
    workflow.recorded_at = time.time()
    workflow.recording_status = "recorded"
    workflow.variant_session_ids = []  # variants complemented the take that was just replaced
    workflow.changed_since_approval = workflow.changed_since_approval or workflow.signed_off
    workflow.skill_id = None
    workflow.compile_status = None
    workflow.compile_min_confidence = None
    workflow.compile_steps_with_warnings = None
    workflow.edited_at = None
    workflow.signed_off = False
    workflow.last_test_status = "never"
    workflow.passed_before = None
    workflow.last_test_at = None
    workflow.last_test_error = None
    return save_workflow(workflow)


def add_variant(workflow_id: str, session_id: str, fork_step_key: str) -> Workflow | None:
    """Attach a variant recording (a second take showing a different outcome) WITHOUT touching the
    primary recording or any compile/test status -- unlike set_recording."""
    workflow = get_workflow(workflow_id)
    if workflow is None:
        return None
    workflow.variant_session_ids = [v for v in workflow.variant_session_ids if v.get("session_id") != session_id] + [
        {"session_id": session_id, "fork_step_key": fork_step_key, "recorded_at": time.time()}
    ]
    return save_workflow(workflow)


def remove_variant(workflow_id: str, session_id: str) -> Workflow | None:
    """Forget a variant (cancelled, empty, or already applied). Leaves the primary alone."""
    workflow = get_workflow(workflow_id)
    if workflow is None:
        return None
    workflow.variant_session_ids = [v for v in workflow.variant_session_ids if v.get("session_id") != session_id]
    return save_workflow(workflow)


def clear_recording(workflow_id: str) -> Workflow | None:
    """Undo set_recording — used when a recording is cancelled or comes back empty.

    Unlike the old add_workflow/remove_workflow pair, this never deletes the
    Workflow entity itself (it existed before recording started); it only resets
    the recording fields so the user can retry "Record Workflow" on the same entity.
    """
    workflow = get_workflow(workflow_id)
    if workflow is None:
        return None
    workflow.session_id = None
    workflow.recorded_at = None
    workflow.recording_status = None
    # Stale hosts from the discarded recording must not keep feeding platform-tag
    # matching for a recording that no longer exists.
    workflow.visited_hosts = []
    return save_workflow(workflow)


def invalidate_workflow_test_by_skill(skill_id: str) -> None:
    """Reset last_test_* and bump edited_at on any workflow that references this skill_id.

    Also revokes approval: ``signed_off`` is the one truth for "a person approved this", so any
    later change to the skill — by a person or by an automatic fix — means it must be tested and
    approved again before the next release."""
    now = time.time()
    for workflow in list_workflows():
        if workflow.skill_id == skill_id:
            workflow.last_test_status = "never"
            workflow.passed_before = None
            workflow.last_test_error = None
            workflow.last_test_outcome = None
            workflow.last_test_at = None
            workflow.edited_at = now
            workflow.changed_since_approval = workflow.changed_since_approval or workflow.signed_off
            workflow.signed_off = False
            save_workflow(workflow)


def set_workflow_test_result(
    workflow_id: str,
    *,
    status: str,
    inputs: dict,
    run_id: str | None = None,
) -> Workflow | None:
    """Persist test outcome onto the workflow (called after test/stream completes)."""
    workflow = get_workflow(workflow_id)
    if workflow is None:
        return None
    workflow.passed_before = None
    workflow.last_test_status = status  # type: ignore[assignment]
    workflow.last_test_at = time.time()
    workflow.last_test_inputs = dict(inputs)
    workflow.last_test_error = None
    workflow.last_test_outcome = None
    # BUILD-26 (a2): a pass doesn't clear the previous run's evidence pointer on its own — a
    # caller with no run_id (e.g. an older code path) leaves whatever was there.
    if run_id:
        workflow.last_test_run_id = run_id
    return save_workflow(workflow)


def restore_passed_test(workflow_id: str) -> Workflow | None:
    """The person said the failed run used a wrong value on purpose: the pass before it counts again. Any edit or
    new recording since forgets it. The failed run stays in the run history."""
    workflow = get_workflow(workflow_id)
    if workflow is None or workflow.last_test_status != "failed" or not workflow.passed_before:
        return workflow
    workflow.last_test_status = "passed"
    workflow.last_test_at = workflow.passed_before.get("at")
    workflow.last_test_inputs = dict(workflow.passed_before.get("inputs") or {})
    workflow.last_test_error = None
    workflow.passed_before = None
    return save_workflow(workflow)


def set_workflow_test_outcome(workflow_id: str, outcome: dict) -> Workflow | None:
    """Record a test that ended without a pass or a failure (stopped, ended at a popup or before a step
    that can't be undone, previewed). ``last_test_status`` is left alone: this is not a result."""
    workflow = get_workflow(workflow_id)
    if workflow is None:
        return None
    workflow.last_test_outcome = {**outcome, "at": time.time()}
    return save_workflow(workflow)


def set_workflow_test_error(
    workflow_id: str, error: str, *, inputs: dict | None = None, run_id: str | None = None,
    outcome: str | None = None,
) -> Workflow | None:
    """Persist a test failure error message, keeping the inputs the user entered.

    ``outcome`` ("couldnt_confirm" | "partly_done") says the run could not be judged: the work may have happened, so
    it is stored as neither a pass nor a failure (BUILD-107 (4)), with the message kept for chat and the evidence."""
    workflow = get_workflow(workflow_id)
    if workflow is None:
        return None
    if workflow.last_test_status == "passed" and not outcome:
        workflow.passed_before = {"at": workflow.last_test_at, "inputs": dict(workflow.last_test_inputs)}
    workflow.last_test_status = "never" if outcome else "failed"
    workflow.last_test_at = time.time()
    if inputs is not None:
        workflow.last_test_inputs = dict(inputs)
    workflow.last_test_error = error[:2000]
    workflow.last_test_outcome = {"outcome": outcome, "at": time.time()} if outcome else None
    # BUILD-26 (a2): the pointer the copilot's evidence bundle resolves
    # runs/{run_id}/_evidence/ under (handlers/workflows.py learns run_id from the run's own
    # test_phase log lines). Not cleared by invalidate_workflow_test_by_skill below — a reviewer
    # mid-fix-cycle should still be able to ask about the run that just failed.
    if run_id:
        workflow.last_test_run_id = run_id
    return save_workflow(workflow)
