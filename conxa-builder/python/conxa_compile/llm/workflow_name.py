"""A name for a workflow the person did not name: one model call, checked by code.

The caller (handlers/compile_flow.py) builds the facts, which carry no typed value, and decides whether the name is
free. Nothing is stored or cached. Never raises.
"""

from __future__ import annotations

import json
import re
from typing import Any

from conxa_compile.llm.client import call_llm

# The questions wait for this, so it is not the long budget the recap gets.
_TIMEOUT_MS = 30_000
_QUOTES = "\"'`“”‘’"


def clean_name(said: Any) -> str | None:
    """The model's answer as a name, or None when it cannot be one."""
    name = " ".join(str(said or "").split()).rstrip(".!?,;:")
    if len(name) > 1 and name[0] in _QUOTES and name[-1] in _QUOTES:
        name = name[1:-1].strip().rstrip(".!?,;:")
    # Asked for 6 words at most; one or two over is still a good name and not worth another ask.
    if not 2 <= len(name.split()) <= 8 or len(name) > 60 or "@" in name or re.search(r"\d{4}", name):
        return None
    return name


def suggest_name(facts: dict[str, Any], refused: list[str]) -> str | None:
    """One ask. ``refused`` are the names already taken, so the next answer differs."""
    payload = {**facts, "refused": refused} if refused else facts
    try:
        raw = call_llm("workflow_name", {"user_text": json.dumps(payload, ensure_ascii=False)}, _TIMEOUT_MS)
    except Exception:  # noqa: BLE001 -- the caller says it could not pick a name
        return None
    return clean_name(raw.get("name")) if isinstance(raw, dict) else None
