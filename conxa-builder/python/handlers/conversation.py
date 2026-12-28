"""Conversation command handlers (BUILD-37): chats, workflow threads, cards and lifecycle.

Thin on purpose — the turn loop is ``conxa_compile/conversation/harness.py``, storage is
``thread_store.py``, state is ``lifecycle.py``. This mixin only wires them to the Backend: it
installs the metered LLM router, builds the per-turn callbacks (digest, gates, card actions),
and turns the proxy's entitlement/quota errors into error cards in the thread.

Every change a card can make goes through a command that already exists
(``cmd_accept_copilot_proposal``, ``cmd_undo_workflow``, ``cmd_create_workflow``) — the thread
never gets a second way to edit a workflow.
"""

from __future__ import annotations

from typing import Any

from handlers.protocol import _CommandError, _event_sink, _safe_id

_THREAD_PAGE = 40


def _thread_id(payload: dict[str, Any], *, old: bool = False) -> str:
    from conxa_compile.conversation import thread_store as ts

    thread_id = str(payload.get("thread_id") or "").strip()
    try:
        kind, _ident = ts.parse_thread_id(thread_id)
    except ts.ThreadIdError as exc:
        raise _CommandError("invalid_input", str(exc)) from exc
    if kind == "ver" and not old:
        raise _CommandError("read_only", "This is an older version. Open the current one to change anything.")
    return thread_id


class ConversationMixin:
    # ── general chats ───────────────────────────────────────────────────────────────────────

    def cmd_chat_list(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import thread_store as ts

        want = bool(payload.get("archived"))
        return {"chats": [c for c in ts.list_chats() if bool(c.get("archived")) == want]}

    def cmd_chat_create(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import thread_store as ts

        return {"chat": ts.create_chat(str(payload.get("title") or "New chat"), str(payload.get("mode") or "plan"))}

    def _chat_flag(self, payload: dict[str, Any], field: str) -> dict[str, Any]:
        from conxa_compile.conversation import thread_store as ts

        chat = ts.set_chat_flag(_safe_id(payload.get("chat_id"), "chat_id"), field, bool(payload.get(field)))
        if chat is None:
            raise _CommandError("chat_not_found", "No such chat.")
        return {"chat": chat}

    def cmd_chat_pin(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        return self._chat_flag(payload, "pinned")

    def cmd_chat_archive(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        return self._chat_flag(payload, "archived")

    def cmd_chat_rename(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import thread_store as ts

        chat = ts.rename_chat(_safe_id(payload.get("chat_id"), "chat_id"), str(payload.get("title") or ""))
        if chat is None:
            raise _CommandError("chat_not_found", "No such chat, or the name was empty.")
        return {"chat": chat}

    def cmd_chat_delete(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import thread_store as ts

        return {"deleted": ts.delete_chat(_safe_id(payload.get("chat_id"), "chat_id"))}

    # ── lifecycle ───────────────────────────────────────────────────────────────────────────

    def cmd_get_lifecycle(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.conversation.lifecycle import lifecycle_for_workflow
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(_safe_id(payload.get("workflow_id"), "workflow_id"))
        if workflow is None:
            raise _CommandError("workflow_not_found", "No such workflow.")
        return {"lifecycle": lifecycle_for_workflow(workflow)}

    def cmd_list_lifecycles(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Every workflow's lifecycle in one call — what the sidebar's glyphs read."""
        from conxa_compile.conversation.lifecycle import lifecycle_for_workflow
        from conxa_core.storage.workflow_store import list_workflows

        out: dict[str, Any] = {}
        for wf in list_workflows():
            lc = lifecycle_for_workflow(wf)
            out[wf.id] = {k: lc[k] for k in ("stage", "substate", "glyph", "note", "allowed_actions")}
        return {"lifecycles": out}

    # ── threads ─────────────────────────────────────────────────────────────────────────────

    def cmd_thread_load(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.conversation import thread_store as ts
        from conxa_compile.conversation.lifecycle import lifecycle_for_workflow
        from conxa_core.storage.group_store import get_group
        from conxa_core.storage.workflow_store import get_workflow

        thread_id = _thread_id(payload, old=True)
        kind, ident = ts.parse_thread_id(thread_id)
        before = payload.get("before")
        page = ts.load(thread_id, before=int(before) if before is not None else None, limit=int(payload.get("limit") or _THREAD_PAGE))
        if kind == "ver":   # history: nothing on it can be pressed
            for item in page["items"]:
                if item.get("kind") == "card":
                    item.update(actions=[], can_reopen=False)
                    if item.get("state") in ("open", "failed", "applying"):
                        item["state"] = "replaced"
            return {**page, "thread_id": thread_id}
        if kind == "chat":
            chat = next((c for c in ts.list_chats() if c.get("id") == ident), None)
            return {**page, "thread_id": thread_id, "chat": chat}

        workflow = get_workflow(ident)
        if workflow is None:
            raise _CommandError("workflow_not_found", "No such workflow.")
        self._reconcile_interrupted(ident)
        self._resume_question_building(ident, rid)
        self._reask_unanswered(ident, _event_sink(rid))
        page = ts.load(thread_id, before=int(before) if before is not None else None, limit=int(payload.get("limit") or _THREAD_PAGE))
        if before is None:
            # Read-only, once per skill: the reviewer's old copilot history joins the thread.
            if ts.import_copilot_session(ident, workflow.skill_id):
                page = ts.load(thread_id, limit=int(payload.get("limit") or _THREAD_PAGE))
        group = get_group(workflow.group_id) if workflow.group_id else None
        return {
            **page,
            "thread_id": thread_id,
            "workflow": {"id": workflow.id, "name": workflow.name, "group_id": workflow.group_id,
                         "group_name": group.name if group else "", "skill_id": workflow.skill_id,
                         "target_url": workflow.target_url},
            "lifecycle": lifecycle_for_workflow(workflow),
        }

    def cmd_thread_cancel(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.conversation.harness import cancel_turn

        return {"cancelled": cancel_turn(str(payload.get("turn_id") or ""))}

    def cmd_thread_turn(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """One conversation turn: a free-text message, or an answer to a card (``card_id`` plus
        ``choice``/``action``). Streams ``thread_delta`` events and appends ``thread_item``s."""
        from conxa_compile.conversation import harness, runtime_state
        from conxa_compile.conversation import thread_store as ts
        from services.llm_proxy_client import CloudUnreachable, EntitlementBlocked, ProxyUnavailable, QuotaExceeded

        thread_id = _thread_id(payload)
        kind, ident = ts.parse_thread_id(thread_id)
        sink = _event_sink(rid)
        ctx = self._thread_context(kind, ident, sink)
        self._install_proxy_router(sink=sink, usage_class="ai_credits", workflow=ident if kind == "wf" else None)
        if kind == "chat":
            # A new chat is named after its first message, then left alone.
            chat = next((c for c in ts.list_chats() if c.get("id") == ident), None)
            text = " ".join(str(payload.get("message") or "").split())
            if chat is not None and chat.get("title") == "New chat" and text:
                ts.touch_chat(ident, title=ts.title_from(text))
            elif chat is not None:
                ts.touch_chat(ident)

        def execute(card: dict[str, Any], action: str, body: dict[str, Any]) -> dict[str, Any]:
            return self._execute_card_action(thread_id, card, action, body, rid, sink)

        def run_action(action_id: str, slots: dict[str, Any]) -> dict[str, Any]:
            if kind != "wf":
                return {"ok": False, "message": "Open a workflow first."}
            return self._run_flow_action(ident, action_id, slots, rid, sink)

        # While a typed message is being answered, a change card may still be coming: no Test it yet.
        replying = kind == "wf" and bool(str(payload.get("message") or "").strip()) and not payload.get("card_id")
        if replying:
            runtime_state.set_flags(ident, replying=True)
        try:
            result = harness.run_turn(
                thread_id=thread_id,
                message=str(payload.get("message") or ""),
                sink=sink,
                turn_id=str(payload.get("turn_id") or "") or None,
                anchor=str(payload.get("anchor") or "") or None,
                card_id=str(payload.get("card_id") or "") or None,
                choice=str(payload.get("choice") or "") or None,
                action=str(payload.get("action") or "") or None,
                hidden=bool(payload.get("hidden")),
                replaces=str(payload.get("replaces") or "") or None,
                card_executor=execute,
                flow_executor=run_action,
                **ctx,
            )
            if replying:
                self._remind_open_question(ident, sink)
            return result
        except ValueError as exc:
            raise _CommandError("invalid_input", str(exc)) from exc
        except (EntitlementBlocked, QuotaExceeded, ProxyUnavailable, CloudUnreachable) as exc:
            code, message = self._llm_error(exc)
            harness.post_card(thread_id, "error", "failed", sink=sink, code=code, title="Couldn’t get a reply",
                              body=message, actions=["retry"])
            raise _CommandError(code, message) from exc
        finally:
            if replying:
                runtime_state.set_flags(ident, replying=False)
                # "finished" went out before this flag cleared, so a screen that read the lifecycle then still shows "reply
                # being written": tell it once more, now that the test is allowed again (MD-02). Same event, so the
                # renderer refreshes the lifecycle as it does for any turn event.
                sink({"phase": "thread_turn", "thread_id": thread_id, "turn_id": str(payload.get("turn_id") or ""), "status": "settled"})

    def cmd_thread_new_conversation(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """"New conversation": a divider the model reads nothing above. Nothing is removed, and cards
        above it stay open. Waits for a reply that is still being written, so that reply stays above it.
        ``item`` is None when nothing was said since the last divider."""
        from conxa_compile.conversation import harness
        from conxa_compile.conversation import thread_store as ts

        thread_id = _thread_id(payload)
        with harness._thread_lock(thread_id):
            item = ts.start_new_conversation(thread_id)
        if item is not None:
            harness.emit_item(_event_sink(rid), thread_id, item)
        return {"item": item}

    def cmd_card_action(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """A button on a card (Apply, Undo, Create, …) — no model involved."""
        from conxa_compile.conversation import thread_store as ts

        thread_id = _thread_id(payload)
        card_id = str(payload.get("card_id") or "").strip()
        card = ts.get_card(thread_id, card_id)
        if card is None:
            raise _CommandError("card_not_found", "That card isn’t in this conversation any more.")
        sink = _event_sink(rid)
        return self._execute_card_action(
            thread_id, card, str(payload.get("action") or ""),
            payload.get("payload") if isinstance(payload.get("payload"), dict) else {}, rid, sink,
        )

    # ── per-thread context ──────────────────────────────────────────────────────────────────

    def _llm_error(self, exc: Exception) -> tuple[str, str]:
        from services.llm_proxy_client import EntitlementBlocked, ProxyUnavailable, QuotaExceeded, plain_ai_error

        if isinstance(exc, EntitlementBlocked):
            return exc.code, self._entitlement_error_message(exc.code)
        if isinstance(exc, QuotaExceeded):
            return "quota_exceeded", plain_ai_error(exc)
        if isinstance(exc, ProxyUnavailable):  # before CloudUnreachable, its parent: the cloud answered
            return "llm_no_output", plain_ai_error(exc)
        return "cloud_unreachable", plain_ai_error(exc)

    def _chat_context(self) -> dict[str, Any]:
        """What General Chat may see, read-only: groups and the apps they sign in to, the person's
        workflows with where each one stands, and which apps have a learned map. Capped, so a big
        workspace can't crowd the conversation out of the budget."""
        from conxa_compile.conversation.lifecycle import lifecycle_for_workflow
        from conxa_core.storage.group_store import list_groups
        from conxa_core.storage.workflow_store import list_workflows

        groups = list_groups()
        by_group = {g.id: g.name for g in groups}
        workflows = []
        for wf in list_workflows()[:50]:
            try:
                note = lifecycle_for_workflow(wf)["note"]
            except Exception:  # noqa: BLE001 -- a hint, never worth failing a chat turn
                note = ""
            workflows.append({"id": wf.id, "name": wf.name, "group": by_group.get(wf.group_id, ""), "note": note})
        sections: list[tuple[str, str]] = []
        apps = [f"{g.name}: " + (", ".join(a.name for a in g.apps) or "no apps yet") for g in groups[:30]]
        if apps:
            sections.append(("Apps each group signs in to (read-only)", "; ".join(apps)))
        if workflows:
            sections.append(("The person's workflows (read-only)", "\n".join(
                f"- {w['name']}" + (f" (group {w['group']})" if w["group"] else "") + (f" — {w['note']}" if w["note"] else "")
                for w in workflows)))
        try:
            from conxa_core.storage.app_graph_store import list_all_apps

            maps = [str(a.get("host") or a.get("app_key") or "") for a in list_all_apps()[:20]]
            if any(maps):
                sections.append(("Apps Studio has learned a map of", ", ".join(m for m in maps if m)))
        except Exception:  # noqa: BLE001
            pass
        return {"group_names": [g.name for g in groups], "workflows": workflows, "context_sections": sections}

    def _thread_context(self, kind: str, ident: str, sink: Any) -> dict[str, Any]:
        """The keyword arguments ``harness.run_turn`` needs that depend on what the thread is."""
        if kind == "chat":
            return self._chat_context()

        from conxa_compile.conversation import clarify_store
        from conxa_compile.conversation.lifecycle import lifecycle_for_workflow
        from conxa_core.storage.json_store import read_skill
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(ident)
        if workflow is None:
            raise _CommandError("workflow_not_found", "No such workflow.")
        skill_id = workflow.skill_id
        digest_cache: dict[str, Any] = {}

        def load_digest() -> dict[str, Any] | None:
            if not skill_id:
                return None
            if "d" not in digest_cache:
                from conxa_compile.editor.evidence import EvidenceError, build_evidence_bundle

                try:
                    digest_cache["d"] = build_evidence_bundle(skill_id, run_id=None, detail="digest")
                except EvidenceError:
                    digest_cache["d"] = None
            return digest_cache["d"]

        def gate(raw: list[dict[str, Any]]) -> list[dict[str, Any]]:
            from conxa_compile.editor.copilot_proposals import gate_all
            from conxa_compile.llm import model_ledger

            doc = read_skill(skill_id) if skill_id else None
            if doc is None:
                return []
            observed = ((load_digest() or {}).get("runtime_evidence") or {}).get("observed_overlays") or []
            report: dict[str, Any] = {}
            out = gate_all(doc, raw, observed, report)
            if report:
                from conxa_core.config import settings

                model_ledger.append(settings.data_dir / "workflows" / workflow.id,
                                    model_ledger.entry("chat_change_cards", report, applied=len(out)))
            return out

        return {
            "workflow": {"id": workflow.id, "name": workflow.name, "task_description": workflow.task_description},
            "skill_id": skill_id,
            "lifecycle": lifecycle_for_workflow(workflow),
            "lifecycle_now": lambda own_reply=False: lifecycle_for_workflow(get_workflow(ident) or workflow, own_reply=own_reply),
            "load_digest": load_digest,
            "load_clarify": lambda: clarify_store.load(workflow.id),
            "gate_proposals": gate,
            # A run that couldn't be judged still left a failed step for chat to look at and propose a fix for.
            "last_test_failed": workflow.last_test_status == "failed"
            or (workflow.last_test_outcome or {}).get("outcome") in ("couldnt_confirm", "partly_done"),
        }

    # ── card actions ────────────────────────────────────────────────────────────────────────

    def _execute_card_action(self, thread_id: str, card: dict[str, Any], action: str,
                             body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        card_type = card.get("card_type")
        handler = getattr(self, f"_card_{card_type}", None)
        if handler is None:
            raise _CommandError("card_action_unsupported", f"Nothing to do for a {card_type} card.")
        return handler(thread_id, card, action, body, rid, sink)

    # ── conversational actions (gap analysis G2) ────────────────────────────────────────────

    @staticmethod
    def _video_job_active(workflow_id: str) -> bool:
        """Does this recording have a video-analysis job record that is still waiting (video/job.py)?"""
        from conxa_compile.video import job as video_job
        from conxa_core.config import settings
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        return bool(workflow and workflow.session_id
                    and video_job.is_active(settings.data_dir / "sessions" / workflow.session_id))

    def _reconcile_interrupted(self, workflow_id: str) -> None:
        """A test (or auto-fix) card that says it is still going, in a Studio that is not testing anything, was
        interrupted: the app closed or restarted, or the engine died. Say so instead of leaving a spinner that will
        never finish. Pause decisions live in memory by design, so there is nothing to resume; running it again is
        the honest next step. Cards younger than 30 s are left alone (a test that is only just starting)."""
        import time
        from datetime import datetime

        from conxa_compile.conversation import clarify_store, harness, runtime_state, thread_store as ts
        from conxa_core.storage.workflow_store import get_workflow
        from handlers.question_flow import _answerable

        flags = runtime_state.get_flags(workflow_id)
        if flags.get("testing") or flags.get("investigating") or flags.get("watching"):
            return
        thread = f"wf:{workflow_id}"
        live = {"test_run": ("running", "waiting_guard", "waiting_confirm", "waiting_fork"), "autofix": ("running",),
                "watching_video": ("watching",)}
        for card in ts.fold(ts.read_raw(thread)):
            if card.get("card_type") == "clarify_question" and card.get("state") == "applying":
                # The app closed while an answer was being applied: the card shows only "applying…", with nothing to press.
                q = clarify_store.get_question(workflow_id, str(card.get("question_id") or ""))
                if q and q.get("card_id") == card["card_id"] and q.get("status") == "applying" and _answerable(q):
                    harness.update_card(thread, card["card_id"], state="failed", actions=["choose"],
                                        error="The app closed before this answer was saved. Answer it again.")
                continue
            if card.get("kind") != "card" or card.get("state") not in live.get(str(card.get("card_type")), ()):
                continue
            try:
                age = time.time() - datetime.fromisoformat(str(card.get("ts")).replace("Z", "+00:00")).timestamp()
            except (TypeError, ValueError):
                age = 1e9
            if age < 30:
                continue
            if card.get("card_type") == "watching_video":
                if self._video_job_active(workflow_id):
                    continue  # a saved cloud job is still wanted: the start-up resume (or Retry) picks it up
                reason = "The app closed while it was watching the recording."
                runtime_state.set_flags(workflow_id, video_error=reason)
                wf = get_workflow(workflow_id)
                harness.update_card(thread, card["card_id"], state="failed", reason=reason,
                                    actions=[] if wf and wf.skill_id else ["retry_video", "re_record"])   # no dead buttons once built
                continue
            harness.update_card(thread, card["card_id"], state="interrupted", actions=["test_again"])

    def _resume_question_building(self, workflow_id: str, rid: str) -> None:
        """A compile finished but the app closed before its questions were written: ``clarify.json``
        holds only the "building" marker. Write them now, in the background (no model call), so the
        workflow isn't left looking ready to test with its questions silently lost. Workflows compiled
        before questions existed have no marker and are left alone."""
        import threading

        from conxa_compile.conversation import clarify_store, runtime_state
        from conxa_core.storage.workflow_store import get_workflow

        data = clarify_store.load(workflow_id)
        if not data or not data.get("building"):
            return
        flags = runtime_state.get_flags(workflow_id)
        if flags.get("understanding") or flags.get("compiling") or flags.get("queued"):
            return  # genuinely in progress in this process
        workflow = get_workflow(workflow_id)
        if workflow is None or not workflow.skill_id or workflow.skill_id != data.get("skill_id"):
            return
        runtime_state.set_flags(workflow_id, understanding=True)  # the lifecycle we return says "checking", not "ready"
        result = {"skill_id": workflow.skill_id, "version": data.get("version")}
        threading.Thread(target=self._flow_rebuild_questions, args=(workflow_id, result, _event_sink(rid)), daemon=True).start()

    def _latest_card(self, workflow_id: str, card_type: str, states: tuple[str, ...]) -> dict[str, Any] | None:
        from conxa_compile.conversation import thread_store as ts

        for c in reversed(ts.fold(ts.read_raw(f"wf:{workflow_id}"))):
            if c.get("kind") == "card" and c.get("card_type") == card_type and c.get("state") in states:
                return c
        return None

    def _require_allowed(self, workflow_id: str, action: str) -> None:
        """The lifecycle's ``allowed_actions`` is the one rule for what may start now. The strip and
        chat routing read it, but a stale confirm card, a summary-card button or a direct command
        would not, so every entry point re-checks it here."""
        from conxa_compile.conversation.lifecycle import lifecycle_for_workflow
        from conxa_core.storage.workflow_store import get_workflow

        workflow = get_workflow(workflow_id)
        if workflow is None:
            return  # the action's own command reports a missing workflow
        lc = lifecycle_for_workflow(workflow)
        if action not in lc["allowed_actions"]:
            raise _CommandError("not_allowed_now", f"Not yet — {lc['note'][:1].lower()}{lc['note'][1:]}.")

    def _run_flow_action(self, workflow_id: str, action: str, slots: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        """Run one of conversation/actions.ACTIONS through the same ``cmd_flow_*`` commands the card
        buttons use. Returns ``{"ok", "message"}`` and never raises, so a failed action becomes a
        sentence in the thread rather than a broken turn."""
        try:
            return self._run_flow_action_inner(workflow_id, action, slots or {}, rid, sink)
        except _CommandError as exc:
            return {"ok": False, "message": exc.message or exc.code}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "message": str(exc)}

    def _run_flow_action_inner(self, workflow_id: str, action: str, slots: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import harness

        base = {"workflow_id": workflow_id}
        self._require_allowed(workflow_id, action)

        def need(card_type: str, states: tuple[str, ...], what: str) -> dict[str, Any]:
            card = self._latest_card(workflow_id, card_type, states)
            if card is None:
                raise _CommandError("nothing_to_do", f"There is no {what} to act on right now.")
            return {**base, "card_id": card["card_id"]}

        if action == "sign_in":
            from conxa_core.storage.workflow_store import get_workflow

            wf = get_workflow(workflow_id)
            if wf is not None and wf.skill_id:     # a compiled workflow: sign in, then carry on testing
                res = self.cmd_flow_sign_in_then_test(base, rid)
                return {"ok": True, "message": "Opening the sign-in page; I\u2019ll test again once you\u2019re in." if res.get("next") == "sign_in"
                        else "Testing again."}
        if action in ("record", "sign_in", "re_record"):
            res = self.cmd_flow_begin(base, rid)
            return {"ok": True, "message": "That’s already going — look at the card above." if res.get("already") else
                    ("Opening the sign-in page first." if res.get("next") == "sign_in" else "Opening the browser to record.")}
        if action == "finish_recording":
            self.cmd_flow_finish_recording(need("recording", ("recording", "paused"), "recording"), rid)
            return {"ok": True, "message": "Saving the recording."}
        if action == "discard_recording":
            self.cmd_flow_discard_recording(need("recording", ("recording", "paused"), "recording"), rid)
            return {"ok": True, "message": "Discarded the recording."}
        if action == "finish_sign_in":
            self.cmd_flow_sign_in_done(need("sign_in", ("waiting",), "sign-in"), rid)
            return {"ok": True, "message": "Checking the sign-in."}
        if action == "cancel":
            self.cmd_flow_sign_in_cancel(need("sign_in", ("waiting",), "sign-in"), rid)
            return {"ok": True, "message": "Cancelled the sign-in."}
        if action == "retry_video":
            self._flow_start_understand(workflow_id)
            return {"ok": True, "message": "Watching the recording again."}
        if action == "compile":
            self._flow_start_compile(workflow_id)
            return {"ok": True, "message": "Compiling the recording."}
        if action == "rebuild":
            self._flow_start_compile(workflow_id)
            return {"ok": True, "message": "Building it again from the recording. You’ll need to test it again."}
        if action == "answer_clarify":
            self._flow_post_next_question(workflow_id, sink, promote_assumed=True)
            return {"ok": True, "message": "Here’s the next question."}
        if action == "test":
            prepared = self.cmd_flow_test_prepare(base, rid)
            stated = (slots.get("inputs") or {}) if isinstance(slots.get("inputs"), dict) else {}
            if stated:
                from conxa_compile.conversation import thread_store as ts

                card = ts.get_card(f"wf:{workflow_id}", prepared["card_id"]) or {}
                rows = [{**i, "value": stated.get(i["id"], i.get("value", ""))} for i in card.get("inputs") or []]
                harness.update_card(f"wf:{workflow_id}", prepared["card_id"], sink=sink, inputs=rows)
            return {"ok": True, "message": "Check the test inputs on the card, then press Run — nothing has run yet."}
        if action == "stop_test":
            self.cmd_flow_test_stop(base, rid)
            return {"ok": True, "message": "Stopping the test."}
        if action == "investigate":
            self.cmd_flow_investigate(base, rid)
            return {"ok": True, "message": "Looking for the cause."}
        if action == "approve":
            self.cmd_flow_approve(need("test_run", ("passed",), "passing test"), rid)
            return {"ok": True, "message": "Approved."}
        raise _CommandError("action_unsupported", "I can’t do that from here yet.")

    def _card_confirm_action(self, thread_id: str, card: dict[str, Any], action: str,
                             body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import harness

        if card.get("state") != "open":
            return {"ok": False, "code": "not_open", "message": "That was already handled."}
        if action == "cancel":
            harness.update_card(thread_id, card["card_id"], sink=sink, state="dismissed", actions=[])
            return {"ok": True}
        if action != "confirm":
            raise _CommandError("card_action_unsupported", f"A confirmation can’t “{action}”.")
        harness.update_card(thread_id, card["card_id"], sink=sink, state="running", actions=[])
        from conxa_compile.conversation import thread_store as ts

        _kind, ident = ts.parse_thread_id(thread_id)
        result = self._run_flow_action(ident, str(card.get("action") or ""), card.get("slots") or {}, rid, sink)
        harness.update_card(thread_id, card["card_id"], sink=sink, state="done" if result.get("ok") else "failed",
                            receipt=str(result.get("message") or ""), actions=[])
        if not result.get("ok"):
            return {"ok": False, "code": "action_failed", "message": result.get("message")}
        return {"ok": True, "message": result.get("message")}

    def cmd_flow_do_action(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """The action strip's buttons: the same table and the same commands chat uses, so a button
        and a typed "test it" can never drift apart. The press itself is the confirmation."""
        from conxa_compile.conversation.actions import ACTIONS

        workflow_id = _safe_id(payload.get("workflow_id"), "workflow_id")
        action = str(payload.get("action") or "")
        spec = ACTIONS.get(action)
        if spec is None or spec.kind != "flow":
            raise _CommandError("action_unsupported", "That isn’t something I can run from here.")
        slots = payload.get("slots") if isinstance(payload.get("slots"), dict) else {}
        return self._run_flow_action(workflow_id, action, slots, rid, _event_sink(rid))

    def _card_action_link(self, thread_id: str, card: dict[str, Any], action: str,
                          body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        """Opening something is the renderer's job; the card only records that it was used."""
        from conxa_compile.conversation import harness

        harness.update_card(thread_id, card["card_id"], sink=sink, state="opened", actions=[])
        return {"ok": True}

    def _log_edit(self, cmd: str, skill_id: str, before_doc: Any, *, source: str, proposal_id: str | None) -> None:
        """The dispatch hook's edit-log write, for edits made by a card rather than a top-level
        command (dispatch never sees those, so they'd otherwise leave no trace)."""
        try:
            from conxa_compile.editor.edit_log import append_edit
            from conxa_core.storage.json_store import read_skill

            append_edit(skill_id, cmd, before_doc, read_skill(skill_id), source=source, proposal_id=proposal_id)
        except Exception:  # noqa: BLE001 — the log must never block an edit
            pass

    def _card_pending_change(self, thread_id: str, card: dict[str, Any], action: str,
                             body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import harness
        from conxa_core.storage.json_store import read_skill

        card_id = card["card_id"]
        skill_id = str((card.get("refs") or {}).get("skill_id") or "")
        # One card = one reply's change set; a card from before change sets carries one `proposal`.
        proposals = [p for p in card.get("proposals") or [] if isinstance(p, dict)]
        if not proposals and isinstance(card.get("proposal"), dict):
            proposals = [card["proposal"]]
        proposal = proposals[0] if proposals else {}
        if action == "dismiss":
            if card.get("state") != "open":
                return {"ok": False, "code": "not_open"}
            for p in proposals:
                try:
                    self.cmd_reject_copilot_proposal({**p, "skill_id": skill_id, "proposal_id": p.get("id")}, rid)
                except _CommandError:
                    pass  # a dismissal that can't be logged is still a dismissal
            harness.update_card(thread_id, card_id, state="dismissed", sink=sink)
            self._wish_not_applied(thread_id, card, "You dismissed that change, so this question is still open. "
                                                    "Pick one of the options, or type what you want again.", sink)
            return {"ok": True}

        if action == "apply":
            if card.get("state") != "open":
                return {"ok": False, "code": "not_open", "message": "This change was already handled."}
            source = str(body.get("source") or "copilot")
            harness.update_card(thread_id, card_id, state="applying", sink=sink)
            before_stack = len(self._undo_stacks.get(skill_id, []))
            before_doc = read_skill(skill_id)
            try:
                self._apply_change_set(skill_id, proposals, rid)
            except _CommandError as exc:
                harness.update_card(thread_id, card_id, state="failed", error=exc.message, sink=sink)
                self._wish_not_applied(thread_id, card, f"The change couldn’t be applied ({exc.message}), so this question "
                                                        "is still open. Pick one of the options, or try again.", sink)
                return {"ok": False, "code": exc.code, "message": exc.message}
            self._log_edit("accept_copilot_proposal", skill_id, before_doc, source=source, proposal_id=proposal.get("id"))
            linked = thread_id.startswith("wf:") and bool((card.get("refs") or {}).get("question_id"))
            if linked:
                # The person's own answer to a question: applied and saved, so only now does the question close. Its
                # approval / ticked checks are written here too, so Undo below takes them back with the change.
                self._close_question_by_wish(thread_id[len("wf:"):], card, rid, sink)
            after = read_skill(skill_id) or {}
            harness.update_card(
                thread_id, card_id, state="applied", sink=sink,
                undo_steps=max(1, len(self._undo_stacks.get(skill_id, [])) - before_stack),
                applied_version=(after.get("meta") or {}).get("version"),
                actions=["undo"],
            )
            if linked:
                return {"ok": True}
            if thread_id.startswith("wf:"):
                # A fix for a failed test (Studio's proposal or the person's own words) is tested at once.
                if not self._tf_retest_after_fix(thread_id[len("wf:"):], sink):
                    self._flow_post_summary(thread_id[len("wf:"):], sink, updated=True)
            return {"ok": True}

        if action == "undo":
            if card.get("state") != "applied":
                return {"ok": False, "code": "not_applied"}
            current = read_skill(skill_id) or {}
            if (current.get("meta") or {}).get("version") != card.get("applied_version"):
                # Something else changed the workflow since — undoing blindly could throw that
                # away too, so ask the person to look instead.
                return {"ok": False, "code": "changed_since",
                        "message": "The workflow changed after this edit. Open Human Edit to undo it there."}
            before_doc = current
            for _ in range(int(card.get("undo_steps") or 1)):
                self.cmd_undo_workflow({"skill_id": skill_id}, rid)
            self._log_edit("undo_workflow", skill_id, before_doc, source="human", proposal_id=proposal.get("id"))
            harness.update_card(thread_id, card_id, state="undone", actions=[], sink=sink)
            if thread_id.startswith("wf:") and (card.get("refs") or {}).get("question_id"):
                self._reopen_after_wish_undo(thread_id, card, sink)
            return {"ok": True}

        raise _CommandError("card_action_unsupported", f"A change card can’t “{action}”.")

    @staticmethod
    def _reopen_after_wish_undo(thread_id: str, change_card: dict[str, Any], sink: Any) -> None:
        """A question closes only while the change that answered it is applied: undoing that change opens it again,
        which blocks test, approval and publish until it is answered once more."""
        from conxa_compile.conversation import clarify_store, harness

        workflow_id = thread_id.replace("wf:", "", 1)
        refs = change_card.get("refs") or {}
        qid, q_card = str(refs.get("question_id") or ""), str(refs.get("question_card_id") or "")
        q = clarify_store.get_question(workflow_id, qid)
        if q is None or q.get("status") != "answered" or "change" not in (q.get("answer") or {}):
            return  # answered another way since: the undone change was not its answer any more
        clarify_store.update_question(workflow_id, qid, status="open", answer=None, receipt="")
        clarify_store.ledger_drop(workflow_id, {qid})
        harness.update_card(thread_id, q_card, sink=sink, state="open", receipt=None, answer=None, error=None,
                            can_reopen=False, actions=["choose"],
                            note="The change from your answer was undone, so this question is open again.")

    @staticmethod
    def _wish_not_applied(thread_id: str, change_card: dict[str, Any], why: str, sink: Any) -> None:
        """A typed answer's change was dismissed or refused: its question stays open and says why."""
        from conxa_compile.conversation import clarify_store, harness

        refs = change_card.get("refs") or {}
        q_card = str(refs.get("question_card_id") or "")
        q = clarify_store.get_question(thread_id.replace("wf:", "", 1), str(refs.get("question_id") or "")) if q_card else None
        if q is not None and q.get("status") != "answered":
            harness.update_card(thread_id, q_card, sink=sink, state="failed", error=why, note="")

    def _card_draft_workflow(self, thread_id: str, card: dict[str, Any], action: str,
                             body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import harness
        from conxa_core.storage.group_store import list_groups

        card_id = card["card_id"]
        if action == "dismiss":
            harness.update_card(thread_id, card_id, state="dismissed", actions=[], sink=sink)
            return {"ok": True}
        if action == "edit_details":
            # Nothing is created: the renderer opens the New workflow screen prefilled from the draft.
            return {"ok": True, "open_form": card.get("draft") or {}}
        if action not in ("create", "create_and_record"):
            raise _CommandError("card_action_unsupported", f"A draft can’t “{action}”.")
        if card.get("state") != "open":
            return {"ok": False, "code": "not_open", "message": "This draft was already used."}

        draft = {**(card.get("draft") or {}), **{k: v for k, v in body.items() if k in ("name", "group", "starting_page") and v}}
        group_id = str(body.get("group_id") or "")
        if not group_id:
            match = next((g for g in list_groups() if g.name == draft.get("group")), None)
            group_id = match.id if match else ""
        missing = [n for n, v in (("name", draft.get("name")), ("group", group_id), ("starting_page", draft.get("starting_page"))) if not v]
        if missing:
            return {"ok": False, "code": "needs_details", "needs": missing, "open_form": draft}
        created = self.cmd_create_workflow(
            {"name": draft["name"], "group_id": group_id, "target_url": draft["starting_page"],
             "task_description": draft.get("task") or ""},
            rid,
        )
        wf = created["workflow"]
        wf_id = wf["id"] if isinstance(wf, dict) else wf.id
        harness.update_card(thread_id, card_id, state="created", refs={"workflow_id": wf_id}, actions=[], sink=sink)
        return {"ok": True, "workflow_id": wf_id, "start_recording": action == "create_and_record"}

    def _card_error(self, thread_id: str, card: dict[str, Any], action: str,
                    body: dict[str, Any], rid: str, sink: Any) -> dict[str, Any]:
        from conxa_compile.conversation import harness

        if action == "retry":
            harness.update_card(thread_id, card["card_id"], state="dismissed", actions=[], sink=sink)
            return {"ok": True, "retry": True}
        raise _CommandError("card_action_unsupported", f"An error card can’t “{action}”.")
