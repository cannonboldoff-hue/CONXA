"""Calls to the Conxa cloud: the signed-in token, errors and compile credits."""

from __future__ import annotations

import json
import os
import re
from urllib.parse import urlparse
from typing import Any

from handlers.protocol import _CommandError


class CloudCallsMixin:
    """Calls to the Conxa cloud: the signed-in token, errors and compile credits."""

    def _cloud_api_base(self) -> str:
        return (self._cloud_api or "https://apis.conxa.in").rstrip("/")

    @staticmethod
    def _rebase_to_cloud(url: str, cloud_api: str) -> str:
        """Keep an absolute address's path (and query) but put it on `cloud_api`. Empty stays empty."""
        if not url:
            return ""
        parts = urlparse(url)
        return f"{cloud_api.rstrip('/')}{parts.path}" + (f"?{parts.query}" if parts.query else "")

    def _auto_publish_enabled(self) -> bool:
        if os.environ.get("CONXA_DISABLE_AUTO_PUBLISH") == "1":
            return False
        parsed = urlparse(self._cloud_api_base())
        return parsed.hostname not in {"127.0.0.1", "localhost", ""}

    def _installer_generation(self) -> str:
        """The Conxa-owned platform generation ("v1"/"v2"/...) that
        Build Studio should stamp into new skill-pack publishes. Cached for the process lifetime. Never blocks the build —
        falls back to "v2" if the cloud is unreachable."""
        if self._installer_generation_cache is not None:
            return self._installer_generation_cache
        try:
            payload = self._cloud_json("/api/v1/workflows/generations")
            generation = str(payload.get("current") or "").strip() or "v2"
        except Exception:
            generation = "v2"
        self._installer_generation_cache = generation
        return generation

    def _cloud_token(self) -> str:
        try:
            token = self._auth_service().get_token()
        except Exception as exc:
            raise _CommandError(
                "cloud_auth_required",
                "Sign in to Conxa and try again.",
            ) from exc
        if not token:
            raise _CommandError(
                "cloud_auth_required",
                "Sign in to Conxa and try again.",
            )
        return token

    def _cloud_json(self, path: str, *, method: str = "GET", body: dict[str, Any] | None = None) -> dict[str, Any]:
        import urllib.request

        from services.machine_id import get_machine_id_hash

        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(f"{self._cloud_api_base()}{path}", data=data, method=method)
        if body is not None:
            req.add_header("Content-Type", "application/json")
        req.add_header("Authorization", f"Bearer {self._cloud_token()}")
        machine_hash = get_machine_id_hash()
        if machine_hash:
            req.add_header("X-Conxa-Machine", machine_hash)
        # Which computer this is and which Conxa it runs, so the dashboard shows it online while the app is in use and
        # names the version the person sees in About (T-BUG-23, T-UX-34).
        try:
            from conxa_compile.running import computer_runtime as cr

            install = (cr.home() / "data" / "identity" / "install_id").read_text(encoding="utf-8").strip()
            req.add_header("X-Conxa-Install", install)
        except OSError:
            pass
        if app_version := os.environ.get("CONXA_APP_VERSION", "").strip():
            req.add_header("X-Conxa-App-Version", app_version)
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                error_payload = json.loads(exc.read().decode("utf-8"))
                detail = str(error_payload.get("detail") or "")
            except Exception:
                detail = ""
            if detail:
                raise _CommandError(detail, self._entitlement_error_message(detail)) from exc
            raise _CommandError("cloud_unreachable", f"Conxa Cloud returned HTTP {exc.code}.") from exc
        except Exception as exc:
            raise _CommandError("cloud_unreachable", f"Conxa Cloud is unreachable: {exc}") from exc
        return payload if isinstance(payload, dict) else {}

    def _entitlement_error_message(self, code: str) -> str:
        messages = {
            "compile_credit_limit_exceeded": "Monthly compile credits are exhausted for this workspace.",
            "human_edit_pool_exceeded": "Monthly AI credits are exhausted for this workspace.",
            "ai_credits_exceeded": "Monthly AI credits are exhausted for this workspace.",
            "computer_limit": "Your company has used all its computers. Ask your admin.",
            "not_invited": "This email has not been given access to Conxa. Ask your admin to invite you.",
            "employee_email": "This email belongs to a person on a company's team. Use the Conxa app to sign in.",
            "groups_admin_only": "Only your admin can add or rename groups, on the Conxa website.",
            "trial_expired": "The 30-day free trial has ended. Upgrade to keep building.",
            "entitlements_unavailable": "Cloud entitlements are unavailable, so quota-gated actions are blocked.",
            "invalid_usage_class": "Invalid LLM usage class.",
            "legal_version_mismatch": "The Terms and Privacy Policy changed while you were reading them. Reopen Build Studio to see the current version.",
            "legal_acceptance_required": "Accept the Conxa Terms and Privacy Policy to continue.",
            "account_revoked": "Your access was removed. Ask your workspace admin.",
            "builder_seat_required": "You can't build workflows here. Ask your admin.",
            "group_permission_denied": "You don't have permission for this group. Ask your workspace admin.",
            "group_deleted": "Your admin removed this group.",
            "skill_slug_taken": "Another workflow already uses this name. Rename this one and send it again.",
            "ai_user_limit_exceeded": "You've reached your personal AI limit for this month. Ask your admin.",
            "ai_channel_limit_exceeded": "The company's AI limit for Build Studio is used up for this month. Ask your admin.",
        }
        return messages.get(code, code)

    def _compile_reservation_id(self, rid: str, workflow_id: str, session_id: str) -> str:
        raw = f"cmp_{rid}_{workflow_id}_{session_id}"
        return re.sub(r"[^A-Za-z0-9_.:-]+", "_", raw)[:240]

    def _reserve_compile_credit(
        self,
        *,
        reservation_id: str,
        workflow_id: str,
        session_id: str,
    ) -> dict[str, Any]:
        from services import attribution

        group_id = ""
        if workflow_id:
            headers = attribution.headers_for(workflow_id)
            group_id = headers.get("X-Conxa-Group", "")
        reply = self._cloud_json(
            "/api/v1/usage/compile/reserve",
            method="POST",
            body={
                "reservation_id": reservation_id,
                "workflow_id": workflow_id,
                "session_id": session_id,
                "group_id": group_id,
            },
        )
        self._compile_ids[workflow_id] = reservation_id
        return reply

    def _commit_compile_credit(self, reservation_id: str) -> dict[str, Any]:
        return self._cloud_json(
            "/api/v1/usage/compile/commit",
            method="POST",
            body={"reservation_id": reservation_id},
        )

    def _release_compile_credit(self, reservation_id: str) -> None:
        try:
            self._cloud_json(
                "/api/v1/usage/compile/release",
                method="POST",
                body={"reservation_id": reservation_id},
            )
        except Exception:
            pass

    def _refund_compile_credit(self, reservation_id: str) -> None:
        """Refund a *committed* reservation — used only when a compile aborts
        on an infrastructure failure after the credit was already spent (see
        handlers/compile.py). Best-effort like _release_compile_credit: a
        failed refund call shouldn't turn one broken thing into two."""
        try:
            self._cloud_json(
                "/api/v1/usage/compile/refund",
                method="POST",
                body={"reservation_id": reservation_id},
            )
        except Exception:
            pass
