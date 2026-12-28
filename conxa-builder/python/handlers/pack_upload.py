"""Collecting a skill pack's files and sending them to the cloud."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable

from handlers.protocol import _CommandError


class PackUploadMixin:
    """Collecting a skill pack's files and sending them to the cloud."""

    def _read_pack_json(self, company_slug: str) -> tuple[Path, dict[str, Any]]:
        """Locate + parse the already-built pack.json for a company slug.
        Read-only — callers that need to mutate it write it back themselves."""
        from conxa_core.config import settings as _settings

        packs_dir = Path(_settings.data_dir) / "skill-packs" / company_slug
        pack_path = packs_dir / "pack.json"
        if not pack_path.is_file():
            raise _CommandError("pack_not_built", f"No built skill pack for {company_slug}")
        return pack_path, json.loads(pack_path.read_text(encoding="utf-8"))

    def _skill_group_id(self, company_slug: str, skill_slug: str) -> str:
        """This skill's group folder name, as already written into the local
        pack.json mirror by ``_write_skill_packs_format`` (falls back to
        "_default", matching that function's own fallback)."""
        _pack_path, pack = self._read_pack_json(company_slug)
        return str((pack.get("skill_groups") or {}).get(skill_slug) or "_default")

    def _collect_skill_pack_files(self, company_slug: str, skill_slug: str) -> list[dict[str, str]]:
        """Every file under ONE skill's own directory (``{group_id}/{skill_slug}/``
        under the built pack's root — see skill_package_builder_output.py's
        ``_write_skill_packs_format``), base64-encoded the same way a publish
        upload encodes them. Paths stay relative to the pack root (not the skill
        directory) so they round-trip unchanged through the cloud's mutable
        mirror and delta-sync, which both key on ``{group_id}/{skill_slug}/...``.

        Shared by ``_publish_skill_pack`` (the real upload) and
        ``cmd_release_preview`` (a read-only dry run against the exact same
        bytes, so the preview never drifts from what publish sends). Never
        walks the whole company directory — that would upload every other
        skill's files on every single-skill publish."""
        from conxa_core.config import settings as _settings
        import base64

        packs_dir = Path(_settings.data_dir) / "skill-packs" / company_slug
        group_id = self._skill_group_id(company_slug, skill_slug)
        skill_dir = packs_dir / group_id / skill_slug
        files: list[dict[str, str]] = []
        for fpath in sorted(skill_dir.rglob("*")):
            if fpath.is_file():
                files.append(
                    {
                        "path": fpath.relative_to(packs_dir).as_posix(),
                        "content_base64": base64.b64encode(fpath.read_bytes()).decode("ascii"),
                    }
                )
        return files

    def _publish_skill_pack(
        self,
        *,
        company_slug: str,
        company_name: str,
        skill_slug: str,
        version: str,
        release_notes: str,
        group_id: str,
        group_name: str = "",
        workflow_name: str = "",
        tests_passed: bool = False,
        skill_sha: str = "",
        recording_duration_seconds: float | None = None,
        workflow_id: str = "",
        sink: Callable[[dict[str, Any]], None],
    ) -> dict[str, Any]:
        """Publish ONE skill's built files and rewrite local pack.json with cloud
        tracking. Never uploads a sibling skill's files — see
        ``_collect_skill_pack_files``.

        This only ever gets the version to "ready" in Conxa Cloud — it does
        NOT deploy it. A Cloud admin's explicit Release/Deploy action is what
        moves the stable channel and makes runtimes start receiving it; see
        docs/App-Flow.md.

        Mandatory operation: any real-cloud failure raises _CommandError (see
        cmd_publish_skill_pack). Only a local dev cloud that's simply unreachable
        is swallowed — see _auto_publish_enabled.
        """
        import urllib.request

        pack_path, pack = self._read_pack_json(company_slug)
        # Display-only, best-effort: each skill has its own independent version
        # now (see the cloud's per-skill version history), so this local field
        # just reflects whichever skill was most recently published.
        pack["skill_pack_version"] = version
        pack["release_notes"] = release_notes
        pack_path.write_text(json.dumps(pack, indent=2, ensure_ascii=False), encoding="utf-8")

        # Collected AFTER the write above so pack.json's own uploaded bytes (if
        # ever included) would carry this release's release_notes. Deliberately
        # uses the on-disk snapshot's own group id to find the built files —
        # that's wherever the last build actually wrote them — which can lag
        # behind `group_id` (the workflow's *current* group, passed in by the
        # caller) if the workflow was reassigned to a different group after
        # its last build. The two are independent on purpose: reporting the
        # live group_id to Cloud is what keeps Skill Packages from splitting
        # one group into two when that happens; the disk lookup must still use
        # the snapshot's id or it won't find the files at all.
        files = self._collect_skill_pack_files(company_slug, skill_slug)

        cloud_api = self._cloud_api_base()
        generation = self._installer_generation()
        body = json.dumps(
            {
                "skill_slug": skill_slug,
                "workflow_id": workflow_id,
                "group_id": group_id,
                "group_name": group_name,
                "workflow_name": workflow_name,
                "display_name": company_name or company_slug,
                "target_url": str(pack.get("target_url") or ""),
                "protected_url": str(pack.get("protected_url") or ""),
                "skill_pack_version": version,
                "release_notes": release_notes,
                "tests_passed": tests_passed,
                "skill_sha": skill_sha,
                "recording_duration_seconds": recording_duration_seconds,
                "files": files,
            }
        ).encode("utf-8")
        sink({"kind": "skill_pack_publish", "stage": "validated", "message": f"Validated {len(files)} files for {skill_slug}."})
        sink({"kind": "skill_pack_publish", "stage": "uploading", "message": f"Publishing {skill_slug} to Conxa Cloud..."})
        try:
            req = urllib.request.Request(
                f"{cloud_api}/api/v1/workflows/{generation}/skill-packs/upload",
                data=body,
                method="POST",
            )
            req.add_header("Content-Type", "application/json")
            # _cloud_token() also belongs inside this try: not being signed in is just as
            # much a reason a local dev cloud attempt can't proceed as it being unreachable.
            req.add_header("Authorization", f"Bearer {self._cloud_token()}")
            with urllib.request.urlopen(req, timeout=120) as resp:
                published = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            # The cloud responded — it's reachable but rejected the request (bad auth,
            # bad payload, duplicate version, unchanged artifact, etc). Always a real
            # failure, local cloud or not — the stable channel was never touched (see
            # publish_routes._publish_skill_pack_impl's write ordering).
            try:
                body_text = exc.read().decode("utf-8", errors="replace")
            except Exception:
                body_text = ""
            if exc.code == 409 and "skill_pack_artifact_unchanged" in body_text:
                raise _CommandError(
                    "skill_pack_artifact_unchanged",
                    f"Nothing changed since the current stable release of {company_slug} — "
                    "this exact skill pack is already published. Make a change before republishing.",
                ) from exc
            for code in ("builder_seat_required", "group_permission_denied", "group_deleted", "skill_slug_taken",
                         "account_revoked"):
                if f'"{code}"' in body_text:
                    raise _CommandError(code, self._entitlement_error_message(code)) from exc
            if exc.code == 409 and "test_required" in body_text:
                raise _CommandError(
                    "test_required", "The cloud has no passing test for this exact version yet. Test it again, then approve.",
                ) from exc
            if exc.code == 409:
                raise _CommandError(
                    "skill_pack_version_exists",
                    f"Skill pack version {version} already exists in Conxa Cloud. Bump the version and republish.",
                ) from exc
            sink({
                "kind": "skill_pack_publish",
                "stage": "failed",
                "message": f"Cloud publish failed — Conxa Cloud responded {exc.code}: {body_text or exc}",
            })
            raise _CommandError("cloud_publish_failed", f"Cloud publish failed: {exc} — {body_text}") from exc
        except Exception as exc:
            # Nothing responded at all (connection refused, DNS failure, timeout, or not
            # signed in). For a local API base this just means there's no usable dev cloud
            # to publish to right now — skip publishing gracefully rather than blocking the
            # build. A real, non-local cloud failing is still fatal — skill-pack publish is
            # mandatory once a real cloud is configured (see cmd_publish_skill_pack).
            if not self._auto_publish_enabled():
                sink({
                    "kind": "skill_pack_publish",
                    "stage": "skipped",
                    "message": f"Cloud publish skipped — {cloud_api} is not reachable ({exc})",
                })
                return {"skipped": True, "slug": company_slug, "version": version}
            sink({
                "kind": "skill_pack_publish",
                "stage": "failed",
                "message": f"Cloud publish failed — could not reach {cloud_api} ({exc})",
            })
            raise _CommandError("cloud_publish_failed", f"Cloud publish failed: {exc}") from exc

        tracking = dict(published.get("tracking") or {})
        if not tracking.get("tracking_token"):
            sink({
                "kind": "skill_pack_publish",
                "stage": "failed",
                "message": "Cloud publish failed — Conxa Cloud accepted the upload but did not return a tracking token.",
            })
            raise _CommandError("cloud_publish_failed", "Cloud publish did not return a tracking token.")

        # sync_url/tracking_url are already correctly versioned by the cloud (see
        # publish_routes._publish_skill_pack_impl) — just qualify the relative sync_url.
        from conxa_core.sync_paths import sync_delta_path

        sync_url = str(published.get("sync_url") or sync_delta_path(company_slug, generation))
        # The reply's absolute tracking address is built from the cloud's own configured base, which in a
        # dev setup can still name production. Studio keeps the path and uses the cloud it just published to.
        tracking["tracking_url"] = self._rebase_to_cloud(tracking.get("tracking_url", ""), cloud_api)
        pack["tracking"] = tracking
        pack["sync_endpoint"] = f"{cloud_api}{sync_url}"
        pack.pop("sync_token", None)  # computers sign in as a person; a pack carries no company key
        pack["installer_version"] = generation
        pack["published"] = {
            "cloud_api": cloud_api,
            "workspace_id": str(published.get("workspace_id") or ""),
            "published_at": published.get("published_at"),
        }
        pack_path.write_text(json.dumps(pack, indent=2, ensure_ascii=False), encoding="utf-8")
        workspace_id = str(published.get("workspace_id") or "")
        sink(
            {
                "kind": "skill_pack_publish",
                "stage": "published",
                "message": (
                    f"Uploaded {company_slug} v{version} — Ready for Release in Conxa Cloud "
                    f"(workspace {workspace_id or 'unknown'}). A Cloud admin must Release/Deploy "
                    f"it before any runtime receives it."
                ),
            }
        )
        return {
            "slug": company_slug,
            "version": version,
            "cloud_api": cloud_api,
            "workspace_id": workspace_id,
            "tracking_url": tracking.get("tracking_url", ""),
            "tracking_token_present": True,
            "sync_endpoint": pack["sync_endpoint"],
            "published_at": published.get("published_at"),
        }
