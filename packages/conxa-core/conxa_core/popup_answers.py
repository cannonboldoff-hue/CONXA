"""A person's answer to a popup nobody recorded: what may be repeated, and how a list of answers is changed.

Used by the app (it edits the workflow) and by the cloud (it builds the version the admin approves). The word lists are
also the compiler's (compiler/outcome_fork.py) and mirror runtime/app/popups/fork.js::mayReplay.
"""

from __future__ import annotations

import re
from typing import Any

# A button that, once pressed, cannot be taken back or that spends / sends / publishes.
IRREVERSIBLE_RE = re.compile(
    r"\b(delete|remove|erase|permanently|pay|buy|purchase|order|checkout|send|submit|publish|"
    r"transfer|revoke)\b",
    re.IGNORECASE,
)
# A choice inside a popup that changes or removes data.
CONSEQUENTIAL_RE = re.compile(
    r"\b(replace|overwrite|discard|delete|remove|erase|override|permanently|"
    r"don'?t save|do not save|revoke|reset|clear all)\b",
    re.IGNORECASE,
)
# Buttons that only ever mean "go away".
PURE_DISMISS = frozenset({
    "close", "cancel", "dismiss", "no thanks", "not now", "skip", "later", "maybe later", "x", "×",
})


def is_irreversible_label(label: Any) -> bool:
    return bool(IRREVERSIBLE_RE.search(str(label or "")))


def is_risky_label(text: Any) -> bool:
    """Words that say a press removes, changes, sends or pays. Mirrors runtime/app/popups/fork.js::risky."""
    return is_irreversible_label(text) or bool(CONSEQUENTIAL_RE.search(str(text or "")))


def may_replay(signature: dict[str, Any], choice: str) -> bool:
    """May a person's answer to a popup be repeated with nobody watching? Never on a popup with a button that can't be
    undone, never a choice that changes or removes data. A popup whose own words talk about that is repeated only for a
    "close this"."""
    if any(is_irreversible_label(b) for b in signature.get("button_labels") or []) or is_risky_label(choice):
        return False
    words = " ".join([str(signature.get("title") or ""), *(str(t) for t in signature.get("message_tokens") or [])])
    return re.sub(r"[^a-z0-9]+", " ", choice.lower()).strip() in PURE_DISMISS or not is_risky_label(words)


def _identity(signature: Any) -> tuple[Any, ...]:
    sig = signature if isinstance(signature, dict) else {}
    words = lambda key: tuple(sorted(str(w).strip().lower() for w in sig.get(key) or []))  # noqa: E731
    if sig.get("exact"):   # the popup word for word (runtime/app/popups/popup_memory.js::signatureOf)
        return (str(sig["exact"]),)
    return (str(sig.get("title") or "").strip().lower(), words("button_labels"), words("field_labels"))


def with_answer(answers: Any, signature: Any, choice: str, fills: dict[str, Any] | None = None,
                often: str | None = None, step_key: str | None = None) -> list[dict[str, Any]]:
    """``answers`` with this one first, replacing any earlier answer to the same popup. Raises ValueError for a choice
    that is not on the popup or may never be repeated."""
    if not isinstance(signature, dict):
        raise ValueError("popup_signature_required")
    clean: dict[str, Any] = {"title": str(signature.get("title") or "")[:120]}
    if re.fullmatch(r"[0-9a-f]{64}", str(signature.get("exact") or "")):   # without it no run repeats the answer
        clean["exact"] = signature["exact"]
    for key, most in (("button_labels", 12), ("field_labels", 12), ("message_tokens", 200)):   # all words: they tell untitled popups apart
        clean[key] = [str(w)[:120] for w in signature.get(key) or []][:most]
    if choice not in clean["button_labels"]:
        raise ValueError("popup_choice_not_on_popup")
    if not may_replay(clean, choice):
        raise ValueError("popup_choice_cannot_be_repeated")
    typed = {label: str(fills[label])[:500] for label in clean["field_labels"] if (fills or {}).get(label)}
    others = [a for a in answers or [] if _identity(a.get("signature")) != _identity(clean)]
    # "Every time" waits a few seconds for the popup before that step; anything else answers it when it shows.
    every = {"often": "always", "step_key": str(step_key)[:120]} if often == "always" and step_key else {}
    return [{"signature": clean, "choice": choice, "fills": typed, **every}, *others][:50]
