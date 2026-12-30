"""Workflow CRUD, skill-package build, and publish command handlers."""

from __future__ import annotations

import json
import os
from datetime import datetime
from pathlib import Path
from typing import Any

from conxa_compile.recorder.session import registry as _recorder_registry
from conxa_core.workspace import LOCAL_WORKSPACE_ID
from handlers.protocol import (
    audit_wf,
    _CommandError,
    _event_sink,
    _safe_id,
)
from handlers.status import derive_workflow_stage


def _live_sign_in_status(wf: Any) -> str:
    """The workflow's sign-in status read from its group's apps right now. The stored ``status`` is a copy taken when the
    group was set and goes stale once a sign-in is captured later; the group is the truth. "error" stays as stored."""
    if wf.status == "error" or not wf.group_id:
        return wf.status
    try:
        from conxa_core.storage.group_store import get_group  # noqa: PLC0415

        group = get_group(wf.group_id)
    except Exception:  # noqa: BLE001 -- a status read must never fail the list
        return wf.status
    if group is None or not group.apps:
        return wf.status
    return "ready" if all(a.captured_at for a in group.apps) else "needs_auth"


class WorkflowsMixin:
    @staticmethod
    def _name_holders(name: str, exclude_id: str) -> list[tuple[Any, bool]]:
        """``(workflow, archived)`` for every workflow on this computer holding ``name``. An archived one (by this
        person or by the admin) does not block the name: whoever takes it renames that one first."""
        from conxa_compile.packaging import release_state
        from conxa_compile.conversation import runtime_state, workflow_marks
        from conxa_core.slugs import name_key
        from conxa_core.storage.workflow_store import list_workflows as _list

        def holds_name(w) -> bool:
            # A recording discarded before anything was saved gives its name back (EZ-85); the card stays for "Record again".
            return bool(w.skill_id) or not runtime_state.get_flags(w.id).get("recording_discarded")

        key = name_key(name)
        if not key:
            return []
        archived = set(workflow_marks.read()["archived"])
        return [(w, w.id in archived or release_state.is_archived(w.id))
                for w in _list() if w.id != exclude_id and name_key(w.name) == key and holds_name(w)]

    @classmethod
    def _local_name_taken(cls, name: str, exclude_id: str) -> bool:
        return any(not archived for _w, archived in cls._name_holders(name, exclude_id))

    @classmethod
    def _temporary_name(cls) -> str:
        """What a workflow is called until its build names it (compile_flow._flow_name_workflow)."""
        now = datetime.now()
        base = f"New workflow {now.day} {now:%b %H:%M}"
        name, n = base, 2
        while cls._local_name_taken(name, ""):
            name, n = f"{base} {n}", n + 1
        return name

    def _free_archived_name(self, name: str, keeper_id: str) -> None:
        """Rename the archived workflows holding ``name`` to "name (archived)", so names stay unique."""
        from conxa_core.storage.workflow_store import save_workflow

        for workflow, archived in self._name_holders(name, keeper_id):
            if not archived:
                continue
            fresh, n = f"{workflow.name} (archived)", 2
            while self._name_holders(fresh, workflow.id):
                fresh, n = f"{workflow.name} (archived {n})", n + 1
            workflow.name = fresh
            save_workflow(workflow)
            audit_wf(self, "renamed", workflow)

    def cmd_workflow_marks(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import workflow_marks

        return workflow_marks.read()

    def _workflow_mark(self, payload: dict[str, Any], field: str) -> dict[str, Any]:
        from conxa_compile.conversation import workflow_marks
        from conxa_core.storage.workflow_store import get_workflow

        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        if get_workflow(workflow_id) is None:
            raise _CommandError("workflow_not_found", "No such workflow.")
        return workflow_marks.set_mark(field, workflow_id, bool(payload.get(field)))

    def cmd_workflow_pin(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        return self._workflow_mark(payload, "pinned")

    def cmd_workflow_archive(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.workflow_store import get_workflow

        marks = self._workflow_mark(payload, "archived")
        audit_wf(self, "archived" if payload.get("archived") else "unarchived", get_workflow(str(payload.get("workflow_id") or "")))
        return marks

    def cmd_workflow_name_check(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Is this name free? Computer first, then the company's cloud list. ``available`` None: could not be checked."""
        from urllib.parse import quote as _q

        name = str(payload.get("name") or "").strip()
        exclude = str(payload.get("exclude_workflow_id") or "")
        holders = self._name_holders(name, exclude)
        if any(not archived for _w, archived in holders):
            return {"available": False, "reason": "taken"}
        if holders:   # the cloud still holds the archived one's old name until the rename syncs
            exclude = holders[0][0].id
        try:
            reply = self._cloud_json(f"/api/v1/workflows/name-check?name={_q(name)}&exclude={_q(exclude)}")
        except _CommandError as exc:
            if exc.code in ("cloud_unreachable", "cloud_auth_required"):
                return {"available": None, "reason": "offline"}
            raise
        if not reply.get("checked", True):
            return {"available": None, "reason": "local_only"}
        return {"available": True} if reply.get("available") else {"available": False, "reason": "taken"}

    def cmd_create_workflow(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_core.storage.group_store import get_group
        from conxa_core.storage.workflow_store import create_workflow as _create

        name = str(payload.get("name") or "").strip()
        auto_name = not name
        if auto_name:
            name = self._temporary_name()
        if self._local_name_taken(name, ""):
            raise _CommandError("name_taken", "You already have a workflow with that name. Pick a different name.")
        target_url = str(payload.get("target_url") or "about:blank").strip()

        group_id = str(payload.get("group_id") or "").strip()
        if not group_id:
            raise _CommandError("invalid_input", "group_id is required")
        group_id = _safe_id(group_id, "group_id")
        if get_group(group_id) is None:
            raise _CommandError("group_not_found", f"No group {group_id}")

        self._free_archived_name(name, "")
        workflow = _create(name=name, target_url=target_url, group_id=group_id, auto_name=auto_name,
                           task_description=str(payload.get("task_description") or "").strip()[:2000])
        # The workflow's conversation starts here, whoever created it (the form, a chat draft).
        from conxa_compile.conversation.harness import log_event

        log_event(f"wf:{workflow.id}", "Workflow created", glyph="ok", sink=_event_sink(rid), subject=name)
        audit_wf(self, "wf_created", workflow)
        return {"workflow": workflow.model_dump(mode="json")}

    def cmd_list_workflows(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import chat_versions
        from conxa_core.storage.group_store import apps_for_workflow, get_group
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.workflow_store import list_workflows as _list

        workflows = _list()
        result = []
        for wf in workflows:
            data = wf.model_dump(mode="json")
            # The details panel beside a chat reads this list: apps as on the group page, steps once compiled.
            group = get_group(wf.group_id) if wf.group_id else None
            touched = apps_for_workflow(group.apps, wf.target_url, wf.protected_url, *wf.visited_hosts) if group else []
            data["used_apps"] = [{"id": a.id, "name": a.name} for a in touched]
            data["old_versions"] = chat_versions.count(wf.id)
            try:
                skill = read_skill(wf.skill_id) if wf.skill_id else None
                if skill:
                    data["step_count"] = len((skill.get("skills") or [{}])[0].get("steps") or [])
            except Exception:
                pass
            data["status"] = _live_sign_in_status(wf)
            data["stage"] = derive_workflow_stage(wf)
            result.append(data)
        return {"workflows": result}

    def cmd_get_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.workflow_store import get_workflow
        from conxa_core.storage.json_store import read_skill

        # The Human Edit page also uses cmd_get_workflow(skill_id=...) for a compiled
        # skill's editor payload — that lookup is disambiguated in handlers/workflow_editor.py.
        # This one is the Workflow-entity lookup used by the Workflow page.
        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        workflow = get_workflow(workflow_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", f"No workflow {workflow_id}")
        data = workflow.model_dump(mode="json")
        step_count = 0
        if workflow.skill_id:
            try:
                skill = read_skill(workflow.skill_id)
                if skill:
                    step_count = len((skill.get("skills") or [{}])[0].get("steps") or [])
            except Exception:
                pass
        data["step_count"] = step_count
        data["status"] = _live_sign_in_status(workflow)
        data["stage"] = derive_workflow_stage(workflow)
        return {"workflow": data}

    def cmd_get_skill_pack(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Read-only status for the Publish / Build Installer pages: is the
        workspace's shared skill package built yet, and — per workflow — is it
        ready to publish. Every workflow is returned so the Publish page can
        offer a skill picker; each workflow's own test/compile status is what
        gates *that* workflow's publish, never a sibling's."""
        from conxa_core.storage.skill_pack_store import get_skill_pack
        from conxa_core.storage.workflow_store import list_workflows

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        pack = get_skill_pack(workspace_id)
        workflows = [
            {"id": wf.id, "name": wf.name, "slug": wf.slug, "skill_id": wf.skill_id,
             "signed_off": wf.signed_off, "last_test_status": wf.last_test_status,
             "last_test_outcome": wf.last_test_outcome}
            for wf in list_workflows(workspace_id)
        ]
        return {
            "skill_pack": pack.model_dump(mode="json") if pack is not None else None,
            "workflows": workflows,
        }

    def _resolve_workflow_by_skill_slug(self, workspace_id: str, skill_slug: str):
        from conxa_core.storage.workflow_store import list_workflows

        skill_slug = _safe_id(skill_slug, "skill_slug")
        workflows = list_workflows(workspace_id)
        for wf in workflows:
            if wf.slug == skill_slug:
                return wf
        # Stale slug from the UI before a length heal shortened wf.slug.
        if len(skill_slug) > 8 and "-" in skill_slug:
            suffix = skill_slug.rsplit("-", 1)[-1]
            if len(suffix) == 8:
                for wf in workflows:
                    if wf.id.startswith(suffix):
                        return wf
        raise _CommandError("workflow_not_found", f"No workflow with slug {skill_slug!r}")

    @staticmethod
    def _require_no_unanswered_questions(workflows: list[Any]) -> None:
        """Every question the Studio asked is a hard blocker: nothing ships while one is unanswered."""
        from conxa_compile.conversation import clarify_store

        for wf in workflows:
            n = int((clarify_store.summary(wf.id) or {}).get("unanswered") or 0)
            if n:
                raise _CommandError(
                    "unanswered_questions",
                    f"“{wf.name}” has {n} unanswered question{'s' if n != 1 else ''}. Answer them in its conversation first.",
                )

    def _require_confirmed_entity_bindings(self, skill_id: str, skill_slug: str) -> None:
        """PROD-3 publish gate: an irreversible step whose compiler-detected entity binding
        (a repeating row/record container) was never confirmed by the vendor cannot be
        released. Mirrors patch_gate.py's irreversible_step_requires_confirmed_entity_binding
        invariant, which only runs on individual edits — this is the check that actually stops
        an unconfirmed binding reaching a customer install."""
        from conxa_core.storage.json_store import read_skill
        from conxa_compile.compiler.destructive_semantics import destructive_compiler_step
        from conxa_compile.editor.step_view import skill_step_for_destructive_check
        from conxa_compile.policy.bundle import get_policy_bundle

        skill = read_skill(skill_id)
        if not skill:
            return
        steps = (skill.get("skills") or [{}])[0].get("steps") or []
        policy = get_policy_bundle().data
        # EXEC-38: recurse into for_each loop bodies — a destructive step buried inside a loop
        # is exactly the case this gate exists to catch (the row it targets changes every
        # iteration), so a top-level-only walk would let it reach a customer install unconfirmed.
        flat: list[tuple[str, dict]] = []
        for i, step in enumerate(steps):
            if not isinstance(step, dict):
                continue
            flat.append((f"step {i + 1}", step))
            body = ((step.get("for_each") or {}).get("steps")) if isinstance(step.get("for_each"), dict) else None
            if isinstance(body, list):
                for j, sub in enumerate(body):
                    if isinstance(sub, dict):
                        flat.append((f"step {i + 1}'s loop body, step {j + 1}", sub))
        for label, step in flat:
            view = skill_step_for_destructive_check(step)
            if not destructive_compiler_step(view, policy):
                continue
            eb = step.get("entity_binding") if isinstance(step.get("entity_binding"), dict) else {}
            if eb.get("container_selector") and not eb.get("confirmed"):
                raise _CommandError(
                    "irreversible_step_requires_confirmed_entity_binding",
                    f"Skill {skill_slug!r} {label} is a destructive action inside a "
                    "repeating row/list, but its entity binding was never confirmed in the "
                    "editor. Confirm the binding before publishing.",
                )

    def _require_proof_for_irreversible(self, skill_id: str, skill_slug: str) -> None:
        """Proof of Done publish rule: a step that cannot be undone (a delete, a send, a payment) must have a
        completion check that was either shown to work in a passing test or agreed to by the author in chat. Without
        one the run could only ever say "couldn't confirm" at the one moment it matters, so it cannot reach a customer.

        Only a pack that carries completion checks at all is held to this. A pack compiled before they existed has
        nothing to confirm; recompiling it gives it checks, and from then on the rule applies."""
        from conxa_compile.conversation import clarify, completion_checks, step_naming
        from conxa_core.storage.json_store import read_skill

        skill = read_skill(skill_id)
        if not skill:
            return
        unproven = completion_checks.irreversible_without_proof(skill)
        if not unproven:
            return
        steps = step_naming._steps(skill)
        keys = clarify.step_keys(steps)
        names = [step_naming.step_name(steps[keys.index(k)]) for k in unproven[:3]]
        more = f" and {len(unproven) - 3} more" if len(unproven) > 3 else ""
        raise _CommandError(
            "irreversible_step_requires_proof",
            f"Skill {skill_slug!r} can\u2019t be published yet. \u201c{names[0]}\u201d{(', ' + ', '.join(f'“{n}”' for n in names[1:])) if len(names) > 1 else ''}{more} "
            "can\u2019t be undone, and nothing has shown how to tell it worked. Answer \u201cHow can we tell it worked?\u201d in the "
            "workflow\u2019s conversation, or test it all the way through, then publish again.",
        )

    def cmd_get_usage(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import urllib.request

        try:
            entitlements = self._cloud_json("/api/v1/entitlements/current")
        except _CommandError as exc:
            entitlements = {
                "entitlements_unavailable": True,
                "error": {"code": exc.code, "message": exc.message},
            }

        try:
            req = urllib.request.Request(f"{self._cloud_api}/api/v1/llm/proxy/usage")
            req.add_header("X-Conxa-Client", os.environ.get("CONXA_PROXY_CLIENT", "build-studio"))
            req.add_header("Authorization", f"Bearer {self._auth_service().get_token()}")
            with urllib.request.urlopen(req, timeout=30) as resp:
                legacy = json.loads(resp.read().decode("utf-8"))
        except Exception:
            legacy = {}
        if "meters" in entitlements:
            return {**entitlements, "legacy_llm_usage": legacy}
        return {**entitlements, "legacy_llm_usage": legacy}

    # ─── helpers ────────────────────────────────────────────────────────────

    def cmd_delete_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.workflow_store import delete_workflow, get_workflow

        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        workflow = get_workflow(workflow_id)
        deleted = bool(delete_workflow(workflow_id))
        if deleted:
            audit_wf(self, "deleted", workflow)
        if deleted and workflow is not None:
            from conxa_compile import own_copies

            own_copies.forget(workflow.slug)
            from conxa_compile.practice import installed as practice, replay

            if replay.is_demo(workflow):   # a company workflow may share a practice workflow's slug
                practice.remove(workflow.slug)
        if deleted and workflow is not None and workflow.skill_id:
            # The compiled skill file stays behind, but the workflow is gone: take its part out of the app maps.
            try:
                from conxa_core.storage.app_graph_store import remove_skill  # noqa: PLC0415

                remove_skill(workflow.skill_id)
            except Exception:  # noqa: BLE001 -- derived data, never worth failing a delete
                pass
        return {"deleted": deleted}

    def cmd_update_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.group_store import get_group
        from conxa_core.storage.workflow_store import get_workflow, save_workflow

        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        workflow = get_workflow(workflow_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", f"No workflow {workflow_id}")
        renamed = False
        if "skill_id" in payload:
            workflow.skill_id = payload["skill_id"]
        if "status" in payload:
            workflow.status = payload["status"]
        if "name" in payload:
            name = str(payload["name"] or "").strip()
            if not name:
                raise _CommandError("invalid_input", "name cannot be empty")
            renamed = name != workflow.name
            workflow.name = name  # slug is frozen at creation — it's the runtime skill key
            workflow.auto_name = False
        if "group_id" in payload:
            group_id = _safe_id(payload["group_id"], "group_id")
            group = get_group(group_id)
            if group is None:
                raise _CommandError("group_not_found", f"No group {group_id}")
            workflow.group_id = group_id
            workflow.status = "ready" if all(a.captured_at for a in group.apps) and group.apps else (
                "needs_auth" if group.apps else workflow.status
            )
        save_workflow(workflow)
        if renamed:
            self._free_archived_name(workflow.name, workflow.id)
            audit_wf(self, "renamed", workflow)
        return {"workflow_id": workflow_id, "skill_id": workflow.skill_id, "status": workflow.status, "group_id": workflow.group_id, "name": workflow.name}

    # ─── recording status ────────────────────────────────────────────────────

    def cmd_get_recording_status(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        session_id = _safe_id(payload.get("session_id"), "session_id")
        sess = _recorder_registry.get(session_id)
        if sess is None:
            raise _CommandError("session_not_found", f"No session {session_id}")
        return sess.status()

    # ─── skill workflow (human edit) ─────────────────────────────────────────

    def cmd_get_skill_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.config import settings
        from conxa_core.storage.json_store import read_skill
        from conxa_compile.editor.workflow_dto import build_workflow_response

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        document = read_skill(skill_id)
        if document is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        asset_base_url = f"file://{Path(settings.data_dir) / 'skills' / skill_id / 'assets'}"
        return build_workflow_response(skill_id, document, asset_base_url=asset_base_url).model_dump(mode="json")
