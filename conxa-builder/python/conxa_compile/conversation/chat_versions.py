"""A second chat for a workflow that was approved and then changed.

The workflow stays the same one (same id, schedules and releases): only its conversation splits. The chat so far is
kept as ``thread_v<n>.jsonl``, read-only, and ``thread.jsonl`` starts again as version n+1. The number counts chats;
it is not the release number."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from conxa_compile.conversation import thread_store as ts

# What still matters in the new chat: the recording, and the questions, so the pencil keeps working.
_CARRIED = frozenset({"recording", "watching_video", "clarify_question"})


def _live(workflow_id: str) -> Path:
    return ts.thread_path(f"wf:{workflow_id}")


def _stash(workflow_id: str) -> Path:
    return _live(workflow_id).with_name("thread_stash.jsonl")


def count(workflow_id: str) -> int:
    """How many older versions of the chat there are."""
    n = 0
    while _live(workflow_id).with_name(f"thread_v{n + 1}.jsonl").is_file():
        n += 1
    return n


def stash(workflow_id: str) -> None:
    """Keep the chat as it reads now, before going back to a question rewrites it."""
    if _stash(workflow_id).is_file():
        return   # already gone back once: the chat on disk is rewritten, the first copy is the whole one
    try:
        _stash(workflow_id).write_bytes(_live(workflow_id).read_bytes())
    except OSError:
        pass


def forget(workflow_id: str) -> None:
    _stash(workflow_id).unlink(missing_ok=True)


def answered(workflow_id: str, card_id: str, answer: dict[str, Any]) -> bool:
    """A question gone back to with the pencil is being answered. A different answer opens the next version."""
    if not _stash(workflow_id).is_file():
        return False
    before = _answer_in(_stash(workflow_id), card_id)
    if before is None:
        return False   # another question than the one gone back to
    if _norm(before) == _norm(answer):
        forget(workflow_id)
        return False
    start(workflow_id)
    # The new version is open, so the workflow is no longer "approved and changed": else the next test opens another.
    from conxa_core.storage import workflow_store as ws

    workflow = ws.get_workflow(workflow_id)
    if workflow is not None:
        workflow.signed_off = workflow.changed_since_approval = False
        ws.save_workflow(workflow)
    return True


def _answer_in(path: Path, card_id: str) -> dict[str, Any] | None:
    found = None
    for line in path.read_text(encoding="utf-8").splitlines():
        if card_id in line:
            item = json.loads(line)
            if item.get("card_id") == card_id and item.get("answer"):
                found = item["answer"]
    return found


def _norm(answer: dict[str, Any]) -> tuple[Any, list[str], str]:
    return (answer.get("choice") or None, sorted(str(x) for x in answer.get("selected") or []),
            str(answer.get("custom_text") or "").strip())


def start(workflow_id: str) -> None:
    """Keep the chat as version n (the copy from before the pencil, if there is one) and begin version n+1."""
    live, kept_copy = _live(workflow_id), _stash(workflow_id)
    if not live.is_file():
        return
    thread_id = f"wf:{workflow_id}"
    cards = [c for c in ts.fold(ts.read_raw(thread_id))
             if c.get("kind") == "card" and c.get("card_type") in _CARRIED and c.get("state") != "reverted"]
    number = count(workflow_id) + 1
    live.with_name(f"thread_v{number}.jsonl").write_bytes((kept_copy if kept_copy.is_file() else live).read_bytes())
    lines = [{"id": ts.new_id("it"), "ts": ts._now(), "kind": "event", "text": f"Version {number + 1}", "glyph": "ok"}]
    lines += [{k: v for k, v in c.items() if k not in ("created_ts", "updated_ts")} for c in cards]
    with ts._write_lock:
        live.write_text("".join(json.dumps(i, ensure_ascii=False, default=str) + "\n" for i in lines), encoding="utf-8")
    forget(workflow_id)
