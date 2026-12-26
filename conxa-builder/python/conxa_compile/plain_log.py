"""The plain-words line for each step of a run on this computer, built from the engine's step-start markers.

Only the step kind and its recorded intent are used. A step that types, chooses, uploads or reads a value gets a
generic sentence, so what a person typed or what a page returned can never reach the screen (Run screen log)."""

from __future__ import annotations

from typing import Any

from conxa_core.step_words import GENERIC as _GENERIC, _UNSAFE, humanize, is_token  # noqa: F401  (humanize is imported from here elsewhere)

def _step_label(entry: dict[str, Any]) -> str:
    """The workflow card's own name for the step ("Click the checksums file"), unless it carries an address, an
    email or a long number, or is an internal token (EZ-61): then the generic sentence is used instead."""
    text = str(entry.get("label") or "").strip()
    if not text or _UNSAFE.search(text) or is_token(text):
        return ""
    return text if len(text) <= 60 else text[:60].rsplit(" ", 1)[0] + "…"


def line_for(entry: dict[str, Any]) -> dict[str, Any] | None:
    """A ``{step, text, state:'running'}`` row for a ``step_<i>_<kind>_start`` marker, else None."""
    phase = str(entry.get("phase") or "")
    if phase == "waiting_for_turn":
        return {"step": -1, "text": "Waiting for another run to finish", "state": "running"}
    if entry.get("step") is None or not phase.endswith("_start") or phase.startswith("inner_"):
        return None
    parts = phase.split("_")
    kind = parts[2] if len(parts) >= 4 else "step"
    if kind == "handover":
        return {"step": int(entry["step"]), "text": "Waiting for you: do your part in the window on the right, then press Done there.", "state": "needs_you"}
    text = _GENERIC.get(kind) or _step_label(entry) or (humanize(entry.get("intent")) if entry.get("intent") else "Clicking a button")
    return {"step": int(entry["step"]), "text": text, "state": "running"}


class PlainLog:
    """Keeps the rows; a row is done when the next step starts (same rule as the test card)."""

    def __init__(self) -> None:
        self.rows: list[dict[str, Any]] = []

    def add(self, entry: dict[str, Any]) -> list[dict[str, Any]]:
        """Rows that changed because of this entry (the one that finished, then the new one)."""
        row = line_for(entry)
        if row is None:
            return []
        changed = []
        for r in self.rows:
            if r["state"] in ("running", "needs_you") and r["step"] != row["step"]:
                r["state"] = "done"
                changed.append(dict(r))
        if self.rows and self.rows[-1]["step"] == row["step"]:  # a resume starts the same step again
            self.rows[-1].update(state=row["state"], text=row["text"])   # or now waits for the person, or goes on after them
            return changed + [dict(self.rows[-1])]
        self.rows.append(row)
        return changed + [dict(row)]

    def end(self, state: str) -> list[dict[str, Any]]:
        """The run ended: the last running row takes the end state (done, failed or needs_you)."""
        out = []
        for r in self.rows:
            if r["state"] in ("running", "needs_you"):
                r["state"] = state
                out.append(dict(r))
        return out
