"""Building the skill pack, sending it to the cloud and release previews."""

from __future__ import annotations

from pathlib import Path
from typing import Any
from urllib.parse import quote

from conxa_core.workspace import LOCAL_WORKSPACE_ID
from handlers.protocol import (
    _CommandError,
    _event_sink,
    _safe_id,
    _validate_release_notes,
    _validate_release_version,
)


class PublishingMixin:
    """Building the skill pack, sending it to the cloud and release previews."""

    def cmd_build_skill_package(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Build one workflow's compiled skill into the shared local package
        directory. Scoped to that one workflow — a sibling workflow that isn't
        compiled, edited, or tested yet never blocks this build."""
        from conxa_compile.packaging.skill_package_builder import build_skill_package

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        display_name = str(payload.get("display_name") or "").strip() or None
        version = str(payload.get("version") or "0.1.0")
        skill_slug = str(payload.get("skill_slug") or "").strip()
        only_workflow_id = None
        if skill_slug:
            only_workflow_id = self._resolve_workflow_by_skill_slug(workspace_id, skill_slug).id
        if not payload.get("for_test"):
            # A release build packs approved workflows; "Ask me" can reopen questions on an approved one.
            from conxa_core.storage.workflow_store import list_workflows

            self._require_no_unanswered_questions(
                [w for w in list_workflows(workspace_id) if only_workflow_id in (None, w.id)])
        return build_skill_package(
            workspace_id,
            company_name=display_name,
            version=version,
            only_workflow_id=only_workflow_id,
            realtime_sink=_event_sink(rid),
            # A test build (for_test) isn't a release: it doesn't need the approval that the
            # publish/installer paths require, because testing comes before approving.
            require_signed_off=not bool(payload.get("for_test")),
        )

    def cmd_publish_skill_pack(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Publish ONE skill's release to Conxa Cloud — the primary, mandatory
        release-management action. Skill Pack Publishing owns version history,
        release notes, and publishing limits per skill; Build Installer (below)
        becomes a secondary, advanced action that requires a release to already
        exist.

        Skill-scoped: publishes only the one workflow named by skill_slug. A
        sibling workflow's compile/test/sign-off status is never checked and
        its files are never uploaded."""
        from services import attribution
        from conxa_core.storage.skill_pack_store import get_skill_pack
        from conxa_core.workspace import workspace_dir_slug

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        pack = get_skill_pack(workspace_id)
        if pack is None:
            raise _CommandError("skill_pack_not_found", f"No skill pack built yet for workspace {workspace_id}")
        skill_slug = str(payload.get("skill_slug") or "").strip()
        if not skill_slug:
            raise _CommandError("invalid_input", "skill_slug is required")
        workflow = self._resolve_workflow_by_skill_slug(workspace_id, skill_slug)
        skill_slug = workflow.slug
        if not workflow.skill_id:
            raise _CommandError("workflow_uncompiled", f"Workflow {skill_slug!r} is not compiled yet")
        from conxa_compile.practice import replay

        if replay.is_demo(workflow):
            raise _CommandError("practice_workflow", "This is a practice workflow, made on the practice company, so it can’t be approved or published. Record your own workflow to publish.")

        self._require_no_unanswered_questions([workflow])

        # PROD-3: patch_gate only fires on an edit — this is the check that actually blocks a
        # release. A destructive step whose compile-time-detected entity binding is still
        # unconfirmed must never reach a real customer's machine.
        self._require_confirmed_entity_bindings(workflow.skill_id, skill_slug)
        # Proof of Done: a step that can't be undone must have a completion check someone tested or agreed to.
        self._require_proof_for_irreversible(workflow.skill_id, skill_slug)

        company_slug = workspace_dir_slug(workspace_id)
        version = _validate_release_version(payload.get("version"))
        release_notes = _validate_release_notes(payload.get("release_notes"))

        # Invariant: auth.json must never leave the machine, including via publish.
        from conxa_core.config import settings as _settings
        skill_pack_dir = Path(_settings.data_dir) / "skill-packs" / company_slug
        if skill_pack_dir.exists() and any(skill_pack_dir.rglob("auth.json")):
            raise _CommandError(
                "auth_file_in_build_input",
                "Refusing to publish: auth.json found under the built skill pack.",
            )

        from conxa_core.storage.group_store import get_group
        from services import studio_sync

        group = get_group(workflow.group_id) if workflow.group_id else None
        sink = _event_sink(rid)
        publish_info = self._publish_skill_pack(
            company_slug=company_slug,
            company_name=pack.display_name,
            skill_slug=skill_slug,
            version=version,
            release_notes=release_notes,
            group_id=attribution.cloud_group_id(workflow.group_id),
            workflow_id=workflow.id,
            group_name=group.name if group else "",
            workflow_name=workflow.name,
            tests_passed=workflow.last_test_status == "passed",
            skill_sha=studio_sync.skill_sha(workflow),
            recording_duration_seconds=workflow.recording_duration_seconds,
            sink=sink,
        )
        if not publish_info:
            raise _CommandError(
                "cloud_publish_failed",
                "Skill pack publish did not complete. Check your Conxa Cloud connection and sign-in.",
            )
        self._sync_app_graphs_quietly(workspace_id)
        return publish_info

    def cmd_list_skill_pack_versions(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Release history for ONE skill on the Skill Pack Publishing / Release
        Center page — version, release notes, publish timestamp, and the
        current stable release, all scoped to this skill's own history."""
        generation, company_slug = self._resolve_release_company(payload)
        skill_slug = _safe_id(str(payload.get("skill_slug") or ""), "skill_slug")
        return self._cloud_json(
            f"/api/v1/workflows/{generation}/skill-packs/versions?skill_slug={quote(skill_slug)}"
        )

    def _resolve_release_company(self, payload: dict[str, Any]) -> tuple[str, str]:
        """Shared by every Release Center RPC handler below: resolve
        (installer_generation, company_slug) for cloud API calls. company_slug
        is now derived from workspace_id via workspace_dir_slug."""
        from conxa_core.storage.skill_pack_store import get_skill_pack
        from conxa_core.workspace import workspace_dir_slug

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        pack = get_skill_pack(workspace_id)
        if pack is None:
            raise _CommandError("skill_pack_not_found", f"No skill pack built yet for workspace {workspace_id}")
        company_slug = workspace_dir_slug(workspace_id)
        return self._installer_generation(), company_slug

    def cmd_release_preview(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Everything the Release Center needs to show before the user clicks
        Publish: proposed vs. previous version, deterministic diff, artifact hash,
        and whether the candidate is a duplicate or a no-op republish. Reads the
        already-built pack exactly as ``cmd_publish_skill_pack`` would upload it —
        read-only, no mutation — so nothing shown here can drift from what
        actually gets recorded on Publish. Scoped to one skill: only that
        skill's own files are read, against only that skill's own previous
        version."""
        generation, company_slug = self._resolve_release_company(payload)
        skill_slug = _safe_id(str(payload.get("skill_slug") or ""), "skill_slug")
        files = self._collect_skill_pack_files(company_slug, skill_slug)
        body = {
            "version": str(payload.get("version") or ""),
            "skill_slug": skill_slug,
            "group_id": self._skill_group_id(company_slug, skill_slug),
            "files": files,
        }
        return self._cloud_json(
            f"/api/v1/workflows/{generation}/releases/preview", method="POST", body=body
        )
