"""One card for the same question about several steps: merging the cards and splitting the answer."""

from __future__ import annotations

from typing import Any

from conxa_compile.conversation.step_naming import _quoted


# Kinds where the same question about several steps is one card with a row per step (owner, 2026-12-26). The questions
# stay one per step behind it, so what reads an answer per step is unchanged. Value: (ticked, unticked) choice ids; None =
# each row offers its own choices.
_ONE_CARD: dict[str, tuple[str, str] | None] = {"confirm": ("yes", "no"), "confirm_before": ("confirm", "no_confirm"),
                                                "popup": None, "popup_dismiss": None}


def has_ticks(question: dict[str, Any]) -> bool:
    """Its shared card is a list of tick boxes, not a choice per row."""
    return bool(_ONE_CARD.get(question.get("kind")))


def same_card(question: dict[str, Any], questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The unanswered questions that go on one card with this one, itself first; only itself when there is no other."""
    if question.get("kind") not in _ONE_CARD:
        return [question]
    return [question, *(q for q in questions if q is not question and q.get("kind") == question["kind"]
                        and q.get("status") in ("open", "queued"))]


def one_card(members: list[dict[str, Any]], ticked: bool = True) -> dict[str, Any]:
    """Title, body and rows of the card for ``members``. Doubtful steps start ticked, so not touching a row keeps it asking."""
    ticks = _ONE_CARD[members[0]["kind"]]
    seen: dict[tuple[str, str], int] = {}
    rows = []
    for q in members:
        name = str(q.get("step_name") or (q.get("target") and _quoted(q["target"])) or q["title"])
        where = str(q.get("page") or "")
        n = seen[name, where] = seen.get((name, where), 0) + 1
        rows.append((q, name, " · ".join(filter(None, (where, f"time {n}" if n > 1 else "")))))
    if ticks:
        return {"title": "These steps can’t be undone. Which should ask permission before they happen?", "multi": True,
                "body": "Ticked steps wait for a yes. The others just happen.",
                "choices": [{"id": q["id"], "label": name, "detail": where, "selected": ticked} for q, name, where in rows]}
    return {"title": "How often should each of these happen?", "multi": True, "body": "",
            "choices": [{**c, "id": f"{q['id']}={c['id']}", "group": name, "group_detail": where, "row": q["id"]}
                        for q, name, where in rows for c in q["choices"]]}


def split_answer(members: list[dict[str, Any]], selected: list[str]) -> list[dict[str, Any]] | None:
    """One answer per member from what was ticked on the shared card; None when a row has no answer, or more than one."""
    ticks = _ONE_CARD[members[0]["kind"]]
    if ticks:
        return [{"choice": ticks[0] if q["id"] in selected else ticks[1]} for q in members]
    out = []
    for q in members:
        picked = [c["id"] for c in q["choices"] if f"{q['id']}={c['id']}" in selected]
        if len(picked) != 1:
            return None
        out.append({"choice": picked[0]})
    return out


def shared_receipt(members: list[dict[str, Any]], receipts: list[str]) -> str:
    """What was decided, step by step: "Someone approves it first: Send, Delete. ..."."""
    said: dict[str, list[str]] = {}
    for q, r in zip(members, receipts):
        said.setdefault(r, []).append(str(q.get("step_name") or q.get("target") or q["title"]))
    return ". ".join(f"{r}: {', '.join(names)}" for r, names in said.items())
