"""Whose AI a workspace uses: one setting for building, one for running (admin only).

``conxa`` is Conxa's AI through the cloud proxy. ``company`` is the company's own
OpenAI-compatible address (its provider keys or its own model server): signed-in
company computers call it directly, so the cloud never sees what they send, and
the cloud's proxy refuses that job so nothing can fall back to Conxa quietly.

``auth: "conxa_ticket"`` is the company gateway: no provider key is kept or sent to a computer at all. Each
computer asks the cloud for a short-lived ticket (``services/ai_gateway.py``) and the gateway checks it.
"""

from __future__ import annotations

import base64
import os
from typing import Any
from urllib.parse import urlsplit

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from conxa_core.config import settings
from conxa_core.db import db_get, db_set
from conxa_core.llm.client import _is_openai_compatible_endpoint

from app.services.saas import Principal, add_audit_event

_NS = "workspace_ai"
JOBS = ("building", "running")
_NONCE_LEN = 12  # AES-GCM standard nonce size


class AiSettingsError(Exception):
    def __init__(self, code: str, status_code: int = 400) -> None:
        super().__init__(code)
        self.code = code
        self.status_code = status_code


def _cipher() -> AESGCM:
    try:
        key = base64.b64decode(settings.byok_encryption_key.strip())
    except ValueError as exc:
        raise AiSettingsError("key_storage_not_configured", 500) from exc
    if len(key) != 32:
        raise AiSettingsError("key_storage_not_configured", 500)
    return AESGCM(key)


def encrypt(plaintext: str) -> dict[str, str]:
    nonce = os.urandom(_NONCE_LEN)
    ciphertext = _cipher().encrypt(nonce, plaintext.encode("utf-8"), None)
    return {
        "nonce_b64": base64.b64encode(nonce).decode("ascii"),
        "ciphertext_b64": base64.b64encode(ciphertext).decode("ascii"),
    }


def decrypt(record: dict[str, Any]) -> str:
    nonce = base64.b64decode(str(record.get("nonce_b64") or ""))
    ciphertext = base64.b64decode(str(record.get("ciphertext_b64") or ""))
    return _cipher().decrypt(nonce, ciphertext, None).decode("utf-8")


def _stored(workspace_id: str) -> dict[str, Any]:
    record = db_get(_NS, workspace_id)
    return record if isinstance(record, dict) else {}


def _job(workspace_id: str, job: str) -> dict[str, Any]:
    cfg = dict(_stored(workspace_id).get(job) or {"source": "conxa"})
    # A setting saved while there was a separate screenshots model: that one reads pictures, so it is the model.
    if vision := cfg.pop("vision_model", ""):
        cfg["model"] = vision
    return cfg


def uses_company(workspace_id: str, job: str) -> bool:
    return _job(workspace_id, job).get("source") == "company"


def sends_video_to_conxa(workspace_id: str) -> bool:
    cfg = _job(workspace_id, "building")
    return cfg.get("source") != "company" or cfg.get("video") == "conxa"


def describe(workspace_id: str) -> dict[str, Any]:
    """Both settings without the key, only whether one is saved."""
    out: dict[str, Any] = {}
    for job in JOBS:
        cfg = dict(_job(workspace_id, job))
        cfg["has_key"] = bool(cfg.pop("key", None))
        out[job] = cfg
    return out


def for_computer(workspace_id: str, job: str) -> dict[str, Any]:
    """The setting with the key readable. Only ever sent to a signed-in company computer."""
    cfg = dict(_job(workspace_id, job))
    if cfg.get("source") == "company":
        key = cfg.pop("key", None)
        cfg["api_key"] = decrypt(key) if key else ""
    return cfg


def save(principal: Principal, job: str, body: dict[str, Any]) -> dict[str, Any]:
    if job not in JOBS:
        raise AiSettingsError("invalid_ai_config", 404)
    if body.get("source") != "company":
        cfg: dict[str, Any] = {"source": "conxa"}
    else:
        from app.services.entitlements import _limits_from_billing
        from app.services.saas import billing_for_workspace

        if not _limits_from_billing(billing_for_workspace(principal.workspace_id)).get("own_ai"):
            raise AiSettingsError("plan_required", 403)   # your own AI comes with Business and Enterprise
        endpoint = str(body.get("endpoint") or "").strip().rstrip("/")
        model = str(body.get("model") or "").strip()
        parts = urlsplit(endpoint)
        if parts.scheme not in ("http", "https") or not parts.netloc or not model or not _is_openai_compatible_endpoint(endpoint):
            raise AiSettingsError("invalid_ai_config")
        cfg = {
            "source": "company",
            "endpoint": endpoint,
            "model": model,
            "auth": body.get("auth") if body.get("auth") in ("api_key_header", "conxa_ticket") else "bearer",
            "video": "conxa" if body.get("video") == "conxa" else "skip",
        }
        api_key = str(body.get("api_key") or "").strip()
        old = _job(principal.workspace_id, job)
        if cfg["auth"] == "conxa_ticket":
            pass  # the gateway holds the provider key; nothing of the company's is kept here
        elif api_key:
            cfg["key"] = encrypt(api_key)
        elif old.get("endpoint") == endpoint and old.get("key"):
            cfg["key"] = old["key"]  # a key is only ever kept for the address it was entered for
    if job == "running":
        # Chat may run on each computer instead (12 GB or more). A computer that cannot do it uses this setting's
        # AI, or has no chat at all: the admin picks which. Never anything the admin did not choose.
        cfg["chat_local"] = bool(body.get("chat_local"))
        cfg["chat_fallback"] = "none" if body.get("chat_fallback") == "none" else "running_ai"
    db_set(_NS, principal.workspace_id, {**_stored(principal.workspace_id), job: cfg})
    add_audit_event(
        principal, "ai_setting_changed", resource_type="workspace", resource_id=principal.workspace_id,
        metadata={k: cfg.get(k) for k in ("source", "endpoint", "model", "video", "auth", "chat_local", "chat_fallback") if cfg.get(k)} | {"job": job},
    )
    return describe(principal.workspace_id)
