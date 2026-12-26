"""The chat harness: one turn loop for general Chat and every workflow's thread (BUILD-37).

A turn:

1. **Route deterministically first.** An answer to an open card (a click, or free text mapped
   to one of the card's allowed choices by one short model call) is applied by the same code
   path either way, and never needs the conversational model. Only a free-form message falls
   through to it.
2. **Build the context** (``context_pack.py``) under an explicit token budget — the proxy is
   stateless, so every turn rebuilds it.
3. **Propose, then stream the reply** (``studio_chat_reply``). When the turn may produce edits,
   a separate proposal call runs first (the Human Review copilot's ``copilot_diagnose``) and
   **every proposal goes through the existing gates** before it can be offered. The model
   never writes a selector, and a proposal that fails a gate is silently dropped. The reply is
   then written knowing exactly which gated changes are on offer, and they become ONE
   pending-change card (one reply, one change set, one Apply).
4. Append everything to the thread. When the verbatim window overflows, fold the oldest turns
   into a stored rolling summary.

Turns are serialized per thread: a second message while one streams is queued, never
interleaved. Cancelling stops the stream and appends nothing half-finished.

This module knows nothing about the Backend — card actions (apply a change, create a workflow)
are executed by a callback the command handler supplies.
"""

from __future__ import annotations

import re
import threading
import uuid
from typing import Any, Callable
from urllib.parse import urlsplit

from conxa_core.config import settings

from conxa_compile.conversation import thread_store as ts
from conxa_compile.conversation.context_pack import (
    DEFAULT_CHAT_BUDGET,
    DEFAULT_WORKFLOW_BUDGET,
    build_context_pack,
)

Sink = Callable[[dict[str, Any]], None]
CardExecutor = Callable[[dict[str, Any], str, dict[str, Any]], dict[str, Any]]
# (action id, slots) -> {"ok": bool, "message": str}. Runs one of actions.ACTIONS through the same
# backend commands the card buttons use; never raises.
FlowExecutor = Callable[[str, dict[str, Any]], dict[str, Any]]


class TurnCancelled(Exception):
    """Raised inside the stream callback to stop a turn the person cancelled."""


# ── per-thread serialization and cancellation ───────────────────────────────────────────────

_locks: dict[str, threading.Lock] = {}
_locks_guard = threading.Lock()
_cancel: dict[str, threading.Event] = {}


def _thread_lock(thread_id: str) -> threading.Lock:
    with _locks_guard:
        return _locks.setdefault(thread_id, threading.Lock())


def cancel_turn(turn_id: str) -> bool:
    """Ask a queued or streaming turn to stop. Returns False for an unknown turn id."""
    with _locks_guard:
        ev = _cancel.get(turn_id)
    if ev is None:
        return False
    ev.set()
    return True


# ── emitting ────────────────────────────────────────────────────────────────────────────────


def emit_item(sink: Sink | None, thread_id: str, item: dict[str, Any]) -> dict[str, Any]:
    """Tell the renderer a thread item appeared or a card was revised."""
    if sink is not None:
        sink({"phase": "thread_item", "thread_id": thread_id, "item": item})
    return item


def log_event(thread_id: str, text: str, *, glyph: str = "ok", sink: Sink | None = None, **fields: Any) -> dict[str, Any]:
    """The system's one-line voice: what actually happened, with a glyph and a timestamp."""
    return emit_item(sink, thread_id, ts.append(thread_id, "event", text=text, glyph=glyph, **fields))


def post_card(thread_id: str, card_type: str, state: str, *, sink: Sink | None = None, **kw: Any) -> dict[str, Any]:
    card = ts.append_card(thread_id, card_type, state, **kw)
    return emit_item(sink, thread_id, _as_folded(card))


def update_card(thread_id: str, card_id: str, *, sink: Sink | None = None, **kw: Any) -> dict[str, Any] | None:
    card = ts.revise_card(thread_id, card_id, **kw)
    if card is not None:
        emit_item(sink, thread_id, card)
    return card


def _as_folded(card: dict[str, Any]) -> dict[str, Any]:
    out = dict(card)
    out["created_ts"] = card.get("ts")
    out["updated_ts"] = card.get("ts")
    return out


# ── pinned facts ────────────────────────────────────────────────────────────────────────────

_WS = re.compile(r"\s+")


def _step_name(row: dict[str, Any]) -> str:
    name = str(row.get("description") or row.get("intent") or row.get("step_key") or "this step")
    return _WS.sub(" ", name).strip()[:80]


def pinned_facts(digest: dict[str, Any] | None, clarify: dict[str, Any] | None, task: str = "") -> list[str]:
    """Everything the person decided or the workflow depends on, as short lines. These ride in
    every context pack and are never summarized away. ``task`` is what the person said the
    workflow is for (``Workflow.task_description``): the chat model needs the goal, not just the steps."""
    facts: list[str] = []
    if task.strip():
        facts.append(f"What the person said this workflow is for: {task.strip()[:300]}")
    for q in (clarify or {}).get("questions") or []:
        if isinstance(q, dict) and q.get("status") == "answered" and q.get("receipt"):
            facts.append(f"{q.get('title')}: {q.get('receipt')}")
    if digest:
        irreversible = [_step_name(s) for s in digest.get("steps") or [] if isinstance(s, dict) and s.get("consequence") == "irreversible"]
        if irreversible:
            facts.append("Steps that can't be undone: " + ", ".join(f"“{n}”" for n in irreversible))
        reviews = [_step_name(s) for s in digest.get("steps") or [] if isinstance(s, dict) and s.get("action_kind") == "agent_span"]
        if reviews:
            facts.append("Agent-span / confirmation points: " + ", ".join(f"“{n}”" for n in reviews))
        inputs = digest.get("inputs")
        if isinstance(inputs, list) and inputs:
            names = [str(i.get("name") or i.get("id")) for i in inputs if isinstance(i, dict)]
            if names:
                facts.append("Run inputs: " + ", ".join(names))
    return facts


# ── helpers ─────────────────────────────────────────────────────────────────────────────────

_CHANGE_WORDS = re.compile(
    r"\b(fix|change|edit|make|set|add|remove|delete|rename|wait|retry|update|replace|instead|"
    r"wrong|doesn'?t|isn'?t|fails?|failed|should|shouldn'?t|skip|insert|move|reorder|input|"
    r"click|press|tap|type|fill|enter|select|choose|pick|scroll|navigate|go to|open|download|upload|"
    r"then|after|before|only|unless|when|if|condition|agent|span|prompt|popup|dialog|branch|loop|repeat|list|table|"
    r"retarget|re-target|date|always|never|every)\b", re.I,
)


def wants_proposals(message: str, *, has_skill: bool, anchor: str | None, last_test_failed: bool) -> bool:
    """Run the (extra, metered) proposal call only when the message could plausibly ask for a
    change. A plain question gets the streamed reply alone."""
    if not has_skill:
        return False
    return bool(anchor) or last_test_failed or bool(_CHANGE_WORDS.search(message or ""))


def thread_turns(items: list[dict[str, Any]], *, after_id: str | None = None) -> list[dict[str, Any]]:
    """User/assistant messages as ``{id, role, text}``, oldest first, skipping anything the latest
    summary already covers."""
    started = after_id is None
    out: list[dict[str, Any]] = []
    built = False
    for it in items:
        if it.get("kind") == "card" and it.get("card_type") == "compile" and it.get("state") in ("done", "partial"):
            before = out[-1]["id"] if out else after_id
            if built and started and before:
                # Said where it happened, or a failure of the last build reads as this one's (MD-37); also when only the
                # summary tells of it. It carries the id of the turn before it: a card's own id changes, and a summary
                # must still find where it stopped.
                out.append({"id": before, "role": "studio", "text": REBUILT_NOTE})
            built = True
        if not started:
            if it.get("id") == after_id:
                started = True
            continue
        kind = it.get("kind")
        if kind in ("user_message", "assistant_message") and str(it.get("text") or "").strip():
            # A hidden message is Studio's own follow-up in the thread, never something the person said (BUILD-98 (3)).
            role = "assistant" if kind == "assistant_message" else "studio" if it.get("hidden") else "user"
            out.append({"id": it.get("id"), "role": role, "text": it["text"]})
    return out


FOLLOW_UP_LEAD = "Following up on what you told me earlier: "
REBUILT_NOTE = ("The workflow was built again here. Everything above about its steps, its changes and its failed tests was "
                "about the build before this one; never bring it up as a problem of the workflow as it is now.")

EDIT_REFUSED = ("Only your last message can be changed, and only while nothing but my reply came after it. "
                "Send a new message instead.")


def _timeout() -> int:
    return int(getattr(settings, "llm_vision_timeout_ms", 120_000))


# ── the turn ────────────────────────────────────────────────────────────────────────────────


def run_turn(
    *,
    thread_id: str,
    message: str,
    sink: Sink | None,
    turn_id: str | None = None,
    anchor: str | None = None,
    card_id: str | None = None,
    choice: str | None = None,
    action: str | None = None,
    workflow: dict[str, Any] | None = None,
    skill_id: str | None = None,
    lifecycle: dict[str, Any] | None = None,
    lifecycle_now: Callable[[], dict[str, Any] | None] | None = None,
    group_names: list[str] | None = None,
    card_executor: CardExecutor | None = None,
    gate_proposals: Callable[[list[dict[str, Any]]], list[dict[str, Any]]] | None = None,
    load_digest: Callable[[], dict[str, Any] | None] | None = None,
    load_clarify: Callable[[], dict[str, Any] | None] | None = None,
    last_test_failed: bool = False,
    flow_executor: FlowExecutor | None = None,
    workflows: list[dict[str, Any]] | None = None,
    context_sections: list[tuple[str, str]] | None = None,
    hidden: bool = False,
    replaces: str | None = None,
) -> dict[str, Any]:
    """Run one turn. Returns ``{"turn_id", "status": "done"|"cancelled", "reply", "items"}``.

    Raises the proxy's entitlement/quota/cloud errors unchanged — the command handler maps them
    to the error cards in ``States``. A turn that raises appends nothing but the person's own
    message (already shown), so Try again is always safe.

    ``replaces`` is "Edit and resend": the id of the person's last message. It and Conxa's replies
    to it leave the thread (``thread_store.editable_message`` says when that is allowed) and
    ``message`` is answered in their place.
    """
    kind, _ident = ts.parse_thread_id(thread_id)
    turn_id = turn_id or f"turn_{uuid.uuid4().hex[:10]}"
    cancel = threading.Event()
    with _locks_guard:
        _cancel[turn_id] = cancel
    lock = _thread_lock(thread_id)
    new_items: list[dict[str, Any]] = []

    def push(item: dict[str, Any]) -> dict[str, Any]:
        new_items.append(item)
        return item

    try:
        if not lock.acquire(blocking=False):
            if sink is not None:
                sink({"phase": "thread_turn", "thread_id": thread_id, "turn_id": turn_id, "status": "queued"})
            lock.acquire()
        try:
            if cancel.is_set():
                return {"turn_id": turn_id, "status": "cancelled", "reply": "", "items": []}
            try:
                return _run_locked(
                    thread_id=thread_id, kind=kind, message=message, sink=sink, turn_id=turn_id, cancel=cancel,
                    anchor=anchor, card_id=card_id, choice=choice, action=action, workflow=workflow, skill_id=skill_id,
                    lifecycle=lifecycle, lifecycle_now=lifecycle_now, group_names=group_names, card_executor=card_executor,
                    gate_proposals=gate_proposals, load_digest=load_digest, load_clarify=load_clarify,
                    last_test_failed=last_test_failed, push=push, new_items=new_items,
                    flow_executor=flow_executor, workflows=workflows, context_sections=context_sections,
                    hidden=hidden, replaces=replaces,
                )
            finally:
                # Said here, with the turn's own id, so a turn the backend starts by itself (no renderer
                # call waiting on it) still tells the screen to drop its "replying…" text.
                if sink is not None:
                    sink({"phase": "thread_turn", "thread_id": thread_id, "turn_id": turn_id, "status": "finished"})
        finally:
            lock.release()
    finally:
        with _locks_guard:
            _cancel.pop(turn_id, None)


def _run_locked(*, thread_id: str, kind: str, message: str, sink: Sink | None, turn_id: str,
                cancel: threading.Event, anchor: str | None, card_id: str | None, choice: str | None,
                action: str | None, workflow: dict[str, Any] | None, skill_id: str | None,
                lifecycle: dict[str, Any] | None, group_names: list[str] | None,
                card_executor: CardExecutor | None, gate_proposals: Any, load_digest: Any, load_clarify: Any,
                last_test_failed: bool, push: Callable[[dict[str, Any]], dict[str, Any]],
                new_items: list[dict[str, Any]], flow_executor: FlowExecutor | None = None,
                workflows: list[dict[str, Any]] | None = None,
                context_sections: list[tuple[str, str]] | None = None, hidden: bool = False,
                lifecycle_now: Callable[[], dict[str, Any] | None] | None = None,
                replaces: str | None = None) -> dict[str, Any]:
    # The thread lock may have made this turn wait behind another (a compile that was starting, a test): the
    # lifecycle the caller read before the wait is old by now, and chat must answer from what is true now.
    if lifecycle_now is not None:
        try:
            lifecycle = lifecycle_now() or lifecycle
        except Exception:  # noqa: BLE001 — the caller's copy is still better than failing the turn
            pass
    if sink is not None:
        sink({"phase": "thread_turn", "thread_id": thread_id, "turn_id": turn_id, "status": "started"})

    message = (message or "").strip()
    raw = ts.read_raw(thread_id)
    items = ts.fold(raw)

    if replaces:
        ids = ts.editable_message(raw)
        if card_id or not message or not ids or ids[0] != replaces:
            raise ValueError(EDIT_REFUSED)
        push(emit_item(sink, thread_id, ts.append(thread_id, "retract", ids=ids)))
        items = ts.fold(ts.read_raw(thread_id))

    # 1 ─ deterministic routing: an answer to an open card never needs the conversational model.
    if card_id and (choice or action):
        card = next((i for i in items if i.get("card_id") == card_id), None)
        if card is None:
            raise ValueError(f"No card {card_id}")
        if message:
            push(emit_item(sink, thread_id, ts.append(thread_id, "user_message", text=message)))
        result = (card_executor or _no_executor)(card, action or "choose", {"choice": choice, "message": message})
        return {"turn_id": turn_id, "status": "done", "reply": "", "items": new_items, "result": result}

    if not message:
        raise ValueError("message is required")

    # The person's own message is on the page the moment it is sent, even if the model fails.
    user_item = push(emit_item(sink, thread_id, ts.append(
        thread_id, "user_message", text=message, anchor=anchor, **({"hidden": True} if hidden else {}))))
    items = items + [user_item]

    # Only the person's own words answer a card or start an action; Studio's hidden follow-up never does (BUILD-98 (3)).
    routable = not anchor and not hidden
    open_question = next((c for c in reversed(items) if c.get("kind") == "card" and c.get("state") == "open" and c.get("choices")), None)
    if (open_question is not None and card_executor is not None and routable
            and (open_question.get("refs") or {}).get("question_ids")):
        # One card about several steps: read by code, never by a model, and only when the words are plain.
        result = card_executor(open_question, "own", {"custom_text": message})
        why = "" if (result or {}).get("ok") else str((result or {}).get("message") or "")
        if why:
            push(emit_item(sink, thread_id, ts.append(thread_id, "assistant_message", text=why)))
        return {"turn_id": turn_id, "status": "done", "reply": why, "items": new_items, "result": result}
    if open_question is not None and card_executor is not None and routable and open_question.get("multi"):
        # A tick-list can't be answered by one mapped choice (reading "yes" as "tick nothing" would
        # silently change the workflow), so a typed reply only points back at the card.
        item = push(emit_item(sink, thread_id, ts.append(
            thread_id, "assistant_message",
            text="That question has several options — tick the ones you want on the card above, then press its button."
            + (" Words of your own go in the box at the bottom of that card."
               if open_question.get("question_kind") == "done_when" or open_question.get("can_type") is not False else ""))))
        return {"turn_id": turn_id, "status": "done", "reply": item["text"], "items": new_items}
    if open_question is not None and card_executor is not None and routable:
        mapped = map_free_text_to_choice(open_question, message)
        if mapped is not None:
            result = card_executor(open_question, "choose", {"choice": mapped, "message": message})
            return {"turn_id": turn_id, "status": "done", "reply": "", "items": new_items, "result": result}
        # Not an answer. It may still be a command ("what are my options" is not, "test it" is) —
        # the lifecycle decides what is allowed, so a blocked action simply isn't routed.
        if flow_executor is not None:
            routed = _route_command(kind, message, lifecycle, load_digest, workflows, thread_id)
            if routed is not None:
                return _perform_routed(routed, thread_id=thread_id, sink=sink, turn_id=turn_id, push=push,
                                       new_items=new_items, flow_executor=flow_executor)
        # Unclear: say so, keep the question open, and fall through to nothing else — a guess
        # would apply the wrong answer to the workflow.
        item = push(emit_item(sink, thread_id, ts.append(
            thread_id, "assistant_message",
            text="I wasn’t sure which of the options you meant. Pick one on the card above, or say it another way.")))
        return {"turn_id": turn_id, "status": "done", "reply": item["text"], "items": new_items}

    # "Record it again" on a built workflow: there is no such action, and the model called "Build again" it (EZ-21).
    allowed_now = (lifecycle or {}).get("allowed_actions") or []
    if kind == "wf" and "edit" in allowed_now and "re_record" not in allowed_now and _RECORD_AGAIN.search(message):
        item = push(emit_item(sink, thread_id, ts.append(thread_id, "assistant_message", text=NO_RECORD_AGAIN)))
        return {"turn_id": turn_id, "status": "done", "reply": item["text"], "items": new_items}

    # 1.5 ─ a command in free text ("test it", "approve", "record that again"): one of the actions the
    # lifecycle allows right now, never anything else. Side effects wait for a confirm card.
    if flow_executor is not None and routable:
        routed = _route_command(kind, message, lifecycle, load_digest, workflows, thread_id)
        if routed is not None:
            return _perform_routed(routed, thread_id=thread_id, sink=sink, turn_id=turn_id, push=push,
                                   new_items=new_items, flow_executor=flow_executor)

    if kind == "wf" and _is_demo_thread(thread_id):
        # A practice demo never asks the model: no reply, no suggested change (conxa_compile/practice).
        return {"turn_id": turn_id, "status": "done", "reply": "", "items": new_items}

    # 2 ─ context under a budget. The model writes the reply the "replying" flag waits for, so it reads the lifecycle as
    # it will be once that reply is in; routing above keeps the narrower one (BUILD-117 (9)).
    if lifecycle_now is not None:
        try:
            lifecycle = lifecycle_now(own_reply=True) or lifecycle
        except Exception:  # noqa: BLE001 — the copy read at the start of the turn is still better than failing it
            pass
    digest = load_digest() if load_digest else None
    clarify = load_clarify() if load_clarify else None
    # After a "New conversation" divider the model reads only what came after it; open cards above it still count.
    recent = items[ts.conversation_start(items):]
    summary_item = ts.latest_summary(recent)
    turns = thread_turns(recent[:-1], after_id=(summary_item or {}).get("covers_through"))
    budget = DEFAULT_WORKFLOW_BUDGET if kind == "wf" else DEFAULT_CHAT_BUDGET
    extra: list[tuple[str, str]] = []
    if kind == "chat" and group_names is not None:
        extra.append(("Groups in this workspace (read-only)", ", ".join(group_names) or "(none yet)"))
        extra.extend(context_sections or [])
    def make_pack() -> Any:
        return build_context_pack(
            message=message,
            budget_tokens=budget,
            lifecycle=lifecycle,
            open_cards=ts.open_cards(items),
            pinned_facts=pinned_facts(digest, clarify, str((workflow or {}).get("task_description") or "")),
            digest=digest,
            summary=(summary_item or {}).get("text"),
            turns=turns,
            extra_sections=extra,
            anchor=anchor,
            from_studio=hidden,
        )

    pack = make_pack()

    # 2b ─ proposals, gated, never applied here — and made BEFORE the reply, so the reply describes
    # exactly the changes that are on offer instead of promising ones no card carries.
    proposals: list[dict[str, Any]] = []
    editor_hints: list[dict[str, Any]] = []
    not_removed: list[str] = []
    if kind == "wf" and skill_id and gate_proposals is not None and wants_proposals(
        message, has_skill=True, anchor=anchor, last_test_failed=last_test_failed
    ):
        from conxa_compile.editor.copilot_proposals import proposal_summary

        proposals = _propose(message=message, base_pack=pack, digest=digest, skill_id=skill_id,
                             gate_proposals=gate_proposals, cancel=cancel, with_failure_image=last_test_failed,
                             editor_hints=editor_hints, not_removed=not_removed)
        if cancel.is_set():
            return {"turn_id": turn_id, "status": "cancelled", "reply": "", "items": new_items}
        offered = "\n".join(f"- {proposal_summary(p)}" for p in proposals)
        if editor_hints:
            offered += ("\n" if offered else "") + "- (a button under your reply that opens the step in Human Edit; it is a button, not a card)"
        if not_removed:
            offered += (f"\n- ({len(not_removed)} removal(s) could not be matched to a step, so no card removes them. "
                        "Tell the person which ones were not removed.)")
        offered = offered or ("(none could be prepared. Do not offer, promise or describe any change. Say plainly that no change "
                              "could be prepared for this, and that the person can open the step in Human Edit, "
                              "the “Edit the steps myself” button.)")
        heading = "Changes you are offering" + (" — each takes effect only when the person presses Apply" if proposals else "")
        extra.append((heading, offered))
        pack = make_pack()

    # 3 ─ stream the reply.
    from conxa_compile.llm.client import stream_llm

    parts: list[str] = []

    def on_delta(chunk: str) -> None:
        if cancel.is_set():
            raise TurnCancelled()
        if not chunk:
            return
        parts.append(chunk)
        if sink is not None:
            sink({"phase": "thread_delta", "thread_id": thread_id, "turn_id": turn_id, "text": chunk})

    try:
        result = stream_llm("studio_chat_reply", {"user_text": pack.text}, _timeout(), on_delta=on_delta)
    except TurnCancelled:
        return {"turn_id": turn_id, "status": "cancelled", "reply": "", "items": new_items}
    reply = "".join(parts).strip() or _reply_text(result)
    if new_items:   # "Nothing else needs changing" beside a card that shows a change reads as if nothing was done (UX-58)
        reply = re.sub(r"\s*\bNothing else (needs|has|had) (changing|to change|to be changed)\.?", "", reply, flags=re.I).strip()
    if reply and hidden:
        # The person never sent the message this answers, so the reply says it starts on its own (BUILD-98 (3)).
        reply = FOLLOW_UP_LEAD + reply
    if cancel.is_set():
        return {"turn_id": turn_id, "status": "cancelled", "reply": "", "items": new_items}

    if cancel.is_set():
        return {"turn_id": turn_id, "status": "cancelled", "reply": "", "items": new_items}

    if reply and kind == "wf":
        reply = honest_reply(reply, has_change=bool(proposals or editor_hints),
                             has_question="answer_clarify" in ((lifecycle or {}).get("allowed_actions") or []))
    # 4 ─ append. Only now: nothing half-finished is ever written. The reply goes first, so no
    # optional call after it can take away a reply the person has already read.
    if reply:
        push(emit_item(sink, thread_id, ts.append(thread_id, "assistant_message", text=reply)))

    # 4b ─ general Chat: may the conversation become a draft workflow?
    draft = None
    if kind == "chat" and not cancel.is_set():
        draft = _maybe_draft(pack.text, reply, group_names or [])
        if draft:
            # What the person asked for, in their words: it becomes the workflow's task, so the check "does the
            # recording cover it" sees a read-back or other request that was never recorded (BUG-022).
            asked = [str(i.get("text") or "") for i in ts.read_raw(thread_id) if i.get("kind") == "user_message"]
            draft["task"] = "\n".join(a for a in asked if a)[-1500:]

    if proposals:
        # One reply, one change set, one Apply: the changes are applied all together or not at all.
        from conxa_compile.editor.copilot_proposals import proposal_summary

        single = proposals[0] if len(proposals) == 1 else None
        push(post_card(
            thread_id, "pending_change", "open", sink=sink,
            refs={"skill_id": skill_id, "proposal_ids": [p.get("id") for p in proposals]},
            title=_proposal_title(single) if single else "Proposed changes",
            why=(single or {}).get("why") or "", proposals=proposals,
            summaries=[proposal_summary(p) for p in proposals],
            preview=(single or {}).get("preview"), actions=["apply", "dismiss"],
        ))
    if editor_hints:
        push(post_editor_hint_card(thread_id, sink, editor_hints[0], digest))
    if draft:
        push(post_card(thread_id, "draft_workflow", "open", sink=sink, draft=draft, actions=["create_and_record", "edit_details", "dismiss"]))

    if pack.needs_summary:
        _summarize(thread_id, pack.dropped_turns, (summary_item or {}).get("text"), sink)
    return {"turn_id": turn_id, "status": "done", "reply": reply, "items": new_items}


def post_editor_hint_card(thread_id: str, sink: Any, hint: dict[str, Any], digest: dict[str, Any] | None) -> dict[str, Any]:
    """Pointing a step at a different element is done by a person in Human Edit. The
    model names the step and why (never a selector); this turns that into a link card. The one place that does it,
    for the chat turn and for the investigation after a failed test."""
    reason = " ".join(str(hint.get("reason") or "").split())[:120]
    # The step the model named, found in the digest by its key, so the editor opens on it.
    row = next((s for s in (digest or {}).get("steps") or []
                if isinstance(s, dict) and s.get("step_key") == hint.get("step_key")), None)
    step_index = row.get("step_index") if row and isinstance(row.get("step_index"), int) else None
    where = f"step {step_index + 1}" if step_index is not None else "a step"
    # The model's reason is never a button label (WF-5): it sits behind "Technical details".
    return post_card(thread_id, "action_link", "open", sink=sink, action="edit", target="edit",
                     title=f"Open {where} in Human Edit", detail=reason, step_index=step_index, actions=["open"])


_TECHNICAL = re.compile(
    r"role=|internal:|xpath|//|#[A-Za-z][\w-]*|\bselectors?\b|\belement with id\b|\b(?:div|span)[.#][\w-]+|\[[\w-]+[*^$|~]?=|\b(?:data|aria)-[\w-]+=|\bnth=|"
    r"step_key|\b[a-z]+(?:_[a-z0-9]+){2,}\b", re.I)


def is_technical(text: str) -> bool:
    """Words only a developer reads: element addresses, attributes, internal ids (BUG-009)."""
    return bool(_TECHNICAL.search(str(text or "")))


_CLAIMS_CHANGE = re.compile(r"\bI(?:[’']?ve| have)? (?:just )?(?:proposed|prepared|suggested)\b|\bI propose\b", re.I)
_CLAIMS_QUESTION = re.compile(r"\b(?:one|a|another)(?: more)? (?:quick )?question\b|\bquestions? for you\b", re.I)


def honest_reply(text: str, *, has_change: bool, has_question: bool) -> str:
    """The reply without sentences that are not so: a change "proposed" when no card carries one, a question "for you"
    when none is open (T-BUG-04). The model writes the words; code knows what is there."""
    drop = [p for p, there in ((_CLAIMS_CHANGE, has_change), (_CLAIMS_QUESTION, has_question)) if not there]
    kept = [s for s in re.split(r"(?<=[.!?])\s+", str(text or "").strip()) if s and not any(p.search(s) for p in drop)]
    return " ".join(kept)


_RECORD_AGAIN = re.compile(r"\bre-?record\b(?! from)|\brecord (?:it|this|that|the (?:task|workflow|whole thing))? ?(?:all )?(?:over )?again\b", re.I)
NO_RECORD_AGAIN = ("A workflow that is already built can’t be recorded again from here. “Build again” only rebuilds it "
                   "from the same recording. To record the whole task afresh, make a new workflow. To record only the "
                   "later part again, open Human Edit, choose a step and press “Record from here”.")


def plain_reply(text: str) -> str:
    """A model's answer with the sentences that carry developer words taken out; they stay in the card's details."""
    kept = [s for s in re.split(r"(?<=[.!?])\s+", str(text or "").strip()) if s and not is_technical(s)]
    return " ".join(kept)


def _route_command(kind: str, message: str, lifecycle: dict[str, Any] | None, load_digest: Any,
                   workflows: list[dict[str, Any]] | None, thread_id: str = "") -> dict[str, Any] | None:
    from conxa_compile.conversation.intent_router import route_intent
    from conxa_compile.llm import model_ledger

    report: dict[str, Any] = {}  # what the router refused from the model, counted (llm/model_ledger)
    try:
        if kind == "chat":
            return route_intent(message, ["open_workflow"], workflows=workflows, report=report) if workflows else None
        allowed = [str(a) for a in (lifecycle or {}).get("allowed_actions") or []]

        def inputs() -> list[str]:
            rows = ((load_digest() if load_digest else None) or {}).get("inputs")
            return [str(i.get("name") or i.get("id")) for i in rows or [] if isinstance(i, dict) and (i.get("name") or i.get("id"))]

        return route_intent(message, allowed, known_inputs=inputs, report=report)
    finally:
        if report and thread_id:
            model_ledger.append(ts.thread_path(thread_id).parent, model_ledger.entry("chat_route_intent", report))


def _perform_routed(routed: dict[str, Any], *, thread_id: str, sink: Sink | None, turn_id: str,
                    push: Callable[[dict[str, Any]], dict[str, Any]], new_items: list[dict[str, Any]],
                    flow_executor: FlowExecutor) -> dict[str, Any]:
    """Act on a routed command. Opening something and answering a question need no confirmation;
    anything with a side effect becomes a ``confirm_action`` card and nothing runs until the
    person presses it."""
    from conxa_compile.conversation.actions import ACTIONS

    spec = ACTIONS[routed["action"]]
    slots = routed.get("slots") or {}

    def say(text: str) -> dict[str, Any]:
        # `routed`: Conxa acted on the message, so it can't be edited and resent (thread_store.editable_message).
        item = push(emit_item(sink, thread_id, ts.append(thread_id, "assistant_message", text=text, routed=spec.id)))
        return {"turn_id": turn_id, "status": "done", "reply": item["text"], "items": new_items, "routed": spec.id}

    if spec.kind == "nav":
        name = str(slots.get("name") or "")
        push(post_card(thread_id, "action_link", "open", sink=sink, action=spec.id, target=spec.target,
                       title=f"Open “{name}”" if name else spec.label, workflow_id=slots.get("workflow_id") or "",
                       actions=["open"]))
        return {"turn_id": turn_id, "status": "done", "reply": "", "items": new_items, "routed": spec.id}
    if spec.side_effect:
        push(post_card(thread_id, "confirm_action", "open", sink=sink, action=spec.id, label=spec.label,
                       describe=spec.describe, slots=slots, actions=["confirm", "cancel"]))
        return say(f"I can do that: {spec.label.lower()}. Press Confirm on the card to go ahead — nothing has happened yet.")
    result = flow_executor(spec.id, slots)
    return say(str(result.get("message") or ("Done." if result.get("ok", True) else "That didn’t work.")))


def _no_executor(card: dict[str, Any], action: str, payload: dict[str, Any]) -> dict[str, Any]:
    raise ValueError("This card can't be answered right now.")


def _is_demo_thread(thread_id: str) -> bool:
    """True when the thread belongs to a practice-demo workflow outside a capture run."""
    from conxa_compile.practice import replay
    from conxa_core.storage.workflow_store import get_workflow

    ident = thread_id.split(":", 1)[-1]
    wf = get_workflow(ident) if ident else None
    return wf is not None and replay.model_blocked(wf)


def _reply_text(data: Any) -> str:
    if not isinstance(data, dict):
        return ""
    for key in ("reply", "text", "output"):
        val = data.get(key)
        if isinstance(val, str) and val.strip():
            return val.strip()
    return ""


def _proposal_title(p: dict[str, Any]) -> str:
    cmd = p.get("command")
    if cmd == "insert_overlay_branch":
        return "Add a step to dismiss a popup"
    if cmd == "structural_op":
        return "Make it a run input" if p.get("op") == "parameterize" else "Change the steps"
    if p.get("field") in ("validation", "validation.assertions"):
        return "Change how a step is checked"
    from conxa_compile.editor.copilot_proposals import field_words

    return f"Change {field_words(p.get('field'))}"


# ── the extra model calls ───────────────────────────────────────────────────────────────────


def map_free_text_to_choice(card: dict[str, Any], text: str) -> str | list[str] | None:
    """Free text → one of the card's allowed choice ids (a list of them for a tick-list), or None for "unclear". An
    exact id or label match needs no model; otherwise one short ``chat_map_answer`` call decides, and any id
    not on the card is treated as unclear."""
    choices = [c for c in card.get("choices") or [] if isinstance(c, dict) and c.get("id")]
    allowed = {str(c["id"]) for c in choices}
    needle = text.strip().lower()
    multi = bool(card.get("multi"))
    from conxa_compile.conversation.clarify import often_from_words

    if often := often_from_words(card, text):
        return often
    for c in choices:
        if needle in (str(c["id"]).lower(), str(c.get("label") or "").strip().lower()):
            return [str(c["id"])] if multi else str(c["id"])
    from conxa_compile.llm.client import call_llm

    payload = {"user_text": (
        f"Question: {card.get('title')}\n"
        f"Allowed choices: {[{'id': c['id'], 'label': c.get('label'), 'detail': c.get('detail')} for c in choices]}\n"
        f"The person replied: {text}"
        + ("\nThis is a tick-list: they may mean several. Put every one they mean in \"choice\" as a JSON array of ids." if multi else "")
    )}
    try:
        data = call_llm("chat_map_answer", payload, min(30_000, _timeout()))
    except Exception as exc:  # noqa: BLE001 -- unclear is the safe answer: the card stays open
        # Out of credits / not entitled still become their own error cards in the command handler.
        # Matched by name: conxa_compile cannot import the Studio's services package.
        if type(exc).__name__ in ("QuotaExceeded", "EntitlementBlocked"):
            raise
        return None
    raw = (data or {}).get("choice") if isinstance(data, dict) else None
    if multi:
        # All or nothing: one id that is not on the card makes the whole answer unclear.
        picks = [str(p).strip() for p in (raw if isinstance(raw, list) else [raw]) if p]
        return picks if picks and all(p in allowed for p in picks) else None
    pick = str(raw or "").strip()
    return pick if pick in allowed else None


def _propose(*, message: str, base_pack: Any, digest: dict[str, Any] | None, skill_id: str,
             gate_proposals: Any, cancel: threading.Event, with_failure_image: bool = False,
             editor_hints: list[dict[str, Any]] | None = None,
             not_removed: list[str] | None = None) -> list[dict[str, Any]]:
    """One ``copilot_diagnose`` call (with the existing bounded need[] retrieval), then every
    proposal through the gates. The reply it also returns is ignored — the streamed one is shown."""
    from conxa_compile.llm.copilot import _capability_manifest_text, copilot_turn

    if cancel.is_set():
        return []
    user_text = (
        "Capability manifest — what you may propose and what the runtime does with each step kind:\n"
        f"{_capability_manifest_text()}\n\n{base_pack.text}"
    )
    # After a failed test the diagnosis gets the screenshot of the failure, not only its description.
    shot = ((digest or {}).get("runtime_evidence") or {}).get("failure_screenshot_path") if with_failure_image else None
    result = copilot_turn(
        skill_id=skill_id, evidence=digest or {}, transcript=[], message=message, on_delta=None, user_text=user_text,
        screenshot_path=shot,
    )
    raw = [p for p in result.get("proposals") or [] if isinstance(p, dict)]
    if editor_hints is not None:
        editor_hints.extend(n for n in result.get("needs_editor") or [] if isinstance(n, dict))
    if not_removed is not None:
        from conxa_compile.editor.copilot_proposals import unmatched_removals
        from conxa_core.storage.json_store import read_skill

        not_removed.extend(unmatched_removals(read_skill(skill_id) or {}, raw))
    return gate_proposals(raw)


def _is_web_url(s: str) -> bool:
    """http(s) with a non-empty host; local pages (localhost, 127.0.0.1) are fine."""
    try:
        u = urlsplit(s)
        return u.scheme in ("http", "https") and bool(u.hostname) and not re.search(r"\s", s)
    except ValueError:
        return False


def _maybe_draft(context_text: str, reply: str, group_names: list[str]) -> dict[str, Any] | None:
    from conxa_compile.llm.client import call_llm

    try:
        data = call_llm(
            "studio_chat_actions",
            {"user_text": f"{context_text}\n\nAssistant just replied: {reply}\nExisting groups: {group_names}"},
            min(30_000, _timeout()),
        )
    except Exception:  # noqa: BLE001 -- optional extra: a failure here must never cost the reply
        return None
    draft = (data or {}).get("draft_workflow") if isinstance(data, dict) else None
    if not isinstance(draft, dict):
        return None
    name = str(draft.get("name") or "").strip()
    if not name:
        return None
    group = str(draft.get("group") or "").strip()
    url = str(draft.get("starting_page") or "").strip()
    return {
        "name": name[:80],
        "group": group if group in group_names else "",
        "starting_page": url if _is_web_url(url) else "",
    }


def _summarize(thread_id: str, dropped: list[dict[str, Any]], previous: str | None, sink: Sink | None) -> None:
    """Fold the oldest turns into the stored rolling summary. Best effort: a failure here must
    not fail the turn that triggered it."""
    from conxa_compile.llm.client import call_llm

    if not dropped:
        return
    lines = "\n".join(f"{t['role']}: {t['text']}" for t in dropped)
    text = (f"Existing summary:\n{previous}\n\n" if previous else "") + f"Older turns to fold in:\n{lines}"
    try:
        data = call_llm("thread_summarize", {"user_text": text}, min(60_000, _timeout()))
    except Exception:  # noqa: BLE001 — summarizing is housekeeping
        return
    summary = str((data or {}).get("summary") or "").strip() if isinstance(data, dict) else ""
    if summary:
        emit_item(sink, thread_id, ts.append(thread_id, "summary", text=summary, covers_through=dropped[-1].get("id")))
