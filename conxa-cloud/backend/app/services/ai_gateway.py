"""A company gateway in front of its own AI (SG-32): the computer proves who it is with a short-lived ticket
instead of holding the company's provider key.

The ticket is signed by Conxa Cloud. The gateway checks it with ``POST /api/v1/ai-gateway/verify`` (so a
revoked person stops working at once, not when the ticket runs out) and holds the real provider key itself.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import time
from typing import Any

from conxa_core.config import settings

from app.services import access, ai_settings
from app.services.saas import Principal

TICKET_TTL_S = 15 * 60
_PREFIX = "cxg1"


class GatewayError(Exception):
    def __init__(self, code: str, status_code: int = 400) -> None:
        super().__init__(code)
        self.code = code
        self.status_code = status_code


def _key() -> bytes:
    raw = (settings.byok_encryption_key or "").strip()
    if not raw:
        raise GatewayError("key_storage_not_configured", 500)
    return hashlib.sha256(b"conxa-ai-gateway-ticket|" + raw.encode("utf-8")).digest()


def _b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _unb64(text: str) -> bytes:
    return base64.urlsafe_b64decode(text + "=" * (-len(text) % 4))


def _sign(body: str) -> str:
    return _b64(hmac.new(_key(), body.encode("ascii"), hashlib.sha256).digest())


def issue(principal: Principal, job: str, *, now: float | None = None) -> dict[str, Any]:
    """A ticket for ``job`` when this workspace's setting uses the gateway and this person may do that job."""
    if job not in ai_settings.JOBS:
        raise GatewayError("invalid_ai_config", 404)
    cfg = ai_settings.for_computer(principal.workspace_id, job)
    if cfg.get("source") != "company" or cfg.get("auth") != "conxa_ticket":
        raise GatewayError("gateway_not_in_use", 409)
    email = access.email_for(principal) or ""
    payload = {
        "ws": principal.workspace_id, "uid": principal.user_id, "email": email, "job": job,
        "exp": int((time.time() if now is None else now) + TICKET_TTL_S),
    }
    body = _b64(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    return {"ticket": f"{_PREFIX}.{body}.{_sign(body)}", "expires_in": TICKET_TTL_S}


def verify(ticket: str, *, now: float | None = None) -> dict[str, Any]:
    """What the gateway needs to know: who, in which company, for which job. Raises ``invalid_ticket`` for a
    forged or expired one and ``person_not_active`` once the person was revoked."""
    parts = str(ticket or "").split(".")
    if len(parts) != 3 or parts[0] != _PREFIX:
        raise GatewayError("invalid_ticket", 401)
    if not hmac.compare_digest(_sign(parts[1]), parts[2]):
        raise GatewayError("invalid_ticket", 401)
    try:
        payload = json.loads(_unb64(parts[1]))
    except ValueError as exc:
        raise GatewayError("invalid_ticket", 401) from exc
    if (time.time() if now is None else now) >= int(payload.get("exp") or 0):
        raise GatewayError("invalid_ticket", 401)
    ws, job, email = str(payload["ws"]), str(payload["job"]), str(payload.get("email") or "")
    cfg = ai_settings.for_computer(ws, job)
    if cfg.get("source") != "company" or cfg.get("auth") != "conxa_ticket":
        raise GatewayError("gateway_not_in_use", 409)
    row = access.get_person(ws, email) if email else None
    if row is not None and row.get("status") == "revoked":
        raise GatewayError("person_not_active", 403)
    return {"active": True, "workspace_id": ws, "email": email, "job": job,
            "role": "builder" if row and row["roles"].get("builder") else "runner"}
