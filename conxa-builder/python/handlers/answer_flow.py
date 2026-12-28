"""Answering the build's questions, in the person's own words too, and taking an answer back."""

from __future__ import annotations

import re
import threading
from typing import Any

from handlers.protocol import _CommandError
from handlers.compile_flow import _REPLACED, _clarify_events, _thread


def _step_count(doc: dict[str, Any]) -> int:
    """Every step, repeated lists' bodies included."""
    from conxa_core.models.step_identity import child_step_lists

    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    return len(steps) + sum(len(body) for s in steps for _, body in child_step_lists(s))


def _prose_with(node: Any, words: dict[str, str]) -> Any:
    """``node`` with each input token in a step's description replaced by its words. A description is wording, not a use:
    it never keeps an input alive (MD-07; every save writes the input's name back into it, prose_binding.bind_prose)."""
    if isinstance(node, list):
        return [_prose_with(v, words) for v in node]
    if not isinstance(node, dict):
        return node
    out = {k: _prose_with(v, words) for k, v in node.items()}
    if isinstance(out.get("semantic_description"), str):
        for input_id, said in words.items():
            out["semantic_description"] = out["semantic_description"].replace("{{" + input_id + "}}", said)
    return out


def _step_by_key(doc: dict[str, Any], key: str) -> dict[str, Any] | None:
    from conxa_compile.compiler.step_key import step_keys

    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    keys = step_keys(steps)
    return steps[keys.index(key)] if key in keys else None


def _is_agent_step(step: dict[str, Any] | None) -> bool:
    act = (step or {}).get("action")
    return (act.get("action") if isinstance(act, dict) else act) == "agent_span"


def _without_agent_steps(proposals: list[dict[str, Any]], doc: dict[str, Any]) -> list[dict[str, Any]]:
    """A typed answer never changes an agent or approval step (its goal, its allowed actions, removing it): the
    approval before a step that can't be undone is not the person's to drop by typing (WF-5 G)."""
    out = []
    for p in proposals:
        keys = {str(p.get(k) or "") for k in ("step_key", "after_step_key", "target_step_key")} - {""}
        if (p.get("is_agent_goal") or str(p.get("field") or "").startswith("agent_span")
                or any(_is_agent_step(_step_by_key(doc, k)) for k in keys)):
            continue
        out.append(p)
    return out


def _question_step_line(question: dict[str, Any], doc: dict[str, Any]) -> str:
    """Name the step the question is about by its key, so the model never counts steps (an inserted approval step
    shifts every number after it, WF-5 H)."""
    from conxa_compile.conversation import step_naming

    for key in question.get("step_keys") or []:
        step = _step_by_key(doc, key)
        if step is not None and not _is_agent_step(step):
            return f" The question is about the step “{step_naming.step_name(step)}” (step_key {key}); a new check goes on that step."
    return ""


def _check_wish_template(question: dict[str, Any], text: str, doc: dict[str, Any]) -> list[dict[str, Any]]:
    """The common wish "also check the page shows the <input> (I typed)", built as one text check on the question's
    own step from the workflow's declared inputs: a raw proposal for the gate, or [] when the words don't name
    exactly one input (then the model is asked)."""

    from conxa_compile.conversation import typed_answers

    if not typed_answers.describes_a_check(text):
        return []
    key = next((k for k in question.get("step_keys") or [] if not _is_agent_step(_step_by_key(doc, k))), "")
    step = _step_by_key(doc, key) if key else None
    if step is None:
        return []
    words = {w for w in re.split(r"[^\w']+", text.lower()) if w}
    ids = [str(i.get("id")) for i in doc.get("inputs") or [] if isinstance(i, dict) and i.get("id")]
    full = [i for i in ids if set(i.lower().split("_")) <= words]
    named = full if len(full) == 1 else [i for i in ids if words & (set(i.lower().split("_")) - {"user", "value"})]
    if len(named) != 1:
        return []
    current = [a for a in (step.get("validation") or {}).get("assertions") or [] if isinstance(a, dict)]
    check = {"type": "text_present", "target": "{{" + named[0] + "}}", "required": True}
    if check in current:
        return []
    return [{"step_key": key, "field": "validation.assertions", "patch": current + [check],
             "why": f"Check that the page shows the {named[0].replace('_', ' ')} that was typed in"}]


class AnswerFlowMixin:
    """Answering the build's questions, in the person's own words too, and taking an answer back."""

    def _save_snapshot(self, workflow_id: str, qid: str, skill_id: str, question: dict[str, Any]) -> bool:
        """The workflow as it stood just before this question was answered: what the pencil rewinds to.
        Never blocks an answer; False means the pencil is not offered for it."""
        import json

        from conxa_compile.conversation import clarify_store
        from conxa_core.config import settings
        from conxa_core.storage.json_store import read_skill

        path = settings.data_dir / "workflows" / workflow_id / "clarify_snapshots" / f"{qid}.json"
        if question.get("status") == "applying" and path.is_file():
            return True  # a retry of an interrupted answer: the doc may be half changed, keep the first snapshot
        try:
            doc = read_skill(skill_id)
            if doc is None:
                return False
            path.parent.mkdir(parents=True, exist_ok=True)
            added = int((clarify_store.load(workflow_id) or {}).get("added_steps") or 0)
            path.write_text(json.dumps({"doc": doc, "added_steps": added}), encoding="utf-8")
            return True
        except Exception:  # noqa: BLE001
            return False

    def _own_wish(self, thread_id: str, card: dict[str, Any], question: dict[str, Any], text: str,
                  rid: str, sink: Any, keep: dict[str, Any] | None = None) -> dict[str, Any]:
        """What the person typed when no option says what they want. The model first checks whether it is one
        of the options after all (then it is applied like a click); otherwise it proposes a change, through the
        same gates as a chat change, on a change card the person applies. The question stays open until that
        change is applied (``_close_question_by_wish``); a wish no safe change can carry leaves it open."""
        import types

        from conxa_compile.conversation import harness

        workflow_id = thread_id.replace("wf:", "", 1)
        card_id = card["card_id"]
        self._drop_wish_cards(workflow_id, question["id"], sink)  # one wish, at most one live change card

        def still_open(why: str) -> dict[str, Any]:
            harness.update_card(thread_id, card_id, sink=sink, state="failed", error=why, note="")
            return {"ok": False, "code": "wish_not_applied", "message": why}

        ctx = self._thread_context("wf", workflow_id, sink)
        if not ctx.get("skill_id"):
            return still_open("That isn’t one of the options. Pick the closest one; once the workflow is built you can "
                              "ask for anything else in the chat.")
        self._install_proxy_router(sink=sink, usage_class="ai_credits", workflow=workflow_id)
        try:
            from conxa_compile.conversation import typed_answers

            if not typed_answers.is_safety_question(question):
                # The model may say the wish is an option (or, on a tick-list, some options) after all, but only
                # when they hold every word of it.
                pick = harness.map_free_text_to_choice(question, text)
                ids = pick if isinstance(pick, list) else [pick]
                chosen = [c for c in question.get("choices") or [] if c.get("id") in ids]
                held = {k: " ".join(str(c.get(k) or "") for c in chosen) for k in ("label", "detail")}
                if chosen and typed_answers.adds_nothing(text, held):
                    answer = {"selected": pick} if isinstance(pick, list) else {"choice": pick}
                    return self._card_clarify_question(thread_id, card, "choose", answer, rid, sink)
            from conxa_core.storage.json_store import read_skill

            doc = read_skill(ctx["skill_id"]) or {}
            # "also check the page shows the email I typed": built by code on the question's own step, no model.
            proposals = ctx["gate_proposals"](_check_wish_template(question, text, doc))
            if not proposals:
                choices = "; ".join(str(c.get("label") or c.get("id")) for c in question.get("choices") or [])
                context = (f"The person is answering Studio's question “{question.get('title')}”"
                           f"{' about the step “' + str(question.get('step_name')) + '”' if question.get('step_name') else ''}. "
                           f"{question.get('body') or ''}\nThe offered options were: {choices}. None of them says what they "
                           f"want, so they typed their own answer. Propose the change to the workflow that does what they "
                           f"asked, and only that.{_question_step_line(question, doc)} Never change an agent step or an "
                           f"approval step (an agent_span).\nTheir answer: {text}")
                digest = ctx["load_digest"]()
                for _attempt in range(2):  # the model misses a valid change now and then (WF-5: 1 of 3): one more try
                    proposals = _without_agent_steps(harness._propose(
                        message=text, base_pack=types.SimpleNamespace(text=context), digest=digest,
                        skill_id=ctx["skill_id"], gate_proposals=ctx["gate_proposals"], cancel=threading.Event()), doc)
                    if proposals:
                        break
        except Exception as exc:  # noqa: BLE001 -- out of credits, no network: the question just stays open
            return still_open(f"I couldn’t work that out just now ({str(exc)[:120]}). Pick one of the options, or try again.")
        if not proposals:
            return still_open("I couldn’t turn that into a change Studio can make safely, so this question is still open. "
                              "Pick one of the options, or say what you want another way.")
        from conxa_compile.conversation import thread_store as ts
        from conxa_compile.editor.copilot_proposals import proposal_summary

        if (ts.get_card(thread_id, card_id) or {}).get("state") == "reverted":   # built again while the model was working
            return {"ok": False, "code": "replaced", "message": _REPLACED}
        summaries = [proposal_summary(p) for p in proposals]
        harness.post_card(
            thread_id, "pending_change", "open", sink=sink,
            refs={"skill_id": ctx["skill_id"], "proposal_ids": [p.get("id") for p in proposals],
                  "question_id": question["id"], "question_card_id": card_id},
            title=f"Your answer to “{question.get('title')}”", why=f"You asked: “{text}”", proposals=proposals,
            summaries=summaries, preview=proposals[0].get("preview") if len(proposals) == 1 else None,
            own_text=text, keep_answer=keep or None, actions=["apply", "dismiss"])
        harness.update_card(thread_id, card_id, sink=sink, state="open", error="",
                            note="Your answer needs a change to the workflow. Check it below and press Apply; "
                                 "this question closes once it is applied.")
        return {"ok": True, "pending_change": True}

    def _drop_wish_cards(self, workflow_id: str, qid: str, sink: Any) -> None:
        """Close any change card still offered for this question's earlier typed answer: a new attempt, a picked
        option or a closed question replaces it, so nothing stale is left to apply twice or to hold "Test it"."""
        from conxa_compile.conversation import harness, thread_store as ts

        thread = _thread(workflow_id)
        for c in ts.fold(ts.read_raw(thread)):
            if (c.get("kind") == "card" and c.get("card_type") == "pending_change" and c.get("state") == "open"
                    and (c.get("refs") or {}).get("question_id") == qid):
                harness.update_card(thread, c["card_id"], sink=sink, state="replaced", actions=[])

    def _close_question_by_wish(self, workflow_id: str, change_card: dict[str, Any], rid: str, sink: Any) -> None:
        """A wish's change was applied and saved: only now is its question answered. A question about a step that
        can't be undone keeps its approval: a typed wish never removes it (picking "No, just do it" does)."""
        from conxa_compile.conversation import answering, clarify, clarify_store, harness, thread_store as ts
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.workflow_store import get_workflow

        refs = change_card.get("refs") or {}
        qid, q_card = str(refs.get("question_id") or ""), str(refs.get("question_card_id") or "")
        question = clarify_store.get_question(workflow_id, qid)
        thread = _thread(workflow_id)
        replaced = (ts.get_card(thread, q_card) or {}).get("state") == "reverted"   # a rebuild asked it afresh (MD-38)
        settled = False
        if question is not None and question.get("kind") == "not_variable" and not replaced:
            # Only a change that made the step follow an input, or took it out, answers this one (PG-17). Any other wish
            # leaves the workflow repeating the recorded item, so the question stays.
            settled = clarify.not_variable_settled(question, read_skill(get_workflow(workflow_id).skill_id))
            if not settled and question.get("status") != "answered":
                clarify_store.update_question(workflow_id, qid, status="open")
                harness.update_card(thread, q_card, sink=sink, state="open", error="", actions=["choose"],
                                    note="That change is made, but this part still uses the one you recorded on every run.")
                return
            settled = settled and "by_code" in (question.get("answer") or {})
        if question is None or (question.get("status") == "answered" and not settled) or replaced:
            return  # answered another way meanwhile: the change stands on its own
        # "Which of these are different every time?" asks about many things, and a typed wish may settle only one of
        # them. It stays open for the ticks, never counted as answered (T-BUG-28).
        if question.get("kind") in ("values", "chosen_values"):
            harness.update_card(thread, q_card, sink=sink, state="open", error="",
                                note="That change is made. Still tick what is different every time, then confirm.")
            clarify_store.update_question(workflow_id, qid, status="open")
            return
        changed = "; ".join(str(s) for s in change_card.get("summaries") or []) or "the workflow"
        receipt, added = f"Changed: {changed}", 0
        keep = change_card.get("keep_answer")
        if isinstance(keep, dict) and keep.get("selected"):
            # What the person ticked beside their wish ("How can we tell it worked?"), applied with it.
            workflow = get_workflow(workflow_id)
            ops, _ = answering.plan_answer(question, {"selected": keep["selected"]}, read_skill(workflow.skill_id) or {})
            try:
                added += self._run_clarify_ops(workflow.skill_id, ops, rid)
            except _CommandError as exc:
                harness.update_card(thread, q_card, sink=sink, state="failed", note="",
                                    error=f"Your change was applied, but what you ticked could not be ({exc.message}). "
                                          "Pick again to finish.")
                return
            n = len(keep["selected"])
            receipt += f", plus the {n} check{'s' if n != 1 else ''} you ticked"  # short: the ticked labels are long
        if question.get("kind") == "confirm":
            workflow = get_workflow(workflow_id)
            ops, _ = answering.plan_answer(question, {"choice": "yes"}, read_skill(workflow.skill_id) or {})
            try:
                added = self._run_clarify_ops(workflow.skill_id, ops, rid)
            except _CommandError as exc:
                harness.update_card(thread, q_card, sink=sink, state="failed", note="",
                                    error=f"Your change was applied, but the approval before this step could not be kept "
                                          f"({exc.message}). Pick an option to finish.")
                return
            receipt += f". Someone still approves “{question.get('step_name') or 'this step'}” first."
        answer = {"custom_text": str(change_card.get("own_text") or ""), "change": change_card.get("summaries") or []}
        if not clarify_store.answer_question(workflow_id, qid, answer=answer, receipt=receipt, added_steps=added):
            harness.update_card(thread, q_card, sink=sink, state="failed", actions=["checked"], note="",
                                error="Your change was applied, but your answer could not be saved here. Check the workflow in "
                                      "Human Edit, then confirm it here in a few minutes.")
            return
        clarify_store.ledger_set(workflow_id, question, "answered", "own", answer=answer)
        _clarify_events().answered(workflow_id, question, answer)
        harness.update_card(thread, q_card, sink=sink, state="answered", receipt=receipt, answer=answer, actions=[], note="",
                            step_keys=question.get("step_keys") or [], can_reopen=False)
        self._flow_reevaluate_safe(workflow_id)
        self._flow_post_next_question(workflow_id, sink)

    def _remind_open_question(self, workflow_id: str, sink: Any) -> None:
        """After a typed message the question is still waiting: say so once, naming it. Never raises."""
        from conxa_compile.conversation import clarify_store

        try:
            qs = [x for x in (clarify_store.load(workflow_id) or {}).get("questions") or [] if isinstance(x, dict)]
            q = next((x for x in qs if x.get("status") == "open"), None)
            # The turn that follows an "own words" answer is that answer's hand-off: the next card comes after it.
            if q is not None and not any(x.get("own_pending") for x in qs):
                self._flow_say(workflow_id, f"Still need your answer: {q.get('title') or 'the question above'}", sink)
        except Exception:  # noqa: BLE001
            pass

    def _close_superseded_cards(self, workflow_id: str, sink: Any) -> None:
        """A question whose steps were re-recorded away, or folded into a repeated step, has nothing left to ask:
        close its card, or it would sit pinned and unanswerable."""
        from conxa_compile.conversation import clarify_store, harness, thread_store as ts

        self._sync_not_variable_cards(workflow_id, sink)
        for q in (clarify_store.load(workflow_id) or {}).get("questions") or []:
            if isinstance(q, dict) and q.get("status") == "superseded" and q.get("card_id"):
                card = ts.get_card(_thread(workflow_id), q["card_id"])
                if card and card.get("state") in ("open", "failed"):
                    harness.update_card(_thread(workflow_id), q["card_id"], sink=sink, state="reverted", actions=[],
                                        receipt=q.get("receipt") or "No longer needed")

    def _sync_not_variable_cards(self, workflow_id: str, sink: Any) -> None:
        """The card of a "can't change each time yet" question follows what code found in the workflow (PG-17)."""
        from conxa_compile.conversation import clarify_store, harness, thread_store as ts
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        if workflow is None or not workflow.skill_id:
            return
        clarify_store.sync_not_variable(workflow_id, lambda: read_skill(workflow.skill_id))
        for q in (clarify_store.load(workflow_id) or {}).get("questions") or []:
            if not (isinstance(q, dict) and q.get("kind") == "not_variable" and q.get("card_id")):
                continue
            state = (ts.get_card(_thread(workflow_id), q["card_id"]) or {}).get("state")
            if "by_code" in (q.get("answer") or {}) and state in ("open", "failed"):
                harness.update_card(_thread(workflow_id), q["card_id"], sink=sink, state="answered", receipt=q["receipt"],
                                    answer=q["answer"], actions=[], note="", can_reopen=False)
            elif q.get("status") == "open" and state in ("answered", "reverted"):
                harness.update_card(_thread(workflow_id), q["card_id"], sink=sink, state="open", receipt=None, answer=None,
                                    actions=["choose"], note="This part still uses the one you recorded on every run, so this is open again.")

    def _reask_unanswered(self, workflow_id: str, sink: Any) -> None:
        """A question nobody answered keeps coming back: opening the conversation again (after a restart, a
        recompile, a card that went missing) puts the next one in front of the person. A card already on
        screen is left alone. Never raises: a missing re-ask must not stop the conversation from opening."""
        from conxa_compile.conversation import clarify_store, runtime_state

        try:
            self._close_superseded_cards(workflow_id, sink)
            flags = runtime_state.get_flags(workflow_id)
            if any(flags.get(k) for k in ("compiling", "testing", "understanding", "watching", "queued", "applying")):
                return
            summary = clarify_store.summary(workflow_id) or {}
            if int(summary.get("unanswered") or 0) > 0 and not (clarify_store.load(workflow_id) or {}).get("building"):
                self._flow_post_next_question(workflow_id, sink)
        except Exception:  # noqa: BLE001
            import traceback

            traceback.print_exc()

    def _reopen_question(self, thread_id: str, card: dict[str, Any], workflow_id: str, qid: str, sink: Any) -> dict[str, Any]:
        """Rewind to just before this question was answered and ask it again. Everything done after it
        (later answers, chat changes) is discarded. A question asked before the build also rebuilds it."""
        from conxa_compile.conversation import clarify_store, runtime_state
        from conxa_core.storage.workflow_store import get_workflow

        flags = runtime_state.get_flags(workflow_id)
        if any(flags.get(k) for k in ("compiling", "testing", "understanding", "watching", "queued")):
            return {"ok": False, "code": "busy", "message": "Wait for what is running to finish, then go back."}
        if card.get("state") not in ("answered", "skipped"):
            return {"ok": False, "code": "not_answered", "message": "This question isn’t answered yet."}
        workflow = get_workflow(workflow_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", "That workflow isn’t available any more.")
        from conxa_compile.conversation import chat_versions

        if workflow.signed_off or workflow.changed_since_approval:
            chat_versions.stash(workflow_id)   # version 1 is the chat as it reads before going back
        else:
            chat_versions.forget(workflow_id)
        question = clarify_store.get_question(workflow_id, qid)
        if question is not None and question.get("phase") != "pre_compile":
            return self._rewind_after_compile(thread_id, card, workflow, qid, sink)
        return self._rewind_before_compile(thread_id, card, workflow, qid, sink)

    @staticmethod
    def _revert_cards_after(thread_id: str, card_id: str, extra_ids: set[str], sink: Any) -> None:
        from conxa_compile.conversation import harness, thread_store as ts

        items = ts.fold(ts.read_raw(thread_id))
        pos = next((k for k, it in enumerate(items) if it.get("card_id") == card_id), -1)
        for it in items[pos + 1:]:
            if it.get("kind") == "card" and (it["card_id"] in extra_ids or it.get("state") == "applied"):
                harness.update_card(thread_id, it["card_id"], sink=sink, state="reverted", actions=[])

    def _rewind_after_compile(self, thread_id: str, card: dict[str, Any], workflow: Any, qid: str, sink: Any) -> dict[str, Any]:
        import json

        from conxa_compile.conversation import clarify, clarify_store, harness
        from conxa_core.config import settings
        from conxa_core.storage.json_store import write_skill

        path = settings.data_dir / "workflows" / workflow.id / "clarify_snapshots" / f"{qid}.json"
        try:
            snap = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"ok": False, "code": "cannot_rewind", "message": "This answer was given before going back was possible."}
        write_skill(workflow.skill_id, snap["doc"])
        self._undo_stacks.pop(workflow.skill_id, None)
        later_cards: set[str] = set()
        reopened: set[str] = set()

        def edit(data: dict[str, Any]) -> None:
            qs = [q for q in data.get("questions") or [] if isinstance(q, dict)]
            i = next(k for k, q in enumerate(qs) if q.get("id") == qid)
            for q in qs[i:]:
                if q.get("status") in ("answered", "skipped", "applying") or q.get("id") == qid:
                    reopened.add(q["id"])
                    q.update(status="open", answer=None, receipt="", own_pending=False, base_version=None, applying_since=None)
                if q.get("id") != qid and q.get("card_id") not in (None, card["card_id"]):   # one card may hold several
                    later_cards.add(q["card_id"])
                    q["card_id"] = None
            data["added_steps"] = int(snap.get("added_steps") or 0)

        clarify_store.mutate(workflow.id, edit)
        clarify_store.ledger_drop(workflow.id, reopened)
        fields: dict[str, Any] = {}
        q = clarify_store.get_question(workflow.id, qid) or {}
        if q.get("kind") == "done_when":
            fresh = clarify.refresh_question(q, snap["doc"])
            fields = {"choices": fresh["choices"], "step_keys": fresh["step_keys"]}
            clarify_store.update_question(workflow.id, qid, **fields)
        self._revert_cards_after(thread_id, card["card_id"], later_cards, sink)
        harness.update_card(thread_id, card["card_id"], sink=sink, state="open", receipt=None, answer=None, error=None,
                            can_reopen=False, actions=["choose"], **fields)
        return {"ok": True}

    def _rewind_before_compile(self, thread_id: str, card: dict[str, Any], workflow: Any, qid: str, sink: Any) -> dict[str, Any]:
        import json

        from conxa_compile.conversation import clarify_store, decisions, harness, thread_store as ts
        from conxa_core.config import settings

        arch = settings.data_dir / "workflows" / workflow.id / "pre_questions.json"
        try:
            data = json.loads(arch.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return {"ok": False, "code": "cannot_rewind", "message": "This answer was given before going back was possible."}
        qs = [q for q in data.get("questions") or [] if isinstance(q, dict)]
        ids = [q.get("id") for q in qs]
        if qid not in ids or not workflow.session_id:
            return {"ok": False, "code": "cannot_rewind", "message": "This question can’t be asked again."}
        i = ids.index(qid)
        card_of: dict[str, dict[str, Any]] = {}
        for it in ts.fold(ts.read_raw(thread_id)):
            if it.get("kind") == "card" and it.get("card_type") == "clarify_question":
                refs = it.get("refs") or {}
                for asked in refs.get("question_ids") or [refs.get("question_id") or it.get("question_id") or ""]:
                    card_of[str(asked)] = it
        later_cards: set[str] = set()
        for k, q in enumerate(qs):
            shown = card_of.get(q["id"])
            q["card_id"] = shown["card_id"] if shown else None
            if k < i:
                if shown:
                    q["status"] = "skipped" if shown.get("state") == "skipped" else "answered"
            elif shown:
                q.update(status="open", answer=None, receipt="")
                if k > i and shown["card_id"] != card["card_id"]:
                    later_cards.add(shown["card_id"])
                    q["card_id"] = None
        # Every after-the-build question card is history now: the rebuild writes new ones.
        for other_id, it in card_of.items():
            if other_id not in ids:
                later_cards.add(it["card_id"])
        session_dir = settings.data_dir / "sessions" / workflow.session_id
        drop = {q["id"] for q in qs[i:]}
        kept = [d for d in decisions.load(session_dir) if d.get("qid") not in drop]
        (session_dir / decisions.FILE).write_text(json.dumps(kept), encoding="utf-8")
        # Everything answered after the build came after this question, so it goes too, or the rebuild would replay it
        # unasked. "Yes, ask me first" stays: losing it would let a step that can't be undone run unapproved.
        ledger = {slot: v for slot, v in ((clarify_store.load(workflow.id) or {}).get("ledger") or {}).items()
                  if (v.get("phase") != "post_compile" and v.get("qid") not in drop)
                  or (v.get("kind") == "confirm" and (v.get("answer") or {}).get("choice") == "yes")}
        clarify_store.save(workflow.id, {**data, "stage": "understand", "skill_id": None, "questions": qs,
                                         **({"ledger": ledger} if ledger else {})})
        later_cards.discard(card["card_id"])
        for cid in later_cards:
            harness.update_card(thread_id, cid, sink=sink, state="reverted", actions=[])
        harness.update_card(thread_id, card["card_id"], sink=sink, state="open", receipt=None, answer=None, error=None,
                            can_reopen=False, actions=["choose"])
        self._flow_say(workflow.id, "Going back here. Answer again and I’ll rebuild it from your new answer.", sink)
        return {"ok": True}

    def _after_input_check(self, workflow_id: str, question: dict[str, Any], choice: Any, rid: str) -> None:
        """What the person's answer to "is this value right?" sets going: a corrected re-test, or the
        Auto-fix that was held back. Runs after the question is answered, since an open question
        keeps both out of the lifecycle's allowed actions."""
        try:
            if choice == "wrong":
                self.cmd_flow_test_prepare({"workflow_id": workflow_id, "suspect_inputs": question.get("input_ids") or []}, rid)
            elif choice == "on_purpose":  # a deliberately wrong value is not the workflow failing (BUG-021)
                from conxa_core.storage.workflow_store import restore_passed_test

                restore_passed_test(workflow_id)
            else:
                self.cmd_flow_investigate({"workflow_id": workflow_id}, rid)
        except _CommandError:
            pass  # the card is answered; the person can still press Test or Fix from the lifecycle actions

    def _run_clarify_ops(self, skill_id: str, ops: list[dict[str, Any]], rid: str) -> int:
        """Run an answer's ops all together or not at all: if any one fails, the workflow goes back to
        how it was before the answer (and its undo entries are dropped), so a retry can't apply the
        first half twice. Same pattern as ``_apply_change_set`` for chat change cards."""
        import copy

        from conxa_core.storage.json_store import read_skill, write_skill

        pre = read_skill(skill_id)
        snapshot = copy.deepcopy(pre) if pre is not None else None
        undo_stack = self._undo_stacks.setdefault(skill_id, [])
        depth = len(undo_stack)
        try:
            return self._apply_clarify_ops(skill_id, ops, rid)
        except Exception:
            del undo_stack[depth:]
            if snapshot is not None:
                write_skill(skill_id, snapshot)
            raise

    def _apply_clarify_ops(self, skill_id: str, ops: list[dict[str, Any]], rid: str) -> int:
        """Run an answer's ops through the commands a reviewer would use. Returns steps added."""
        from conxa_compile.editor.copilot_proposals import ProposalError, resolve_step_index
        from conxa_compile.editor.step_path import split_body_address
        from conxa_compile.editor.input_mutations import _scan_placeholder_ids
        from conxa_core.storage.json_store import read_skill, write_skill

        added = 0

        def index_of(key: str) -> int:
            doc = read_skill(skill_id) or {}
            try:
                return resolve_step_index(doc, key)
            except ProposalError as exc:
                raise _CommandError(exc.code, exc.message) from exc

        for op in ops:
            before = read_skill(skill_id)
            kind = op["op"]
            if kind == "patch":
                # A body step is named by its parent's key and its path (`step_path.body_address`).
                parent_key, body_path = split_body_address(op["step_key"])
                self.cmd_patch_step({"skill_id": skill_id, "step_index": index_of(parent_key), "patch": op["patch"],
                                     **({"path": body_path} if body_path else {})}, rid)
                self._log_edit("patch_step", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "effect_person":
                # Written straight to the skill: the edit gate refuses `signals`, and only a person's answer gets here.
                doc = read_skill(skill_id) or {}
                step = doc["skills"][0]["steps"][index_of(op["step_key"])]
                # shortcut: in a repeat, only inner steps already marked irreversible; none after a rebuild that judged
                # them all undoable (the approval before the repeat is still re-added).
                body = (step.get("for_each") or {}).get("steps") or [] if isinstance(step.get("for_each"), dict) else None
                for target in [step] if body is None else [b for b in body if b.get("consequence") == "irreversible"]:
                    signals = target.setdefault("signals", {})
                    semantic = signals.setdefault("semantic", {})
                    semantic["effect_judgement"] = {**(semantic.get("effect_judgement") or {}), "person": "irreversible"}
                    target["consequence"] = "irreversible"
                    if isinstance(target.get("identity_bundle"), dict):
                        target["identity_bundle"]["destructive"] = True
                write_skill(skill_id, doc)
            elif kind == "insert_review":
                i = index_of(op["before_step_key"])
                if i <= 0:
                    raise _CommandError("cannot_insert", "There is no step to put a confirmation in front of.")
                self.cmd_insert_step({"skill_id": skill_id, "action_kind": "agent_span", "insert_after": i - 1,
                                      "confirm_only": True}, rid)
                # Named for what it asks, not its kind ("Agent span goal" on the test card, WF-5).
                self.cmd_patch_step({"skill_id": skill_id, "step_index": i,
                                     "patch": {"value": op["prompt"], "semantic_description": op["title"]}}, rid)
                self._log_edit("insert_step", skill_id, before, source="clarify", proposal_id=None)
                added += 1
            elif kind == "insert_handover":
                # The person asked for it (the robot-check question): a hand-over where the robot check was.
                i = index_of(op["after_step_key"])
                self.cmd_insert_step({"skill_id": skill_id, "action_kind": "handover", "insert_after": i}, rid)
                self.cmd_patch_step({"skill_id": skill_id, "step_index": i + 1,
                                     "patch": {"value": op["message"], "semantic_description": "A person does the robot check"}}, rid)
                self._log_edit("insert_step", skill_id, before, source="clarify", proposal_id=None)
                added += 1
            elif kind == "add_shown_values":
                # No command door of its own: only the person's ticks on "The page had already filled these in" get here.
                import copy

                from conxa_compile.editor.workflow_mutations import add_shown_value_steps

                doc = read_skill(skill_id) or {}
                self._push_undo(skill_id, copy.deepcopy(doc))
                try:
                    new_doc = add_shown_value_steps(doc, op["at"])
                except ValueError as exc:
                    raise _CommandError(str(exc), "That dropdown could not be set up. Record the form again and pick it yourself.") from exc
                added += _step_count(new_doc) - _step_count(doc)
                write_skill(skill_id, new_doc)
                self._log_edit("add_shown_values", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "set_fork_policy":
                self.cmd_set_fork_policy(
                    {"skill_id": skill_id, "step_index": index_of(op["step_key"]), "state_id": op["state_id"],
                     "policy": op["policy"]}, rid)
                self._log_edit("set_fork_policy", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "flatten_fork":
                self.cmd_flatten_fork(
                    {"skill_id": skill_id, "step_index": index_of(op["step_key"]), "state_id": op["state_id"]}, rid)
                self._log_edit("flatten_fork", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "add_known_popup_fork":
                self.cmd_add_known_popup_fork(
                    {"skill_id": skill_id, "step_index": index_of(op["step_key"]), "popup": op["popup"]}, rid)
                self._log_edit("add_known_popup_fork", skill_id, before, source="clarify", proposal_id=None)
                added += 1
            elif kind == "confirm_effect":
                self.cmd_confirm_effect({"skill_id": skill_id, "step_index": index_of(op["step_key"])}, rid)
                self._log_edit("confirm_effect", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "add_typed_proof":
                # No command door of its own: only the words the person typed under "How can we tell it worked?" get here.
                import copy

                from conxa_compile.editor.step_path import split_body_address
                from conxa_compile.editor.proof_mutations import add_typed_proof

                doc = read_skill(skill_id) or {}
                self._push_undo(skill_id, copy.deepcopy(doc))
                try:
                    # A step inside a popup choice is addressed as its parent plus the way down to it (EZ-70c).
                    parent, body = split_body_address(op["step_key"])
                    write_skill(skill_id, add_typed_proof(doc, index_of(parent), list(op.get("words") or []), body_path=body))
                except ValueError as exc:
                    raise _CommandError(str(exc), "The step changed since this was asked, so its check could not be set.") from exc
                self._log_edit("add_typed_proof", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "retire_effect":
                # No command door of its own: only an answer the person gave to "How can we tell it worked?" gets here.
                import copy

                from conxa_compile.editor.proof_mutations import retire_effect

                doc = read_skill(skill_id) or {}
                self._push_undo(skill_id, copy.deepcopy(doc))
                try:
                    write_skill(skill_id, retire_effect(doc, index_of(op["step_key"])))
                except ValueError as exc:
                    raise _CommandError(str(exc), "The step changed since this was asked, so its checks could not be set.") from exc
                self._log_edit("retire_effect", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "widen_read_to_rows":
                # No command door of its own: only the person's answer to "Show ... to the user?" gets here.
                import copy

                from conxa_compile.editor.proof_mutations import widen_read_to_rows

                doc = read_skill(skill_id) or {}
                self._push_undo(skill_id, copy.deepcopy(doc))
                try:
                    write_skill(skill_id, widen_read_to_rows(doc, index_of(op["step_key"]), whole_list=op.get("whole_list") is True))
                except ValueError as exc:
                    raise _CommandError(str(exc), "The step changed since this was asked, so it could not read the table.") from exc
                self._log_edit("widen_read_to_rows", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "send_recorded_file":
                from conxa_compile.editor.input_mutations import recorded_file_input

                doc = read_skill(skill_id) or {}
                try:
                    name, inputs = recorded_file_input(doc, op["recorded_file"], op["label"])
                except ValueError as exc:
                    raise _CommandError(str(exc), "This computer doesn’t know where that file is, so it can’t always send it.") from exc
                self.cmd_update_workflow_inputs({"skill_id": skill_id, "inputs": inputs}, rid)
                self.cmd_patch_step({"skill_id": skill_id, "step_index": index_of(op["step_key"]),
                                     "patch": {"value": "{{%s}}" % name}}, rid)
                self._log_edit("send_recorded_file", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "bind_first_row":
                # No command door of its own: only the person's "Always the first row" gets here (owner, 2026-12-25).
                import copy

                from conxa_compile.editor.parameterize import bind_first_row

                doc = read_skill(skill_id) or {}
                self._push_undo(skill_id, copy.deepcopy(doc))
                try:
                    write_skill(skill_id, bind_first_row(doc, index_of(op["step_key"]), op["binding"]))
                except ValueError as exc:
                    raise _CommandError(str(exc), "That step can’t follow the first row of a list, so nothing was changed.") from exc
                self._log_edit("bind_first_row", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "keep_heading_read":
                # No command door of its own: only the person's "Yes, show it" on a short heading read gets here (BUG-31).
                import copy

                from conxa_compile.editor.proof_mutations import keep_heading_read

                doc = read_skill(skill_id) or {}
                self._push_undo(skill_id, copy.deepcopy(doc))
                try:
                    write_skill(skill_id, keep_heading_read(doc, index_of(op["step_key"])))
                except ValueError as exc:
                    raise _CommandError(str(exc), "The step changed since this was asked, so the answer could not be kept.") from exc
                self._log_edit("keep_heading_read", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "confirm_optional":
                self.cmd_confirm_optional_interstitial(
                    {"skill_id": skill_id, "step_index": index_of(op["step_key"]), "keep_as_step": bool(op.get("keep_as_step")),
                     "may_be_missing": op.get("may_be_missing")}, rid)
                self._log_edit("confirm_optional_interstitial", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "delete_step":
                self.cmd_delete_step({"skill_id": skill_id, "step_index": index_of(op["step_key"])}, rid)
                self._log_edit("delete_step", skill_id, before, source="clarify", proposal_id=None)
                added -= 1
            elif kind == "parameterize":
                self.cmd_parameterize_literal(
                    {"skill_id": skill_id, "literal": op["literal"], "name": op["name"], "default": op.get("default") or "",
                     "kind": op.get("kind") or ""}, rid)
                self._log_edit("parameterize_literal", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "wrap_rows_loop":
                import copy

                from conxa_compile.editor.loop_mutations import wrap_repeated_entries
                from conxa_core.storage.json_store import write_skill

                doc = read_skill(skill_id) or {}
                self._push_undo(skill_id, copy.deepcopy(doc))
                try:
                    write_skill(skill_id, wrap_repeated_entries(doc, op["suggestion"]))
                except ValueError as exc:
                    raise _CommandError(str(exc), "The repeated steps changed since this was asked, so the list could not be set up.") from exc
                self._log_edit("wrap_repeated_entries", skill_id, before, source="clarify", proposal_id=None)
                added -= int(op["suggestion"].get("block_len") or 0) * (int(op["suggestion"].get("count") or 0) - 1)
            elif kind == "set_date_offset":
                self.cmd_set_date_offset({"skill_id": skill_id, "step_index": index_of(op["step_key"]), "days": op["days"]}, rid)
                self._log_edit("set_date_offset", skill_id, before, source="clarify", proposal_id=None)
            elif kind == "drop_inputs":
                doc = read_skill(skill_id) or {}
                # A row named by a value that stops being an input is named by the recorded value again
                # (compiler/entity_binding.py bound it to "{{id}}"); otherwise it would keep the input alive.
                literals = op.get("literals") or {}
                restored = False
                for s in ((doc.get("skills") or [{}])[0] or {}).get("steps") or []:
                    eb = s.get("entity_binding") if isinstance(s, dict) else None
                    ident = str((eb or {}).get("identifier") or "")
                    named = [b for b, lit in literals.items() if lit and "{{" + b + "}}" in ident]
                    for b in named:
                        ident = ident.replace("{{" + b + "}}", literals[b])
                    if named:
                        eb["identifier"] = ident
                        if "{{" not in ident:
                            eb["source"] = "literal"
                        restored = True
                defaults = {str(i.get("id")): i.get("default") for i in doc.get("inputs") or [] if isinstance(i, dict)}
                words = {str(i): str(literals.get(i) or defaults.get(str(i)) or str(i).replace("_", " ")) for i in op["ids"]}
                referenced: set[str] = set()
                for s in ((doc.get("skills") or [{}])[0] or {}).get("steps") or []:
                    if isinstance(s, dict):
                        _scan_placeholder_ids(_prose_with(s, words), referenced)
                drop = set(words) - referenced
                unsaid = _prose_with(doc.get("skills") or [], {i: words[i] for i in drop})
                if unsaid != (doc.get("skills") or []):
                    doc["skills"], restored = unsaid, True
                    for s in (doc.get("intent_graph") or {}).get("steps") or []:
                        for i in drop:
                            s["intent"] = str(s.get("intent") or "").replace("{{" + i + "}}", words[i])
                if restored:
                    write_skill(skill_id, doc)
                kept = [i for i in doc.get("inputs") or [] if not (isinstance(i, dict) and str(i.get("id")) in drop)]
                if len(kept) != len(doc.get("inputs") or []):
                    self.cmd_update_workflow_inputs({"skill_id": skill_id, "inputs": kept}, rid)
                    self._log_edit("update_workflow_inputs", skill_id, before, source="clarify", proposal_id=None)
        return added

    def _card_compile(self, thread_id: str, card: dict[str, Any], action: str, body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import harness

        if action == "retry":
            self._require_questions_answered_before_build(thread_id.replace("wf:", "", 1))
            harness.update_card(thread_id, card["card_id"], sink=sink, state="dismissed", actions=[])
            self._flow_start_compile(thread_id.replace("wf:", "", 1))
            return {"ok": True}
        if action == "compile_later":
            harness.update_card(thread_id, card["card_id"], sink=sink, state="deferred", actions=["retry"])
            return {"ok": True}
        raise _CommandError("card_action_unsupported", f"A compile card can’t “{action}”.")

    def _card_workflow_summary(self, thread_id: str, card: dict[str, Any], action: str, body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        raise _CommandError("card_action_unsupported", "Testing starts from the test card.")
