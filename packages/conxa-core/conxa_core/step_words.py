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


# The compiler's own generic intent tokens ("interact_<the element's words>"): the words after the prefix are whatever
# the page showed, so a person sees the plain action instead (EZ-61).
_TOKEN_WORDS = (
    ("interact", "Clicking an item"), ("activate_control", "Clicking a button"),
    ("provide_input", "Filling in a field"), ("navigate_link", "Following a link"),
)


def is_token(text: str) -> bool:
    """A name made of words joined by underscores (an internal token), not a sentence."""
    return bool(text) and " " not in text and "_" in text


def humanize(intent: str) -> str:
    raw = str(intent or "").strip()
    for prefix, words in _TOKEN_WORDS:
        if raw == prefix or raw.startswith(prefix + "_"):
            return words
    text = raw.replace("_", " ")
    return (text[:1].upper() + text[1:]) if text else "A step"


def step_title(step: Any) -> str:
    step = step if isinstance(step, dict) else {}
    text = GENERIC.get(str(step.get("type") or "")) or (humanize(step.get("intent")) if step.get("intent") else "A step")
    if _UNSAFE.search(text):
        return "A step"
    return text if len(text) <= 60 else text[:60].rsplit(" ", 1)[0]
