"""The names steps go by when a model is asked about them (MD-36, EZ-99).

A step's own key is ``rec<event number>`` and the presses of the second question are numbered 0, 1, 2. A model that
counts instead of copying then writes a name that exists, but on another step, and a harmless step's "can be undone"
lands on one that cannot. So a model is only ever shown a code it cannot work out, and only a code that was sent
resolves. Swapped at the one place a request leaves the machine (services/llm_proxy_client.py)."""

from __future__ import annotations

import hashlib
import json
from typing import Any


def _code(name: str) -> str:
    return "s" + hashlib.sha256(f"step:{name}".encode("utf-8")).hexdigest()[:10]


def _coded(items: Any, field: str, names: dict[str, str]) -> list[Any]:
    out = []
    for item in items or []:
        if isinstance(item, dict) and item.get(field):
            name = str(item[field])
            names[_code(name)] = name
            item = {**item, field: _code(name)}
        out.append(item)
    return out


def encode(task: str, payload: dict[str, Any]) -> tuple[dict[str, Any], dict[str, str]]:
    """``payload`` with every step's name replaced by its code, and what each code stands for."""
    names: dict[str, str] = {}
    data = payload.get("input")
    if not isinstance(data, dict):
        return payload, names
    if task == "workflow_review":
        data = {**data, "steps": _coded(data.get("steps"), "key", names)}
        window = data.get("window")
        if isinstance(window, dict):   # earlier steps are context only: an answer for one of them must not resolve
            data["window"] = {**window, "earlier": _coded(window.get("earlier"), "key", {})}
    elif task == "effect_check":
        data = {**data, "presses": _coded(data.get("presses"), "ref", names)}
    return {**payload, "input": data}, names


def decode(task: str, reply: dict[str, Any] | None, names: dict[str, str]) -> dict[str, Any] | None:
    """``reply`` with the codes turned back into names. A name that was never sent is marked with ``?`` so it can
    never match a step, even when the model guessed one that exists."""
    if not reply or not names:
        return reply

    def back(items: Any, field: str) -> Any:
        if not isinstance(items, list):
            return items
        return [{**i, field: _name(i[field])} if isinstance(i, dict) and field in i else i for i in items]

    def _name(code: Any) -> str:
        code = str(code).strip()
        return names.get(code, f"?{code}")

    if task == "effect_check":
        return {**reply, "answers": back(reply.get("answers"), "ref")}
    out = {**reply, **{k: back(reply[k], "step_key") for k in ("effects", "suggestions") if k in reply}}
    for item in out.get("suggestions") or []:   # group_steps names its last step inside a JSON string
        if isinstance(item, dict) and item.get("kind") == "group_steps":
            try:
                proposed = item["proposed"] if isinstance(item["proposed"], dict) else json.loads(item["proposed"])
                item["proposed"] = json.dumps({**proposed, "last_step_key": _name(proposed["last_step_key"])})
            except (KeyError, TypeError, ValueError):
                continue   # malformed: refused by _validate_findings
    return out
