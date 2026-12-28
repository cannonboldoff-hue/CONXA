"""Understand a recording before compiling it (understanding-first pipeline, Q1).

Stopping a recording starts two tracks side by side: the video (prepare, Pegasus through the Conxa
cloud, cached) and the browser events. They are lined up, one text call writes the understanding,
and one ranked round of questions is asked. Answers are stored as decisions (never applied here);
when the last shown question is answered the compile starts by itself and replays them.

Pegasus is a hard dependency: if the cloud is down, slow or refuses, nothing past the merge starts.
A cloud that is only down or slow is waited on: the job id and next try are saved in the session folder
(``video/job.py``), the card says when it tries again, and a restart of Studio resumes the same job.
Quota, sign-in and unreadable-video failures stop at once; the ``watching_video`` card says so and
offers Retry (or Record again).
"""

from __future__ import annotations

import re
import sys
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from typing import Any

from handlers.protocol import _CommandError, _event_sink

_CARD_THROTTLE_S = 1.0


def _sleep(seconds: float) -> None:
    """The wait between video tries (a function so tests can skip it)."""
    time.sleep(seconds)


def _thread(workflow_id: str) -> str:
    return f"wf:{workflow_id}"


def recording_chat(workflow_id: str, limit: int = 600) -> str:
    """What the person typed in this workflow's chat, oldest first, cut to the last ``limit`` characters
    (the latest words are the ones that settle a point). The understanding call is told it as ``chat``."""
    from conxa_compile.conversation import thread_store as ts

    try:
        # A hidden message is Studio's own follow-up, never something the person typed (BUILD-98 (3)).
        said = [str(it.get("text") or "").strip() for it in ts.fold(ts.read_raw(_thread(workflow_id)))
                if it.get("kind") == "user_message" and not it.get("hidden")]
    except Exception:  # noqa: BLE001 -- context only: a missing thread must never stop the understanding
        return ""
    return " | ".join(s for s in said if s)[-limit:]


def plural(n: int, word: str) -> str:
    return f"{n} {word}{'' if n == 1 else 's'}"


def limits_sentence(limits: Any) -> str:
    """One plain sentence for what the understanding call was not shown, or "" when it saw everything."""
    if not isinstance(limits, dict):
        return ""
    parts = []
    rows = limits.get("rows") or {}
    if rows.get("omitted"):
        parts.append(f"I could only read the first {int(rows['total']) - int(rows['omitted'])} of {rows['total']} steps. "
                     "Check the end of the workflow carefully.")
    from conxa_compile.conversation.timeline_understanding import ASKED_AFTER_BUILD

    left = limits.get("candidates") or {}
    later = sum(int(n) for kind, n in left.items() if kind in ASKED_AFTER_BUILD)
    unasked = sum(int(n) for n in left.values()) - later
    if unasked:
        named = ", ".join(f"“{n}”" for n in (limits.get("left_out") or [])[:5] if n)
        parts.append(f"I didn’t ask whether {unasked} more thing{'s' if unasked != 1 else ''} you clicked or typed should "
                     f"change each time{f' ({named})' if named else ''}: {'they stay' if unasked != 1 else 'it stays'} as recorded.")
    if later:
        parts.append(f"I’ll ask about {later} more thing{'s' if later != 1 else ''} you typed or chose once it is built.")
    return " ".join(parts)


class UnderstandFlowMixin:
    # ── watch + understand ──────────────────────────────────────────────────────────────────

    def _flow_start_understand(self, workflow_id: str) -> None:
        rid = f"understand_{uuid.uuid4().hex[:10]}"
        threading.Thread(target=self._flow_understand_safe, args=(workflow_id, rid), daemon=True).start()

    def _resume_video_jobs(self) -> None:
        """At Studio start: a recording whose video analysis was still waiting when the app closed is picked up
        again (its saved cloud job is polled first; the video is uploaded again only if the cloud lost the job).
        Only recordings with a live job record and no finished understanding; never one already being watched.
        Never raises: a resume that cannot start leaves the workflow as it was, and Retry still works."""
        try:
            from conxa_compile.conversation import runtime_state
            from conxa_compile.video import job as video_job
            from conxa_core.config import settings
            from conxa_core.storage.workflow_store import list_workflows

            for wf in list_workflows():
                if not wf.session_id or wf.skill_id:   # a watch ends in a build: never over a built workflow unasked
                    continue
                session_dir = settings.data_dir / "sessions" / wf.session_id
                if (session_dir / "understanding.json").exists() or not video_job.is_active(session_dir):
                    continue
                if runtime_state.get_flags(wf.id).get("watching"):
                    continue
                self._flow_start_understand(wf.id)
        except Exception:  # noqa: BLE001
            import traceback

            traceback.print_exc()

    def _flow_understand_safe(self, workflow_id: str, rid: str) -> None:
        try:
            self._flow_understand(workflow_id, rid)
        except Exception:  # noqa: BLE001 -- a background flow must never take the engine down
            import traceback

            traceback.print_exc()
            self._flow_video_failed(workflow_id, None, "Something went wrong while watching the recording.", _event_sink(rid))

    def _blur_all_typed_values(self) -> bool:
        """The company's "blur every typed value" setting (an entitlement capability). Off if it can't be read."""
        try:
            caps = self._cloud_json("/api/v1/entitlements/current").get("capabilities") or {}
            return caps.get("blur_all_typed_values") is True
        except Exception:  # noqa: BLE001 -- blurring passwords always happens; this only widens it
            return False

    def _flow_understand(self, workflow_id: str, rid: str) -> None:
        import os

        from conxa_compile.conversation import clarify_store, harness, runtime_state
        from conxa_compile.conversation import timeline_understanding as tu
        from conxa_compile.video import job as video_job, track_a, track_b
        from conxa_compile.video.prepare import NoVideoError
        from conxa_core.config import settings
        from conxa_core.storage.workflow_store import get_workflow
        from services.llm_proxy_client import CloudUnreachable
        from services.video_analysis_client import (
            VideoAnalysisClient, VideoAnalysisFailed, VideoBlocked, VideoUnavailable,
        )

        workflow = get_workflow(workflow_id)
        if workflow is None or not workflow.session_id:
            raise _CommandError("not_recorded", "Record this workflow first.")
        sink = _event_sink(rid)
        thread = _thread(workflow_id)
        session_dir = settings.data_dir / "sessions" / workflow.session_id
        from conxa_compile.practice import replay
        replay.begin(workflow, workflow.session_id, "understand")   # practice demo: stored answers when the recording matches
        runtime_state.set_flags(workflow_id, watching=True, video_error="", compile_error="", out_of_credits=False)
        # A re-watch replaces the questions of the last round: close their cards so none is answered twice.
        for old in (clarify_store.load(workflow_id) or {}).get("questions") or []:
            if isinstance(old, dict) and old.get("status") in ("open", "applying") and old.get("card_id"):
                harness.update_card(thread, old["card_id"], sink=sink, state="reverted", actions=[],
                                    receipt="Replaced by a fresh look at the recording")
        # An earlier failed try keeps its words as history, but its buttons are done with.
        from conxa_compile.conversation import thread_store as ts
        for old in ts.fold(ts.read_raw(thread)):
            if old.get("card_type") == "watching_video" and old.get("state") == "failed" and old.get("actions"):
                harness.update_card(thread, old["card_id"], sink=sink, actions=[])
        card = harness.post_card(thread, "watching_video", "watching", sink=sink, elapsed_s=0, reason="", actions=[])
        card_id = card["card_id"]
        last = {"t": 0.0}

        def on_wait(info: dict[str, Any]) -> None:
            now = time.monotonic()
            if now - last["t"] < _CARD_THROTTLE_S:
                return
            last["t"] = now
            # Never the service's own words on the card: they are codes.
            harness.update_card(thread, card_id, sink=sink, state="watching", elapsed_s=info.get("elapsed_s", 0),
                                reason="Waiting for the video service to answer. Trying again." if info.get("reason") else "")

        job = video_job.VideoJob(session_dir)   # the saved cloud job id, attempts and next try (C2)
        from services import attribution
        try:
            client = VideoAnalysisClient(
                self._cloud_api_base(), lambda: self._auth_service().get_token(),
                client_header=os.environ.get("CONXA_PROXY_CLIENT", "build-studio"), on_wait=on_wait)
            # The video is analysed before a compile credit is reserved: file it under the recording,
            # and the cloud folds it into that recording's compile record.
            client.extra_headers = attribution.headers_for(
                attribution.workflow_id_of(workflow), f"rec_{session_dir.name}")
            demo = replay.model_blocked(workflow)   # a practice demo: no cloud call at all, not even this setting
            blur_all = False if demo else self._blur_all_typed_values()
            own_ai = None if demo else self._building_ai()
            # A company on its own AI decides whether its recording may still be watched by Conxa's video service.
            skip_video = own_ai is not None and own_ai.get("video") != "conxa"
            while True:
                try:
                    with ThreadPoolExecutor(max_workers=2) as pool:
                        fut_a = pool.submit(track_a.run_track_a, session_dir, client, blur_all=blur_all, job=job, no_video=demo or skip_video)
                        fut_b = pool.submit(track_b.run_track_b, session_dir)
                        a, timed = fut_a.result(), fut_b.result()
                    break
                except VideoUnavailable as exc:
                    # The video service did not answer within one budget. Pegasus stays required, so nothing
                    # compiles, but the wait no longer ends in a button: try again on a timer, same cloud job.
                    delay = job.waiting(str(exc))
                    if delay is None:
                        return self._flow_video_failed(
                            workflow_id, card_id, f"The video service has not answered for 24 hours ({exc}). Try again.", sink)
                    at = time.strftime("%H:%M", time.localtime(time.time() + delay))
                    harness.update_card(thread, card_id, sink=sink, state="watching", elapsed_s=0,
                                        reason=f"Waiting for the video service. Next try {at}. You can close Studio.")
                    _sleep(delay)
        except VideoUnavailable as exc:   # not reachable from the loop above; kept so a new raise site cannot dead-end silently
            job.failed(str(exc))
            return self._flow_video_failed(workflow_id, card_id, f"Still couldn’t reach the video service ({exc}). Try again in a moment.", sink)
        except CloudUnreachable as exc:
            return self._flow_video_failed(workflow_id, card_id, str(exc), sink)
        except VideoBlocked as exc:
            job.blocked(exc.code)
            return self._flow_video_failed(workflow_id, card_id, self._video_blocked_message(exc.code), sink)
        except VideoAnalysisFailed as exc:
            job.failed(exc.code)
            return self._flow_video_failed(workflow_id, card_id, f"The video service couldn’t read this recording ({exc.code}).", sink)
        except NoVideoError as exc:
            return self._flow_video_failed(workflow_id, card_id, f"This recording has no video to watch ({exc}). Record it again.", sink)

        merged = track_b.build_merged_timeline(session_dir, a, timed)
        self._install_proxy_router(sink, usage_class="compile", workflow=workflow)
        # What the person already said while recording (hints.json) and the inputs an earlier compile of
        # this workflow already declared: the model is told both, so it neither re-asks nor reuses a name.
        from conxa_compile.recorder import hints
        from conxa_core.storage.json_store import read_skill
        prior = read_skill(workflow.skill_id) if workflow.skill_id else None
        taken = {str(i.get("id")) for i in (prior or {}).get("inputs") or [] if isinstance(i, dict) and i.get("id")}
        und = tu.understand_timeline(merged, workflow.task_description, recording_chat(workflow_id),
                                     existing_inputs=taken or None, hints=hints.load(workflow.session_id).get("varies"))
        from conxa_compile.conversation import question_plan

        questions, ledger_report = question_plan.review(tu.questions_from_understanding(und, merged), doc=None,
                                                        event_id_of_step_key=None, found_at="pre_compile")
        questions, _ = question_plan.apply_scoring(questions, None, "pre_compile")      # shadow: records, never acts
        und["picked"] = tu.recorded_picks(merged)
        questions = self._leave_out_sign_in(session_dir, workflow.session_id, merged, und, questions)
        self._leave_out_search(workflow.session_id, merged, und)
        self._offer_first_row(workflow.session_id, questions)
        (session_dir / "understanding.json").write_text(_dumps(und), encoding="utf-8")
        clarify_store.save(workflow_id, {
            "stage": "understand", "skill_id": None, "questions": questions,
            **({"ledger_report": ledger_report} if ledger_report else {}),
            **({"limits": und["limits"]} if und.get("limits") else {}),
            "understanding": {"goal_summary": und["goal"], "coverage": {"ok": True, "note": ""}, "source": und["source"]},
        })
        # Questions exist, so the lifecycle can see them; clear before the posts below because the
        # renderer re-reads the lifecycle on each one.
        runtime_state.set_flags(workflow_id, watching=False)
        harness.update_card(thread, card_id, sink=sink, state="done", elapsed_s=0, reason="", actions=[])
        self._flow_say(workflow_id, self._understood_message(
            und, bool(questions), any(r.get("action") == "download_observed" for r in merged)), sink)
        self._flow_post_next_question(workflow_id, sink)   # builds straight away when there is nothing to ask

    @staticmethod
    def _offer_first_row(session_id: str, questions: list[dict[str, Any]]) -> None:
        """An item clicked in a list may be another one each time without anyone knowing its name beforehand: "Always the
        first row" is offered beside the other two when the recorded page proves the list (owner, 2026-12-25)."""
        from conxa_compile.compiler.first_row import offered
        from conxa_compile.conversation.clarify import first_row_choice
        from conxa_core.storage.session_events import read_session_events

        asked = [q for q in questions if q.get("kind") == "value" and [i.get("kind") for i in q.get("items") or []] == ["click"]
                 and len(q["items"][0].get("event_ids") or []) == 1]
        if not asked:
            return
        events = {(e.get("extras") or {}).get("sequence"): e for e in read_session_events(session_id)}
        for q in asked:
            found = offered(events.get(q["items"][0]["event_ids"][0]) or {}, session_id)
            if found:
                q["first_row"] = found
                q["choices"] = [*q["choices"][:1], *first_row_choice(found), *q["choices"][1:]]

    @staticmethod
    def _leave_out_sign_in(session_dir: Any, session_id: str, merged: list[dict[str, Any]], und: dict[str, Any],
                           questions: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Every run starts signed in, so what was recorded before the task is left out without asking, with whatever
        was asked or assumed about it. Returns the questions that are still about the workflow."""
        from conxa_compile import before_task
        from conxa_core.storage.session_events import read_session_events

        row = und.get("task_starts_at")
        start = before_task.start_of(read_session_events(session_id), merged, row) if row else None
        before_task.remember_start(session_dir, start[0] if start else None)
        first = int(row.lstrip("r")) if row else 0
        if start is None:
            event_id = next((r.get("event_id") for r in merged if r.get("row_ref") == row), None)
            why = before_task.refusal(read_session_events(session_id), event_id) if row else ""
            if why and why not in before_task.NOTHING_TO_LEAVE_OUT:
                print(f"before_task: sign-in kept as steps ({session_id}): {why}", file=sys.stderr)
                und["start_refused"] = why
                # "You skip signing in" is not true of steps that stay.
                und["decided"] = [d for d in und.get("decided") or []
                                  if not (n := str(d.get("row") or "").lstrip("r")).isdigit() or int(n) >= first]
            return questions

        def kept(ref: Any) -> bool:
            number = str(ref or "").lstrip("r")
            return not number.isdigit() or int(number) >= first

        und["left_out_clicks"] = start[1]
        und["decided"] = [d for d in und.get("decided") or [] if kept(d.get("row"))]
        und["questions"] = [q for q in und.get("questions") or [] if kept(q.get("row"))]
        und["picked"] = [p for p in und.get("picked") or [] if kept(p.get("row"))]
        return [q for q in questions if kept(q.get("row_ref"))]

    @staticmethod
    def _leave_out_search(session_id: str, merged: list[dict[str, Any]], und: dict[str, Any]) -> None:
        """A web search that only led to the site is not a step (search_hop), so nothing is assumed about it: the chat
        said "You start from the Google home page" for a workflow that opens the site itself."""
        from conxa_compile import search_hop
        from conxa_core.storage.session_events import read_session_events

        events = read_session_events(session_id)
        kept = search_hop.drop_search_hop(events)
        if len(kept) >= len(events):
            return
        first_event = (kept[0].get("extras") or {}).get("sequence")
        row = next((str(r.get("row_ref") or "") for r in merged if r.get("event_id") == first_event), "").lstrip("r")
        if row.isdigit():
            und["decided"] = [d for d in und.get("decided") or []
                              if not (n := str(d.get("row") or "").lstrip("r")).isdigit() or int(n) >= int(row)]

    @staticmethod
    def _understood_message(und: dict[str, Any], has_questions: bool, saved_file: bool) -> str:
        """What the model understood, as one chat message: the summary, the few points it settled by
        itself (with the reason, so a wrong call is easy to spot), and a gap if there is one."""
        # A point a question below asks about is the person's to settle, not stated as decided; a gap
        # is one of those questions.
        asked = {q.get("row") for q in und.get("questions") or []}
        # The model's reason is kept in understanding.json for the record; the chat shows only the point.
        extra = [f"• {d['text']}" for d in (und.get("decided") or []) if d.get("row") not in asked][:3]
        n = len(und.get("questions") or [])
        closing = (("One thing to check first. Most questions have my best guess filled in." if n == 1
                    else "A few things to check first. Most have my best guess filled in.") if has_questions
                   else "That’s everything I need. I’m building it now.")
        if und.get("source") == "fallback":
            # The model's read of the recording failed or came back empty: say so, so nobody trusts a
            # thin summary or waits for guesses that are not there.
            closing = ("I couldn’t work out the details of this recording this time, so these questions come straight "
                       "from what was clicked and nothing is filled in for you." if has_questions
                       else "I couldn’t work out the details of this recording this time, so I’m building it as recorded. "
                            "Check the steps carefully once it’s done.")
        from conxa_compile.conversation.plain_words import with_no_file_note

        summary = with_no_file_note(str(und.get("short_summary") or und.get("goal") or ""), saved_file)
        head = f"I watched your recording. {summary}" if summary else "I watched your recording."
        cut = limits_sentence(und.get("limits"))
        picks = [f"“{p['text']}”" for p in und.get("picked") or []]
        more = f", and {len(picks) - 6} more" if len(picks) > 6 else ""
        picked = [f"What the recording shows you picked from a list: {', '.join(picks[:6])}{more}."] if picks else []
        n_left = int(und.get("left_out_clicks") or 0)
        starts = ([f"It will start on the page you reached after signing in, so the {plural(n_left, 'click')} before "
                   "that are not repeated."] if n_left else [])
        if und.get("start_refused"):
            starts = ["I couldn’t safely leave out what came before your task, such as signing in, so those steps are kept. "
                      "Check the start of the workflow before you test it."]
        return "\n\n".join([head, *picked, *starts, *(["I’ll assume:\n" + "\n".join(extra)] if extra else []), *([cut] if cut else []), closing])

    @staticmethod
    def _video_blocked_message(code: str) -> str:
        return {
            "video_quota_exceeded": "This month’s video-watching allowance is used up.",
            "trial_expired": "Your free trial has ended, so recordings can’t be watched any more.",
            "unauthorized": "You’re signed out. Sign in again, then retry.",
            "video_unavailable": "The video service isn’t set up on this server yet.",
            "company_ai_required": "Your company uses its own AI, so the video wasn’t sent. Try again.",
        }.get(code, f"The video service refused this recording ({code}).")

    def _flow_video_failed(self, workflow_id: str, card_id: str | None, message: str, sink: Any) -> None:
        from conxa_compile.conversation import harness, runtime_state

        runtime_state.set_flags(workflow_id, watching=False, video_error=message)
        if card_id:
            harness.update_card(_thread(workflow_id), card_id, sink=sink, state="failed", reason=message,
                                actions=["retry_video", "re_record"])
        else:
            harness.post_card(_thread(workflow_id), "watching_video", "failed", sink=sink, reason=message, elapsed_s=0,
                              actions=["retry_video", "re_record"])

    def _card_watching_video(self, thread_id: str, card: dict[str, Any], action: str,
                             body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        workflow_id = thread_id.replace("wf:", "", 1)
        if action == "retry_video":
            self._require_allowed(workflow_id, "retry_video")
            self._flow_start_understand(workflow_id)
            return {"ok": True}
        if action == "re_record":
            self._require_allowed(workflow_id, "re_record")
            self.cmd_flow_begin({"workflow_id": workflow_id}, rid)
            return {"ok": True}
        raise _CommandError("card_action_unsupported", f"This card can’t “{action}”.")

    # ── after the compile: replay the stored decisions ──────────────────────────────────────

    def _flow_prior_understanding(self, workflow: Any) -> dict[str, Any] | None:
        """The understanding written before this compile, shaped like ``understanding.understand()``'s
        result (no candidates: they were asked about already). None for a recording that never went through it."""
        import json

        from conxa_core.config import settings

        path = settings.data_dir / "sessions" / str(workflow.session_id) / "understanding.json"
        try:
            und = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return None
        # What Q1 can ask (a value, a file, a confirm, a popup) was asked before the build; the rest is
        # asked after it (compile_flow._REOPENED_KINDS). No candidates here: the page addresses and
        # clicked items were already asked, so a chosen_values question would only repeat them.
        return {"candidates": [], "goal_summary": und.get("goal") or "", "source": und.get("source") or "model",
                "coverage": {"ok": True, "note": ""}}

    @staticmethod
    def _flow_typed_fixed_events(workflow: Any) -> set[Any]:
        """Recorded event ids of typed text the understanding judged "stays as recorded". The person's own
        recording-time answer is already laid over the model's verdict in ``understanding.json``
        (``timeline_understanding._checked``), so this is the verdict as the person left it."""
        import json

        from conxa_core.config import settings

        path = settings.data_dir / "sessions" / str(workflow.session_id) / "understanding.json"
        try:
            und = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return set()
        fixed = {e for c in und.get("candidates") or [] if isinstance(c, dict) and c.get("kind") in ("typed", "control")
                 and c.get("verdict") == "fixed" for e in c.get("event_ids") or [] if e is not None}
        # What the person answered before the build counts too: "always this one" there settles the same recorded events
        # here, so the build never asks the same thing again (a typed value, a picked date).
        from conxa_compile.conversation import decisions

        fixed |= {e for d in decisions.load(path.parent) if d.get("kind") == "value" and d.get("choice") == "fixed"
                  for e in (d.get("item_events") or []) + (d.get("event_ids") or []) if e is not None}
        return fixed

    @staticmethod
    def _flow_asked_before_events(workflow: Any) -> set[Any]:
        """Recorded event ids of the dropdowns / radios / dates the understanding put to the person as a question
        (their answer is replayed after the build), so the build does not ask the same thing again."""
        import json

        from conxa_core.config import settings

        path = settings.data_dir / "sessions" / str(workflow.session_id) / "understanding.json"
        try:
            und = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return set()
        asked = {q.get("ref") for q in und.get("questions") or [] if isinstance(q, dict) and q.get("kind") == "value"}
        return {e for c in und.get("candidates") or [] if isinstance(c, dict) and c.get("kind") == "control"
                and c.get("ref") in asked for e in c.get("event_ids") or [] if e is not None}

    def _flow_replay_decisions(self, workflow: Any, result: dict[str, Any], doc: dict[str, Any],
                               questions: list[dict[str, Any]], look: Any, sink: Any) -> int:
        """Apply the pre-compile answers to the compiled workflow through the same edits a button uses.
        Marks the compile-time questions they answer, and adds a question for anything that could not
        be applied. Returns the steps added. Never raises: the compile stands whatever happens here."""
        from conxa_compile.compiler.first_row import offered
        from conxa_compile.compiler.step_key import step_keys
        from conxa_compile.conversation import decisions, replay
        from conxa_core.config import settings
        from conxa_core.storage.snapshots import read_dom_snapshot

        try:
            said_cut = any(d.get("kind") == "task_start" and d.get("choice") == "cut"
                           for d in decisions.load(settings.data_dir / "sessions" / str(workflow.session_id)))
            dropped = (doc.get("compile_report") or {}).get("dropped") or []
            if said_cut and not any(d.get("pass") == "before_task" for d in dropped):
                self._flow_say(workflow.id, "I couldn’t leave out the clicks before your task after all, so all of them "
                                            "are kept. Check the start of the workflow.", sink)
            stored = decisions.load(settings.data_dir / "sessions" / str(workflow.session_id))
            if not stored:
                return 0
            steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
            seq_by_key = {k: ((look(s) or {}).get("extras") or {}).get("sequence") for k, s in zip(step_keys(steps), steps)}
            for d in stored:
                # "Always the first row" is the person's answer; what a first row must show is code's own reading of the
                # recorded page. Read again on every build, or "Build again" keeps what an older version read (PG-39).
                if d.get("choice") == "first_row":
                    source = next((look(s) for k, s in zip(step_keys(steps), steps) if seq_by_key[k] in (d.get("event_ids") or [])), None)
                    saved = str(((source or {}).get("snapshot") or {}).get("dom_hash") or "")
                    if saved and read_dom_snapshot(str(workflow.session_id), saved) is not None:
                        d["first_row"] = offered(source, str(workflow.session_id))   # None: the person is asked again
            plan = replay.plan(stored, doc, questions, lambda key: seq_by_key.get(key), look)
        except Exception:  # noqa: BLE001
            import traceback

            traceback.print_exc()
            return 0
        added, failed_values = 0, []
        for g in plan["groups"]:
            try:
                added += self._run_clarify_ops(result["skill_id"], g["ops"], f"replay_{uuid.uuid4().hex[:8]}")
            except Exception:  # noqa: BLE001 -- one answer that no longer fits must not undo the rest
                if g.get("value"):
                    failed_values.append(g["value"])
                continue
            for q in questions:
                if g.get("qid") and q["id"] == g["qid"]:
                    q.update(status="answered", answer=g["answer"], receipt=g["receipt"])
        from conxa_compile.conversation.clarify import not_variable_question
        from conxa_core.storage.json_store import read_skill

        built = (read_skill(result["skill_id"]) or doc) if failed_values else doc   # with the answers that did fit in place
        from conxa_compile.editor.parameterize import bind_first_row

        for v in failed_values:
            keys = [k for k, seq in seq_by_key.items() if seq in (v.get("event_ids") or [])]
            at = [i for i, k in enumerate(step_keys(steps)) if k in keys]
            row = offered(look(steps[at[0]]) or {}, str(workflow.session_id)) if len(at) == 1 else None
            try:   # offered only when it would be accepted: never on a step that cannot be undone
                row and bind_first_row({"skills": [{"steps": [steps[at[0]]]}]}, 0, row)
            except ValueError:
                row = None
            questions.append(not_variable_question(v, keys, built, row))
        for u in plan.get("unapplied") or []:
            # An answer that matched nothing is never dropped quietly.
            self._flow_say(workflow.id, f"Your answer about {replay.SUBJECT.get(u['kind'], 'that step')} didn’t match anything "
                           "in the workflow I built, so it stays as recorded. Tell me here what you want changed.", sink)
        return added

    # ── answers: stored, then the compile starts ────────────────────────────────────────────

    def _pre_compile_answer(self, thread_id: str, card: dict[str, Any], question: dict[str, Any],
                            action: str, body: dict[str, Any], sink: Any) -> dict[str, Any]:
        """Store the answer as a decision (nothing is applied), then ask the next question or compile."""
        from conxa_compile.conversation import clarify_events, clarify_store, decisions, harness, shared_cards
        from conxa_core.config import settings
        from conxa_core.storage.workflow_store import get_workflow

        workflow_id = thread_id.replace("wf:", "", 1)
        qid, card_id = question["id"], card["card_id"]
        workflow = get_workflow(workflow_id)
        if workflow is None or not workflow.session_id:
            raise _CommandError("workflow_not_found", "That workflow isn’t available any more.")
        session_dir = settings.data_dir / "sessions" / workflow.session_id
        if card.get("state") not in ("open", "failed"):
            return {"ok": False, "code": "not_open", "message": "This question was already answered."}
        self._archive_pre_questions(workflow_id, qid)
        if action == "own":
            # Before the build there is no workflow to change yet: a typed answer counts only as one of the options
            # (read by code, or by the model when code can't place it). Anything else stays open with a reason.
            from conxa_compile.conversation.typed_answers import (
                adds_nothing, answer_from_words, is_safety_question, words_unusable,
            )

            text = str(body.get("custom_text") or "")
            why = words_unusable(question, text)
            words_answer = None if why else answer_from_words(question, text)[0]
            if words_answer is None and not why and not question.get("multi") and not is_safety_question(question):
                try:
                    self._install_proxy_router(sink=sink, usage_class="ai_credits", workflow=workflow)
                    pick = harness.map_free_text_to_choice(question, text.strip())
                except Exception:  # noqa: BLE001 -- unclear is the safe answer
                    pick = None
                choice = next((c for c in question.get("choices") or [] if c.get("id") == pick), None)
                # Only an option that holds every word of the answer: nothing the person said is dropped.
                words_answer = {"choice": pick} if choice is not None and adds_nothing(text, choice) else None
            if words_answer is None:
                why = why or ("That isn’t one of the options, and nothing is built yet that Studio could change for it. "
                              "Pick the closest option now. Once the workflow is built, type what you want in the chat "
                              "and Studio will offer the change for you to apply.")
                harness.update_card(thread_id, card_id, sink=sink, state="failed", error=why)
                return {"ok": False, "code": "answer_unclear", "message": why}
            action, body = "choose", words_answer
        if action not in ("choose", "retry"):
            raise _CommandError("card_action_unsupported", f"A question can’t “{action}”.")
        answer = {"choice": body.get("choice")} if body.get("choice") else {"selected": list(body.get("selected") or [])}
        shared = body.get("answers")   # one card about several steps (shared_cards.one_card): one answer per question
        members = [clarify_store.get_question(workflow_id, i) for i in card["refs"]["question_ids"]] if shared else [question]
        answers = shared or [answer]
        receipts = []
        for q, a in zip(members, answers):
            decisions.record(session_dir, q, a)
            picked = set(a.get("selected") or []) | {a.get("choice")}
            receipts.append(", ".join(c["label"] for c in q.get("choices") or [] if c.get("id") in picked) or "Noted")
        receipt = receipts[0] if not shared else shared_cards.shared_receipt(members, receipts)
        if not clarify_store.answer_questions(workflow_id, {q["id"]: (a, r) for q, a, r in zip(members, answers, receipts)}, 0):
            why = "Your answer could not be saved here just now. Pick it again."
            harness.update_card(thread_id, card_id, sink=sink, state="failed", error=why)
            return {"ok": False, "code": "interrupted", "message": why}
        for q, a in zip(members, answers):
            clarify_store.ledger_set(workflow_id, q, "answered", a.get("choice") or a.get("selected"))
            clarify_events.answered(workflow_id, q, a)
        harness.update_card(thread_id, card_id, sink=sink, state="answered", receipt=receipt, answer=answer, actions=[],
                            can_reopen=True)
        self._flow_post_next_question(workflow_id, sink)
        return {"ok": True, "receipt": receipt}

    @staticmethod
    def _archive_pre_questions(workflow_id: str, qid: str) -> None:
        # The questions asked before the build, kept beside the workflow: the build replaces the question
        # list, and going back to one of them (the pencil) needs it again. Written once per recording.
        import json

        from conxa_compile.conversation import clarify_store
        from conxa_core.config import settings

        path = settings.data_dir / "workflows" / workflow_id / "pre_questions.json"
        try:
            if path.is_file() and qid in {q.get("id") for q in json.loads(path.read_text(encoding="utf-8")).get("questions") or []}:
                return
            data = clarify_store.load(workflow_id)
            if data:
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(data), encoding="utf-8")
        except (OSError, ValueError):
            pass  # only the pencil depends on it

    def _flow_after_understand(self, workflow_id: str, sink: Any) -> None:
        """Every shown question is answered: build it. Runs once per recording."""
        from conxa_compile.conversation import clarify_store, runtime_state

        started: list[bool] = []

        def edit(data: dict[str, Any]) -> None:
            if data.get("stage") == "understand":
                data["stage"] = "building"
                started.append(True)

        clarify_store.mutate(workflow_id, edit)
        if started:
            _fill_description(workflow_id)
            runtime_state.set_flags(workflow_id, compiling=True)   # no moment where the lifecycle offers anything else
            self._flow_say(workflow_id, "Thanks — building it now.", sink)
            self._flow_start_compile(workflow_id)


def _fill_description(workflow_id: str) -> None:
    """A workflow recorded with no description gets the one the model wrote for it."""
    import json

    from conxa_core.config import settings
    from conxa_core.storage.workflow_store import get_workflow, save_workflow

    workflow = get_workflow(workflow_id)
    if workflow is None or not workflow.session_id or workflow.task_description.strip():
        return
    try:
        und = json.loads((settings.data_dir / "sessions" / workflow.session_id / "understanding.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    # The goal, not the summary: the summary speaks to the person ("You opened…"), a description does not.
    text = str(und.get("goal") or und.get("short_summary") or "").strip()
    if text:
        workflow.task_description = name_chosen(text, workflow.session_id)
        save_workflow(workflow)


def name_chosen(text: str, session_id: str) -> str:
    """A value the person said changes each run is not this workflow's fixed subject: name it by its input. That is the
    whole clicked label, or the part of it that was typed to find it ("the Accounting article")."""
    from conxa_compile.conversation import decisions
    from conxa_core.config import settings
    from conxa_core.storage.session_events import read_session_events

    values = [v for d in decisions.load(settings.data_dir / "sessions" / session_id) for v in d.get("values") or []]
    if not values:
        return text
    typed = [str((e.get("action") or {}).get("value") or "").strip() for e in read_session_events(session_id)
             if (e.get("action") or {}).get("action") in ("type", "fill")]
    for v in values:
        whole = str(v.get("literal") or "").strip()
        name = str(v.get("name") or "value").replace("_", " ")
        found = {whole, _short_value(v), *(t for t in typed if whole.lower().startswith(t.lower() + " "))}
        for lit in sorted((f for f in found if len(f) >= 3), key=len, reverse=True):
            # "the Accounting article" for an input "article title" is "the chosen article", not "... title article".
            said = lambda m, name=name: "the chosen" if (m[1] or "").strip().lower() == name.split()[0].lower() \
                else f"the chosen {name}"  # noqa: E731
            text = re.sub(r"(?:\bthe\s+)?(?<!\w)" + re.escape(lit) + r"(?!\w)(?=(\s+\w+)?)",
                          lambda m, said=said: said(m), text, flags=re.I)
    return text


def _short_value(v: dict[str, Any]) -> str:
    """A clicked label without the kind the page appended ("FuelPHP.gitignore, (File)"); a URL's last part."""
    lit = str(v.get("literal") or "")
    if v.get("kind") == "url":
        return lit.split("?")[0].rstrip("/").rsplit("/", 1)[-1]
    from conxa_compile.display_text import clean_name

    return clean_name(lit)


def _dumps(value: Any) -> str:
    import json

    return json.dumps(value, ensure_ascii=False, default=str)
