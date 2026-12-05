"""The company's own AI (its provider keys or its own model server), called straight from this computer.

Conxa's cloud never sees what goes here. There is no fallback: when the company's AI does not
answer, the job waits or fails.
"""

from __future__ import annotations

import base64
import json
import struct
import urllib.error
import urllib.request
import zlib
from pathlib import Path
from typing import Any

from conxa_core.llm.client import _chat_completions_url
from conxa_core.llm.router import LLMRouter, PoolEntry

_PROBE_TIMEOUT_S = 60


def ask(cfg: dict[str, Any], task: str, payload: dict[str, Any], timeout_ms: int,
        error_detail: list[str] | None = None) -> dict[str, Any] | None:
    entry = PoolEntry(
        provider="company", endpoint=cfg["endpoint"], api_key=cfg.get("api_key") or "",
        text_model=cfg["model"], vision_model=cfg.get("vision_model") or cfg["model"],
        pool="premium", auth_style=cfg.get("auth") or "bearer",
    )
    # A model named by the caller is one of Conxa's; the company's setting decides here.
    own = {k: v for k, v in payload.items() if k != "model"}
    return LLMRouter().call_entry_directly(entry, task, own, timeout_ms, error_detail=error_detail)


def _red_square() -> str:
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data))

    rows = (b"\x00" + b"\xff\x00\x00" * 32) * 32
    png = (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 32, 32, 8, 2, 0, 0, 0))
           + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b""))
    return "data:image/png;base64," + base64.b64encode(png).decode("ascii")


def _chat(cfg: dict[str, Any], model: str, content: Any, **extra: Any) -> dict[str, Any]:
    key = cfg.get("api_key") or ""
    headers = {"Content-Type": "application/json"}
    if cfg.get("auth") == "api_key_header":
        headers["api-key"] = key
    elif key:
        headers["Authorization"] = f"Bearer {key}"
    body = {"model": model, "messages": [{"role": "user", "content": content}], **extra}
    request = urllib.request.Request(
        _chat_completions_url(cfg["endpoint"]), data=json.dumps(body).encode("utf-8"), headers=headers, method="POST")
    with urllib.request.urlopen(request, timeout=_PROBE_TIMEOUT_S) as response:
        return json.loads(response.read().decode("utf-8"))["choices"][0]["message"]


def probe(cfg: dict[str, Any]) -> dict[str, Any]:
    """What the model can do, by asking it: ``{"text", "json", "json_schema", "screenshots", "tools", "problem"}``."""
    found: dict[str, Any] = {"text": False, "json": False, "json_schema": False, "screenshots": False, "tools": False,
                             "problem": ""}
    model = cfg["model"]
    try:
        found["text"] = bool(_chat(cfg, model, "Reply with the word ok.").get("content"))
    except urllib.error.HTTPError as exc:
        found["problem"] = f"The address answered with an error ({exc.code}). Check the address, model name and key."
        return found
    except Exception:  # noqa: BLE001 -- any failure here means "this computer cannot use it"
        found["problem"] = "This computer could not get an answer from that address."
        return found

    def passes(check: Any) -> bool:
        try:
            return bool(check())
        except Exception:  # noqa: BLE001 -- a refused or garbled answer is a "no"
            return False

    found["json"] = passes(lambda: isinstance(json.loads(_chat(
        cfg, model, 'Reply with only this JSON: {"ok": true}', response_format={"type": "json_object"})["content"]), dict))
    found["json_schema"] = passes(lambda: json.loads(_chat(
        cfg, model, "Reply with the number 7 in the field n.",
        response_format={"type": "json_schema", "json_schema": {"name": "reply", "schema": {
            "type": "object", "properties": {"n": {"type": "integer"}}, "required": ["n"]}}})["content"])["n"] == 7)
    found["screenshots"] = passes(lambda: "red" in _chat(cfg, cfg.get("vision_model") or model, [
        {"type": "text", "text": "What colour is this square? Answer with one word."},
        {"type": "image_url", "image_url": {"url": _red_square()}},
    ])["content"].lower())
    found["tools"] = passes(lambda: _chat(
        cfg, cfg.get("vision_model") or model, "Press button 2 by calling the press tool.",
        tools=[{"type": "function", "function": {"name": "press", "description": "Press a numbered button",
                "parameters": {"type": "object", "properties": {"number": {"type": "integer"}}, "required": ["number"]}}}],
    ).get("tool_calls"))
    return found


def remember(path: Path, job: str, cfg: dict[str, Any], found: dict[str, Any]) -> None:
    """Keep what a test found, for this address and model only: a changed setting is a model nobody tested."""
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        saved = {}
    saved[job] = {"endpoint": cfg.get("endpoint"), "model": cfg.get("model"),
                  "found": {k: bool(found.get(k)) for k in ("text", "json", "json_schema", "screenshots", "tools")}}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(saved), encoding="utf-8")


def capabilities(path: Path, job: str, cfg: dict[str, Any]) -> dict[str, bool]:
    """What the last test of this exact address and model found; nothing is assumed when it was never tested."""
    try:
        row = json.loads(path.read_text(encoding="utf-8")).get(job) or {}
    except (OSError, ValueError, AttributeError):
        return {}
    if row.get("endpoint") != cfg.get("endpoint") or row.get("model") != cfg.get("model"):
        return {}
    return dict(row.get("found") or {})
