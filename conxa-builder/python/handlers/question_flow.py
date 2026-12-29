"""After a build: asking the next question, the cards it shows and the summary."""

from __future__ import annotations

import re
import threading
import time
import uuid
from typing import Any

from handlers.protocol import _CommandError
from handlers.compile_flow import _REPLACED, _clarify_events, _repeat_picks, _thread, _understanding_questions


_BUILDING = "This workflow is being built again. Its questions come back when the build is done."
# An "applying" answer older than this is taken to belong to an attempt that died with the app.
_APPLY_STALE_S = 60.0


def _answerable(question: dict[str, Any]) -> bool:
    """Whether an answer may be applied to this question now: it waits for one, or its last try died with the app."""
    if question.get("status") == "applying":
        return time.time() - float(question.get("applying_since") or 0) > _APPLY_STALE_S
    return question.get("status") in ("open", "failed")


# A pre-build note with one of these facets is about what to do when the item is not there.
_ROW_POLICY_FACETS = frozenset({"alternatives", "failure_policy"})


def _note_facets(session_dir: Any) -> dict[str, str]:
    """Question id of each pre-build note (``note:<row>``, as decisions.py keys it) -> the facet the model tagged it with."""
    return {f"note:{q.get('row')}": str(q["facet"]) for q in _understanding_questions(session_dir)
            if q.get("kind") == "note" and q.get("facet")}


def _list_loop_op(doc: dict[str, Any], note: str) -> dict[str, Any] | None:
    """The "repeat these steps for each row" change for a recording that made the entry once: from the click that
    opened the form to the click that sent it. None when nothing was typed."""
    import re

    from conxa_compile.compiler.action_semantics import action_name
    from conxa_compile.compiler.step_key import step_keys

    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    typed = [i for i, s in enumerate(steps) if action_name(s).lower() in ("type", "fill") and s.get("input_binding")]
    if not typed:
        return None

    def moved(s: dict[str, Any]) -> bool:
        st = s.get("state") or {}
        return (st.get("before") or {}).get("url") != (st.get("after") or {}).get("url")

    start = next((i for i in range(typed[0] - 1, -1, -1) if action_name(steps[i]).lower() == "click" and moved(steps[i])), typed[0])
    end = next((i for i in range(typed[-1] + 1, len(steps)) if action_name(steps[i]).lower() == "click"), typed[-1])
    keys = step_keys(steps)
    columns = {str(steps[i]["input_binding"]): keys[i] for i in typed}
    named = re.search(r"list of (\w+)", note, flags=re.IGNORECASE)
    return {"op": "make_table_loop", "from_step_key": keys[start], "to_step_key": keys[end],
            "columns": [{"name": n, "step_key": k} for n, k in columns.items()],
            "name": named.group(1).lower() if named else "entries",
            "why": "You said you give a list each time.", "evidence_refs": ["your_answer"]}


def _missing_item_events(workflow: Any, questions: list[dict[str, Any]]) -> set[str]:
    """Recorded events of the steps "what if the item can't be found?" covers (asked, or already set as the step's
    ``on_missing``), plus the typing of the run input that names their row (a search, then Edit)."""
    from conxa_compile.compiler.step_key import step_keys
    from conxa_compile.editor.source_event import find_source_event
    from conxa_core.storage.json_store import read_skill

    doc = read_skill(workflow.skill_id) if workflow.skill_id else None
    steps = ((doc or {}).get("skills") or [{}])[0].get("steps") or []
    keyed = list(zip(step_keys(steps), steps))
    asked = {k for q in questions if q.get("kind") == "missing_item" for k in q.get("step_keys") or []}
    rows = [s for k, s in keyed if isinstance(s.get("entity_binding"), dict) and (k in asked or s.get("on_missing"))]
    named = {n for s in rows for n in re.findall(r"\{\{(\w+)\}\}", str(s["entity_binding"].get("identifier") or ""))}
    out: set[str] = set()
    for _k, s in keyed:
        if any(s is r for r in rows) or (s.get("input_binding") and s["input_binding"] in named):
            seq = ((find_source_event(s, doc) or {}).get("extras") or {}).get("sequence")
            if seq is not None:
                out.add(str(seq))
    return out


class QuestionFlowMixin:
    """After a build: asking the next question, the cards it shows and the summary."""

    def _flow_post_next_question(self, workflow_id: str, sink: Any, *, promote_assumed: bool = False) -> None:
        from conxa_compile.conversation import clarify, clarify_store, harness, shared_cards, thread_store as ts
        from conxa_core.storage.workflow_store import get_workflow

        data = clarify_store.load(workflow_id) or {}
        questions = [q for q in data.get("questions") or [] if isinstance(q, dict)]
        q = next((x for x in questions if x.get("status") == "open"), None)
        if q is None:
            # Every question that was asked must be answered: the ones held back past the first few come
            # forward as soon as nothing is open. "Ask me" also brings forward what the harness was sure about.
            wanted = ("queued", "assumed") if promote_assumed else ("queued",)
            for x in [x for x in questions if x.get("status") in wanted][: clarify.MAX_QUESTIONS]:
                x.update(status="open", assumed=False)
            if any(x.get("status") == "open" for x in questions):
                clarify_store.save(workflow_id, {**data, "questions": questions})
            q = next((x for x in questions if x.get("status") == "open"), None)
        if q is None:
            if data.get("stage") == "understand":
                self._flow_after_understand(workflow_id, sink)   # last pre-compile answer: build it
                return
            self._flow_post_summary(workflow_id, sink)
            return
        fitting = clarify.without_refused_choice(q, questions)
        if fitting != (q.get("choices") or []):
            q["choices"] = fitting
            clarify_store.update_question(workflow_id, q["id"], choices=fitting)
        if q.get("kind") == "done_when":
            # Its labels were written at compile time; earlier answers may have turned a value into an input since.
            from conxa_core.storage.json_store import read_skill

            wf = get_workflow(workflow_id)
            doc = read_skill(wf.skill_id) if wf and wf.skill_id else None
            if doc is not None:
                fresh = clarify.refresh_question(q, doc)
                q.update(choices=fresh["choices"], step_keys=fresh["step_keys"])
                clarify_store.update_question(workflow_id, q["id"], choices=q["choices"], step_keys=q["step_keys"])
        live = ts.get_card(_thread(workflow_id), q["card_id"]) if q.get("card_id") else None
        if live and live.get("state") in ("open", "failed", "applying"):
            return  # its card is already on screen: asking again would only stack a second copy
        # Every question the person will have to answer, the queued ones too: the same count the header ("N questions
        # need you") uses, so the two never disagree and the total only grows when a new question really appears.
        # A practice demo's answers are fixed: its tick boxes start unticked (its answer), and a card with a choice per
        # row is not shared, since the demo locks every row of it.
        demo = self._demo_blocked(workflow_id)
        members = [q] if demo and not shared_cards.has_ticks(q) else shared_cards.same_card(q, questions)
        shared = [m["id"] for m in members] if len(members) > 1 else []
        shown = {"title": q["title"], "body": q["body"], "choices": q["choices"], "multi": bool(q.get("multi")),
                 **(shared_cards.one_card(members, ticked=not demo) if shared else {})}
        # One answered without a card of its own (the answer given before the build covered it) takes no number.
        asked = [x for x in questions if x.get("status") not in ("assumed", "superseded")   # carried ones count: the header counts them
                 and not (x.get("status") == "answered" and x.get("card_id") is None)
                 and (x is q or (x["id"] not in shared and x.get("asked_with") in (None, x["id"])))]
        number = asked.index(q) + 1 + int((clarify_store.load(workflow_id) or {}).get("numbered_before") or 0)
        card = harness.post_card(
            _thread(workflow_id), "clarify_question", "open", sink=sink,
            refs={"question_id": q["id"], **({"question_ids": shared} if shared else {})},
            question_id=q["id"], question_kind=q["kind"], **shown, index=number, total=len(asked),
            step_keys=[k for m in members for k in m.get("step_keys") or []],
            # Before the workflow is built a typed wish has nothing to change, so the box is offered only when
            # typing is the only way to answer.
            can_type=bool(getattr(get_workflow(workflow_id), "skill_id", None)) or not q["choices"],
            actions=["choose"],
        )
        for m in members:
            clarify_store.update_question(workflow_id, m["id"], card_id=card["card_id"], status="open",
                                          asked_with=q["id"] if shared else None)
            _clarify_events().log(workflow_id, "shown", m)

    def _flow_offer_list(self, workflow_id: str, doc: dict[str, Any], sink: Any) -> None:
        """"A list given each time", answered about a recording that made the entry only once: the build has no repeat
        question to settle, so the change is offered here as one Apply card. Never raises."""
        from conxa_compile.compiler.action_semantics import action_name
        from conxa_compile.conversation import clarify_store, harness
        from conxa_core.config import settings
        from conxa_core.storage.workflow_store import get_workflow

        try:
            workflow = get_workflow(workflow_id)
            data = clarify_store.load(workflow_id) or {}
            steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
            if workflow is None or not workflow.session_id or data.get("list_offered") \
                    or any(action_name(s).lower() == "for_each" for s in steps):
                return
            hit = next((d for d, m in _repeat_picks(settings.data_dir / "sessions" / workflow.session_id) if m == "list"), None)
            op = _list_loop_op(doc, str(hit.get("note") or "")) if hit else None
            if op is None:
                return
            found = self._thread_context("wf", workflow_id, None)["gate_proposals"]([op])
            if not found:
                return
            from conxa_compile.editor.copilot_proposals import proposal_summary

            proposal = found[0]
            harness.post_card(
                _thread(workflow_id), "pending_change", "open", sink=sink,
                refs={"skill_id": workflow.skill_id, "proposal_id": proposal.get("id")},
                title="Repeat for each entry in your list", why=proposal.get("why") or "", proposal=proposal,
                summaries=[proposal_summary(proposal)], preview=proposal.get("preview"), actions=["apply", "dismiss"])

            def mark(d: dict[str, Any]) -> None:
                d["list_offered"] = True
                d["settled_notes"] = [*(d.get("settled_notes") or []), hit.get("qid")]

            clarify_store.mutate(workflow_id, mark)
        except Exception:  # noqa: BLE001 -- the note still reaches the chat
            import traceback

            traceback.print_exc()

    def _flow_route_notes(self, workflow_id: str) -> None:
        """The words the person typed to a question before the build only rode along as compile context, so no
        step changed. Once the build is done and no question is open, hand them to the workflow chat once, where
        the three proposal gates and an Apply / Undo card are the only way they reach a step. Never raises."""

        from conxa_compile.conversation import clarify_store, decisions
        from conxa_core.config import settings
        from conxa_core.storage.workflow_store import get_workflow

        try:
            workflow = get_workflow(workflow_id)
            data = clarify_store.load(workflow_id) or {}
            if (not settings.clarify_notes_to_chat or workflow is None or not workflow.session_id or data.get("notes_routed")
                    or any(q.get("status") in ("open", "applying") for q in data.get("questions") or [])):
                return
            session_dir = settings.data_dir / "sessions" / workflow.session_id
            covered = _missing_item_events(workflow, data.get("questions") or [])
            facets = _note_facets(session_dir)
            # "What should happen if no one matches?" on a row the code question "what if the item can't be found?"
            # already covers is that question's to settle (it is asked, or answered, on the step itself), not chat's
            # (BUILD-108 (2)). Read by the facet the model gave the note, never by its words.
            settled = set(data.get("settled_notes") or [])
            notes = [str(d["note"])[:300] for d in decisions.load(session_dir)
                     if d.get("note") and d.get("qid") not in settled
                     and not (d.get("choice") and facets.get(str(d.get("qid"))) in _ROW_POLICY_FACETS
                              and {str(e) for e in d.get("event_ids") or []} & covered)][:5]
            if not notes:
                return
            clarify_store.mutate(workflow_id, lambda d: d.__setitem__("notes_routed", True))
            message = ("In your answers you asked me to keep in mind: " + " | ".join(f"“{n}”" for n in notes) +
                       ". Propose the change to the workflow if one applies, or tell me it needs none. Every step already waits "
                       "for what it needs, then stops and reports if it never appears, so a note asking for that needs no change: "
                       "say that, and do not send the person to Human Edit for it. The person cannot see "
                       "this message, so name the note you are answering, without saying that you are answering it.")
            threading.Thread(target=lambda: self.cmd_thread_turn({"thread_id": _thread(workflow_id), "message": message, "hidden": True},
                                                                 f"notes_{uuid.uuid4().hex[:10]}"), daemon=True).start()
        except Exception:  # noqa: BLE001 -- a missing follow-up must never break the summary
            import traceback

            traceback.print_exc()

    def _flow_post_summary(self, workflow_id: str, sink: Any, *, updated: bool = False) -> None:
        from conxa_compile.conversation import clarify, clarify_store, harness, thread_store as ts, workflow_summary
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        data = clarify_store.load(workflow_id) or {}
        doc = read_skill(workflow.skill_id) if workflow and workflow.skill_id else None
        if workflow is None or doc is None:
            return
        added = int(data.get("added_steps") or 0)
        summary = workflow_summary.build_summary(
            doc, recorded_actions=int(data.get("recorded_actions") or 0), added_steps=added, name=workflow.name,
            uncertain=int(workflow.compile_steps_with_warnings or 0),
        )
        # What the understanding check took the task to be, and which values a run will be asked for.
        # Not the goal when drawing or a robot check was left out: the workflow does not do what the person set out to do.
        walls = (doc.get("compile_report") or {}).get("dropped")
        cant = clarify.unsupported_sentence(walls) or clarify.human_check_sentence(walls)
        summary["goal"] = "" if cant else str((data.get("understanding") or {}).get("goal_summary") or "")
        summary["input_names"] = [str(i.get("id")) + (" (list)" if i.get("type") == "rows" else "") for i in doc.get("inputs") or [] if isinstance(i, dict) and i.get("id")]
        summary["queued"] = sum(1 for q in data.get("questions") or [] if q.get("status") == "assumed")
        summary["assumptions"] = [a for a in data.get("assumptions") or [] if isinstance(a, dict)
                                  and any(q.get("id") == a.get("qid") and q.get("status") == "assumed" for q in data.get("questions") or [])]
        questions = data.get("questions") or []
        answered = [q for q in questions if q.get("status") == "answered"]
        if updated:
            # After a chat change was applied: the card again, with the new version, and nothing re-offered.
            text = f"Updated — here’s the workflow as it stands, saved as draft {summary['version']}."
        elif questions:
            text = "That’s everything."
            if added > 0:
                text += f" Your answers added {added} step{'s' if added != 1 else ''}."
            elif added < 0:  # a list of entries folds its copies into one repeated set of steps
                text += f" Your answers made it {-added} step{'s' if added != -1 else ''} shorter."
            text += f" Here’s the workflow as it stands, saved as draft {summary['version']}."
            if summary["queued"]:
                text += (f" I was sure about {summary['queued']} small thing{'s' if summary['queued'] != 1 else ''}, so I didn’t ask"
                         " — say “ask me” if you want to check them.")
        else:
            text = f"Here’s the workflow, saved as draft {summary['version']}."
        # "No, a part is missing" is kept as the answer; now that nothing else is asked, it opens the way to add the
        # part: the chat (plain words) or the editor (BUILD-110 (4)).
        summary["missing_part"] = any(q.get("kind") == "coverage" and (q.get("answer") or {}).get("choice") == "incomplete"
                                      for q in answered)
        if summary["missing_part"] and not updated:
            text += (" You said a part is missing: tell me here what it is and I’ll add it, or use “Add the missing part”"
                     " to add or record it in the editor.")
        # The same draft, with nothing said since it was last shown, is not posted again (T-BUG-27).
        for item in reversed(ts.fold(ts.read_raw(_thread(workflow_id)))):
            if item.get("kind") == "user_message":
                break
            if item.get("card_type") == "workflow_summary":
                if (item.get("summary") or {}).get("version") == summary.get("version"):
                    return
                break
        harness.emit_item(sink, _thread(workflow_id), ts.append(_thread(workflow_id), "assistant_message", text=text))
        if not updated:
            self._flow_offer_variants(workflow_id, doc, sink)
        harness.post_card(
            _thread(workflow_id), "workflow_summary", "open", sink=sink, summary=summary,
            answered=len(answered), actions=["test", "review"] if summary["uncertain"] else ["test"],
        )
        if not updated:
            self._flow_offer_list(workflow_id, doc, sink)
            self._flow_route_notes(workflow_id)

    def _flow_offer_variants(self, workflow_id: str, doc: dict[str, Any], sink: Any) -> None:
        """For each popup decision whose "no popup" case was never seen, offer to record that case.
        Optional and skippable: the workflow already handles an absent popup safely (it just
        carries on), the second take only turns that assumption into something observed."""
        from conxa_compile.compiler.step_key import step_keys
        from conxa_compile.conversation import harness, step_naming

        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        keys = step_keys(steps)
        for key, step in zip(keys, steps):
            if step_naming._action_name(step) != "outcome_fork":
                continue
            fork = step.get("outcome_fork") or {}
            if (fork.get("clean") or {}).get("observed"):
                continue
            states = fork.get("states") or []
            title = ((states[0].get("signature") or {}).get("title") if states else "") or "the popup"
            harness.post_card(
                _thread(workflow_id), "fork_variant", "open", sink=sink, refs={"fork_step_key": key},
                title=title, actions=["record", "skip"],
            )
            return  # one offer at a time keeps the conversation calm

    def _card_fork_variant(self, thread_id: str, card: dict[str, Any], action: str,
                           body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import harness
        from conxa_core.storage.workflow_store import get_workflow

        workflow_id = thread_id.replace("wf:", "", 1)
        if card.get("state") != "open":
            return {"ok": False, "code": "not_open", "message": "This was already answered."}
        if action == "skip":
            harness.update_card(thread_id, card["card_id"], sink=sink, state="skipped", actions=[])
            return {"ok": True}
        if action != "record":
            raise _CommandError("card_action_unsupported", f"This card can’t “{action}”.")
        workflow = get_workflow(workflow_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", "That workflow isn’t available any more.")
        key = str((card.get("refs") or {}).get("fork_step_key") or "")
        harness.update_card(thread_id, card["card_id"], sink=sink, state="recording", actions=[])
        self._flow_open_recording(workflow, rid, sink, variant_of=key)
        return {"ok": True}

    def _card_clarify_question(self, thread_id: str, card: dict[str, Any], action: str,
                               body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import (
            answering, clarify_store, completion_checks, harness, page_evidence, runtime_state, shared_cards,
            typed_answers,
        )
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.workflow_store import get_workflow

        workflow_id = thread_id.replace("wf:", "", 1)
        card_id = card["card_id"]
        qid = str((card.get("refs") or {}).get("question_id") or card.get("question_id") or "")
        if action == "reopen":
            _clarify_events().log(workflow_id, "reopened", clarify_store.get_question(workflow_id, qid) or {"id": qid})
            return self._reopen_question(thread_id, card, workflow_id, qid, sink)
        question = clarify_store.get_question(workflow_id, qid)
        if question is None:
            raise _CommandError("question_not_found", "That question isn’t available any more.")
        if action == "resume":
            # The chat turn that followed an "own answer" is done: only now does the next question appear,
            # since an open question would otherwise catch the person's typed message.
            if not question.get("own_pending"):
                return {"ok": True}
            clarify_store.update_question(workflow_id, qid, own_pending=False)
            self._flow_post_next_question(workflow_id, sink)
            return {"ok": True}
        shared = (card.get("refs") or {}).get("question_ids") or []
        # The questions on this card; one whose step was re-recorded away meanwhile is left out.
        members = [q for i in shared if (q := clarify_store.get_question(workflow_id, i)) and q.get("status") != "superseded"] or [question]
        if shared and action == "own":
            rows = typed_answers.rows_from_words(members, str(body.get("custom_text") or ""))
            if rows is None:
                why = "I couldn’t tell which steps you meant, so this is still open. Choose on the card, or type the step’s name."
                harness.update_card(thread_id, card_id, sink=sink, state="open", note="")   # still open: a second try is typed or ticked
                return {"ok": False, "code": "answer_unclear", "message": why}
            action, body = "choose", {"selected": rows}
        if shared and action in ("choose", "retry"):
            # Nothing ticked is an answer only when the card said so; a reply without its rows is none at all.
            rows = body.get("selected")
            answers = shared_cards.split_answer(members, [str(x) for x in rows]) if isinstance(rows, list) else None
            if answers is None:
                why = "Pick one answer for each step."
                harness.update_card(thread_id, card_id, sink=sink, state="open", note="")   # still open: a second try is typed or ticked
                return {"ok": False, "code": "answer_unclear", "message": why}
            body = {**body, "answers": answers}
        # A different answer to a question of an approved workflow is a new version of it (chat_versions.py).
        from conxa_compile.conversation import chat_versions

        if action == "choose" and chat_versions.answered(workflow_id, card_id, body) and sink is not None:
            sink({"phase": "thread_reset", "thread_id": thread_id})
        if question.get("phase") == "pre_compile":
            return self._pre_compile_answer(thread_id, card, question, action, body, sink)
        flags = runtime_state.get_flags(workflow_id)
        if flags.get("compiling") or flags.get("queued"):
            return {"ok": False, "code": "building", "message": _BUILDING}
        # An answer the app died in the middle of can be tried again once the attempt is clearly dead; a live one (a
        # double click) is still refused. The app can also die before the card says "applying".
        if not _answerable(question) or card.get("state") not in (
                ("open", "failed", "applying") if question.get("status") == "applying" else ("open", "failed")):
            return {"ok": False, "code": "not_open", "message": "This question was already answered."}

        if action == "checked":
            # Only offered after an interrupted apply: the person looked at the workflow and says it is right.
            if not clarify_store.answer_questions(workflow_id, {m["id"]: ({"checked": True}, "Checked by hand in Human Edit") for m in members}, 0):
                why = "This could not be saved here just now. Confirm it again in a few minutes."
                harness.update_card(thread_id, card_id, sink=sink, state="failed", actions=["checked"], error=why)
                return {"ok": False, "code": "interrupted", "message": why}
            for m in members:
                clarify_store.ledger_set(workflow_id, m, "answered", "checked")
            harness.update_card(thread_id, card_id, sink=sink, state="answered", receipt="Checked by hand in Human Edit",
                                answer={"checked": True}, actions=[])
            self._flow_post_next_question(workflow_id, sink)
            return {"ok": True}
        if action == "own":
            # The typed box is a third option: what the person wants when no option says it. Unusable words never
            # reach the model; words that clearly name an option are applied like a click; anything else is the
            # person's own wish, turned into a change they apply (_own_wish). The question closes only once it is.
            text = str(body.get("custom_text") or "")
            why = typed_answers.words_unusable(question, text)
            if why:
                harness.update_card(thread_id, card_id, sink=sink, state="failed", error=why, note="")
                return {"ok": False, "code": "answer_unclear", "message": why}
            words_answer, _ = typed_answers.answer_from_words(question, text)
            if words_answer is None:
                return self._own_wish(thread_id, card, question, text.strip(), rid, sink)
            action, body = "choose", words_answer
        if action not in ("choose", "retry"):
            raise _CommandError("card_action_unsupported", f"A question can’t “{action}”.")

        answer = {"choice": body.get("choice")} if body.get("choice") else {"selected": list(body.get("selected") or [])}
        if body.get("custom_text"):
            custom = str(body["custom_text"]).strip()
            if question["kind"] == "done_when" and (why := typed_answers.words_unusable(question, custom)):
                harness.update_card(thread_id, card_id, sink=sink, state="failed", error=why)   # "😀😀🎉" is no screen text
                return {"ok": False, "code": "answer_unclear", "message": why}
            if question["kind"] == "done_when" and typed_answers.describes_a_check(custom):
                # "check the output shows the email I typed" describes a check: a wish, applied as a change; the ticks
                # ride along and are applied with it once the person presses Apply.
                return self._own_wish(thread_id, card, question, custom, rid, sink,
                                      keep={"selected": list(answer.get("selected") or [])})
            if question["kind"] == "done_when" and len(custom) > 120:
                # Never cut the words silently: a check for half a sentence is not what the person typed.
                why = "Those words are longer than 120 characters. Type a shorter part of what you see on the screen."
                harness.update_card(thread_id, card_id, sink=sink, state="failed", error=why)
                return {"ok": False, "code": "answer_too_long", "message": why}
            answer["custom_text"] = custom
        workflow = get_workflow(workflow_id)
        doc = read_skill(workflow.skill_id) if workflow and workflow.skill_id else None
        if doc is None:
            raise _CommandError("skill_not_found", "Compile this workflow first.")
        typed_words = answer.get("custom_text") if question["kind"] == "done_when" else None
        if typed_words and (page_evidence.step_where_words_appear(doc, typed_words) == page_evidence.ALREADY_SHOWN
                            or page_evidence.typed_in_workflow(doc, typed_words)):
            # A refused answer is no answer: the question stays open for other words (EZ-04). Words inside what the
            # workflow types itself (a title) are on the screen whether or not the step worked (EZ-64).
            why = (f"“{typed_words}” was already on the screen before that part ran or is part of what you typed, so it can’t tell whether it "
                   "worked. Type words that only show once it’s done"
                   + ("." if question.get("needs_proof") else ", or leave the box empty."))
            harness.update_card(thread_id, card_id, sink=sink, state="failed", error=why, note="")
            return {"ok": False, "code": "answer_already_shown", "message": why}
        from conxa_compile.practice import replay

        # A practice demo is exempt: its boxes are locked, and its approval is pretend, so no proof is owed.
        if (question["kind"] == "done_when" and not replay.is_demo(workflow)
                and (missing := completion_checks.proof_still_missing(question, answer, doc))):
            # A step that cannot be undone needs its own tick or typed words, or this question only comes back at Approve (EZ-59).
            why = completion_checks.proof_needed_sentence(question, missing, doc)
            harness.update_card(thread_id, card_id, sink=sink, state="failed", error=why, note="")
            return {"ok": False, "code": "answer_needs_words", "message": why}
        answers = body.get("answers") or [answer]
        planned = [answering.plan_answer(q, a, doc) for q, a in zip(members, answers)]
        # The later step first: two steps with one address are told apart by their order, and a left-out one shifts it.
        ops = [op for one, _ in reversed(planned) for op in one]
        receipt = planned[0][1] if not shared else shared_cards.shared_receipt(members, [r for _, r in planned])
        base_version = (doc.get("meta") or {}).get("version")
        # Written before the edits, so a stop in the middle leaves a trace the next try can read. Working the answer out
        # can take a minute (it reads the recording's saved pages): a build that ran, an edit or a second press in that
        # time makes it an answer about something else, so all of it is looked at again in the same locked step (MD-38).
        refused: list[dict[str, Any]] = []

        def claim(data: dict[str, Any]) -> None:
            flags = runtime_state.get_flags(workflow_id)
            ids = [m["id"] for m in members]
            live = [x for x in data.get("questions") or [] if isinstance(x, dict) and x.get("id") in ids]
            q = next((x for x in live if x.get("id") == members[0]["id"]), None)
            now = read_skill(workflow.skill_id) or {}
            if flags.get("compiling") or flags.get("queued"):
                refused.append({"ok": False, "code": "building", "message": _BUILDING})
            elif q is None or any(x.get("card_id") != card_id for x in live):
                refused.append({"ok": False, "code": "replaced", "message": _REPLACED})
            elif not all(_answerable(x) for x in live):
                refused.append({"ok": False, "code": "not_open", "message": "This question was already answered."})
            elif q.get("status") == "applying" and q.get("base_version") != (now.get("meta") or {}).get("version"):
                # An earlier try stopped part-way after it had already changed the workflow. Running the
                # answer again could add its steps twice, so hand the decision to the person.
                for x in live:
                    x.update(status="open", base_version=None, applying_since=None)
                refused.append({"ok": False, "code": "interrupted", "message": "An earlier try stopped part-way."})
            elif (now.get("meta") or {}).get("version") != base_version:
                refused.append({"ok": False, "code": "workflow_changed",
                                "message": "The workflow changed while this was being saved. Press it again."})
            else:
                for x in live:
                    x.update(status="applying", base_version=base_version, applying_since=time.time())

        if clarify_store.mutate(workflow_id, claim) is None:
            return {"ok": False, "code": "replaced", "message": _REPLACED}
        if refused:
            if refused[0]["code"] == "interrupted":
                harness.update_card(thread_id, card_id, sink=sink, state="failed", actions=["checked"],
                                    error="An earlier try stopped part-way. Check the workflow in Human Edit, then confirm it here.")
            return refused[0]
        can_reopen = question["kind"] != "input_check" and self._save_snapshot(workflow_id, qid, workflow.skill_id, question)
        harness.update_card(thread_id, card_id, sink=sink, state="applying", answer=answer, actions=[])
        try:
            added = self._run_clarify_ops(workflow.skill_id, ops, rid)
        except _CommandError as exc:
            for m in members:
                clarify_store.update_question(workflow_id, m["id"], status="open", base_version=None, applying_since=None)
            stale = exc.code == "proposal_stale"
            harness.update_card(thread_id, card_id, sink=sink, state="failed", actions=["choose"],
                                error="The workflow changed in Human Edit, so this answer no longer fits." if stale else exc.message)
            return {"ok": False, "code": exc.code, "message": exc.message}
        if not clarify_store.answer_questions(workflow_id, {m["id"]: (a, r) for m, a, (_, r) in zip(members, answers, planned)}, added):
            # The workflow has the change, the question file does not: never shown as answered while it still counts as open (PG-37).
            why = "Your answer changed the workflow, but could not be saved here. Check the workflow in Human Edit, then confirm it here in a few minutes."
            harness.update_card(thread_id, card_id, sink=sink, state="failed", actions=["checked"], error=why)
            return {"ok": False, "code": "interrupted", "message": why}
        self._drop_wish_cards(workflow_id, qid, sink)
        from conxa_compile.conversation import answer_memory

        for q, a in zip(members, answers):
            clarify_store.ledger_set(workflow_id, q, "answered", a.get("choice") or a.get("selected"), answer=a)
            if not self._demo_blocked(workflow_id):   # a practice demo teaches the app nothing
                answer_memory.remember(answer_memory.host_of(doc), q, a)       # next workflow on this app asks less
            _clarify_events().answered(workflow_id, q, a)
        harness.update_card(thread_id, card_id, sink=sink, state="answered", receipt=receipt, actions=[],
                            step_keys=[k for m in members for k in m.get("step_keys") or []], can_reopen=can_reopen)
        if any(op.get("op") == "wrap_rows_loop" for op in ops):
            # Questions about the copies that became one repeated step have nothing left to ask; the re-check below
            # asks again about the repeated step itself (for example, approve before it starts).
            from conxa_compile.compiler.step_key import step_keys
            from conxa_core.storage.json_store import read_skill

            live = ((read_skill(workflow.skill_id) or {}).get("skills") or [{}])[0].get("steps") or []
            clarify_store.mark_stale(workflow_id, set(step_keys(live)), why="Now part of the repeated steps", keep=qid)
            self._close_superseded_cards(workflow_id, sink)
        if ops:
            self._flow_reevaluate_safe(workflow_id)       # the answer changed the workflow: it may raise a question it could not before
        # After a failed test, "That's everything" is the wrong thing to say: what broke is said instead.
        after_test = question["kind"] in ("input_check", "test_followup")
        if not after_test or any(q.get("status") in ("open", "queued")
                                 for q in (clarify_store.load(workflow_id) or {}).get("questions") or []):
            self._flow_post_next_question(workflow_id, sink)
        elif ops:
            self._flow_post_summary(workflow_id, sink, updated=True)
        if question["kind"] == "input_check":
            self._after_input_check(workflow_id, question, answer.get("choice"), rid)
        return {"ok": True, "receipt": receipt}
