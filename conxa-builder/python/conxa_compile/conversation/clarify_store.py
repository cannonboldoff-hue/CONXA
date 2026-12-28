"""Where Clarify's questions and the reviewer's answers live (BUILD-32 / BUILD-37).

``data/workflows/<workflow_id>/clarify.json`` — deliberately NOT inside the skill document. A
compile with no answers must stay byte-identical to a compile that never asked anything (the
BUILD-25 rule), so the questions, their status and the answers sit beside the skill, and an
answer only ever changes the skill through the existing gated mutations.

Shape::

    {"skill_id": "...", "version": 1,
     "questions": [{"id", "kind", "step_key", "title", "body", "choices": [{"id", "label", "detail"}],
                    "multi": bool, "status": "open" | "answered" | "skipped",
                    "answer": {...} | null, "receipt": "...", "applied": {...} | null}]}

Fail-silent on disk errors, like the thread store.
"""

from __future__ import annotations

import json
import os
import threading
import time
from pathlib import Path
from typing import Any, Callable

from conxa_core.config import settings

# Re-entrant: ``mutate`` holds it across load → edit → save, and ``save`` takes it again.
_lock = threading.RLock()
_HELD_WAIT_S = 5.0


def _when_free(fn: Callable[[], Any]) -> Any:
    """``fn``, tried again for a while when Windows refuses it: another program (the background sync, a virus scan) has
    the file open. Without this the write that closed an answered question was dropped in silence (PG-37)."""
    until = time.monotonic() + _HELD_WAIT_S
    while True:
        try:
            return fn()
        except PermissionError:
            if time.monotonic() >= until:
                raise
            time.sleep(0.1)


def _path(workflow_id: str) -> Path:
    return settings.data_dir / "workflows" / workflow_id / "clarify.json"


def load(workflow_id: str) -> dict[str, Any] | None:
    # Under the lock too: on Windows a file that another thread has open can't be replaced or
    # removed, and ``save``/``clear`` swallow that error -- a write would silently be lost.
    with _lock:
        try:
            data = json.loads(_when_free(lambda: _path(workflow_id).read_text(encoding="utf-8")))
        except (OSError, json.JSONDecodeError):
            return None
    return data if isinstance(data, dict) else None


def save(workflow_id: str, data: dict[str, Any]) -> bool:
    path = _path(workflow_id)
    try:
        with _lock:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2, default=str), encoding="utf-8")
            _when_free(lambda: os.replace(tmp, path))
        return True
    except OSError:
        return False


def mutate(workflow_id: str, fn: Callable[[dict[str, Any]], Any]) -> dict[str, Any] | None:
    """Load, let ``fn`` edit the data in place, save — all under one lock, so two writers (an answer
    landing while a card id is recorded, or a stale-mark) can't overwrite each other's change.
    None when there is no question file, or the change could not be saved."""
    with _lock:
        data = load(workflow_id)
        if data is None:
            return None
        fn(data)
        return data if save(workflow_id, data) else None


def clear(workflow_id: str) -> None:
    # Under the same lock as ``mutate``: otherwise a writer that already loaded the file saves it
    # straight back after this removes it.
    with _lock:
        try:
            _path(workflow_id).unlink(missing_ok=True)
        except OSError:
            pass


def summary(workflow_id: str) -> dict[str, Any] | None:
    """``{"open": n, "queued": q, "answered": m, "skipped": k, "total": t}``, or None before any
    questions exist. Testing waits for every open question, whatever its kind."""
    data = load(workflow_id)
    if data is None:
        return None
    qs = [q for q in data.get("questions") or [] if isinstance(q, dict)]
    # Questions on one card (shared_cards.one_card) are one question to the person.
    waiting = {q.get("id") for q in qs if q.get("status") in ("open", "queued", "applying")}
    qs = [q for q in qs if q.get("asked_with") in (None, q.get("id")) or q["asked_with"] not in waiting]
    out = {
        "queued": sum(1 for q in qs if q.get("status") == "queued"),
        # An answer being applied is still open as far as the lifecycle goes: Test must not slip
        # through the gap between "applying" and "answered".
        "open": sum(1 for q in qs if q.get("status") in ("open", "applying")),
        "answered": sum(1 for q in qs if q.get("status") == "answered"),
        "skipped": sum(1 for q in qs if q.get("status") == "skipped"),
        "total": len(qs),
    }
    # Every question the person has not answered yet: shown, being applied, or held back for later.
    # An "assumed" one is the harness being sure, so it is not a question and never counts.
    out["unanswered"] = out["open"] + out["queued"]
    out["assumed"] = sum(1 for q in qs if q.get("status") == "assumed")
    if data.get("stage"):
        out["stage"] = data["stage"]   # "understand" while the pre-compile questions are being answered
        # The model's read of the recording failed, so these questions are plain: offer a re-watch.
        if data["stage"] == "understand" and (data.get("understanding") or {}).get("source") == "fallback":
            out["fallback"] = True
    return out


def get_question(workflow_id: str, question_id: str) -> dict[str, Any] | None:
    for q in (load(workflow_id) or {}).get("questions") or []:
        if isinstance(q, dict) and q.get("id") == question_id:
            return q
    return None


def update_question(workflow_id: str, question_id: str, **changes: Any) -> dict[str, Any] | None:
    hit: list[dict[str, Any]] = []

    def edit(data: dict[str, Any]) -> None:
        for q in data.get("questions") or []:
            if isinstance(q, dict) and q.get("id") == question_id:
                q.update(changes)
                hit.append(q)

    mutate(workflow_id, edit)
    return hit[-1] if hit else None


def answer_question(workflow_id: str, question_id: str, *, answer: Any, receipt: str, added_steps: int) -> bool:
    """Mark a question answered and add the steps its answer added, in one locked write. False when it was not saved."""
    return answer_questions(workflow_id, {question_id: (answer, receipt)}, added_steps)


def answer_questions(workflow_id: str, answers: dict[str, tuple[Any, str]], added_steps: int) -> bool:
    """``answer_question`` for every question on one shared card, all or none."""
    def edit(data: dict[str, Any]) -> None:
        for q in data.get("questions") or []:
            if isinstance(q, dict) and q.get("id") in answers:
                answer, receipt = answers[q["id"]]
                q.update(status="answered", answer=answer, receipt=receipt, base_version=None, applying_since=None)
        data["added_steps"] = int(data.get("added_steps") or 0) + added_steps

    return mutate(workflow_id, edit) is not None


def sync_not_variable(workflow_id: str, read_doc: Callable[[], dict[str, Any] | None]) -> None:
    """Keep each "can't change each time yet" question (PG-17) true to the workflow: closed by code once its step follows
    an input or is gone, open again when that is undone. The person's own "always the recorded one" is never touched."""
    from conxa_compile.conversation import clarify

    asked = [q for q in (load(workflow_id) or {}).get("questions") or [] if isinstance(q, dict) and q.get("kind") == "not_variable"]
    if not asked or (doc := read_doc()) is None:
        return
    for q in asked:
        settled, answer = clarify.not_variable_settled(q, doc), q.get("answer") or {}
        if settled and q.get("status") in ("open", "queued"):
            update_question(workflow_id, q["id"], status="answered", answer={"by_code": True}, receipt="It no longer uses the recorded one")
        elif not settled and (q.get("status") == "superseded"   # its step only moved, into a repeated step for example
                              or q.get("status") == "answered" and ("by_code" in answer or "change" in answer
                                                                           or answer.get("choice") == "first_row")):
            update_question(workflow_id, q["id"], status="open" if q.get("card_id") else "queued", answer=None, receipt="")


def mark_stale(workflow_id: str, live_keys: set[str], *, why: str = "The steps this was about were re-recorded",
               keep: str | None = None) -> int:
    """Flag answered/skipped questions whose steps no longer exist (a segment was re-recorded over
    them, or they became one repeated step) as ``stale``; answers about steps that survive are kept as they are.
    ``keep`` is the question whose own answer removed them. Returns how many."""
    count = [0]

    def edit(data: dict[str, Any]) -> None:
        for q in data.get("questions") or []:
            if (isinstance(q, dict) and q.get("id") != keep and q.get("step_keys")
                    and not set(q["step_keys"]) <= live_keys and not q.get("stale")):
                q["stale"] = True
                if q.get("status") in ("open", "queued"):
                    q["status"] = "superseded"   # nothing left to ask, and not a question left unanswered about
                    q["receipt"] = why
                count[0] += 1

    mutate(workflow_id, edit)
    return count[0]


def ledger_set(workflow_id: str, question: dict[str, Any], status: str, choice: Any = None, answer: Any = None) -> None:
    """Remember which slot an answered/skipped question settled (``clarify.json["ledger"]``, keyed by slot).
    Kept apart from ``questions`` on purpose: the pencil reopens questions and the compile replaces that list,
    but what was settled before the build must still be known after it. ``answer`` and ``sig`` let a rebuild
    carry a settled answer forward when the question it would ask is the same one (``_flow_carry_settled``)."""
    from conxa_compile.conversation import clarify
    slot = (question.get("unknown") or {}).get("slot")
    if not slot:
        return

    def edit(data: dict[str, Any]) -> None:
        data.setdefault("ledger", {})[slot] = {
            "qid": question.get("id"), "kind": question.get("kind"), "facet": question["unknown"].get("facet"),
            "phase": question.get("phase") or "post_compile", "status": status,
            **({"choice": choice} if choice is not None else {}),
            **({"answer": answer, "sig": clarify.situation_sig(question)} if answer else {}),
        }

    mutate(workflow_id, edit)


def ledger_drop(workflow_id: str, qids: set[str]) -> None:
    """Forget the slots these questions settled (the pencil reopened them)."""
    def edit(data: dict[str, Any]) -> None:
        ledger = data.get("ledger") or {}
        for slot in [s for s, v in ledger.items() if v.get("qid") in qids]:
            del ledger[slot]

    mutate(workflow_id, edit)


def next_open(workflow_id: str) -> dict[str, Any] | None:
    for q in (load(workflow_id) or {}).get("questions") or []:
        if isinstance(q, dict) and q.get("status") == "open":
            return q
    return None
