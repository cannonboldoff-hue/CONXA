"""Workflow CRUD, skill-package build, and publish command handlers."""

from __future__ import annotations

import itertools
import json
import os
import re
import sys
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import quote

from services import bootstrap as _bootstrap_pkg
from conxa_compile.computer_runtime import copy_saved_files, outputs_from_message
from conxa_compile.recorder.session import registry as _recorder_registry
from conxa_core.workspace import LOCAL_WORKSPACE_ID
from handlers.protocol import (
    audit_wf,
    _CommandError,
    _event_sink,
    _runtime_result_text,
    _safe_id,
    _sign_in_setup_drift,
    _stage_runtime_auth,
    _validate_release_notes,
    _validate_release_version,
)
from handlers.status import derive_workflow_stage


def _skill_sha(workflow: Any) -> str:
    from services import studio_sync

    return studio_sync.skill_sha(workflow)


def _with_recorded_files(skill_id: str, inputs: dict[str, Any]) -> dict[str, Any]:
    from conxa_compile.compiler.upload_binding import recorded_file_values
    from conxa_core.config import settings
    from conxa_core.storage.json_store import read_skill

    here = recorded_file_values((read_skill(skill_id) or {}).get("inputs"), settings.data_dir)
    return {**inputs, **{k: v for k, v in here.items() if not inputs.get(k)}}


def _redact_sensitive_test_inputs(skill_id: str, inputs: dict[str, Any]) -> dict[str, Any]:
    """Never let a `sensitive`-flagged input's value reach persisted test history.

    The "Sensitive (mask value)" checkbox was written into skill.json/inputs.json at every
    prior stage but read by nothing — this is its runtime consumer (audit H-5). Redacted to
    "" rather than dropped so the field still round-trips as declared (just empty, so it
    doesn't silently re-prefill a secret in the test form on the next run).
    """
    from conxa_core.storage.json_store import read_skill

    doc = read_skill(skill_id) or {}
    declared = doc.get("inputs") if isinstance(doc.get("inputs"), list) else []
    sensitive_ids = {
        str(i.get("id") or i.get("name") or "").strip().lower()
        for i in declared
        if isinstance(i, dict) and i.get("sensitive")
    }
    if not sensitive_ids:
        return inputs
    return {k: ("" if str(k).strip().lower() in sensitive_ids else v) for k, v in inputs.items()}


# Bounds the Studio sandbox's answer-and-resume loop for popup decisions (see cmd_test_workflow). A misconfigured
# workflow whose popup never settles would otherwise hold the parked browser/host-lock open indefinitely.
_MAX_PAUSES = 5


_AGENT_SPAN_META_KEY = "conxa/agent_span"
# Engine v2 C4: rounds the sandbox model may spend on one test run's agent spans. The span's own budget (at most
# 100 actions) and the runtime's refusal limit end a span first; this only stops a misbehaving answerer.
_MAX_AGENT_SPAN_ROUNDS = 100
# The kinds that need an element number from the list; the rest carry a url, a tab, a key or nothing.
_SPAN_INDEXED = ("click", "fill", "select")
_SPAN_ACTING = ("click", "fill", "select", "scroll", "send_keys", "navigate", "go_back", "open_tab", "switch_tab", "close_tab")
_SPAN_ALWAYS = ("done", "give_up", "wait", "read_text")


def _extract_agent_span_pause(result: dict[str, Any]) -> dict[str, Any] | None:
    """The request of an agent_span pause (goal, workflow context, numbered elements, tabs, the answer schema when
    it is a question), or None. Only `_meta` is trusted: the prose also says "resume_from: N"."""
    meta = result.get("_meta") if isinstance(result.get("_meta"), dict) else {}
    span = meta.get(_AGENT_SPAN_META_KEY)
    if isinstance(span, dict) and isinstance(span.get("step_index"), int):
        needs = span.get("needs_user_confirmation")
        return {
            "step_index": span["step_index"],
            "goal": str(span.get("goal") or ""),
            "allowed": [str(a) for a in span.get("allowed") or []],
            "budget_left": span.get("budget_left") if isinstance(span.get("budget_left"), dict) else {},
            "page_url": str(span.get("page_url") or ""),
            "candidates": [c for c in span.get("candidates") or [] if isinstance(c, dict)],
            "tabs": [t for t in span.get("tabs") or [] if isinstance(t, dict)],
            "answer_schema": span.get("answer_schema") if isinstance(span.get("answer_schema"), dict) else None,
            "decision_dialog": span.get("decision_dialog") if isinstance(span.get("decision_dialog"), dict) else None,
            "needs_confirm": str(needs) if needs else "",
        }
    return None


def _is_confirm_only_span_request(span: dict[str, Any]) -> bool:
    """A question-only span whose only answer is "yes": the workflow author's own "should a person confirm?"."""
    from conxa_compile.editor.patch_gate import is_confirm_only_span

    acting = [k for k in span.get("allowed") or [] if k in _SPAN_ACTING]
    return is_confirm_only_span({
        "agent_span_allowed": acting, "agent_span_answer_schema": span.get("answer_schema"), "agent_span_on_failure": "abort",
    })


def check_span_answer(data: Any, span: dict[str, Any], report: dict[str, Any] | None = None) -> dict[str, Any]:
    """The model's answer for one span round, held to what the runtime will accept, with every refusal counted
    (llm/model_ledger). Returns the action to send, or a give-up that says why. Never raises: a model that
    cannot answer ends the span with a reason instead of failing the test with a stack trace. The model never
    gets to say the person agreed to something (`user_confirmed` is dropped): only the Studio's own person-prompt
    can add that."""
    from conxa_compile.llm.model_ledger import log as _log

    def give_up(why: str) -> dict[str, Any]:
        return {"status": "give_up", "why": why}

    if not isinstance(data, dict):
        _log(report, "shape", "malformed_reply")
        return give_up("the model's answer was not a JSON object")
    if str(data.get("status") or "").lower() == "give_up" or data.get("kind") == "give_up":
        return give_up(str(data.get("why") or "the model gave up")[:200])
    kind = str(data.get("kind") or "")
    if kind not in _SPAN_ACTING + _SPAN_ALWAYS or kind not in span.get("allowed", []):
        _log(report, "override", "action_not_allowed", kind)
        return give_up(f"the model chose \u201c{kind}\u201d, which this step does not allow")
    action: dict[str, Any] = {"kind": kind}
    if kind in _SPAN_INDEXED:
        index = data.get("candidate_index")
        if isinstance(index, bool) or not isinstance(index, int):
            _log(report, "shape", "bad_candidate_index", index)
            return give_up("the model did not name an element number")
        if not any(c.get("i") == index for c in span.get("candidates", [])):
            _log(report, "reference", "unknown_candidate", index)
            return give_up("the model named an element that is not in the list")
        action["candidate_index"] = index
    if kind in ("navigate", "open_tab"):
        action["url"] = str(data.get("url") or "")[:2000]
    if kind in ("switch_tab", "close_tab"):
        tab = data.get("tab")
        if isinstance(tab, bool) or not isinstance(tab, int):
            _log(report, "shape", "bad_tab", tab)
            return give_up("the model did not name a tab number")
        action["tab"] = tab
    if kind == "done" and isinstance(data.get("answer"), (dict, list, str, int, float, bool)):
        action["answer"] = data["answer"]
    if data.get("value") is not None and kind not in ("done", "navigate", "open_tab"):
        action["value"] = str(data["value"])[:2000]
    return action


_GUARD_META_KEY = "conxa/guard"
_FORK_META_KEY = "conxa/fork"
_FORK_STOP = "__stop__"
_SESSION_EXPIRED_META_KEY = "conxa/session_expired"
_COULDNT_RUN_META_KEY = "conxa/couldnt_run"
_STOPPED_AT_META_KEY = "conxa/stopped_at"
_HANDED_OFF_META_KEY = "conxa/handed_off"


def _extract_handed_off(result: dict[str, Any]) -> str | None:
    """The browser-panel run id the runtime released to the recorder (``_handoff_park``), else None."""
    meta = result.get("_meta") if isinstance(result.get("_meta"), dict) else {}
    handed = meta.get(_HANDED_OFF_META_KEY)
    run_id = str(handed.get("run_id") or "") if isinstance(handed, dict) else ""
    return run_id or None


def _extract_stopped_at(result: dict[str, Any]) -> dict[str, Any] | None:
    """``{step_index, step_intent, run_id}`` when the runtime parked just before the step a caller asked it to
    stop at (``_stop_before_step``), else None. `_meta` only, like the guard: no prose fallback."""
    meta = result.get("_meta") if isinstance(result.get("_meta"), dict) else {}
    stopped = meta.get(_STOPPED_AT_META_KEY)
    if isinstance(stopped, dict) and isinstance(stopped.get("step_index"), int):
        return {"step_index": stopped["step_index"], "step_intent": str(stopped.get("step_intent") or ""),
                "run_id": str(stopped.get("run_id") or "")}
    return None


def _extract_fork_pause(result: dict[str, Any]) -> dict[str, Any] | None:
    """Pull the question from an outcome-fork pause (a popup that needs a PERSON to decide), or None
    when `result` isn't one. Only `_meta` is trusted: the fork's prose also contains "resume_from: N",
    which a prose-matching extractor would misread and hand to the model -- exactly what a human-only
    decision must never reach."""
    meta = result.get("_meta") if isinstance(result.get("_meta"), dict) else {}
    fork = meta.get(_FORK_META_KEY)
    if isinstance(fork, dict) and isinstance(fork.get("step_index"), int):
        choices = [c for c in fork.get("choices") or [] if isinstance(c, dict) and c.get("id")]
        return {
            "step_index": fork["step_index"],
            "title": str(fork.get("title") or ""),
            "message": str(fork.get("message") or ""),
            "reason": str(fork.get("reason") or ""),
            "unknown": bool(fork.get("unknown")),
            "suggested": fork.get("suggested"),
            # EXEC-49 P5: a popup the workflow was never taught, put to whoever stands in for the MCP client
            # (here: Studio's own model, with "let AI answer" on). Absent on older engines = human-only.
            "agent": bool(fork.get("agent")) and fork.get("requires_human") is False,
            "native": bool(fork.get("native")),  # the page's own OK/Cancel box, still open on the parked run
            # An unrecorded popup's text boxes, and which popup it is (kept with the person's answer).
            "fields": [f for f in fork.get("fields") or [] if isinstance(f, dict) and f.get("label")],
            "signature": fork.get("signature") if isinstance(fork.get("signature"), dict) else None,
            "choices": [{"id": str(c["id"]), "label": str(c.get("label") or c["id"]), "role": str(c.get("role") or "")} for c in choices],
        }
    return None


def _extract_guard_pause(result: dict[str, Any]) -> dict[str, Any] | None:
    """Pull {step_index, step_intent, remaining_irreversible, run_id} from an RT-9 guard pause
    (runtime/app/server.js: the run stopped, parked, before a step that can't be undone), or None
    when `result` isn't one. Only `_meta` is trusted — there is deliberately no prose fallback,
    because a prose-matching extractor would treat any "resume_from" text as a pause of its own."""
    meta = result.get("_meta") if isinstance(result.get("_meta"), dict) else {}
    guard = meta.get(_GUARD_META_KEY)
    if isinstance(guard, dict) and isinstance(guard.get("step_index"), int):
        return {
            "step_index": guard["step_index"],
            "step_intent": str(guard.get("step_intent") or ""),
            "remaining": int(guard.get("remaining_irreversible") or 0),
            "run_id": str(guard.get("run_id") or ""),
        }
    return None


def _extract_session_expired(result: dict[str, Any]) -> dict[str, Any] | None:
    """The runtime stopped because a saved sign-in is no longer valid (not because a step broke).
    Only `_meta` is trusted; an older engine sends plain text and so reads as an ordinary failure."""
    meta = result.get("_meta") if isinstance(result.get("_meta"), dict) else {}
    info = meta.get(_SESSION_EXPIRED_META_KEY)
    if isinstance(info, dict):
        step = info.get("step_index")
        apps = [a for a in info.get("apps") or [] if isinstance(a, dict) and a.get("id")]
        return {"step_index": step if isinstance(step, int) else None, "run_id": str(info.get("run_id") or ""),
                **({"apps": apps} if apps else {})}
    return None


def _extract_couldnt_run(result: dict[str, Any]) -> dict[str, Any] | None:
    """The runtime's word that the run could not be trusted for a reason that is not the workflow's (the test browser
    was not showing the page at its normal size). Such a run is not a test result at all. An older engine sends plain
    text and so reads as an ordinary failure, which its own message already explains."""
    meta = result.get("_meta") if isinstance(result.get("_meta"), dict) else {}
    info = meta.get(_COULDNT_RUN_META_KEY)
    return {"kind": str(info.get("kind") or ""), "step_index": info.get("step_index")} if isinstance(info, dict) else None


def unproven_steps(proof_steps: list[dict[str, Any]], notes: list[str] | None = None) -> list[str]:
    """Plain names of the steps whose result the run did not prove, for the tick list a person confirms before Approve.
    When the run said "I couldn't confirm that X finished" but no step carries an unproven verdict, those words are the
    list, so "It worked" always has something to tick."""
    named = [str(s.get("intent") or "").strip() or f"Step {int(s.get('index') or 0) + 1}"
             for s in proof_steps if str(s.get("verdict") or "") not in ("proven", "")][:20]
    if named:
        return named
    found = [re.search(r"confirm that (.+?) finished", str(n)) for n in notes or []]
    return [m.group(1).strip("“”\"") for m in found if m][:20]


def _app_layer_supports(conxa_dir: Path, capability: str) -> bool:
    """Does the staged app layer declare `capability` in its version.json? An older engine silently
    ignores a Studio-only argument it doesn't know — for the test guard that would mean sending a
    real invoice — so the Studio asks first and falls back to a dry-run preview."""
    try:
        meta = json.loads((conxa_dir / "conxa-app" / "current" / "version.json").read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return False
    caps = meta.get("capabilities") if isinstance(meta, dict) else None
    return isinstance(caps, list) and capability in caps


_RUNTIME_OUTCOME_LEADS = (
    ("done_please_check", "Done, please check."),
    ("submitted", "Submitted."),
    ("partly_done", "Partly done."),
    ("couldnt_confirm", "Couldn't confirm."),
    ("done", "Done."),
)


def _live_sign_in_status(wf: Any) -> str:
    """The workflow's sign-in status read from its group's apps right now. The stored ``status`` is a copy taken when the
    group was set and goes stale once a sign-in is captured later; the group is the truth. "error" stays as stored."""
    if wf.status == "error" or not wf.group_id:
        return wf.status
    try:
        from conxa_core.storage.group_store import get_group  # noqa: PLC0415

        group = get_group(wf.group_id)
    except Exception:  # noqa: BLE001 -- a status read must never fail the list
        return wf.status
    if group is None or not group.apps:
        return wf.status
    return "ready" if all(a.captured_at for a in group.apps) else "needs_auth"


def runtime_outcome(result: dict[str, Any], message: str) -> tuple[str | None, list[dict[str, Any]]]:
    """How the runtime says the run ended (Proof of Done) and what each step proved.

    ``structuredContent.outcome`` is read first; an older engine only has the result text, whose first
    words say the same. ``None`` is any ordinary failure message. The steps are the runtime's own
    list, trimmed to what the test card shows; an older engine sends none.
    """
    known = {o for o, _ in _RUNTIME_OUTCOME_LEADS}
    structured = result.get("structuredContent") if isinstance(result.get("structuredContent"), dict) else {}
    outcome = structured.get("outcome") if structured.get("outcome") in known else None
    if outcome is None:
        text = str(message or "").lstrip()
        outcome = next((o for o, lead in _RUNTIME_OUTCOME_LEADS if text.startswith(lead)), None)
    steps: list[dict[str, Any]] = []
    raw = structured.get("steps") if isinstance(structured.get("steps"), list) else []
    for s in raw[:200]:
        if isinstance(s, dict):
            row: dict[str, Any] = {"index": s.get("index"), "intent": str(s.get("intent") or ""),
                                   "verdict": str(s.get("verdict") or ""), "rung": s.get("rung")}
            # What a test run needs to calibrate a step's completion checklist (Proof of Done): which document
            # step it was, and each check's id and answer. Answers only, never contents.
            if s.get("source_step_key"):
                row["source_step_key"] = str(s["source_step_key"])
            if s.get("effect_kind"):
                row["effect_kind"] = str(s["effect_kind"])
                row["checks"] = [{"id": str(c.get("id") or ""), "answer": str(c.get("answer") or "")}
                                 for c in (s.get("checks") or []) if isinstance(c, dict) and c.get("id")]
            steps.append(row)
    return outcome, steps


def notes_from_message(message: str) -> list[str]:
    """The plain 'Please check:' notes of a run that finished without every proof (``Done, please check.``)."""
    out: list[str] = []
    lines = str(message or "").splitlines()
    for i, line in enumerate(lines):
        if line.strip() == "Please check:":
            for row in lines[i + 1:]:
                if not row.startswith("  - "):
                    break
                out.append(row[4:].strip())
            break
    return out


def capabilities_needed(steps: list[Any]) -> set[str]:
    """App-layer capabilities a skill's steps rely on (nested bodies included). An engine that predates
    them would fail loudly on an unknown step type -- or, for ``run_if``, silently ignore the condition and
    run a step it should have skipped -- so the Studio checks before a test, not after."""
    need: set[str] = set()

    def walk(items: Any) -> None:
        for s in items if isinstance(items, list) else []:
            if not isinstance(s, dict):
                continue
            act = s.get("action")
            act = str(act.get("action") if isinstance(act, dict) else act or "").lower()
            if act == "extract":
                need.add("outputs")
            if act == "agent_span":
                need.add("agent_span_v2")
            if isinstance(s.get("run_if"), dict) and s["run_if"].get("input"):
                need.add("run_if")
            hints = s.get("handler_hints") if isinstance(s.get("handler_hints"), dict) else {}
            if isinstance((hints.get("date_picker") or {}).get("date_offset_days"), int):
                need.add("date_offset")
            if hints.get("suggestion_input"):
                need.add("suggestion_pick")
            if hints.get("suggestion_text") or hints.get("suggestion_after_typed"):
                need.add("suggestion_text")
            if (s.get("entity_binding") or {}).get("match") == "reads":
                need.add("title_pick")
            if s.get("on_missing") == "ask":
                need.add("ask_missing")
            if act == "wait_for_one_of" and isinstance(s.get("branch"), dict) and s["branch"].get("flow"):
                need.add("variant_branch")
            bundle = s.get("identity_bundle") if isinstance(s.get("identity_bundle"), dict) else {}
            if "{{" in json.dumps([bundle.get("signals"), bundle.get("fingerprint")], default=str):
                need.add("templated_click")
            walk((s.get("branch") or {}).get("steps") if isinstance(s.get("branch"), dict) else None)
            walk((s.get("for_each") or {}).get("steps") if isinstance(s.get("for_each"), dict) else None)
            fork = s.get("outcome_fork") if isinstance(s.get("outcome_fork"), dict) else {}
            for st in fork.get("states") or []:
                for o in (st.get("options") if isinstance(st, dict) else None) or []:
                    if isinstance(o, dict):
                        if o.get("then") in ("end", "stop"):
                            need.add("fork_then")  # an engine that ignores it would carry on past a stop
                        walk(o.get("steps"))

    walk(steps)
    return need


def _drive_runtime_pauses(
    result: dict[str, Any],
    run_args: dict[str, Any],
    *,
    call: Any,
    cancel_run: Any,
    guard_hook: Any,
    review_hook: Any,
    guard_requested: bool,
    previewed: bool,
    mark: Any,
    fork_hook: Any = None,
    answer_popup: Any = None,
    answer_span: Any = None,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    """Keep calling the runtime until it stops pausing. Returns ``(final result, stopped_at)``.

    Four kinds of pause: a popup decision (an outcome fork -- only the person decides, never the
    model; with no one to ask the test ends there), the RT-9 guard (a step that can't be undone — the person decides),
    and an agent span. A span is one of: a confirm-only question (the workflow author's own "should a person
    confirm?" — the person answers, and "yes" also releases the guard in the same resume so they are not asked
    twice), a button the runtime wants the person's yes for before it is pressed (the person answers; the model
    never does), or ordinary work the sandbox model does, one action per round. ``stopped_at`` is set when the
    person ended the test (or said no); nothing past that point ran. Bounded, so a misbehaving answerer fails
    the test loudly instead of looping while holding a parked browser open."""
    pauses_seen = 0
    span_rounds = 0
    last_action: dict[str, Any] | None = None
    # The person already let the agent do something that can't be undone: an ending later must not say "nothing was sent".
    after_confirmed: dict[str, Any] = {}
    while True:
        guard = _extract_guard_pause(result)
        if guard is not None:
            decision = guard_hook(guard) if guard_hook is not None else "end_here"
            if decision != "run_rest":
                try:  # best effort: free the parked browser instead of waiting out its timeout
                    cancel_run(guard["run_id"])
                except Exception:  # noqa: BLE001
                    pass
                return result, {**guard, **after_confirmed}
            mark(f"Running the steps that can't be undone, from {guard['step_intent'] or 'here'}…")
            run_args = {**run_args, "resume_from": guard["step_index"], "_guard_release": True}
            result = call(run_args)
            continue
        span = _extract_agent_span_pause(result)
        if span is not None:
            # Engine v2 C4: an agent_span. In a real run the caller's agent works through it; here Studio's own
            # model does (metered), one action per call, so the author sees the span work before approving. With
            # "let AI answer" off there is no one to ask: the test ends at the span.
            span_rounds += 1
            if span_rounds > _MAX_AGENT_SPAN_ROUNDS:
                raise RuntimeError(f"An agent span used {span_rounds} rounds in one test run — stopping instead of looping.")
            declined = {"step_index": span["step_index"], "step_intent": span["goal"], "remaining": 0, "run_id": "", "declined": True,
                        **after_confirmed}
            extra: dict[str, Any] = {}
            if span["needs_confirm"] and last_action is not None and review_hook is not None:
                # The runtime refused an irreversible-looking action until a person says yes. Only a person can.
                mark(f"Waiting for your yes at step {span['step_index'] + 1}…")
                if not review_hook({"step_index": span["step_index"], "prompt": f"The agent wants to do something that can't be undone: {span['needs_confirm']}. Allow it?"}):
                    return result, declined
                action = {**last_action, "user_confirmed": True}
                after_confirmed = {"after_confirmed": True}
            elif span["needs_confirm"]:
                return result, declined
            elif _is_confirm_only_span_request(span) and review_hook is not None:
                mark(f"Waiting for your confirmation at step {span['step_index'] + 1}…")
                if not review_hook({"step_index": span["step_index"], "prompt": span["goal"]}):
                    return result, declined
                action = {"kind": "done", "answer": {"confirmed": True}}
                if guard_requested and not previewed:
                    extra["_guard_release"] = True
            else:
                if answer_span is None:
                    return result, declined
                mark(f"The agent is working on step {span['step_index'] + 1}…")
                action = answer_span(span, result.get("content") or [])
            last_action = action
            run_args = {**run_args, "resume_from": span["step_index"], "span_actions": {str(span["step_index"]): action}, **extra}
            result = call(run_args)
            continue
        fork = _extract_fork_pause(result)
        if fork is not None:
            pauses_seen += 1
            if pauses_seen > _MAX_PAUSES:
                raise RuntimeError(
                    f"A popup decision paused {pauses_seen} times in one test run — stopping instead of looping."
                )
            by_person = False
            if fork.get("agent") and answer_popup is not None:
                # An unrecorded popup the runtime put to its caller: Studio's model stands in ("let AI answer" on).
                mark(f"Answering the “{fork['title'] or 'a popup'}” popup…")
                choice = answer_popup(fork, result.get("content") or [])
            elif fork.get("agent") and fork_hook is None:
                # Nobody to ask: the test ends at the popup and the chat offers to teach it.
                return result, {"step_index": fork["step_index"], "step_intent": fork["title"],
                                "remaining": 0, "run_id": "", "declined": True}
            elif fork.get("agent"):
                # "Let AI answer" off: the person watching the test answers it in a card, never a model (BUILD-117 (4)).
                mark(f"Waiting for your answer on “{fork['title'] or 'a popup'}”…")
                choice = fork_hook(fork)
                by_person = True
            else:
                mark(f"Waiting for your decision on “{fork['title'] or 'a popup'}”…")
                choice = fork_hook(fork) if fork_hook is not None else _FORK_STOP
                by_person = bool(fork.get("signature"))  # an unrecorded popup only a person may answer
            valid = {c["id"] for c in fork["choices"]}
            if choice not in valid or choice == _FORK_STOP:
                if fork["native"]:
                    # The page's own OK/Cancel box stays open on the parked run until it expires, and OK pressed on it
                    # meanwhile would still act. Stop ends the park now: the runtime presses Cancel (BUILD-117 (4)).
                    try:
                        call({**run_args, "resume_from": fork["step_index"],
                              "review_results": {str(fork["step_index"]): {"choice": _FORK_STOP}}})
                    except Exception:  # noqa: BLE001 -- best effort: the park's own expiry still presses Cancel
                        pass
                return result, {"step_index": fork["step_index"], "step_intent": fork["title"],
                                "remaining": 0, "run_id": "", "declined": True}
            run_args = {**run_args, "resume_from": fork["step_index"],
                        "review_results": {str(fork["step_index"]): {"choice": choice, **({"by": "person"} if by_person else {}),
                                                                     **({"often": fork["often"]} if fork.get("often") else {}),
                                                                     **({"fills": fork["fills"]} if fork.get("fills") else {})}}}
            result = call(run_args)
            continue
        return result, None


def _review_context_from_content(content: list[Any]) -> tuple[str, tuple[str, str] | None]:
    """Split a pause's MCP content blocks into (joined text, last image). The LAST image block is
    always the current-page screenshot."""
    text_parts: list[str] = []
    image: tuple[str, str] | None = None
    for item in content or []:
        if not isinstance(item, dict):
            continue
        if item.get("type") == "text":
            text = str(item.get("text") or "").strip()
            if text:
                text_parts.append(text)
        elif item.get("type") == "image" and item.get("data"):
            image = (str(item["data"]), str(item.get("mimeType") or "image/jpeg"))
    return "\n\n".join(text_parts), image


def _matches_type(value: Any, type_name: str) -> bool:
    if type_name == "string":
        return isinstance(value, str)
    if type_name == "boolean":
        return isinstance(value, bool)
    if type_name == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if type_name == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if type_name == "object":
        return isinstance(value, dict)
    if type_name == "array":
        return isinstance(value, list)
    return True  # unknown type token — don't block on it


def _validate_answer_schema(answer: Any, output_schema: dict[str, Any] | None) -> list[str]:
    """Same hand-rolled structural check as runtime/app/agent_span.js::validateAnswer
    (required fields + type + enum, not full JSON Schema) — mirrored here so a malformed Studio
    answer fails fast."""
    if not output_schema:
        return []
    if not isinstance(answer, dict):
        return ["answer must be a JSON object"]
    errors: list[str] = []
    for key in output_schema.get("required") or []:
        if key not in answer:
            errors.append(f'missing required field "{key}"')
    properties = output_schema.get("properties") if isinstance(output_schema.get("properties"), dict) else {}
    for key, spec in properties.items():
        if key not in answer or not isinstance(spec, dict):
            continue
        value = answer[key]
        type_name = spec.get("type")
        if type_name and not _matches_type(value, type_name):
            errors.append(f'field "{key}" must be of type {type_name}')
            continue
        enum = spec.get("enum")
        if isinstance(enum, list) and value not in enum:
            errors.append(f'field "{key}" must be one of {json.dumps(enum)}')
    return errors


# EXEC-35: tracks the one in-flight "Run Test" per workflow so cmd_cancel_test_workflow can find
# it. run_id is only known a second or so into the run (relayed via _phase_sink, see
# cmd_test_workflow) — cancel_requested lets an earlier click still take effect once it arrives.
_test_run_lock = threading.Lock()
_active_test_runs: dict[str, dict[str, Any]] = {}


def _cancel_active_test_run(workflow_id: str) -> None:
    """Fire the runtime's cancel_execution tool for workflow_id's tracked run_id.
    Best-effort: the run may finish on its own between the flag being set and this
    call landing, in which case the runtime just reports no such run — not an error
    worth surfacing to the user who already sees the UI return to idle."""
    with _test_run_lock:
        tracked = _active_test_runs.get(workflow_id)
        run_id = tracked.get("run_id") if tracked else None
    if not tracked or not run_id:
        return
    from conxa_compile.runtime_tool import call_runtime_tool

    try:
        call_runtime_tool(
            tracked["runtime_dir"], "cancel_execution", {"run_id": run_id},
            conxa_dir=tracked["conxa_dir"], env=tracked["env"],   # the same process as the run (BUILD-96 (3))
        )
    except Exception:
        pass



# A test that pauses before a step that can't be undone waits for the person as long as the run allows: the park window
# is 3 minutes by default, far too short to read a question and decide (BUILD-96 (3)).
# A hand-over (a person takes the page) is waited for inside the call, up to 10 minutes, and never parked: a parked one
# could be answered long after the test stopped listening. Past 10 minutes the runtime ends the run as "couldn't run".
_TEST_RUN_ENV = {"CONXA_RECOVERY_PARK_TTL_MS": "900000", "CONXA_HANDOVER_INCALL_MS": "600000", "CONXA_HANDOVER_NO_PARK": "1"}


def _no_demo_tracking(workflow: Any, pack_path: Path) -> None:
    """A practice demo never reaches the cloud: its test copy reports no runs."""
    from conxa_compile.practice import replay

    if workflow is None or not replay.is_demo(workflow) or not pack_path.is_file():
        return
    pack = json.loads(pack_path.read_text(encoding="utf-8"))
    pack["tracking"] = {"enabled": False}
    pack_path.write_text(json.dumps(pack), encoding="utf-8")


class WorkflowsMixin:
    @staticmethod
    def _name_holders(name: str, exclude_id: str) -> list[tuple[Any, bool]]:
        """``(workflow, archived)`` for every workflow on this computer holding ``name``. An archived one (by this
        person or by the admin) does not block the name: whoever takes it renames that one first."""
        from conxa_compile import release_state
        from conxa_compile.conversation import runtime_state, workflow_marks
        from conxa_core.slugs import name_key
        from conxa_core.storage.workflow_store import list_workflows as _list

        def holds_name(w) -> bool:
            # A recording discarded before anything was saved gives its name back (EZ-85); the card stays for "Record again".
            return bool(w.skill_id) or not runtime_state.get_flags(w.id).get("recording_discarded")

        key = name_key(name)
        if not key:
            return []
        archived = set(workflow_marks.read()["archived"])
        return [(w, w.id in archived or release_state.is_archived(w.id))
                for w in _list() if w.id != exclude_id and name_key(w.name) == key and holds_name(w)]

    @classmethod
    def _local_name_taken(cls, name: str, exclude_id: str) -> bool:
        return any(not archived for _w, archived in cls._name_holders(name, exclude_id))

    def _free_archived_name(self, name: str, keeper_id: str) -> None:
        """Rename the archived workflows holding ``name`` to "name (archived)", so names stay unique."""
        from conxa_core.storage.workflow_store import save_workflow

        for workflow, archived in self._name_holders(name, keeper_id):
            if not archived:
                continue
            fresh, n = f"{workflow.name} (archived)", 2
            while self._name_holders(fresh, workflow.id):
                fresh, n = f"{workflow.name} (archived {n})", n + 1
            workflow.name = fresh
            save_workflow(workflow)
            audit_wf(self, "renamed", workflow)

    def cmd_workflow_marks(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import workflow_marks

        return workflow_marks.read()

    def _workflow_mark(self, payload: dict[str, Any], field: str) -> dict[str, Any]:
        from conxa_compile.conversation import workflow_marks
        from conxa_core.storage.workflow_store import get_workflow

        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        if get_workflow(workflow_id) is None:
            raise _CommandError("workflow_not_found", "No such workflow.")
        return workflow_marks.set_mark(field, workflow_id, bool(payload.get(field)))

    def cmd_workflow_pin(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        return self._workflow_mark(payload, "pinned")

    def cmd_workflow_archive(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.workflow_store import get_workflow

        marks = self._workflow_mark(payload, "archived")
        audit_wf(self, "archived" if payload.get("archived") else "unarchived", get_workflow(str(payload.get("workflow_id") or "")))
        return marks

    def cmd_workflow_name_check(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Is this name free? Computer first, then the company's cloud list. ``available`` None: could not be checked."""
        from urllib.parse import quote as _q

        name = str(payload.get("name") or "").strip()
        exclude = str(payload.get("exclude_workflow_id") or "")
        holders = self._name_holders(name, exclude)
        if any(not archived for _w, archived in holders):
            return {"available": False, "reason": "taken"}
        if holders:   # the cloud still holds the archived one's old name until the rename syncs
            exclude = holders[0][0].id
        try:
            reply = self._cloud_json(f"/api/v1/workflows/name-check?name={_q(name)}&exclude={_q(exclude)}")
        except _CommandError as exc:
            if exc.code in ("cloud_unreachable", "cloud_auth_required"):
                return {"available": None, "reason": "offline"}
            raise
        if not reply.get("checked", True):
            return {"available": None, "reason": "local_only"}
        return {"available": True} if reply.get("available") else {"available": False, "reason": "taken"}

    def cmd_create_workflow(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_core.storage.group_store import get_group
        from conxa_core.storage.workflow_store import create_workflow as _create

        name = str(payload.get("name") or "").strip()
        if not name:
            raise _CommandError("invalid_input", "name is required")
        if self._local_name_taken(name, ""):
            raise _CommandError("name_taken", "You already have a workflow with that name. Pick a different name.")
        target_url = str(payload.get("target_url") or "about:blank").strip()

        group_id = str(payload.get("group_id") or "").strip()
        if not group_id:
            raise _CommandError("invalid_input", "group_id is required")
        group_id = _safe_id(group_id, "group_id")
        if get_group(group_id) is None:
            raise _CommandError("group_not_found", f"No group {group_id}")

        self._free_archived_name(name, "")
        workflow = _create(name=name, target_url=target_url, group_id=group_id,
                           task_description=str(payload.get("task_description") or "").strip()[:2000])
        # The workflow's conversation starts here, whoever created it (the form, a chat draft).
        from conxa_compile.conversation.harness import log_event

        log_event(f"wf:{workflow.id}", "Workflow created", glyph="ok", sink=_event_sink(rid), subject=name)
        audit_wf(self, "wf_created", workflow)
        return {"workflow": workflow.model_dump(mode="json")}

    def cmd_list_workflows(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import chat_versions
        from conxa_core.storage.group_store import apps_for_workflow, get_group
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.workflow_store import list_workflows as _list

        workflows = _list()
        result = []
        for wf in workflows:
            data = wf.model_dump(mode="json")
            # The details panel beside a chat reads this list: apps as on the group page, steps once compiled.
            group = get_group(wf.group_id) if wf.group_id else None
            touched = apps_for_workflow(group.apps, wf.target_url, wf.protected_url, *wf.visited_hosts) if group else []
            data["used_apps"] = [{"id": a.id, "name": a.name} for a in touched]
            data["old_versions"] = chat_versions.count(wf.id)
            try:
                skill = read_skill(wf.skill_id) if wf.skill_id else None
                if skill:
                    data["step_count"] = len((skill.get("skills") or [{}])[0].get("steps") or [])
            except Exception:
                pass
            data["status"] = _live_sign_in_status(wf)
            data["stage"] = derive_workflow_stage(wf)
            result.append(data)
        return {"workflows": result}

    def cmd_get_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.workflow_store import get_workflow
        from conxa_core.storage.json_store import read_skill

        # The Human Edit page also uses cmd_get_workflow(skill_id=...) for a compiled
        # skill's editor payload — that lookup is disambiguated in handlers/workflow_editor.py.
        # This one is the Workflow-entity lookup used by the Workflow page.
        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        workflow = get_workflow(workflow_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", f"No workflow {workflow_id}")
        data = workflow.model_dump(mode="json")
        step_count = 0
        if workflow.skill_id:
            try:
                skill = read_skill(workflow.skill_id)
                if skill:
                    step_count = len((skill.get("skills") or [{}])[0].get("steps") or [])
            except Exception:
                pass
        data["step_count"] = step_count
        data["status"] = _live_sign_in_status(workflow)
        data["stage"] = derive_workflow_stage(workflow)
        return {"workflow": data}

    def cmd_get_skill_pack(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Read-only status for the Publish / Build Installer pages: is the
        workspace's shared skill package built yet, and — per workflow — is it
        ready to publish. Every workflow is returned so the Publish page can
        offer a skill picker; each workflow's own test/compile status is what
        gates *that* workflow's publish, never a sibling's."""
        from conxa_core.storage.skill_pack_store import get_skill_pack
        from conxa_core.storage.workflow_store import list_workflows

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        pack = get_skill_pack(workspace_id)
        workflows = [
            {"id": wf.id, "name": wf.name, "slug": wf.slug, "skill_id": wf.skill_id,
             "signed_off": wf.signed_off, "last_test_status": wf.last_test_status,
             "last_test_outcome": wf.last_test_outcome}
            for wf in list_workflows(workspace_id)
        ]
        return {
            "skill_pack": pack.model_dump(mode="json") if pack is not None else None,
            "workflows": workflows,
        }

    def _resolve_workflow_by_skill_slug(self, workspace_id: str, skill_slug: str):
        from conxa_core.storage.workflow_store import list_workflows

        skill_slug = _safe_id(skill_slug, "skill_slug")
        workflows = list_workflows(workspace_id)
        for wf in workflows:
            if wf.slug == skill_slug:
                return wf
        # Stale slug from the UI before a length heal shortened wf.slug.
        if len(skill_slug) > 8 and "-" in skill_slug:
            suffix = skill_slug.rsplit("-", 1)[-1]
            if len(suffix) == 8:
                for wf in workflows:
                    if wf.id.startswith(suffix):
                        return wf
        raise _CommandError("workflow_not_found", f"No workflow with slug {skill_slug!r}")

    @staticmethod
    def _require_no_unanswered_questions(workflows: list[Any]) -> None:
        """Every question the Studio asked is a hard blocker: nothing ships while one is unanswered."""
        from conxa_compile.conversation import clarify_store

        for wf in workflows:
            n = int((clarify_store.summary(wf.id) or {}).get("unanswered") or 0)
            if n:
                raise _CommandError(
                    "unanswered_questions",
                    f"“{wf.name}” has {n} unanswered question{'s' if n != 1 else ''}. Answer them in its conversation first.",
                )

    def _require_confirmed_entity_bindings(self, skill_id: str, skill_slug: str) -> None:
        """PROD-3 publish gate: an irreversible step whose compiler-detected entity binding
        (a repeating row/record container) was never confirmed by the vendor cannot be
        released. Mirrors patch_gate.py's irreversible_step_requires_confirmed_entity_binding
        invariant, which only runs on individual edits — this is the check that actually stops
        an unconfirmed binding reaching a customer install."""
        from conxa_core.storage.json_store import read_skill
        from conxa_compile.compiler.destructive_semantics import destructive_compiler_step
        from conxa_compile.editor.step_view import skill_step_for_destructive_check
        from conxa_compile.policy.bundle import get_policy_bundle

        skill = read_skill(skill_id)
        if not skill:
            return
        steps = (skill.get("skills") or [{}])[0].get("steps") or []
        policy = get_policy_bundle().data
        # EXEC-38: recurse into for_each loop bodies — a destructive step buried inside a loop
        # is exactly the case this gate exists to catch (the row it targets changes every
        # iteration), so a top-level-only walk would let it reach a customer install unconfirmed.
        flat: list[tuple[str, dict]] = []
        for i, step in enumerate(steps):
            if not isinstance(step, dict):
                continue
            flat.append((f"step {i + 1}", step))
            body = ((step.get("for_each") or {}).get("steps")) if isinstance(step.get("for_each"), dict) else None
            if isinstance(body, list):
                for j, sub in enumerate(body):
                    if isinstance(sub, dict):
                        flat.append((f"step {i + 1}'s loop body, step {j + 1}", sub))
        for label, step in flat:
            view = skill_step_for_destructive_check(step)
            if not destructive_compiler_step(view, policy):
                continue
            eb = step.get("entity_binding") if isinstance(step.get("entity_binding"), dict) else {}
            if eb.get("container_selector") and not eb.get("confirmed"):
                raise _CommandError(
                    "irreversible_step_requires_confirmed_entity_binding",
                    f"Skill {skill_slug!r} {label} is a destructive action inside a "
                    "repeating row/list, but its entity binding was never confirmed in the "
                    "editor. Confirm the binding before publishing.",
                )

    def _require_proof_for_irreversible(self, skill_id: str, skill_slug: str) -> None:
        """Proof of Done publish rule: a step that cannot be undone (a delete, a send, a payment) must have a
        completion check that was either shown to work in a passing test or agreed to by the author in chat. Without
        one the run could only ever say "couldn't confirm" at the one moment it matters, so it cannot reach a customer.

        Only a pack that carries completion checks at all is held to this. A pack compiled before they existed has
        nothing to confirm; recompiling it gives it checks, and from then on the rule applies."""
        from conxa_compile.conversation import clarify
        from conxa_core.storage.json_store import read_skill

        skill = read_skill(skill_id)
        if not skill:
            return
        unproven = clarify.irreversible_without_proof(skill)
        if not unproven:
            return
        steps = clarify._steps(skill)
        keys = clarify.step_keys(steps)
        names = [clarify.step_name(steps[keys.index(k)]) for k in unproven[:3]]
        more = f" and {len(unproven) - 3} more" if len(unproven) > 3 else ""
        raise _CommandError(
            "irreversible_step_requires_proof",
            f"Skill {skill_slug!r} can\u2019t be published yet. \u201c{names[0]}\u201d{(', ' + ', '.join(f'“{n}”' for n in names[1:])) if len(names) > 1 else ''}{more} "
            "can\u2019t be undone, and nothing has shown how to tell it worked. Answer \u201cHow can we tell it worked?\u201d in the "
            "workflow\u2019s conversation, or test it all the way through, then publish again.",
        )

    def cmd_build_skill_package(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Build one workflow's compiled skill into the shared local package
        directory. Scoped to that one workflow — a sibling workflow that isn't
        compiled, edited, or tested yet never blocks this build."""
        from conxa_compile.skill_package_builder import build_skill_package

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        display_name = str(payload.get("display_name") or "").strip() or None
        version = str(payload.get("version") or "0.1.0")
        skill_slug = str(payload.get("skill_slug") or "").strip()
        only_workflow_id = None
        if skill_slug:
            only_workflow_id = self._resolve_workflow_by_skill_slug(workspace_id, skill_slug).id
        if not payload.get("for_test"):
            # A release build packs approved workflows; "Ask me" can reopen questions on an approved one.
            from conxa_core.storage.workflow_store import list_workflows

            self._require_no_unanswered_questions(
                [w for w in list_workflows(workspace_id) if only_workflow_id in (None, w.id)])
        return build_skill_package(
            workspace_id,
            company_name=display_name,
            version=version,
            only_workflow_id=only_workflow_id,
            realtime_sink=_event_sink(rid),
            # A test build (for_test) isn't a release: it doesn't need the approval that the
            # publish/installer paths require, because testing comes before approving.
            require_signed_off=not bool(payload.get("for_test")),
        )

    def cmd_publish_skill_pack(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Publish ONE skill's release to Conxa Cloud — the primary, mandatory
        release-management action. Skill Pack Publishing owns version history,
        release notes, and publishing limits per skill; Build Installer (below)
        becomes a secondary, advanced action that requires a release to already
        exist.

        Skill-scoped: publishes only the one workflow named by skill_slug. A
        sibling workflow's compile/test/sign-off status is never checked and
        its files are never uploaded."""
        from services import attribution
        from conxa_core.storage.skill_pack_store import get_skill_pack
        from conxa_core.workspace import workspace_dir_slug

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        pack = get_skill_pack(workspace_id)
        if pack is None:
            raise _CommandError("skill_pack_not_found", f"No skill pack built yet for workspace {workspace_id}")
        skill_slug = str(payload.get("skill_slug") or "").strip()
        if not skill_slug:
            raise _CommandError("invalid_input", "skill_slug is required")
        workflow = self._resolve_workflow_by_skill_slug(workspace_id, skill_slug)
        skill_slug = workflow.slug
        if not workflow.skill_id:
            raise _CommandError("workflow_uncompiled", f"Workflow {skill_slug!r} is not compiled yet")
        from conxa_compile.practice import replay

        if replay.is_demo(workflow):
            raise _CommandError("practice_workflow", "This is a practice workflow, made on the practice company, so it can’t be approved or published. Record your own workflow to publish.")

        self._require_no_unanswered_questions([workflow])

        # PROD-3: patch_gate only fires on an edit — this is the check that actually blocks a
        # release. A destructive step whose compile-time-detected entity binding is still
        # unconfirmed must never reach a real customer's machine.
        self._require_confirmed_entity_bindings(workflow.skill_id, skill_slug)
        # Proof of Done: a step that can't be undone must have a completion check someone tested or agreed to.
        self._require_proof_for_irreversible(workflow.skill_id, skill_slug)

        company_slug = workspace_dir_slug(workspace_id)
        version = _validate_release_version(payload.get("version"))
        release_notes = _validate_release_notes(payload.get("release_notes"))

        # Invariant: auth.json must never leave the machine, including via publish.
        from conxa_core.config import settings as _settings
        skill_pack_dir = Path(_settings.data_dir) / "skill-packs" / company_slug
        if skill_pack_dir.exists() and any(skill_pack_dir.rglob("auth.json")):
            raise _CommandError(
                "auth_file_in_build_input",
                "Refusing to publish: auth.json found under the built skill pack.",
            )

        from conxa_core.storage.group_store import get_group
        from services import studio_sync

        group = get_group(workflow.group_id) if workflow.group_id else None
        sink = _event_sink(rid)
        publish_info = self._publish_skill_pack(
            company_slug=company_slug,
            company_name=pack.display_name,
            skill_slug=skill_slug,
            version=version,
            release_notes=release_notes,
            group_id=attribution.cloud_group_id(workflow.group_id),
            workflow_id=workflow.id,
            group_name=group.name if group else "",
            workflow_name=workflow.name,
            tests_passed=workflow.last_test_status == "passed",
            skill_sha=studio_sync.skill_sha(workflow),
            recording_duration_seconds=workflow.recording_duration_seconds,
            sink=sink,
        )
        if not publish_info:
            raise _CommandError(
                "cloud_publish_failed",
                "Skill pack publish did not complete. Check your Conxa Cloud connection and sign-in.",
            )
        self._sync_app_graphs_quietly(workspace_id)
        return publish_info

    def cmd_list_skill_pack_versions(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Release history for ONE skill on the Skill Pack Publishing / Release
        Center page — version, release notes, publish timestamp, and the
        current stable release, all scoped to this skill's own history."""
        generation, company_slug = self._resolve_release_company(payload)
        skill_slug = _safe_id(str(payload.get("skill_slug") or ""), "skill_slug")
        return self._cloud_json(
            f"/api/v1/workflows/{generation}/skill-packs/versions?skill_slug={quote(skill_slug)}"
        )

    def _resolve_release_company(self, payload: dict[str, Any]) -> tuple[str, str]:
        """Shared by every Release Center RPC handler below: resolve
        (installer_generation, company_slug) for cloud API calls. company_slug
        is now derived from workspace_id via workspace_dir_slug."""
        from conxa_core.storage.skill_pack_store import get_skill_pack
        from conxa_core.workspace import workspace_dir_slug

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        pack = get_skill_pack(workspace_id)
        if pack is None:
            raise _CommandError("skill_pack_not_found", f"No skill pack built yet for workspace {workspace_id}")
        company_slug = workspace_dir_slug(workspace_id)
        return self._installer_generation(), company_slug

    def cmd_release_preview(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Everything the Release Center needs to show before the user clicks
        Publish: proposed vs. previous version, deterministic diff, artifact hash,
        and whether the candidate is a duplicate or a no-op republish. Reads the
        already-built pack exactly as ``cmd_publish_skill_pack`` would upload it —
        read-only, no mutation — so nothing shown here can drift from what
        actually gets recorded on Publish. Scoped to one skill: only that
        skill's own files are read, against only that skill's own previous
        version."""
        generation, company_slug = self._resolve_release_company(payload)
        skill_slug = _safe_id(str(payload.get("skill_slug") or ""), "skill_slug")
        files = self._collect_skill_pack_files(company_slug, skill_slug)
        body = {
            "version": str(payload.get("version") or ""),
            "skill_slug": skill_slug,
            "group_id": self._skill_group_id(company_slug, skill_slug),
            "files": files,
        }
        return self._cloud_json(
            f"/api/v1/workflows/{generation}/releases/preview", method="POST", body=body
        )

    def cmd_release_detail(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        generation, company_slug = self._resolve_release_company(payload)
        version = _safe_id(str(payload.get("version") or ""), "version")
        skill_slug = _safe_id(str(payload.get("skill_slug") or ""), "skill_slug")
        return self._cloud_json(
            f"/api/v1/workflows/{generation}/releases/{quote(version)}?skill_slug={quote(skill_slug)}"
        )

    def cmd_release_diff(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Deterministic diff for an already-published release, against the
        release immediately preceding it in this same skill's own history —
        used by the Release History detail view ("what changed in this
        version")."""
        generation, company_slug = self._resolve_release_company(payload)
        version = _safe_id(str(payload.get("version") or ""), "version")
        skill_slug = _safe_id(str(payload.get("skill_slug") or ""), "skill_slug")
        return self._cloud_json(
            f"/api/v1/workflows/{generation}/releases/{quote(version)}/diff"
            f"?skill_slug={quote(skill_slug)}"
        )

    def _answer_agent_span(self, span: dict[str, Any], content: list[Any], workflow_id: str = "") -> dict[str, Any]:
        """Engine v2 C4: Studio's stand-in for the MCP agent on an agent_span, one action per call. Metered exactly
        like every other Human Edit vision call (`usage_class="ai_credits"`, no new entitlement surface). Tries the
        text-model route first and falls back once to the vision route on a provider-side failure. The answer is
        held to what the runtime will accept
        (`check_span_answer`) and every refusal is counted in the workflow's model ledger; a model that cannot
        answer gives the span up with a reason."""
        from conxa_compile.llm import model_ledger
        from conxa_compile.llm.client import call_llm
        from conxa_core import llm as core_llm
        from conxa_core.config import settings as _settings
        from services.llm_proxy_client import CloudUnreachable, EntitlementBlocked, QuotaExceeded

        self._install_proxy_router(usage_class="ai_credits")

        context_text, image = _review_context_from_content(content)
        schema_note = (
            f"\n\nWhen you send done, include \"answer\": a JSON object matching this schema:\n{json.dumps(span['answer_schema'])}"
            if span.get("answer_schema") else ""
        )
        payload: dict[str, Any] = {"user_text": f"{context_text}{schema_note}"}
        if image:
            payload["image_base64"], payload["image_mime"] = image
        timeout_ms = _settings.llm_vision_timeout_ms
        try:
            data = call_llm("agent_span", payload, timeout_ms)
        except (QuotaExceeded, EntitlementBlocked):
            raise
        except CloudUnreachable:
            data = core_llm.get_router().route_vision("agent_span", payload, timeout_ms)
        report: dict[str, Any] = {}
        action = check_span_answer(data, span, report)
        if report and workflow_id:
            model_ledger.append(_settings.data_dir / "workflows" / workflow_id, model_ledger.entry("agent_span", report))
        return action

    def _answer_popup_choice(self, fork: dict[str, Any], content: list[Any]) -> str:
        """EXEC-49 P5: Studio's stand-in for the MCP client when the runtime puts a popup the workflow was
        never taught to its caller. Same metering and route as `_answer_agent_span`. It can only name one of
        the buttons the runtime offered (or stop); when it cannot tell, it stops. Anything else raises, and
        the test fails loudly rather than guessing."""
        from conxa_compile.llm.client import call_llm
        from conxa_core import llm as core_llm
        from conxa_core.config import settings as _settings
        from services.llm_proxy_client import CloudUnreachable, EntitlementBlocked, QuotaExceeded

        self._install_proxy_router(usage_class="ai_credits")

        ids = [c["id"] for c in fork.get("choices") or []]
        schema = {"type": "object", "properties": {"choice": {"type": "string", "enum": ids}}, "required": ["choice"]}
        context_text, image = _review_context_from_content(content)
        payload: dict[str, Any] = {"user_text": (
            "A popup this workflow was never taught about appeared during a test run. Choose the one button that "
            "best serves what the user is trying to get done. If you cannot tell which is right, choose "
            f"\"__stop__\".\n\nYour answer must be a JSON object matching this schema:\n{json.dumps(schema)}\n\n{context_text}"
        )}
        if image:
            payload["image_base64"], payload["image_mime"] = image

        timeout_ms = _settings.llm_vision_timeout_ms
        try:
            data = call_llm("popup_choice", payload, timeout_ms)
        except (QuotaExceeded, EntitlementBlocked):
            raise
        except CloudUnreachable:
            data = core_llm.get_router().route_vision("popup_choice", payload, timeout_ms)

        if not isinstance(data, dict):
            raise RuntimeError("The popup answerer returned no usable response.")
        errors = _validate_answer_schema(data, schema)
        if errors:
            raise RuntimeError(f"The popup answer did not match the offered buttons: {'; '.join(errors)}")
        return str(data["choice"])

    def cmd_test_workflow(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Run a workflow end-to-end against the local Conxa runtime.

        Validates the workflow is compiled, stages the workspace's built skill pack
        and this workflow's captured auth session into a local test runtime, then
        calls the shared MCP runtime's ``execute_skill`` tool over stdio.
        """
        from conxa_compile.conxa_runtime import (
            RuntimeToolError,
            _bootstrap_app_dir,
            ensure_chromium_installed,
            ensure_test_sandbox,
            stale_app_layer_files,
            resolve_runtime_dir,
            sync_skill_pack,
        )
        from conxa_compile.runtime_tool import call_runtime_tool
        from conxa_core.config import settings as _settings
        from conxa_core.storage.skill_pack_store import get_skill_pack
        from conxa_core.storage.workflow_store import (
            get_workflow,
            set_workflow_test_error,
            set_workflow_test_result,
        )

        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        inputs = payload.get("inputs") if isinstance(payload.get("inputs"), dict) else {}
        # BUILD-40: options for the conversation's test run. All optional and all off by default, so
        # every older caller (the group page, the copilot's verify) behaves exactly as before.
        #   guard        — pause before the first step that can't be undone (RT-9) instead of running it
        #   _phase_hook  — called with each runtime test_phase entry (step starts, with names)
        #   _guard_hook  — called when the guard pauses; returns "run_rest" or "end_here"
        #   _review_hook — called with a confirm-only agent-span request (or a button the runtime wants a yes for);
        #                  returns True (yes) or False (no)
        # The hooks are Python callables an in-process caller passes; a JSON caller cannot supply them.
        guard_requested = bool(payload.get("guard"))
        _hook = lambda name: payload.get(name) if callable(payload.get(name)) else None  # noqa: E731
        phase_hook, guard_hook, review_hook = _hook("_phase_hook"), _hook("_guard_hook"), _hook("_review_hook")
        fork_hook = _hook("_fork_hook")  # called with a popup-decision question; returns a choice id
        use_ai = payload.get("use_ai", True) is not False  # off: an agent span ends the test ("passed up to here") instead of asking the model

        workflow = get_workflow(workflow_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", f"No workflow {workflow_id}")
        if not workflow.skill_id:
            raise _CommandError("workflow_not_compiled", "Compile this workflow before testing.")
        # Every caller (Publish page, group page, the conversation, re-record replay, copilot verify) runs
        # through here, so this is where an unanswered question blocks a test.
        self._require_no_unanswered_questions([workflow])
        if workspace_id == LOCAL_WORKSPACE_ID:
            # Build a fresh test copy first when it is stale or lacks this workflow, as the conversation's Test does,
            # so the Publish and group pages' Run test behave the same (BUILD-104 (3)).
            self._tf_ensure_built(workflow, rid)
        pack = get_skill_pack(workspace_id)
        if pack is None or pack.build is None:
            raise _CommandError("skill_package_not_built", "Build the skill package before testing its workflows.")
        # Backend mirror of the UI's isStaleTest guard (PluginWorkflowTests.tsx) — edited_at is
        # bumped on every skill.json write (json_store.write_skill → invalidate_workflow_test_by_skill),
        # so this catches edits made after the last build regardless of which caller skipped the
        # UI check (a state race, a non-UI caller, etc).
        if workflow.edited_at is not None and workflow.edited_at > pack.build.last_built_at:
            raise _CommandError(
                "workflow_stale",
                "This workflow was edited after the last build. Rebuild the skill package before testing.",
            )
        from handlers.test_flow import STALE_CODE_NOTICE, _built_package_has, stale_studio_code

        # Otherwise the runtime answers "Skill not found: <slug>. Call list_skills." (WF-5 5.1).
        if not _built_package_has(pack.build.output_path, workflow.slug):
            raise _CommandError(
                "workflow_not_built",
                f"“{workflow.name}” isn’t in the test copy yet. Test it from its conversation; that builds a fresh copy first.",
            )

        sink = _event_sink(rid)
        # Diagnostic timing: each _mark() call reports elapsed time since this test started, so a
        # slow "Run Test" click can be broken down into real numbers (sandbox stage vs. skill-pack
        # sync vs. the runtime's own Chromium-launch phases) instead of one opaque wait. [runtime]
        # marks relay test_phase log entries server.js emits — see runtime_tool.py's phase_sink.
        _t0 = time.monotonic()

        def _mark(message: str) -> None:
            sink({"kind": "workflow_test", "message": f"{message} (t+{time.monotonic() - _t0:.1f}s)"})

        def _phase_sink(entry: dict[str, Any]) -> None:
            if phase_hook is not None:
                try:
                    phase_hook(entry)
                except Exception:  # noqa: BLE001 — a progress mirror must never break the run
                    pass
            _mark(f"[runtime] {entry.get('phase', '?')} (+{entry.get('ms', 0) / 1000:.1f}s in-runtime)")
            # EXEC-35: run_id first appears here (relayed from server.js's test_phase log lines),
            # seconds before call_runtime_tool returns — capture it so cmd_cancel_test_workflow has
            # something to target, and honor a cancel click that arrived before it was known.
            run_id = entry.get("run_id")
            if not run_id:
                return
            with _test_run_lock:
                tracked = _active_test_runs.get(workflow_id)
                # A resume after a pause is a new run; the failure is filed under the latest one.
                if tracked is None or tracked.get("run_id") == run_id:
                    return
                tracked["run_id"] = run_id
                pending_cancel = tracked.get("cancel_requested", False)
            if pending_cancel:
                _cancel_active_test_run(workflow_id)

        _mark(f"Preparing test for {workflow.name!r}…")
        if stale_studio_code():
            _mark(STALE_CODE_NOTICE)

        # BUILD-26 (a2): captured from _phase_sink as soon as the run's own test_phase log line
        # reports it — the same run_id the runtime files failure evidence under
        # (runs/{run_id}/_evidence/, see failure_response.js) and conxa_compile/editor/evidence.py
        # resolves. Persisted below regardless of pass/fail/error so a re-opened Human Edit page
        # can still point the copilot at the run that just happened.
        _test_run_id: str | None = None

        is_frozen = getattr(sys, "frozen", False)

        runtime_dir = resolve_runtime_dir()
        if runtime_dir is None:
            message = (
                "Conxa runtime not found. Run dependency bootstrap so Build Studio downloads it."
                if is_frozen
                else "Local dev runtime not built yet. Run scripts\\build-runtime-local.ps1 first "
                "(writes into deps\\conxa-runtime\\, same place a download would)."
            )
            raise _CommandError("runtime_not_found", message)

        from conxa_core.workspace import workspace_dir_slug
        company = workspace_dir_slug(workspace_id)

        data_dir = Path(_settings.data_dir)
        source_dir = data_dir / "skill-packs" / company
        if not source_dir.is_dir():
            raise _CommandError(
                "skill_pack_not_built",
                f"Built skill pack not found: skill-packs/{company}. Run Build Skill Package again.",
            )
        # Same idea as the workflow_stale guard above, for the group's sign-in setup: the sandbox
        # tests the BUILT pack, so a group changed since (a re-Connected app, a learned sign-in
        # definition) must be rebuilt in first — see _sign_in_setup_drift.
        try:
            built_pack_json = json.loads((source_dir / "pack.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            built_pack_json = {}
        drift = _sign_in_setup_drift(workflow, built_pack_json)
        if drift:
            raise _CommandError("sign_in_setup_stale", drift)

        try:
            # ── Assemble (or refresh) the customer-faithful sandbox ───────────
            # sandbox/.conxa/ mirrors ~/.conxa/ on a real install; sandbox/data/
            # mirrors ~/AppData/Roaming/Conxa. The sandbox is persistent: the exe
            # and conxa-app are only re-staged when a new version appears in deps/
            # (a download in Production; scripts/build-runtime-local.ps1 /
            # build-app-local.ps1 writing there directly in Dev).
            _mark("Preparing test sandbox…")
            app_dir = _bootstrap_app_dir()
            conxa_dir, test_data_dir = ensure_test_sandbox(runtime_dir, app_dir)
            # A test run reports as this computer. With an id of its own the sandbox was a computer nobody had signed
            # in on, and the audit page named nobody (BUG-58).
            from conxa_compile import computer_runtime as _cr

            (test_data_dir / "identity").mkdir(parents=True, exist_ok=True)
            (test_data_dir / "identity" / "install_id").write_text(_cr.install_id(_cr.home() / "data"), encoding="utf-8")
            # One env for every call about this run: runtime_tool keeps one process per env.
            run_env = {"CONXA_DATA_DIR": str(test_data_dir), **_TEST_RUN_ENV}
            stale = stale_app_layer_files(conxa_dir)
            if stale:
                # Dev only. The test would run an older engine than the code on this computer, and a pass or fail
                # would say nothing about the latest edits.
                _mark(f"This test runs an older copy of the test engine than your code ({', '.join(stale[:4])}"
                      f"{' …' if len(stale) > 4 else ''}). Run scripts\\build-app-local.ps1 to test your latest changes.")

            with _test_run_lock:
                _active_test_runs[workflow_id] = {
                    "run_id": None,
                    "cancel_requested": False,
                    "runtime_dir": runtime_dir,
                    "conxa_dir": conxa_dir,
                    "env": run_env,
                }

            if not (conxa_dir / "conxa-app" / "current" / "server.js").is_file():
                message = (
                    "Conxa app layer not found. Run dependency bootstrap so Build Studio downloads it."
                    if is_frozen
                    else "Local dev app layer not built yet. Run scripts\\build-app-local.ps1 first "
                    "(writes into deps\\conxa-app\\, same place a download would)."
                )
                raise _CommandError("runtime_app_not_built", message)

            try:
                from conxa_core.storage.json_store import read_skill as _read_skill_for_caps

                _doc = _read_skill_for_caps(workflow.skill_id) or {}
                _needed = capabilities_needed(((_doc.get("skills") or [{}])[0] or {}).get("steps") or [])
            except Exception:  # noqa: BLE001 -- the check is a courtesy; never fail a test over reading it
                _needed = set()
            _missing = sorted(c for c in _needed if not _app_layer_supports(conxa_dir, c))
            if _missing:
                raise _CommandError(
                    "engine_too_old",
                    "This workflow reads values or skips steps by input, which the installed Conxa engine "
                    f"doesn\u2019t support yet ({', '.join(_missing)}). Update the app layer, then test again.",
                )

            _mark("Staging skill pack for the runtime…")
            sync_skill_pack(company, source_dir, conxa_dir, data_dir=test_data_dir)
            _no_demo_tracking(workflow, conxa_dir / "skill-packs" / company / "pack.json")
            # A Run Test signs in with the builder bucket. An engine that predates the buckets gets one file per app.
            bucketed = _app_layer_supports(conxa_dir, "session_buckets")
            _stage_runtime_auth(workflow, company, test_data_dir, bucketed=bucketed)

            # Chromium is junctioned/symlinked into conxa_dir by ensure_test_sandbox.
            # Still call ensure_chromium_installed to download on first use; after that
            # it's a no-op (fast binary check). Always use the shared deps/chromium so
            # both frozen and dev point at the same managed revision.
            browsers_dir = _bootstrap_pkg.chromium_dir()
            ensure_chromium_installed(
                browsers_dir,
                runtime_dir,
                log_sink=lambda msg: _mark(msg),
            )

            _mark(f"Running {workflow.name!r}…")
            run_args: dict[str, Any] = {
                "skill": workflow.slug,
                "company": company,
                # Where an "Always send this file" file is goes to the run only, never into the stored test values (PG-20).
                "inputs": _with_recorded_files(workflow.skill_id, inputs),
                "watch": not bool(payload.get("headless")),
                # A missing sign-in must fail this test now, not detach and start a run later that
                # nothing is waiting on (AUTH-4) — Studio's own group-auth gate has already run.
                "wait_for_auth": False,
            }
            if bucketed:
                run_args["_bucket"] = "builder"
            # A sign-in page met at the start or mid-run: the engine unlocks the page, waits for the person to sign in
            # and carries on in this same call. An older engine ignores the argument and ends the test as before.
            sign_in_here = _app_layer_supports(conxa_dir, "sign_in_here")
            if sign_in_here:
                run_args["_sign_in_here"] = True
            previewed = False
            # Replay up to a step and park there (re-recording from it). The engine must know the argument:
            # an older one would ignore it and run the whole workflow.
            stop_before = payload.get("stop_before_step")
            if isinstance(stop_before, int) and not isinstance(stop_before, bool) and stop_before >= 0:
                if not _app_layer_supports(conxa_dir, "stop_before"):
                    raise _CommandError("engine_too_old", "The installed Conxa engine can\u2019t stop at a step yet. Update the app layer, then try again.")
                run_args["_stop_before_step"] = stop_before
            if guard_requested:
                if _app_layer_supports(conxa_dir, "test_guard"):
                    run_args["_pause_before_irreversible"] = True
                    skip = [str(k) for k in payload.get("guard_skip") or [] if k]
                    if skip:
                        run_args["_guard_skip"] = skip   # steps the person said to go ahead on (an older engine ignores it and pauses: safe)
                else:
                    # An engine that predates the guard would ignore the argument and run the
                    # irreversible steps for real. Preview instead: every step is resolved, the ones
                    # that can't be undone are checked but never acted on.
                    run_args["dry_run"] = True
                    previewed = True
                    _mark("This engine predates the test guard — previewing instead: steps that can't be undone are checked but not run.")
            # EXEC-49 P5: "let AI answer" also lets Studio's model stand in for the MCP client on a popup the
            # workflow was never taught. An engine that doesn't know the argument would ignore it, so ask first.
            # With it off (the default), a person watching the test is asked in a card instead, never a model (owner
            # decision 2026-11-24, BUILD-117 (4)).
            popup_answerer = None
            if (use_ai or fork_hook is not None) and _app_layer_supports(conxa_dir, "answer_popups"):
                run_args["answer_popups"] = True
                popup_answerer = self._answer_popup_choice if use_ai else None
            result = call_runtime_tool(
                runtime_dir, "execute_skill", run_args,
                conxa_dir=conxa_dir,
                env=run_env,
                phase_sink=_phase_sink,
                **({"timeout_s": 1800} if sign_in_here else {}),  # the person may take minutes to sign in
            )
            # No MCP agent is present in a Studio test run to answer an agent span's park/resume
            # request — Studio answers it itself through the metered cloud proxy and resumes, exactly
            # like a real agent would. Bounded (not `while True`) so a misbehaving answerer fails the
            # test loudly instead of looping forever holding the parked browser/host-lock open.
            result, stopped_at_guard = _drive_runtime_pauses(
                result, run_args,
                call=lambda args: call_runtime_tool(
                    runtime_dir, "execute_skill", args, conxa_dir=conxa_dir,
                    env=run_env, phase_sink=_phase_sink),
                cancel_run=lambda run_id: call_runtime_tool(
                    runtime_dir, "cancel_execution", {"run_id": run_id}, conxa_dir=conxa_dir,
                    env=run_env),
                guard_hook=guard_hook, review_hook=review_hook,
                guard_requested=guard_requested, previewed=previewed, mark=_mark, fork_hook=fork_hook,
                answer_popup=popup_answerer,
                # Engine v2 C4: an agent_span is answered by Studio's own model, only with "let AI answer" on.
                answer_span=(lambda span, content: self._answer_agent_span(span, content, workflow_id))
                if use_ai and _app_layer_supports(conxa_dir, "agent_span_v2") else None,
            )
            _mark("Runtime call finished")
        except (RuntimeToolError, RuntimeError) as exc:
            # Read before `finally` pops the tracked entry below.
            with _test_run_lock:
                tracked = _active_test_runs.get(workflow_id)
                _test_run_id = tracked.get("run_id") if tracked else None
            message = str(exc)
            set_workflow_test_error(
                workflow_id, message,
                inputs=_redact_sensitive_test_inputs(workflow.skill_id, inputs),
                run_id=_test_run_id,
            )
            raise _CommandError("workflow_test_failed", message, run_id=_test_run_id) from exc
        finally:
            with _test_run_lock:
                tracked = _active_test_runs.pop(workflow_id, None)
                if _test_run_id is None and tracked is not None:
                    _test_run_id = tracked.get("run_id")

        if stopped_at_guard is not None:
            # The person ended the test before a step that can't be undone (or declined its
            # confirmation). Nothing real happened past this point, and it is NOT a pass: the last
            # real result is left untouched, like a cancel.
            sink({"kind": "workflow_test", "message": f"Test ended before {stopped_at_guard.get('step_intent') or 'a step that can’t be undone'}."})
            return {
                "status": "stopped_at_guard", "message": "Ended before a step that can't be undone.",
                "company": company, "skill": workflow.slug, "run_id": _test_run_id,
                "stopped_at": stopped_at_guard["step_index"], "stopped_intent": stopped_at_guard.get("step_intent"),
                "declined": bool(stopped_at_guard.get("declined")),
                "after_confirmed": bool(stopped_at_guard.get("after_confirmed")),
            }

        stopped_step = _extract_stopped_at(result)
        if stopped_step is not None:
            # Parked exactly where asked, nothing at or after that step has run. Not a pass and not a failure:
            # the last real test result is left alone, and the parked page is the caller's to use.
            sink({"kind": "workflow_test", "message": f"Stopped before {stopped_step['step_intent'] or 'the chosen step'}."})
            handed_off = None
            if payload.get("handoff_park"):
                # Re-record from this step: let the runtime go of the parked page without closing it, so
                # the recorder can take it over (runtime/app/server.js, _handoff_park).
                try:
                    released = call_runtime_tool(
                        runtime_dir, "execute_skill",
                        {k: run_args[k] for k in ("skill", "company", "inputs", "watch", "wait_for_auth", "_bucket") if k in run_args} | {"_handoff_park": True},
                        conxa_dir=conxa_dir, env=run_env, phase_sink=_phase_sink)
                except (RuntimeToolError, RuntimeError) as exc:
                    raise _CommandError("handoff_failed", f"Could not hand the page over: {exc}") from exc
                handed_off = _extract_handed_off(released)
                if handed_off is None:
                    raise _CommandError("handoff_failed", _runtime_result_text(released) or "The page could not be handed over.")
            return {
                "status": "stopped_at_step", "message": "Stopped at the chosen step.", "company": company,
                "skill": workflow.slug, "run_id": stopped_step["run_id"] or _test_run_id,
                "stopped_at": stopped_step["step_index"], "stopped_intent": stopped_step["step_intent"],
                **({"handed_off_run_id": handed_off} if handed_off else {}),
            }

        message = _runtime_result_text(result)
        expired = _extract_session_expired(result)
        if expired is not None:
            # Paused, not failed: nothing in the workflow is wrong, so the last real test result stays
            # as it was and nothing downstream (auto-fix) tries to "repair" a login.
            sink({"kind": "workflow_test", "message": message})
            return {"status": "needs_sign_in", "message": message, "company": company, "skill": workflow.slug,
                    "run_id": _test_run_id, "failed_at": expired["step_index"], "expired_apps": expired.get("apps") or []}
        couldnt_run = _extract_couldnt_run(result)
        if couldnt_run is not None:
            # Not a test result: the test browser could not be trusted, which says nothing about the workflow. The last
            # real result stays, and nothing downstream (auto-fix) tries to "repair" a window.
            sink({"kind": "workflow_test", "message": message})
            return {"status": "couldnt_run", "message": message, "company": company, "skill": workflow.slug,
                    "run_id": _test_run_id, "cause": couldnt_run["kind"], "failed_at": couldnt_run["step_index"]}
        if previewed and message.startswith("Dry run complete"):
            # A preview proves every target is still findable, but it never ran the irreversible
            # steps, so it must not count as a passing test.
            sink({"kind": "workflow_test", "message": message})
            return {"status": "previewed", "message": message, "company": company, "skill": workflow.slug, "run_id": _test_run_id}
        outcome, proof_steps = runtime_outcome(result, message)
        if outcome not in ("done", "done_please_check", "submitted"):
            failure = message or "Runtime test failed without a result message."
            # EXEC-35: a user-initiated cancel (see cmd_cancel_test_workflow) isn't a real
            # pass/fail signal — don't clobber the last real test result with it.
            if failure.startswith("Execution cancelled"):
                sink({"kind": "workflow_test", "message": failure})
                return {
                    "status": "cancelled", "message": failure, "company": company,
                    "skill": workflow.slug, "run_id": _test_run_id,
                }
            unsure = outcome if outcome in ("couldnt_confirm", "partly_done") else None
            set_workflow_test_error(
                workflow_id, failure,
                inputs=_redact_sensitive_test_inputs(workflow.skill_id, inputs),
                run_id=_test_run_id, outcome=unsure,
            )
            audit_wf(self, "test_finished", workflow, outcome=unsure or "failed", skill_sha=_skill_sha(workflow))
            raise _CommandError("workflow_test_failed", failure, run_id=_test_run_id, outcome=unsure)

        # "Submitted" (the app took the work but nothing could show it finished) and "Done, please check" (some step's
        # result was not proven) are not passes: the workflow stays "not tested yet" (Approve stays closed) until the
        # person says they looked at the result. What was left unproven is kept with the outcome, so it survives the card.
        unconfirmed = outcome in ("submitted", "done_please_check")
        audit_wf(self, "test_finished", workflow, outcome="unconfirmed" if unconfirmed else "passed",
                       skill_sha=_skill_sha(workflow))
        set_workflow_test_result(
            workflow_id, status="never" if unconfirmed else "passed",
            inputs=_redact_sensitive_test_inputs(workflow.skill_id, inputs),
            run_id=_test_run_id,
        )
        if unconfirmed:
            from conxa_core.storage.workflow_store import set_workflow_test_outcome  # noqa: PLC0415

            set_workflow_test_outcome(workflow_id, {"outcome": outcome, "unproven_steps": unproven_steps(proof_steps, notes_from_message(message)),
                                                    "notes": notes_from_message(message)[:10]})
        sink({"kind": "workflow_test", "message": message})
        # A test's downloads go where a run's do, so the person can open them (T-UX-08).
        kept = copy_saved_files(message, workflow.name or workflow.slug)
        lines = kept.split("\n")
        start = lines.index("Downloaded files:") + 1 if "Downloaded files:" in lines else len(lines)
        saved_files = list(itertools.takewhile(lambda line: line.startswith("  "), lines[start:]))
        return {
            "status": "passed", "message": message, "company": company,
            "saved_files": [line.strip() for line in saved_files],
            "skill": workflow.slug, "run_id": _test_run_id,
            "outputs": outputs_from_message(message),
            # Proof of Done: "done" | "done_please_check" | "submitted", the plain notes behind a
            # "please check", and what each step proved (shown one click down on the test card).
            "outcome": outcome,
            "notes": notes_from_message(message),
            "proof_steps": proof_steps,
            "unproven_steps": unproven_steps(proof_steps, notes_from_message(message)) if unconfirmed else [],
        }

    def cmd_cancel_test_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Cancel an in-progress Run Test (EXEC-35). A workflow with no active test is a
        benign no-op, matching cmd_cancel_recording's tolerance of a stale/already-finished id."""
        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        with _test_run_lock:
            tracked = _active_test_runs.get(workflow_id)
            if tracked is None:
                return {"ok": True}
            tracked["cancel_requested"] = True
            run_id = tracked.get("run_id")
        if run_id:
            _cancel_active_test_run(workflow_id)
        return {"ok": True}

    def cmd_get_usage(self, _payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import urllib.request

        try:
            entitlements = self._cloud_json("/api/v1/entitlements/current")
        except _CommandError as exc:
            entitlements = {
                "entitlements_unavailable": True,
                "error": {"code": exc.code, "message": exc.message},
            }

        try:
            req = urllib.request.Request(f"{self._cloud_api}/api/v1/llm/proxy/usage")
            req.add_header("X-Conxa-Client", os.environ.get("CONXA_PROXY_CLIENT", "build-studio"))
            req.add_header("Authorization", f"Bearer {self._auth_service().get_token()}")
            with urllib.request.urlopen(req, timeout=30) as resp:
                legacy = json.loads(resp.read().decode("utf-8"))
        except Exception:
            legacy = {}
        if "meters" in entitlements:
            return {**entitlements, "legacy_llm_usage": legacy}
        return {**entitlements, "legacy_llm_usage": legacy}

    # ─── helpers ────────────────────────────────────────────────────────────

    def cmd_delete_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.workflow_store import delete_workflow, get_workflow

        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        workflow = get_workflow(workflow_id)
        deleted = bool(delete_workflow(workflow_id))
        if deleted:
            audit_wf(self, "deleted", workflow)
        if deleted and workflow is not None:
            from conxa_compile import own_copies

            own_copies.forget(workflow.slug)
            from conxa_compile.practice import installed as practice, replay

            if replay.is_demo(workflow):   # a company workflow may share a practice workflow's slug
                practice.remove(workflow.slug)
        if deleted and workflow is not None and workflow.skill_id:
            # The compiled skill file stays behind, but the workflow is gone: take its part out of the app maps.
            try:
                from conxa_core.storage.app_graph_store import remove_skill  # noqa: PLC0415

                remove_skill(workflow.skill_id)
            except Exception:  # noqa: BLE001 -- derived data, never worth failing a delete
                pass
        return {"deleted": deleted}

    def cmd_update_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.group_store import get_group
        from conxa_core.storage.workflow_store import get_workflow, save_workflow

        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        workflow = get_workflow(workflow_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", f"No workflow {workflow_id}")
        renamed = False
        if "skill_id" in payload:
            workflow.skill_id = payload["skill_id"]
        if "status" in payload:
            workflow.status = payload["status"]
        if "name" in payload:
            name = str(payload["name"] or "").strip()
            if not name:
                raise _CommandError("invalid_input", "name cannot be empty")
            renamed = name != workflow.name
            workflow.name = name  # slug is frozen at creation — it's the runtime skill key
        if "group_id" in payload:
            group_id = _safe_id(payload["group_id"], "group_id")
            group = get_group(group_id)
            if group is None:
                raise _CommandError("group_not_found", f"No group {group_id}")
            workflow.group_id = group_id
            workflow.status = "ready" if all(a.captured_at for a in group.apps) and group.apps else (
                "needs_auth" if group.apps else workflow.status
            )
        save_workflow(workflow)
        if renamed:
            self._free_archived_name(workflow.name, workflow.id)
            audit_wf(self, "renamed", workflow)
        return {"workflow_id": workflow_id, "skill_id": workflow.skill_id, "status": workflow.status, "group_id": workflow.group_id, "name": workflow.name}

    # ─── recording status ────────────────────────────────────────────────────

    def cmd_get_recording_status(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        session_id = _safe_id(payload.get("session_id"), "session_id")
        sess = _recorder_registry.get(session_id)
        if sess is None:
            raise _CommandError("session_not_found", f"No session {session_id}")
        return sess.status()

    # ─── skill workflow (human edit) ─────────────────────────────────────────

    def cmd_get_skill_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from pathlib import Path
        from conxa_core.config import settings
        from conxa_core.storage.json_store import read_skill
        from conxa_compile.editor.workflow_dto import build_workflow_response

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        document = read_skill(skill_id)
        if document is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        asset_base_url = f"file://{Path(settings.data_dir) / 'skills' / skill_id / 'assets'}"
        return build_workflow_response(skill_id, document, asset_base_url=asset_base_url).model_dump(mode="json")
