"""What a person did by hand when a run met something that was not recorded (owner, 2026-12-26): what one kept entry may
hold. Used by the app, which builds the entry from a recording, and by the cloud, which adds it to the version the admin
approves. Mirrors runtime/app/popups/learned_steps.js.
"""

from __future__ import annotations

import re
from typing import Any

from conxa_core.popup_answers import is_risky_label

# Plain things a person does on a page. Never an address, a script, an agent span, another workflow or a pause.
TYPES = frozenset({"click", "dblclick", "focus", "date_pick", "type", "fill", "select", "select_option", "set_radio", "set_checkbox", "check",
                   "uncheck", "press_key", "hover", "scroll", "frame_enter", "frame_exit"})
MAX_STEPS = 30
# Everything a step here may carry (skill_package_builder_saved_skill.py writes them). No condition, branch or policy.
STEP_KEYS = frozenset({"type", "intent", "label", "selector", "value", "identity_bundle", "compiled_selectors", "confidence",
                       "handler_hints", "frame", "destructive", "validation", "source_step_key", "delta_x", "delta_y", "key"})
_EXACT = re.compile(r"[0-9a-f]{64}")


def clean(entry: Any) -> dict[str, Any]:
    """The entry with only what it may hold. Raises ValueError for anything that is not plain page actions."""
    if not isinstance(entry, dict):
        raise ValueError("learned_steps_required")
    steps = entry.get("steps")
    if not isinstance(steps, list) or not 0 < len(steps) <= MAX_STEPS:
        raise ValueError("learned_steps_required")
    for step in steps:
        if not isinstance(step, dict) or step.get("type") not in TYPES:
            raise ValueError("learned_step_not_allowed")
        if set(step) - STEP_KEYS:
            raise ValueError("learned_step_field_not_allowed")
    if entry.get("often") not in ("sometimes", "always") or not entry.get("step_key") or not entry.get("id"):
        raise ValueError("learned_steps_incomplete")
    sig = entry.get("signature")
    if sig is not None:
        if not isinstance(sig, dict) or not _EXACT.fullmatch(str(sig.get("exact") or "")):
            raise ValueError("popup_signature_required")
        sig = {"title": str(sig.get("title") or "")[:120], "exact": sig["exact"],
               **{k: [str(w)[:120] for w in sig.get(k) or []][:12] for k in ("button_labels", "field_labels")}}
    return {"id": str(entry["id"])[:64], "often": entry["often"], "step_key": str(entry["step_key"])[:120], "signature": sig, "steps": steps}


def types_text(entry: dict[str, Any]) -> bool:
    """Does it hold something a person typed or picked? Such an entry stays on their computer."""
    return any(s.get("value") not in (None, "", True, False) and s.get("type") not in ("press_key", "scroll") for s in entry["steps"])


# What may be said about an element outside the computer it was found on: a button's own words and marks. A link or a
# row is named after what it opens (a client), so only buttons go.
_NAMES = ("inner_text", "aria_label", "value_label")
_OWN = (*_NAMES, "role", "tag", "data_testid", "input_type")
_SELECTOR = re.compile(r'internal:(?:role=button\[name="([^"\\]*)"[is]?\]|text="([^"\\]*)"[is]?|testid=\[data-test(?:id|-id)="([^"\\]*)"[is]?\])')
_NUMBERS = re.compile(r"\d{3}|\d.*\d.*\d|@")


def shareable(entry: dict[str, Any]) -> dict[str, Any] | None:
    """The entry as it may leave the computer: no headings, rows, nearby words or addresses, only the pressed element's own
    name. None when it must stay: something was typed, an element is known only by what is round it, its name holds
    numbers, or it takes the place of a step and may not be undone (without the words round it, it could be the wrong row).
    The cloud accepts nothing that this would change."""
    if types_text(entry):
        return None
    sig, steps = entry.get("signature"), []
    for step in entry["steps"]:
        bundle = step.get("identity_bundle") or {}
        own = {k: v for k, v in (bundle.get("fingerprint") or {}).items() if k in _OWN and v not in (None, "")}
        said = [str(own[k]) for k in (*_NAMES, "data_testid") if own.get(k)]
        signals = [{k: s[k] for k in ("engine", "selector", "durability", "orthogonality_class", "unique_at_compile", "source") if k in s}
                   for s in bundle.get("signals") or [] if isinstance(s, dict)
                   and (m := _SELECTOR.fullmatch(str(s.get("selector")))) and next(g for g in m.groups() if g is not None) in said]
        name = next((str(own[k]) for k in _NAMES if own.get(k)), "")
        if own.get("role") != "button" or not signals or not name or len(name) > 60 or any(_NUMBERS.search(w) or len(w) > 60 for w in said) or bundle.get("frame_chain") \
                or bundle.get("shadow_path") or step.get("frame"):
            return None   # shortcut: steps in a frame or a web component stay too (a frame's address can hold a client's); share them when an admin asks
        risky = bool(step.get("destructive")) or any(is_risky_label(w) for w in said)
        if risky and not sig:
            return None
        steps.append({"type": step["type"], "label": name, "selector": signals[0]["selector"],
                      "identity_bundle": {"signals": signals, "fingerprint": own, "frame_chain": [], "shadow_path": []},
                      **({"key": step["key"]} if step.get("key") else {}), **({"destructive": True} if risky else {})})
    if sig and _NUMBERS.search(" ".join([sig["title"], *sig["button_labels"], *sig["field_labels"]])):
        return None
    return {**entry, "steps": steps}


def with_entry(entries: Any, entry: Any) -> list[dict[str, Any]]:
    """``entries`` with this one first, replacing an earlier one for the same popup or step."""
    new = clean(entry)
    where = lambda e: (e.get("signature") or {}).get("exact") or e.get("step_key")  # noqa: E731
    return [new, *(e for e in entries or [] if isinstance(e, dict) and where(e) != where(new))][:50]


def note(entry: dict[str, Any]) -> str:
    """One line for the admin: what will now be done, and what cannot be undone about it."""
    did = ", then ".join(f'{s["type"].replace("_", " ")} "{str(s.get("label") or s.get("intent") or "")[:80]}"' for s in entry["steps"])
    where = f'On the popup "{entry["signature"]["title"] or "with no title"}"' if entry["signature"] else f'When step "{entry["step_key"]}" is not on the page'
    risky = ". This may not be possible to undo" if any(s.get("destructive") for s in entry["steps"]) else ""
    return f"{where}: {did}{risky}"
