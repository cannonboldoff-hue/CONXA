"""One plain name for a step, used by the run log on the computer and by the cloud's fix cards.

Typing, choosing, uploading and reading steps get a generic sentence, and a name that carries an address, an email
or a long number is dropped, so what a person typed or a page returned never reaches a screen."""

from __future__ import annotations

import re
from typing import Any

GENERIC = {
    "fill": "Filling in a field", "type": "Filling in a field", "select": "Choosing an option",
    "upload": "Uploading a file", "extract": "Reading a value",
}
_UNSAFE = re.compile(r"@|://|\d{4}")


def humanize(intent: str) -> str:
    text = str(intent or "").replace("_", " ").strip()
    return (text[:1].upper() + text[1:]) if text else "A step"


def step_title(step: Any) -> str:
    step = step if isinstance(step, dict) else {}
    text = GENERIC.get(str(step.get("type") or "")) or (humanize(step.get("intent")) if step.get("intent") else "A step")
    if _UNSAFE.search(text):
        return "A step"
    return text if len(text) <= 60 else text[:60].rsplit(" ", 1)[0]
