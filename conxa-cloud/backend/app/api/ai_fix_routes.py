"""An AI fix: someone who runs a workflow sends the cloud the steps that repaired it. Only the admin releases it."""

from __future__ import annotations

import base64
import hashlib
import json
import re
import time
from typing import Any, Callable, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from conxa_core.db import db_get, db_list_kv, db_set
from conxa_core import learned_steps
from conxa_core.popup_answers import with_answer
from conxa_core.workspace import workspace_dir_slug

from app.api.deps import current_principal
from app.api.product_ownership import validate_installer_version
from app.api.release_routes import _known_skill_row, _skill_group_id
from app.api.skillpack_storage import (
    read_release_snapshot,
    skillpack_versions_ns,
    write_release_snapshot,
)
from app.services import access, failure_types, release_channel
from app.services.ai_fix_guard import AiFixRefused, check
from app.services import notices
from app.services.saas import add_audit_event

router = APIRouter(prefix="/workflows", tags=["ai-fixes"])

_PATCH = re.compile(r"^(\d+)\.(\d+)\.(\d+)$")


class FailureBody(BaseModel):
    """What the failed run reported: a code and numbers only, never page text."""
    code: str = Field(..., pattern=r"^[a-z0-9_]{1,40}$")
    step_index: int = Field(..., ge=0)
    run_id: str = Field(default="", pattern=r"^[A-Za-z0-9_-]{0,64}$")
    at: int = Field(default=0, ge=0)
    trigger: Literal["manual", "chat", "scheduled", "list"] | None = None


class AiFixBody(BaseModel):
    skill_slug: str = Field(..., min_length=1, max_length=64)
    base_version: str = Field(..., min_length=1, max_length=32)
    first_step: int = Field(..., ge=0)
    last_step: int = Field(..., ge=0)
    execution_json_base64: str = Field(..., min_length=1)
    ai_source: str = Field(default="", max_length=32)   # conxa | company | gateway | local
    model: str = Field(default="", max_length=80)
    failure: FailureBody | None = None


def _next_version(slug: str, skill_slug: str, base: str) -> str:
    m = _PATCH.match(base)
    if not m:
        raise HTTPException(status_code=409, detail="ai_fix_base_version_not_plain")
    major, minor, patch = (int(g) for g in m.groups())
    taken = {str(r.get("version")) for _k, r in db_list_kv(skillpack_versions_ns(slug, skill_slug)) if isinstance(r, dict)}
    while True:
        patch += 1
        if f"{major}.{minor}.{patch}" not in taken:
            return f"{major}.{minor}.{patch}"


def _require_may_run(principal: Any, group_id: str) -> None:
    """Anyone who may run this workflow may send a fix or a popup answer for it; being allowed to build is not required."""
    if not access.may_run(principal, principal.workspace_id) or not (access.is_admin(principal) or "run" in access.group_perms(principal, group_id)):
        raise HTTPException(status_code=403, detail="not_allowed_to_run_workflow")


def _exec_path(files: dict[str, bytes]) -> str:
    return next((p for p in files if p.endswith("/execution.json") or p == "execution.json"), "")


class PopupAnswerBody(BaseModel):
    skill_slug: str = Field(..., min_length=1, max_length=64)
    signature: dict[str, Any]
    choice: str = Field(..., min_length=1, max_length=120)
    fills: dict[str, str] = Field(default_factory=dict)
    often: str = Field("sometimes", max_length=20)
    step_key: str = Field("", max_length=120)


def _popup_note(answer: dict[str, Any]) -> str:
    typed = "".join(f', and type "{text[:80]}" in "{box}"' for box, text in answer["fills"].items())
    return f'On the popup "{answer["signature"]["title"] or "with no title"}" press "{answer["choice"]}"{typed}{", every time" if answer.get("often") else ""}'


@router.post("/{installer_version}/popup-answers")
def post_popup_answer(installer_version: str, body: PopupAnswerBody, request: Request) -> dict[str, Any]:
    """Someone answered a popup nobody recorded during a run. It becomes a new version that waits for the admin; the
    only thing it adds is that answer. A version already waiting is kept: the answer is added on top of it."""
    return _add_from_run(
        installer_version, body.skill_slug, request, "popup_answers",
        lambda have: with_answer(have, body.signature, body.choice, body.fills, body.often, body.step_key),
        lambda answer, _files: _popup_note(answer), audit="popup_answer_submitted", what="A popup answer")


class SkippedStepBody(BaseModel):
    skill_slug: str = Field(..., min_length=1, max_length=64)
    step_key: str = Field(..., min_length=1, max_length=120)
    name: str = Field(..., min_length=1, max_length=200)


@router.post("/{installer_version}/skippable-steps")
def post_skippable_step(installer_version: str, body: SkippedStepBody, request: Request) -> dict[str, Any]:
    """Someone said "skip it" about a step whose button was not on the page. Same path as a popup answer; the computer
    never skips a step that cannot be undone, whatever the manifest says."""
    entry = {"step_key": body.step_key, "name": body.name}
    return _add_from_run(
        installer_version, body.skill_slug, request, "skippable_steps",
        lambda have: [entry, *(e for e in have or [] if e.get("step_key") != body.step_key)][:50],
        _skip_note, audit="skipped_step_submitted", what="A step to skip")


class LearnedStepsBody(BaseModel):
    skill_slug: str = Field(..., min_length=1, max_length=64)
    entry: dict[str, Any]


@router.post("/{installer_version}/learned-steps")
def post_learned_steps(installer_version: str, body: LearnedStepsBody, request: Request) -> dict[str, Any]:
    """What someone did by hand when a run met something not recorded. Same path as a popup answer: plain page actions
    only, nothing typed and nothing the page said, and nobody else gets it before the admin releases it."""
    try:
        entry = learned_steps.clean(body.entry)
        if learned_steps.shareable(entry) != entry:
            raise ValueError("learned_steps_hold_page_text")   # or typed text, or a risk that was not declared
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _add_from_run(
        installer_version, body.skill_slug, request, "learned_steps",
        lambda have: learned_steps.with_entry(have, body.entry),
        lambda entry, _files: learned_steps.note(entry), audit="learned_steps_submitted", what="Something done by hand")


def _skip_note(entry: dict[str, Any], files: dict[str, bytes]) -> str:
    """Said on the release box: the admin must see that a step will now be skipped, and which (BUG-52)."""
    try:
        doc = json.loads(files[_exec_path(files)])
        steps = doc if isinstance(doc, list) else doc.get("steps") or []
        number = next((i for i, s in enumerate(steps, 1) if str(s.get("source_step_key") or i - 1) == entry["step_key"]), None)
    except (KeyError, ValueError, AttributeError):
        number = None
    return f'Skips {f"step {number} " if number else ""}"{entry["name"]}" when it is not on the page'


def _add_from_run(installer_version: str, skill_slug: str, request: Request, key: str,
                  add: Callable[[Any], list[dict[str, Any]]], describe: Callable[[dict[str, Any], dict[str, bytes]], str],
                  *, audit: str, what: str) -> dict[str, Any]:
    """Make a waiting version that adds one item (first in ``add``'s result) to the manifest's ``key`` list."""
    validate_installer_version(installer_version)
    principal = current_principal(request)
    slug = workspace_dir_slug(principal.workspace_id)
    skill_slug = skill_slug.strip()
    row = _known_skill_row(slug, skill_slug)
    if row is None:
        raise HTTPException(status_code=404, detail="skill_not_found")
    group_id = _skill_group_id(slug, skill_slug) or access.DEFAULT_GROUP_ID
    _require_may_run(principal, group_id)
    stable = release_channel.get_stable_version(slug, skill_slug)
    if not stable:
        raise HTTPException(status_code=409, detail="popup_answer_not_released")

    ns = skillpack_versions_ns(slug, skill_slug)
    waiting = next((r for _k, r in db_list_kv(ns) if isinstance(r, dict) and r.get("status") == "ready"), None)
    base = str(waiting["version"]) if waiting else stable
    base_files = read_release_snapshot(slug, skill_slug, base)
    path = next((p for p in base_files if p.endswith("/manifest.json") or p == "manifest.json"), "")
    if not path:
        raise HTTPException(status_code=409, detail="release_snapshot_unavailable")
    manifest = json.loads(base_files[path].decode("utf-8"))
    try:
        answers = add(manifest.get(key))
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except TypeError:
        raise HTTPException(status_code=422, detail="popup_signature_required") from None
    if answers[0] in (manifest.get(key) or []):   # another computer already sent the same answer
        return {"version": base, "status": "already_waiting" if waiting else "already_live"}

    version = _next_version(slug, skill_slug, base)
    manifest = {**manifest, key: answers, **({"version": version} if "version" in manifest else {})}
    files = {**base_files, path: json.dumps(manifest, ensure_ascii=False).encode("utf-8")}
    note = describe(answers[0], base_files)
    who = {"user_id": principal.user_id, "email": principal.email, "name": principal.name}
    kept = waiting or {
        "slug": slug, "skill_slug": skill_slug, "release_notes": "", "group_id": group_id,
        "workflow_id": row.get("workflow_id", ""), "tests_passed": False, "workspace_id": principal.workspace_id,
        "owner_user_id": principal.user_id, "published_by": who, "origin": "popup_answer",
    }
    write_release_snapshot(slug, skill_slug, version, files)
    db_set(ns, version, {
        **kept, "version": version, "published_at": time.time(), "status": "ready", "is_latest": False,
        "release_notes": " · ".join(n for n in (kept.get("release_notes"), note) if n),
        "popup_notes": [*(kept.get("popup_notes") or []), f"{note} (answered by {principal.name or principal.email or 'someone'})"],
        "file_count": len(files), "size_bytes": sum(len(v) for v in files.values()),
        "artifact_sha256": hashlib.sha256(b"".join(k.encode() + v for k, v in sorted(files.items()))).hexdigest(),
    })
    if waiting:
        db_set(ns, base, {**waiting, "status": "superseded"})
    add_audit_event(principal, audit, resource_type="skill_pack", resource_id=slug,
                    metadata={"skill_slug": skill_slug, "version": version, "from": base})
    notices.add(principal.workspace_id, "workflow_waiting",
                f"{what} for {row.get('workflow_name') or 'a workflow'} is waiting for your release.",
                f"/workflows/{group_id}/{skill_slug}?tab=versions", f"popup:{slug}:{skill_slug}:{version}")
    return {"version": version, "status": "waiting_for_admin"}


@router.post("/{installer_version}/ai-fixes")
def post_ai_fix(installer_version: str, body: AiFixBody, request: Request) -> dict[str, Any]:
    validate_installer_version(installer_version)
    principal = current_principal(request)
    slug = workspace_dir_slug(principal.workspace_id)
    skill_slug = body.skill_slug.strip()
    row = _known_skill_row(slug, skill_slug)
    if row is None:
        raise HTTPException(status_code=404, detail="skill_not_found")
    group_id = _skill_group_id(slug, skill_slug) or access.DEFAULT_GROUP_ID
    _require_may_run(principal, group_id)

    stable = release_channel.get_stable_version(slug, skill_slug)
    if not stable or stable != body.base_version:
        raise HTTPException(status_code=409, detail="ai_fix_not_on_live_version")   # the workflow moved on: run it again
    live_files = read_release_snapshot(slug, skill_slug, stable)
    path = _exec_path(live_files)
    if not path:
        raise HTTPException(status_code=409, detail="release_snapshot_unavailable")
    try:
        fixed = json.loads(base64.b64decode(body.execution_json_base64, validate=True).decode("utf-8"))
        live = json.loads(live_files[path].decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        raise HTTPException(status_code=400, detail="ai_fix_not_json") from None
    live_steps = live.get("steps") if isinstance(live, dict) else live
    fixed_steps = fixed.get("steps") if isinstance(fixed, dict) else fixed
    if body.failure is not None and body.failure.step_index >= len(live_steps):
        raise HTTPException(status_code=422, detail="ai_fix_failure_step_out_of_range")
    try:
        if type(fixed) is not type(live) or (isinstance(live, dict) and {k: v for k, v in fixed.items() if k != "steps"}
                                             != {k: v for k, v in live.items() if k != "steps"}):
            raise AiFixRefused("ai_fix_changed_outside_steps")
        inside = check(live_steps, fixed_steps, body.first_step, body.last_step)
    except AiFixRefused as exc:
        add_audit_event(principal, "ai_fix_refused", resource_type="skill_pack", resource_id=slug,
                        metadata={"skill_slug": skill_slug, "reason": exc.code})
        raise HTTPException(status_code=422, detail=exc.code) from exc

    # Built from the live snapshot, never the submitted bytes: only the checked steps come from the submitter.
    rebuilt_steps = [*live_steps[:body.first_step], *inside, *live_steps[body.last_step + 1:]]
    rebuilt = {**live, "steps": rebuilt_steps} if isinstance(live, dict) else rebuilt_steps
    files = {**live_files, path: json.dumps(rebuilt, ensure_ascii=False).encode("utf-8")}
    n_new = len(inside)
    version = _next_version(slug, skill_slug, stable)
    note = f"Fixed by AI at step {body.first_step + 1}" + (f" ({n_new} steps)" if n_new > 1 else "")
    sha = hashlib.sha256(b"".join(k.encode() + v for k, v in sorted(files.items()))).hexdigest()
    write_release_snapshot(slug, skill_slug, version, files)
    history = {
        "slug": slug, "skill_slug": skill_slug, "version": version, "release_notes": note,
        "group_id": group_id, "workflow_id": row.get("workflow_id", ""), "tests_passed": False,
        "workspace_id": principal.workspace_id, "owner_user_id": principal.user_id,
        "published_by": {"user_id": principal.user_id, "email": principal.email, "name": principal.name},
        "published_at": time.time(), "file_count": len(files), "size_bytes": sum(len(v) for v in files.values()),
        "artifact_sha256": sha, "status": "ready", "is_latest": False,
        "origin": "ai_fix", "ai_fix": {"ai_source": body.ai_source[:32], "model": body.model[:80], "first_step": body.first_step,
                                       "last_step": body.last_step, "base_version": stable, "allowed_by": ""},
    }
    if body.failure is not None:
        history["ai_fix"]["failure"] = {**body.failure.model_dump(), "type": failure_types.kind_of(body.failure.code)}
    db_set(skillpack_versions_ns(slug, skill_slug), version, history)
    for _k, older in db_list_kv(skillpack_versions_ns(slug, skill_slug)):
        if isinstance(older, dict) and older.get("status") == "ready" and older.get("version") != version:
            db_set(skillpack_versions_ns(slug, skill_slug), older["version"], {**older, "status": "superseded"})
    add_audit_event(principal, "ai_fix_submitted", resource_type="skill_pack", resource_id=slug,
                    metadata={"skill_slug": skill_slug, "version": version, "from": stable, "ai_source": body.ai_source[:32],
                              "model": body.model[:80], "steps": f"{body.first_step + 1}-{body.last_step + 1}",
                              **({"failure_code": body.failure.code} if body.failure else {})})

    notices.add(principal.workspace_id, "ai_fix_waiting", "An AI fix is waiting for your approval.",
                "/fleet?tab=waiting", f"ai_fix:{slug}:{skill_slug}:{version}")
    return {"version": version, "status": "waiting_for_admin", "release_notes": note}
