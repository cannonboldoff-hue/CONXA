"""Compile, Clarify and the workflow summary, driven from a workflow's conversation (BUILD-39 / BUILD-32).

``cmd_flow_compile`` wraps the existing ``cmd_compile``: it waits its turn in the single-slot
compile queue, mirrors the compiler's *own* events onto one ``compile`` card (real stages, no
estimated progress), maps the failure modes to the cards in the ``States`` spec (queued, out of
credits, failed), and on success asks Clarify's questions one at a time.

Every answer becomes an existing command — ``cmd_patch_step`` (gated), ``cmd_insert_step``,
``cmd_confirm_optional_interstitial``, ``cmd_update_workflow_inputs`` — never a new editing path
(see ``conversation/clarify.py``). A card only shows an answer as applied after the commands behind
it have returned.
"""

from __future__ import annotations

import datetime
import threading
import time
import uuid
from typing import Any

from handlers.protocol import JOB_OBSERVERS, _CommandError, _event_sink, _safe_id

_THROTTLE_S = 0.5
_REPLACED = "The workflow was built again, so this question was replaced. Answer the new one."
# A recording that was understood before the build was already asked about a clicked or addressed value,
# a file. Those two kinds are not asked again after it. Everything else the compiled document can raise is
# still asked, in two passes (see _flow_after_compile). "Does this cover what you said?" can only be judged
# once the workflow exists (the compile's own review call), so it is asked here, not before.
_ASKED_BEFORE_COMPILE = {"upload", "chosen_values"}
# Kinds an earlier answer is replayed onto: built from the document as compiled, before replay changes it.
# Safety questions whose answer is kept across "Build again" while the question is the same one about the same step.
_CARRIED_SAFETY = frozenset({"confirm", "confirm_row", "prefilled"})
_REPLAY_KINDS = frozenset({"upload", "confirm", "popup", "fork", "fork_then", "known_popup"})
# Kinds built afterwards from the document replay left, so their bindings and step keys are current.
_REOPENED_KINDS = frozenset({"repeat_rows", "confirm_row", "pick_match", "values", "relative_date", "skip_when_empty", "missing_item", "output", "done_when", "dropped_value", "coverage", "unsupported", "human_check", "prefilled"})


def _thread(workflow_id: str) -> str:
    return f"wf:{workflow_id}"


def _clarify_events():
    from conxa_compile.conversation import clarify_events

    return clarify_events


def _understanding_questions(session_dir: Any) -> list[dict[str, Any]]:
    """The questions the understanding before the build kept (understanding.json), or [] when there is none."""
    import json

    try:
        und = json.loads((session_dir / "understanding.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [q for q in (und.get("questions") if isinstance(und, dict) else None) or [] if isinstance(q, dict)]


def _repeat_picks(session_dir: Any) -> list[tuple[dict[str, Any], str]]:
    """``(decision, "same"|"list")`` for each pre-build answer about repeated entries."""
    from conxa_compile.conversation import decisions

    means_of = {f"note:{q.get('row')}": {c.get("id"): c.get("means") for c in q.get("choices") or [] if isinstance(c, dict)}
                for q in _understanding_questions(session_dir) if q.get("kind") == "note" and q.get("facet") == "repeat"}
    picked = [(d, means_of[d["qid"]].get(d.get("choice"))) for d in decisions.load(session_dir) if d.get("qid") in means_of]
    return [(d, m) for d, m in picked if m in ("same", "list")]


class CompileFlowMixin:
    # ── compile ─────────────────────────────────────────────────────────────────────────────

    def _flow_start_compile(self, workflow_id: str) -> None:
        """Compile in the background so the command that asked (finishing a recording) returns at once."""
        self._require_questions_answered_before_build(workflow_id)   # raised to the caller, not lost in the thread
        rid = f"compile_{uuid.uuid4().hex[:10]}"
        threading.Thread(target=self._flow_compile_safe, args=(workflow_id, rid), daemon=True).start()

    def _flow_compile_safe(self, workflow_id: str, rid: str) -> None:
        try:
            self._flow_compile(workflow_id, rid)
        except Exception:  # noqa: BLE001 — a background compile must never take the engine down
            import traceback

            traceback.print_exc()

    def cmd_flow_compile(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Compile (or retry) this workflow's recording. Returns when the compile ends."""
        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        self._require_questions_answered_before_build(workflow_id)
        return self._flow_compile(workflow_id, rid)

    @staticmethod
    def _require_questions_answered_before_build(workflow_id: str) -> None:
        """The build reads the answers to the questions asked while the recording was understood, so it never
        starts before the recording was watched, or while one of them is open. No entry point (button, card retry,
        direct command) may skip this."""
        from conxa_compile.conversation import clarify_store
        from conxa_compile.conversation.lifecycle import not_watched
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        if workflow is not None and not_watched(workflow):
            raise _CommandError("not_watched", "Conxa hasn’t watched this recording yet. Press Try again first.")
        summary = clarify_store.summary(workflow_id) or {}
        if summary.get("stage") == "understand" and int(summary.get("unanswered") or 0) > 0:
            raise _CommandError("unanswered_questions", "Answer the questions first — the build uses your answers.")

    def _flow_compile(self, workflow_id: str, rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import clarify_store, compile_queue, harness, runtime_state
        from conxa_compile.conversation.compile_progress import CompileProgress
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", "No such workflow.")
        if not workflow.session_id:
            raise _CommandError("not_recorded", "Record this workflow before compiling it.")
        sink = _event_sink(rid)
        thread = _thread(workflow_id)
        progress = CompileProgress()
        card = harness.post_card(thread, "compile", "queued", sink=sink, rows=progress.rows(), credits_left=None,
                                 detail="", actions=[])
        card_id = card["card_id"]

        def on_position(ahead: int, running_id: str | None) -> None:
            if ahead <= 0:
                return
            other = get_workflow(running_id) if running_id else None
            runtime_state.set_flags(workflow_id, queued=ahead)
            harness.update_card(thread, card_id, sink=sink, state="queued", position=ahead,
                                ahead_name=other.name if other else "another workflow", ahead_workflow_id=running_id)

        try:
            compile_queue.acquire(workflow_id, on_position)
        except compile_queue.WaitCancelled:
            return {"ok": False, "cancelled": True}
        runtime_state.set_flags(workflow_id, queued=0, compiling=True, compile_error="", out_of_credits=False,
                                recording_discarded=False)
        harness.update_card(thread, card_id, sink=sink, state="running", rows=progress.rows(), position=0)

        last = {"t": 0.0, "sig": ""}

        def observe(ev: dict[str, Any]) -> None:
            if not progress.observe(ev):
                return
            sig = "|".join(f"{r['status']}:{r['detail']}" for r in progress.rows() if r["key"] != "find") + f":{progress.rows()[1]['status']}"
            now = time.monotonic()
            if sig == last["sig"] and now - last["t"] < _THROTTLE_S:
                return  # a step counter ticking: don't write a revision for every single step
            last["t"], last["sig"] = now, sig
            harness.update_card(thread, card_id, sink=sink, rows=progress.rows(), credits_left=progress.credits_left)

        JOB_OBSERVERS[rid] = observe
        try:
            result = self.cmd_compile({"session_id": workflow.session_id, "workflow_id": workflow_id}, rid)
            # Raised before `compiling` clears below, so there is no moment where the workflow is
            # compiled but its questions don't exist yet and the lifecycle would offer a test.
            runtime_state.set_flags(workflow_id, understanding=True)
            # The flag above lives in memory and dies with the app. This marker survives a restart, so
            # a workflow whose questions were never written can be told apart from an old one that
            # simply has none (see ConversationMixin._reconcile_interrupted).
            # `ledger`: what the questions asked before the build settled; this marker must not erase it.
            before = clarify_store.load(workflow_id) or {}
            carried = before.get("ledger")
            # The new round writes its own questions: close any card of the old round still waiting, so it
            # is not answered against a workflow it was never about.
            for old in before.get("questions") or []:
                if isinstance(old, dict) and old.get("status") in ("open", "applying") and old.get("card_id"):
                    harness.update_card(thread, old["card_id"], sink=sink, state="reverted", actions=[],
                                        receipt="Replaced by the new build")
            # Cards already shown before the build, so question numbers go on from them instead of starting at 1 again.
            # Counted here: the save below empties the question list.
            numbered_before = len({q.get("card_id") for q in before.get("questions") or []
                                   if q.get("phase") == "pre_compile" and q.get("card_id")})
            clarify_store.save(workflow_id, {"numbered_before": numbered_before,
                                             "skill_id": result.get("skill_id"), "version": result.get("version"),
                                             "building": True, "questions": [], **({"ledger": carried} if carried else {})})
        except _CommandError as exc:
            return self._flow_compile_failed(workflow_id, card_id, progress, exc, sink)
        except Exception as exc:  # noqa: BLE001
            return self._flow_compile_failed(workflow_id, card_id, progress, _CommandError("internal_error", str(exc)), sink)
        finally:
            JOB_OBSERVERS.pop(rid, None)
            compile_queue.release(workflow_id)
            runtime_state.set_flags(workflow_id, compiling=False, queued=0)

        try:
            progress.observe({"phase": "compile_done", "step_count": result.get("step_count")})
            # A build step that crashed is said out loud, on the card that says the build is over, not left in
            # the report: the workflow is saved but part of it was never worked out.
            broken = self._flow_degraded_passes(result.get("skill_id"))
            if broken:
                from conxa_compile.llm.compile_recap import plain_cause

                # `error` stays behind "Show details"; `cause` is the one plain sentence the card says (BUILD-99 (4)).
                harness.update_card(thread, card_id, sink=sink, state="partial", rows=progress.rows(),
                                    credits_left=progress.credits_left, step_count=result.get("step_count"),
                                    error="\n".join(broken), cause=plain_cause(broken), actions=["retry", "details"])
            else:
                harness.update_card(thread, card_id, sink=sink, state="done", rows=progress.rows(),
                                    credits_left=progress.credits_left, step_count=result.get("step_count"), actions=[])
            # Before the questions, while `understanding` is still set: nothing is tested under a temporary name.
            self._flow_name_workflow(workflow_id, result, sink, rid)
            self._flow_after_compile(workflow_id, result, sink)
        except Exception:  # noqa: BLE001 — the compile itself succeeded; only the questions failed
            import traceback

            traceback.print_exc()
            # Clear first, then post: the renderer re-reads the lifecycle on every thread item, and
            # this item is the only thing that tells it "Checking…" is over.
            runtime_state.set_flags(workflow_id, understanding=False)
            clarify_store.clear(workflow_id)  # no marker left behind, so opening it later doesn't retry and repeat this
            harness.log_event(thread, "Couldn’t prepare the questions", glyph="warn", sink=sink,
                              subject="The workflow compiled; you can still test it")
        finally:
            runtime_state.set_flags(workflow_id, understanding=False)
        return {"ok": True, **result}

    @staticmethod
    def _flow_degraded_passes(skill_id: Any) -> list[str]:
        """The technical line for each build pass that crashed (``compile_report["degraded"]``), or [] when none did.
        A pass that was switched off or found nothing is not listed (build.py only records a real failure)."""
        from conxa_core.storage.json_store import read_skill

        doc = read_skill(str(skill_id)) if skill_id else None
        degraded = ((doc or {}).get("compile_report") or {}).get("degraded") or []
        return [f"{d.get('pass')}: {d.get('reason')}: {d.get('detail')}"[:400] for d in degraded if isinstance(d, dict)]

    def _flow_rebuild_questions(self, workflow_id: str, result: dict[str, Any], sink: Any) -> None:
        """Write the questions for a compile whose check was cut short (the app closed before
        ``clarify.json`` was written). No model call: the description check is stored with the compile."""
        from conxa_compile.conversation import clarify_store, harness, runtime_state

        runtime_state.set_flags(workflow_id, understanding=True)
        try:
            self._flow_after_compile(workflow_id, result, sink)
        except Exception:  # noqa: BLE001 -- same promise as the compile: the workflow stays testable
            import traceback

            traceback.print_exc()
            runtime_state.set_flags(workflow_id, understanding=False)
            clarify_store.clear(workflow_id)
            harness.log_event(_thread(workflow_id), "Couldn’t prepare the questions", glyph="warn", sink=sink,
                              subject="The workflow compiled; you can still test it")
        finally:
            runtime_state.set_flags(workflow_id, understanding=False)

    def _flow_compile_failed(self, workflow_id: str, card_id: str, progress: Any, exc: _CommandError, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import harness, runtime_state

        thread = _thread(workflow_id)
        if exc.code == "compile_credit_limit_exceeded":
            runtime_state.set_flags(workflow_id, out_of_credits=True)
            harness.update_card(thread, card_id, sink=sink, state="out_of_credits", rows=progress.rows(),
                                actions=["add_credits", "compile_later"], error=exc.message)
            return {"ok": False, "code": exc.code}
        runtime_state.set_flags(workflow_id, compile_error=exc.message or exc.code)
        # Only an infrastructure failure is refunded (handlers/compile.py); say "no credit was used" only then.
        refunded = exc.code in ("cloud_unreachable", "llm_no_output", "vision_llm_request_failed")
        harness.update_card(thread, card_id, sink=sink, state="failed", rows=progress.rows(), error=exc.message,
                            failed_stage=progress.failed_stage, refunded=refunded, actions=["retry", "details"])
        return {"ok": False, "code": exc.code, "message": exc.message}

    # ── after a compile: a name for a workflow that has none ───────────────────────────────

    def _flow_name_workflow(self, workflow_id: str, result: dict[str, Any], sink: Any, rid: str) -> None:
        """Replace a temporary name with one the AI picks and code checks. Never raises: the questions come next
        whether or not this works, and a workflow left unnamed is tried again at its next build."""
        try:
            from conxa_compile.conversation import harness
            from conxa_compile.llm.workflow_name import suggest_name
            from conxa_compile.practice import replay
            from conxa_core.storage.json_store import read_skill
            from conxa_core.storage.workflow_store import get_workflow

            workflow = get_workflow(workflow_id)
            if workflow is None or not workflow.auto_name or replay.model_blocked(workflow):
                return
            doc = read_skill(result["skill_id"]) if result.get("skill_id") else None
            if doc is None:
                return

            def free(candidate: str) -> bool:
                try:
                    reply = self.cmd_workflow_name_check({"name": candidate, "exclude_workflow_id": workflow_id}, rid)
                except _CommandError:
                    return True   # could not be checked: never blocks, like offline
                return reply["available"] is not False

            facts = self._flow_naming_facts(workflow, doc)
            refused: list[str] = []
            name = None
            for _ in range(3):
                said = suggest_name(facts, refused)
                if said is None:
                    continue
                if free(said):
                    name = said
                    break
                refused.append(said)
            if name is None and refused:
                name = next((n for n in (f"{refused[-1]} {i}" for i in range(2, 51)) if free(n)), None)
            fresh = get_workflow(workflow_id)
            if fresh is None or not fresh.auto_name:   # renamed (or deleted) while the AI was thinking
                return
            if name is None:
                harness.log_event(_thread(workflow_id), "Couldn’t pick a name for this workflow", glyph="warn", sink=sink,
                                  subject="You can rename it from the “…” menu beside it: “Rename workflow”.")
                return
            self.cmd_update_workflow({"workflow_id": workflow_id, "name": name}, rid)
            self.cmd_rename_skill({"skill_id": result["skill_id"], "title": name}, rid)   # the title the package ships
            harness.log_event(_thread(workflow_id), "Named this workflow", sink=sink, subject=name)
        except Exception:  # noqa: BLE001 -- a name is never worth losing the questions
            import traceback

            traceback.print_exc()

    def _flow_naming_facts(self, workflow: Any, doc: dict[str, Any]) -> dict[str, Any]:
        """What the model is told to name a workflow: the goal, step names, sites and input names. Never a typed
        value: a step name holding one is left out, and the goal has it blanked."""
        import re
        from urllib.parse import urlparse

        from conxa_compile.conversation import step_naming
        from conxa_core.storage.session_events import read_session_events
        from handlers.understand_flow import name_chosen

        inputs = [i for i in doc.get("inputs") or [] if isinstance(i, dict) and i.get("id")]
        typed = [str((e.get("action") or {}).get("value") or "") for e in read_session_events(workflow.session_id)
                 if (e.get("action") or {}).get("action") in ("type", "fill", "select")]
        typed += [str(i.get("default") or "") for i in inputs]
        values = sorted({v.strip() for v in typed if len(v.strip()) >= 3}, key=len, reverse=True)
        typed_in = re.compile("|".join(rf"(?<!\w){re.escape(v)}(?!\w)" for v in values) or r"(?!)", re.IGNORECASE)
        understood = self._flow_prior_understanding(workflow) or (doc.get("compile_report") or {}).get("understanding") or {}
        goal = name_chosen(str(understood.get("goal_summary") or ""), workflow.session_id) or workflow.task_description
        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        hosts = [urlparse(str(s.get("url") or "")).hostname for s in steps]
        return {
            "goal": typed_in.sub("…", goal)[:300],
            "steps": [n for n in map(step_naming.step_name, steps) if not typed_in.search(n)][:40],
            "sites": list(dict.fromkeys(h for h in hosts if h))[:3],
            "input_names": [str(i["id"]).replace("_", " ") for i in inputs],
        }

    # ── after a compile: questions, then the summary ────────────────────────────────────────

    def _flow_after_compile(self, workflow_id: str, result: dict[str, Any], sink: Any) -> None:
        from conxa_compile.conversation import clarify, clarify_store, step_naming, thread_store as ts
        from conxa_compile.editor.source_event import find_source_event
        from conxa_compile.recorder import hints
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.session_events import read_session_events
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        doc = read_skill(result["skill_id"]) if result.get("skill_id") else None
        if workflow is None or doc is None:
            return
        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        try:
            recorded_actions = len(read_session_events(workflow.session_id))
        except Exception:  # noqa: BLE001
            recorded_actions = 0
        report = doc.get("compile_report") or {}
        uncertain_names = [
            step_naming.step_name(steps[i]) for i, r in enumerate(report.get("steps") or [])
            if isinstance(r, dict) and r.get("warnings") and i < len(steps)
        ][:2]
        try:
            from conxa_compile.app_graph.hints import known_popups
            from conxa_core.workspace import LOCAL_WORKSPACE_ID

            from conxa_compile.practice import replay

            # What other workflows on this app saw must not change a practice demo's questions.
            known = [] if replay.model_blocked(workflow) else known_popups(
                doc, skill_id=result["skill_id"], workspace_id=workflow.workspace_id or LOCAL_WORKSPACE_ID)
        except Exception:  # noqa: BLE001 -- a hint, never worth failing the compile flow
            known = []
        # Does the compiled workflow match what the person said, and which recorded values that
        # aren't typed text were only true of this recording? The compile's own review call already
        # answered that (stored as compile_report["understanding"]); no model call is made here.
        # Never raises, never blocks.
        from conxa_compile.conversation import understanding as understanding_mod

        # A recording that went through the understanding-first flow already asked about its values
        # and coverage (understanding.json); its answers are replayed below instead of asked again.
        prior = self._flow_prior_understanding(workflow)
        understood = prior or understanding_mod.understand(doc, workflow.task_description, review=report.get("understanding"))
        if prior:
            # The compile's own review call already judged whether the workflow covers what was said (stored with
            # the compile, no model call here); that verdict only exists now, so it is asked now.
            prior["coverage"] = understanding_mod.understand(doc, workflow.task_description, review=report.get("understanding"))["coverage"]
        from handlers.understand_flow import name_chosen

        understood = {**understood, "goal_summary": name_chosen(str(understood.get("goal_summary") or ""), workflow.session_id)}
        limits: dict[str, int] = {}

        def ask(from_doc: dict[str, Any], count: bool = True, **only: Any) -> list[dict[str, Any]]:
            return clarify.generate_questions(
                from_doc,
                source_lookup=lambda s: find_source_event(s, from_doc),
                answered_by_recording=hints.load(workflow.session_id).get("varies") or {},
                known_popups=known,
                understanding={"coverage": prior["coverage"], "candidates": []} if prior else understood,
                dropped=report.get("dropped") or [],
                today=datetime.date.today(),
                limit=None,
                limits=limits if count else None,
                **only,
            )

        # With an earlier understanding, the kinds an answer is replayed onto come first (they match
        # the document as compiled); the rest are built after replay, from the document it left.
        questions = ask(doc, count=False, kinds=_REPLAY_KINDS) if prior else ask(doc)
        replayed_steps = self._flow_replay_decisions(workflow, result, doc, questions, lambda s: find_source_event(s, doc), sink)
        settled_repeat: dict[str, Any] | None = None
        if prior:
            questions = [q for q in questions if q["kind"] not in _ASKED_BEFORE_COMPILE or q.get("held")]
            settled_repeat, added = self._flow_settle_repeat(workflow, result["skill_id"])
            replayed_steps += added
            questions += ask(read_skill(result["skill_id"]) or doc, kinds=_REOPENED_KINDS,
                             typed_fixed_events=self._flow_typed_fixed_events(workflow),
                             skip_events=self._flow_asked_before_events(workflow))
            # A search suggestion's own question ("should it pick the one that shows it?") already settles that same step.
            settles = {k for q in questions if q["kind"] == "pick_match" for k in q["step_keys"]}
            questions = [q for q in questions if q["kind"] != "not_variable" or not settles & set(q["step_keys"])]
            if settled_repeat is not None:
                questions = [q for q in questions if q["id"] != settled_repeat["id"]] + [settled_repeat]
            questions.sort(key=lambda q: clarify._PRIORITY[q["kind"]])
        # Name the slot each question settles, and find (report) or drop (enforce) the vacuous and the
        # duplicated ones. After replay, from the document replay left.
        from conxa_compile.compiler.step_key import step_keys as _step_keys
        from conxa_compile.conversation import question_plan

        doc_now = read_skill(result["skill_id"]) or doc
        steps_now = ((doc_now.get("skills") or [{}])[0] or {}).get("steps") or []
        seq_by_key = {k: ((find_source_event(s, doc_now) or {}).get("extras") or {}).get("sequence")
                      for k, s in zip(_step_keys(steps_now), steps_now)}
        questions, ledger_report = question_plan.review(questions, doc=doc_now, event_id_of_step_key=seq_by_key.get,
                                                        found_at="post_compile")
        # What the person already settled before this rebuild (a pencil on an earlier question) is not asked again
        # while the question is the same one; the answer is replayed onto the new document instead.
        questions, carried_steps = self._flow_carry_settled(workflow_id, questions, result["skill_id"])
        carried_steps += self._flow_keep_approvals(workflow_id, questions, result["skill_id"], seq_by_key)
        replayed_steps += carried_steps
        doc_now = read_skill(result["skill_id"]) or doc_now
        # Worth a person's attention? Shadow mode only records the decision; "on" lets the compiler's default
        # stand for cheap ones (listed in the summary) and leaves test-revealable ones for a failing test.
        questions, assumptions = question_plan.apply_scoring(questions, doc_now, "post_compile", use_memory=not self._demo_blocked(workflow_id))
        kept_ledger = (clarify_store.load(workflow_id) or {}).get("ledger") or {}
        # Ask the most important few now; keep the rest instead of silently dropping them.
        shown = 0
        for q in questions:
            if q.get("status") != "open":
                continue
            shown += 1
            if shown > clarify.MAX_QUESTIONS:
                q["status"] = "queued"
        numbered_before = int((clarify_store.load(workflow_id) or {}).get("numbered_before") or 0)
        clarify_store.save(workflow_id, {
            "numbered_before": numbered_before,
            "skill_id": result["skill_id"], "version": result.get("version"), "recorded_actions": recorded_actions,
            "added_steps": replayed_steps, "step_count_at_compile": len(steps), "questions": questions,
            "understanding": {k: understood[k] for k in ("goal_summary", "coverage", "source")},
            **({"limits": limits} if limits else {}),
            **({"ledger_report": ledger_report} if ledger_report else {}),
            **({"assumptions": assumptions} if assumptions else {}),
            # what the questions asked before the build settled (the questions above replace theirs)
            **({"ledger": kept_ledger} if kept_ledger else {}),
            # the pre-build note whose answer settled the repeat question: applied, so never handed to chat as well
            **({"settled_notes": [settled_repeat["note_qid"]]} if settled_repeat else {}),
        })
        # Questions now exist, so the lifecycle can see them; clear before the posts below, because
        # the renderer re-reads the lifecycle on each one (the caller's `finally` is only the net).
        from conxa_compile.conversation import runtime_state

        # Drawing the recording could not keep is said first by code, and the recap gets no goal to restate (given the
        # person's goal it once said the workflow "draws a rectangle" when it drew nothing, WF-8 8.12).
        cant = " ".join(filter(None, (clarify.unsupported_sentence(report.get("dropped")),
                                      clarify.lost_sentence(report.get("dropped")),
                                      clarify.human_check_sentence(report.get("dropped")))))
        dropped = [d for d in report.get("dropped") or []
                   if d.get("pass") not in ("unsupported", "human_check", *clarify.LOST_PASSES)]
        # Facts for the model's recap: kinds and counts only, never the recorded target text (page noise).
        kind_words = {"click": "click", "scroll": "scroll", "navigate": "page visit", "type": "typing step", "fill": "typing step"}
        counts: dict[str, int] = {}
        for d in dropped:
            k = kind_words.get(str(d.get("action") or ""), "other action")
            counts[k] = counts.get(k, 0) + 1
        passes = {d.get("pass") for d in dropped}
        why = {"not_from_user": "the page did them on its own, not the person",
               "login_page": "they happened on a sign-in page, which is saved separately",
               "before_task": "they came before your task started, while getting to the site and signing in",
               "upstream_dedupe": "they were repeats"}.get(
            next(iter(passes)) if len(passes) == 1 else None, "they added nothing to the task")
        left_out = [{"kind": k, "count": n, "reason": why} for k, n in counts.items()]
        # Said in its own words, never folded into "nothing was left out" (the recap once said exactly that right
        # after the drawing line, WF-8 8.12).
        from conxa_compile.llm.compile_recap import DRAWING_LEFT_OUT, HUMAN_CHECK_LEFT_OUT, LOST_LEFT_OUT, write_recap

        for walls, kind, reason in ((("unsupported",), "drawing action", DRAWING_LEFT_OUT),
                                    (("human_check",), "robot check", HUMAN_CHECK_LEFT_OUT),
                                    (clarify.LOST_PASSES, "action", LOST_LEFT_OUT)):
            if (n := sum(1 for d in report.get("dropped") or [] if d.get("pass") in walls)):
                left_out.append({"kind": kind, "count": n, "reason": reason})
        # The message is written by one model call over these facts (llm/compile_recap.py). The person never waits for
        # it: the first card is posted first and the message follows. No template stands in for it.
        from conxa_compile.conversation import harness

        open_qs = [q for q in questions if q.get("status") == "open"]
        coverage = understood.get("coverage") or {}
        recap_why: list[str] = []
        from conxa_compile.conversation.plain_words import with_no_file_note
        from handlers.test_flow import input_labels

        facts = {
            "step_count": len(steps),
            "goal": "" if cant else str(understood.get("goal_summary") or workflow.task_description or "")[:200],
            "has_description": bool(workflow.task_description.strip()),
            "checked_against_description": understood.get("source") == "model",
            # Not while "which of these change each time" is still open: the answer decides the inputs, and a name said
            # here that the test form then lacks reads as a mistake (EZ-54).
            "input_names": [] if any(q.get("kind") == "values" for q in open_qs) else input_labels(workflow, doc_now),
            "left_out": left_out,
            # What the workflow does with tabs, counted from its own steps: the recap may not talk about a tab it never opens.
            "tabs": {"opened": sum(1 for s in steps if step_naming._action_name(s) == "tab_open"),
                     "switched": sum(1 for s in steps if step_naming._action_name(s) == "tab_switch")},
            # A name that already ends in a quote ("Choose in “Team-managed…”") is not wrapped again: the doubled quote
            # made every recap answer fail the plain-words check (EZ-77).
            "unsure_steps": [n if n.endswith("”") else f"“{n}”" for n in uncertain_names],
            "similar_not_asked": sum(limits.values()) if limits else 0,
            "assumed": [str(a.get("title")) for a in assumptions if isinstance(a, dict) and a.get("title")][:3],
            "coverage_gap": str(coverage.get("note") or "") if coverage.get("ok") is False else "",
            # The same count the cards show ("of N"), queued ones included.
            "question_count": len([x for x in (clarify_store.load(workflow_id) or {}).get("questions") or []
                                   if x.get("status") not in ("assumed", "superseded", "answered") and not x.get("carried")]),
            "question_titles": [str(q.get("title")) for q in open_qs][:4],
        }
        runtime_state.set_flags(workflow_id, understanding=False)
        if cant:
            harness.emit_item(sink, _thread(workflow_id), ts.append(_thread(workflow_id), "assistant_message", text=cant))
        if questions:
            self._flow_post_next_question(workflow_id, sink)
        else:
            self._flow_post_summary(workflow_id, sink)
        recap = write_recap(facts, error_detail=recap_why)
        if recap:
            recap = with_no_file_note(recap, "download_observed" in str(steps))
        if not recap:
            # The full reasons go to the log; the banner below says the cause in one plain sentence (BUILD-91 (1)).
            from conxa_compile.conversation import clarify_events

            clarify_events.log(workflow_id, "recap_failed", reasons=" | ".join(recap_why)[:600])
        if recap:
            harness.emit_item(sink, _thread(workflow_id), ts.append(_thread(workflow_id), "assistant_message", text=recap))
        else:
            from conxa_compile.llm.compile_recap import plain_cause

            # Why it is missing, never a stand-in summary (BUILD-98 (2)).
            harness.log_event(_thread(workflow_id), "Couldn’t write the summary of what was built", glyph="warn", sink=sink,
                              subject=" ".join(filter(None, ("The workflow and its questions are saved.",
                                                             # Never a warning with no reason (BUG-17).
                                                             plain_cause(recap_why) or "The AI did not answer in time; you can carry on without it."))))

    def _flow_settle_repeat(self, workflow: Any, skill_id: str) -> tuple[dict[str, Any] | None, int]:
        """The understanding before the build already asked whether the repeated entries are always these or a list
        given each time: a note the model tagged ``repeat``, each option tagged ``same`` or ``list``
        (timeline_understanding.REPEAT_MEANS). Its answer settles the build's own repeat question instead of asking it
        twice (BUILD-93 (19)), through the same ``plan_answer`` a click uses. Matched by the recorded events of the
        repeated steps; no match, no tag or a failed edit changes nothing and the build's question is asked.
        Returns ``(the answered repeat question, steps added)``."""
        import uuid

        from conxa_compile.compiler.step_key import step_keys
        from conxa_compile.conversation import answering, clarify
        from conxa_compile.editor.source_event import find_source_event
        from conxa_core.config import settings
        from conxa_core.storage.json_store import read_skill

        picked = _repeat_picks(settings.data_dir / "sessions" / str(workflow.session_id))
        doc = read_skill(skill_id) if picked else None
        if not doc:
            return None, 0
        look = lambda s: find_source_event(s, doc)  # noqa: E731
        q = next(iter(clarify.generate_questions(doc, source_lookup=look, kinds={"repeat_rows"}, limit=None)), None)
        if q is None:
            return None, 0
        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        keys = step_keys(steps)
        sug = q["suggestion"]
        first = keys.index(sug["start_key"])
        block = steps[first:first + int(sug["block_len"]) * int(sug["count"])]
        events = {str(((look(s) or {}).get("extras") or {}).get("sequence")) for s in block}
        hit = next(((d, m) for d, m in picked if {str(e) for e in d.get("event_ids") or []} & events), None)
        if hit is None:
            return None, 0
        answer = {"choice": hit[1]}
        try:
            ops, receipt = answering.plan_answer(q, answer, doc)
            added = self._run_clarify_ops(skill_id, ops, f"repeat_{uuid.uuid4().hex[:8]}")
        except Exception:  # noqa: BLE001 -- not applicable now: the build's question is asked instead
            return None, 0
        q.update(status="answered", answer=answer, receipt=receipt, carried=True, note_qid=hit[0]["qid"])
        return q, added

    def _flow_carry_settled(self, workflow_id: str, questions: list[dict[str, Any]], skill_id: str) -> tuple[list[dict[str, Any]], int]:
        """Mark as answered each fresh question that asks what an earlier answer already settled: same slot, same
        situation (``clarify.situation_sig``), answered through the card. The answer is applied to the new
        document the way a click would; if that fails the question is simply asked again. Safety questions
        (popups, irreversible steps) are never carried: they always ask. Returns the questions and steps added."""
        import uuid

        from conxa_compile.conversation import answering, clarify, clarify_store
        from conxa_core.storage.json_store import read_skill

        ledger = (clarify_store.load(workflow_id) or {}).get("ledger") or {}
        added = 0
        for q in questions:
            unknown = q.get("unknown") or {}
            prev = ledger.get(unknown.get("slot"))
            # A safety question is asked again after a rebuild, except the two whose answer is about one exact step
            # (approve before it / is this the right row): the same question about the same step keeps its answer.
            if (not prev or q.get("status") != "open" or (unknown.get("safety_floor") and q.get("kind") not in _CARRIED_SAFETY)
                    or prev.get("phase") != "post_compile"
                    or prev.get("status") != "answered" or not prev.get("answer") or prev.get("sig") != clarify.situation_sig(q)):
                continue
            try:
                ops, receipt = answering.plan_answer(q, prev["answer"], read_skill(skill_id) or {})
                added += self._run_clarify_ops(skill_id, ops, f"carry_{uuid.uuid4().hex[:8]}")
            except Exception:  # noqa: BLE001 -- not replayable now: it stays open and is asked again
                continue
            q.update(status="answered", answer=prev["answer"], receipt=receipt, carried=True)
        return questions, added

    def _flow_keep_approvals(self, workflow_id: str, questions: list[dict[str, Any]], skill_id: str,
                             seq_by_key: dict[str, Any]) -> int:
        """An earlier "yes, ask for approval first" holds even when the rebuild no longer asks (its model now says the
        step can be undone). Returns the steps added."""
        import uuid

        from conxa_compile.conversation import answering, clarify_store

        asked = {(q.get("unknown") or {}).get("slot") for q in questions}
        added = 0
        for slot, prev in ((clarify_store.load(workflow_id) or {}).get("ledger") or {}).items():
            if (slot in asked or prev.get("kind") != "confirm" or prev.get("status") != "answered"
                    or (prev.get("answer") or {}).get("choice") != "yes"):
                continue
            # By recorded event, which survives a rebuild; a step with no recorded event is named by its key.
            events = set(slot.partition(":")[2].split(","))
            named = str(prev.get("qid") or "").partition(":")[2]
            key = next((k for k, seq in seq_by_key.items() if seq is not None and str(seq) in events), None) or (
                named if named in seq_by_key else None)
            if key is None:
                continue
            question = {"kind": "confirm", "step_keys": [key], "cannot_undo": True}
            try:
                ops, _receipt = answering.plan_answer(question, prev["answer"], {})
                added += self._run_clarify_ops(skill_id, ops, f"approval_{uuid.uuid4().hex[:8]}")
            except Exception:  # noqa: BLE001 -- the step is gone or cannot take it: nothing to keep
                continue
        return added

    def _flow_reevaluate_safe(self, workflow_id: str) -> None:
        try:
            self._flow_reevaluate(workflow_id)
        except Exception:  # noqa: BLE001 -- an answer is already applied; a missing follow-up must not undo it
            import traceback

            traceback.print_exc()

    def _flow_reevaluate(self, workflow_id: str) -> None:
        """After an answer edited the workflow, run the compile-time detectors again on the document as it is
        now and add the questions it newly raises (for example a record the run names, once a clicked item
        became an input). A situation already asked about or settled (same question id, or same slot in the
        ledger) is never asked twice. Deterministic: no model call."""
        import datetime

        from conxa_compile.compiler.step_key import step_keys
        from conxa_compile.conversation import clarify, clarify_store, question_plan
        from conxa_compile.editor.source_event import find_source_event
        from conxa_compile.recorder import hints
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        doc = read_skill(workflow.skill_id) if workflow and workflow.skill_id else None
        data = clarify_store.load(workflow_id) or {}
        if doc is None or data.get("stage") or data.get("building"):
            return
        prior = self._flow_prior_understanding(workflow)
        fresh = clarify.generate_questions(
            doc,
            source_lookup=lambda s: find_source_event(s, doc),
            answered_by_recording=hints.load(workflow.session_id).get("varies") or {},
            known_popups=[],                   # the app map's popups were offered at compile time
            dropped=(doc.get("compile_report") or {}).get("dropped") or [],
            today=datetime.date.today(),
            limit=None,
            typed_fixed_events=self._flow_typed_fixed_events(workflow) if prior else None,
            skip_events=self._flow_asked_before_events(workflow) if prior else None,
            kinds=None if not prior else frozenset(clarify._PRIORITY) - _ASKED_BEFORE_COMPILE,
        )
        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        seq_by_key = {k: ((find_source_event(s, doc) or {}).get("extras") or {}).get("sequence") for k, s in zip(step_keys(steps), steps)}
        fresh, _ = question_plan.review(fresh, doc=doc, event_id_of_step_key=seq_by_key.get, found_at="post_compile")
        known = data.get("questions") or []
        taken_ids = {q.get("id") for q in known if isinstance(q, dict)}
        taken_slots = {(q.get("unknown") or {}).get("slot") for q in known if isinstance(q, dict)} | set(data.get("ledger") or {})
        new = [q for q in fresh if q["id"] not in taken_ids and (q.get("unknown") or {}).get("slot") not in taken_slots]
        if not new:
            return
        new, assumptions = question_plan.apply_scoring(new, doc, "post_compile", use_memory=not self._demo_blocked(workflow))

        def add(d: dict[str, Any]) -> None:
            room = clarify.MAX_QUESTIONS - sum(1 for q in d.get("questions") or [] if q.get("status") in ("open", "applying"))
            for q in new:
                if q.get("status") == "open":
                    if room <= 0:
                        q["status"] = "queued"
                    room -= 1
            d["questions"] = [*(d.get("questions") or []), *new]
            if assumptions:
                d["assumptions"] = [*(d.get("assumptions") or []), *assumptions]

        clarify_store.mutate(workflow_id, add)

    # ── clarify answers ─────────────────────────────────────────────────────────────────────

    # ── the pencil: go back to an earlier question ──────────────────────────────────────────

    # ── the typed box: the person's own wish (third option) ─────────────────────────────────

    # ── compile / summary card buttons ──────────────────────────────────────────────────────
