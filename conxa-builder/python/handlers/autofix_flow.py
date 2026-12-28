"""After a failed test: looking into it, offering a fix and testing again."""

from __future__ import annotations

import threading
import uuid
from typing import Any, Callable

from conxa_core.redact import is_secret_input
from handlers.protocol import _CommandError, _event_sink
from handlers.test_flow import _autofix_stop, _secret_test_inputs, _thread


def last_test_inputs(workflow: Any) -> dict[str, Any]:
    """The inputs of the workflow's last test, with any secret ones this session still holds."""
    return {**(getattr(workflow, "last_test_inputs", None) or {}), **_secret_test_inputs.get(getattr(workflow, "id", ""), {})}


_DELIBERATE_KINDS = frozenset({"decision_needed", "left_open_unclassified", "couldnt_confirm", "bad_input", "tab_not_found",
                               "dropdown_not_set", "dropdown_needs_choice"})


def _is_deliberate_stop(kind: str | None) -> bool:
    return bool(kind) and (kind in _DELIBERATE_KINDS or str(kind).startswith("fault:"))


def _deliberate_stop_message(facts: dict[str, Any]) -> str:
    """One plain message for a stop the runtime chose on purpose, from the recorded kind, surface and the runtime's
    own sentence. Only a popup the workflow has no answer for ends by asking the person what should happen."""
    from conxa_compile.conversation.failure_summary import summarize

    kind = str(facts.get("kind") or "")
    surface = facts.get("surface") or {}
    title = str(surface.get("title") or "").strip()
    buttons = [str(b) for b in (surface.get("buttons") or []) if b][:4]
    if kind == "decision_needed" and title:
        shown = f"“{title}”" + (f", with the buttons {', '.join(buttons)}," if buttons else ",")
        text = (f"The test stopped on purpose. A popup {shown} was open, and this workflow has no recorded answer for it, "
                "so it did not guess.")
    else:
        text = summarize(str(facts.get("message") or ""), kind)
    if facts.get("took_effect"):
        text += " The step before it had already run, so nothing was repeated."
    if kind in ("decision_needed", "left_open_unclassified"):
        text += " Tell me here what should happen when this shows up, or fix it yourself in Human Edit."
    return text


def _change_title(proposal: dict[str, Any]) -> str:
    if proposal.get("command") == "insert_overlay_branch":
        return "Add a step to dismiss a pop-up"
    if proposal.get("command") == "structural_op":
        return "Change the steps"
    from conxa_compile.editor.copilot_proposals import field_words

    return f"Change {field_words(proposal.get('field'))}"


class AutofixFlowMixin:
    """After a failed test: looking into it, offering a fix and testing again."""

    def cmd_flow_autofix_stop(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        return self.cmd_flow_test_stop(payload, rid)

    def cmd_flow_investigate(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        workflow = self._flow_workflow(payload)
        threading.Thread(target=self._tf_investigate, args=(workflow.id,), daemon=True).start()
        return {"ok": True}

    def _tf_offer_address(self, workflow_id: str, facts: dict[str, Any], sink: Any) -> bool:
        """A failed click that picks the run's item out of a page list is answered by code, with no model: the list
        may simply not show that item, and its address was recorded. True when that card was posted."""
        try:
            from conxa_compile.conversation import harness, thread_store as ts
            from conxa_compile.editor.placeholder_grammar import PLACEHOLDER_RE
            from conxa_compile.compiler.step_key import step_keys
            from conxa_core.storage.json_store import read_skill

            workflow = self._flow_workflow({"workflow_id": workflow_id})
            doc = read_skill(workflow.skill_id) or {}
            steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
            key = facts.get("failed_step_key")
            step = next((s for k, s in zip(step_keys(steps), steps) if k == key), None)
            if step is None:
                return False
            names = [m.strip("{}") for m in PLACEHOLDER_RE.findall(str(step.get("identity_bundle")))]
            if not names:
                return False
            gate = self._thread_context("wf", workflow_id, None)["gate_proposals"]
            found = gate([{"op": "click_to_address", "step_key": key, "name": names[0], "evidence_refs": ["last_test"],
                           "why": "The list on that page only shows some items, so this one may not be in it."}])
            if not found:
                return False
        except Exception:  # noqa: BLE001 -- the ordinary investigation still runs
            return False
        proposal = found[0]
        thread = _thread(workflow_id)
        what = names[0].replace("_", " ")
        value = "" if is_secret_input(names[0]) else str(last_test_inputs(workflow).get(names[0]) or "")
        harness.emit_item(sink, thread, ts.append(thread, "assistant_message", text=(
            f"I looked for “{value}” in the list on that page and it wasn’t there. That list only shows some items. "
            f"I can open the {what} by its address instead.")))
        harness.post_card(
            thread, "pending_change", "open", sink=sink,
            refs={"skill_id": workflow.skill_id, "proposal_id": proposal.get("id"), "step_key": key},
            title=_change_title(proposal), why=proposal.get("why") or "", proposal=proposal,
            preview=proposal.get("preview"), actions=["apply", "dismiss"])
        return True

    def _tf_propose_fix(self, workflow_id: str, sink: Any = None) -> tuple[str, list[dict[str, Any]], Any]:
        """The copilot's plain-words reading of the latest failure, and at most one gated fix proposal —
        its own call and gates. A change only a person can draw (a new element) becomes the same "Open Human Edit"
        link card the chat turn makes; the third item posts it when called (None when none is needed). ("", [], None) when there is
        nothing to read."""
        from conxa_compile.conversation.context_pack import build_context_pack
        from conxa_compile.editor.evidence import EvidenceError, build_evidence_bundle
        from conxa_compile.llm.copilot import _capability_manifest_text, copilot_turn
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        if workflow is None or not workflow.skill_id:
            return "", [], None
        try:
            digest = build_evidence_bundle(workflow.skill_id, run_id=workflow.last_test_run_id, detail="digest")
        except EvidenceError:
            return "", [], None
        facts = self._tf_run_facts(workflow_id)
        known = (f" The runtime recorded the kind of failure as \"{facts['kind']}\"." if facts["kind"] else "") + (
            " The failing step's action may already have taken effect, so it must not be repeated." if facts["took_effect"] else "")
        message = ("The last test failed. In plain, everyday words for a non-technical person, say what went wrong "
                   "(the root cause, from the evidence) and what you would change to fix it. At most three short "
                   "sentences, cause first. Which page the run was on comes from the screenshot and the last address in "
                   "the evidence, not from what the step expected. Then propose at most ONE "
                   "change that is within the allowed change types and that you are confident fixes it. If you are "
                   "unsure, propose nothing: say what you saw and ask how the person would like it fixed. "
                   "State only causes the evidence shows; do not guess at causes it does not. Never write element addresses, "
                   "attribute names, ids or step keys, and never describe your own limits; if a step needs pointing at the "
                   "right thing, say the person can do that in Human Edit. Read the screenshot first. If the app refused "
                   "what was typed, quote its words, say to change that value and test again, propose nothing, and do "
                   "not mention Human Edit." + known)
        pack = build_context_pack(message=message, budget_tokens=12_000, digest=digest,
                                  failure={"last_test": digest.get("last_test"), "runtime_evidence": digest.get("runtime_evidence")})
        user_text = ("Capability manifest — what you may propose and what the runtime does with each step kind:\n"
                     f"{_capability_manifest_text()}\n\n{pack.text}")
        # The page as it was when the step failed: a vision model reads "the button moved" off the screenshot
        # that a text description of the failure can only hint at. None when no failure image was kept.
        shot = (digest.get("runtime_evidence") or {}).get("failure_screenshot_path")
        result = copilot_turn(skill_id=workflow.skill_id, evidence=digest, transcript=[], message=message,
                              on_delta=None, user_text=user_text, screenshot_path=shot)
        ctx = self._thread_context("wf", workflow_id, None)
        proposals = ctx["gate_proposals"]([p for p in result.get("proposals") or [] if isinstance(p, dict)])
        hints = [n for n in result.get("needs_editor") or [] if isinstance(n, dict)]
        post_hint = None
        if hints and sink is not None:
            def post_hint() -> None:  # called by the caller after its Stop check, so Stop leaves nothing behind
                from conxa_compile.conversation import harness

                harness.post_editor_hint_card(_thread(workflow_id), sink, hints[0], digest)
        from conxa_compile.conversation.harness import honest_reply, plain_reply

        # No open question here: a test only ran once every one was answered.
        reply = honest_reply(plain_reply(result.get("reply")), has_change=bool(proposals or hints), has_question=False)
        return reply, proposals[:1], post_hint

    def _tf_investigate(self, workflow_id: str) -> None:
        """Find why the latest test failed and put a fix to the person. Changes nothing itself: the fix is an
        ordinary change card, and pressing Apply on it (or on one made from the person's own words) re-tests."""
        from conxa_compile.conversation import harness, runtime_state, thread_store as ts

        thread = _thread(workflow_id)
        rid = f"investigate_{uuid.uuid4().hex[:10]}"
        sink = _event_sink(rid)
        stop = _autofix_stop.setdefault(workflow_id, threading.Event())
        stop.clear()

        def say(text: str) -> None:
            harness.emit_item(sink, thread, ts.append(thread, "assistant_message", text=text))

        # A deliberate stop (a popup with no recorded answer, a refusal the app showed, a bad input...) is already
        # fully explained by the runtime's own record. There is nothing for a model to guess at, so none is asked:
        # one plain message, and the route comes from the kind, not from model text.
        facts = self._tf_run_facts(workflow_id)
        if _is_deliberate_stop(facts["kind"]):
            reason = _deliberate_stop_message(facts)
            # The same answer is already the last thing on the thread: say nothing twice (BUG-31, BUG-32).
            last = ts.fold(ts.read_raw(thread))[-1:]
            if last and last[0].get("card_type") == "autofix" and last[0].get("state") == "needs_answer" and last[0].get("reason") == reason:
                # Pressing again must never look like nothing happened (T-BUG-31).
                say("That is still the answer just above: " + reason)
                return
            # The app refused the value itself: the card offers another test, never Human Edit.
            refused = {"by_hand": False} if facts["kind"] in ("fault:duplicate", "fault:validation") else {}
            harness.post_card(thread, "autofix", "needs_answer", sink=sink, reason=reason, actions=[], **refused)
            return

        if self._tf_offer_address(workflow_id, facts, sink):
            return

        runtime_state.set_flags(workflow_id, investigating=True)
        card = harness.post_card(thread, "autofix", "running", sink=sink, phase="Finding the cause", actions=["stop"])
        card_id = card["card_id"]

        def end(state: str, **extra: Any) -> None:
            harness.update_card(thread, card_id, sink=sink, state=state, actions=extra.pop("actions", []), **extra)

        try:
            self._install_proxy_router(sink=sink, usage_class="ai_credits", workflow=workflow_id)
            try:
                reply, proposals, post_hint = self._tf_propose_fix(workflow_id, sink)
            except Exception as exc:  # noqa: BLE001 — entitlement/quota/cloud errors end the round cleanly
                return end("failed", reason=str(exc)[:160] or "I couldn’t reach the AI service.", actions=["investigate", "human_edit"])
            if stop.is_set():  # pressed while it was thinking: nothing may be posted after Stop
                return end("stopped", actions=["investigate", "human_edit"])
            # Exactly one thing is said: the model's own reading, or (when it gave none) the plain fallback. Never both.
            if post_hint:
                post_hint()
            if reply:
                say(reply)
            elif not proposals and not post_hint:
                say("I’m not sure how to fix this. Tell me how you’d like it fixed here in the chat, or open Human Edit.")
            if not proposals:
                from conxa_compile.conversation.failure_summary import summarize

                # Lead with the cause in one sentence, so the card is not only "no fix" (UX-14).
                cause = summarize(facts["message"], facts["kind"], facts["candidates"]) if facts["message"] else ""
                return end("no_fix", cause=cause, actions=["investigate", "human_edit"])
            proposal = proposals[0]
            harness.post_card(
                thread, "pending_change", "open", sink=sink,
                refs={"skill_id": self._flow_workflow({"workflow_id": workflow_id}).skill_id, "proposal_id": proposal.get("id"),
                      "step_key": proposal.get("step_key")},
                title=_change_title(proposal), why=proposal.get("why") or "", proposal=proposal, preview=proposal.get("preview"),
                actions=["apply", "dismiss"],
            )
            self._tf_warn_same_weakness(workflow_id, say)
            end("done")
        finally:
            runtime_state.set_flags(workflow_id, investigating=False)

    def _tf_warn_same_weakness(self, workflow_id: str, say: Callable[[str], None]) -> None:
        """A fix for one pop-up that was not there on the second visit says which other steps close a pop-up or banner:
        a test that passes now only because the pop-up was already seen can still fail the same way in a real run."""
        from conxa_compile.conversation.step_naming import is_dismiss_click, step_name
        from conxa_core.storage.json_store import read_skill

        skill_id = self._flow_workflow({"workflow_id": workflow_id}).skill_id
        steps = (((read_skill(skill_id) or {}).get("skills") or [{}])[0].get("steps")) or []
        names = [step_name(s) for s in steps if isinstance(s, dict) and is_dismiss_click(s)]
        if names:
            say("These steps close a pop-up or banner, so they can fail the same way when it does not show up: "
                + ", ".join(names[:5]) + ". Make each one “skip it when it’s not there” in Human Edit.")

    def _tf_retest_after_fix(self, workflow_id: str, sink: Any) -> bool:
        """After a change card is applied: re-test at once, with the guard on, when the workflow's latest test
        failed. Any edit resets ``last_test_status``, so "failed" is read from the newest test card in the thread.
        Returns True when a re-test started; False (and nothing happens) when it did not apply or may not start now."""
        from conxa_compile.conversation import harness, runtime_state, thread_store as ts
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        if workflow is None or not workflow.skill_id or not last_test_inputs(workflow):
            return False
        newest = next((c for c in reversed(ts.fold(ts.read_raw(_thread(workflow_id))))
                       if c.get("kind") == "card" and c.get("card_type") == "test_run"), None)
        if newest is None or newest.get("state") != "failed" or runtime_state.get_flags(workflow_id).get("testing"):
            return False
        from conxa_compile.conversation.lifecycle import lifecycle_for_workflow

        if lifecycle_for_workflow(workflow).get("substate") == "change_pending":
            return False  # the person may press Test themselves, but an automatic re-test waits for the other change
        try:
            self._require_allowed(workflow_id, "test")  # an open question holds it back
        except _CommandError:
            return False
        from conxa_core.storage.json_store import read_skill

        doc = read_skill(workflow.skill_id) or {}
        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        if any(isinstance(s, dict) and s.get("consequence") == "irreversible" for s in steps):
            # A new test would save or send again with the same values (T-BUG-22): the person presses Test, not us.
            harness.log_event(_thread(workflow_id), "Your change is saved. Testing again will save or send again, so "
                              "change the test values first if you need to, then press Test.", glyph="warn", sink=sink)
            return False
        harness.log_event(_thread(workflow_id), "Testing again with your change", glyph="none", sink=sink)
        threading.Thread(target=self._tf_background, args=(workflow_id, last_test_inputs(workflow), True, True), daemon=True).start()
        return True
