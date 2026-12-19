"""Human Review Copilot command handlers (BUILD-26 stages b-f).

`cmd_copilot_turn` diagnoses from the evidence bundle and, when it has something to propose,
returns pre-gated proposals as accept/reject diffs — never applying anything itself. Two
proposal KINDS exist: `patch_step` (edit a field on an existing step) and, since stage (f),
`insert_overlay_branch` (insert an if_present/try_dismiss branch built from an overlay the
runtime actually observed during a test run — never a selector the model invented).

`cmd_accept_copilot_proposal` and `cmd_reject_copilot_proposal` are the two ways a reviewer
disposes of one. Accept branches on the proposal's `command`: `patch_step` resolves step_key to
the CURRENT step_index and delegates to cmd_patch_step, the same validated, undo-tracked path a
manual edit takes; `insert_overlay_branch` composes cmd_insert_step + cmd_patch_step (+
cmd_insert_branch_step for if_present's nested click) — the same existing, gate-validated RPCs,
no new mutation logic. Reject writes straight to the same decision log accept goes through
backend.py's dispatch() hook, because a rejected proposal changes no document and would
otherwise leave no trace at all.

`cmd_copilot_verify` (stage e) rebuilds the skill package and retests the workflow after an
accepted proposal, then writes a fixed/still_failing/progressed verdict into the same decision
log — the label that says whether an accepted fix actually worked, not just that a human liked it.
"""

from __future__ import annotations

from typing import Any

from handlers.protocol import _CommandError, _event_sink, _safe_id, _skill_response
from handlers.test_flow import _secret_not_held, last_test_inputs


def _keep_address_keys(before: dict[str, Any], after: dict[str, Any]) -> dict[str, Any] | None:
    """Chat never touches a step's address keys (CLAUDE.md). The edit commands re-derive shadows inside them (a
    renamed input re-filled an empty `recovery.intent`, WF-5 5.8), so after a chat change set every step that existed
    before gets its address keys back byte for byte. A page address (`url`) keeps a change only when code turned
    part of it into an input (`_templated_from`); its shadows `action.url` / `signals.context.page_url` then follow
    it, as `signals.semantic` intents follow `intent`.
    Branch and loop bodies are edited through their own ops, so they are left as the ops wrote them.
    Returns the corrected document, or None when nothing had to change."""
    import copy

    from conxa_compile.compiler.action_semantics import action_name
    from conxa_compile.compiler.step_key import step_keys
    from conxa_compile.editor.capability_manifest import ADDRESS_KEYS
    from conxa_compile.editor.step_path import walk_steps
    from conxa_core.models.step_identity import step_id_of

    guarded_keys = ADDRESS_KEYS - {"branch", "for_each"}
    old_steps = ((before.get("skills") or [{}])[0] or {}).get("steps") or []
    doc = copy.deepcopy(after)
    new_steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    old_keys, new_keys = step_keys(old_steps), step_keys(new_steps)
    old_by_key = dict(zip(old_keys, old_steps))
    changed = False
    for i, (key, step) in enumerate(zip(new_keys, new_steps)):
        old = old_by_key.get(key)
        # A step with no element is keyed by its page address, so a changed address hides it from the lookup:
        # one whose key vanished is the step that was there before, at the same place with the same action.
        if old is None and i < len(old_steps) and old_keys[i] not in new_keys and isinstance(step, dict) \
                and isinstance(old_steps[i], dict) and action_name(old_steps[i]) == action_name(step):
            old = old_steps[i]
        if not isinstance(old, dict) or not isinstance(step, dict):
            continue
        if _restore_address_keys(step, old, guarded_keys):
            changed = True
    # A step inside a loop, branch or popup option keeps its address too (BUILD-102 (1)); each is found by its own id, so
    # a body step this change added, or one saved before ids existed, has no earlier self and is left as written.
    old_bodies = {sid: s for s in walk_steps(old_steps) if (sid := step_id_of(s))}
    top_ids = {id(s) for s in new_steps}
    for step in walk_steps(new_steps):
        old = old_bodies.get(step_id_of(step))
        if id(step) not in top_ids and old is not None and _restore_address_keys(step, old, guarded_keys):
            changed = True
    return doc if changed else None


def _restore_address_keys(step: dict[str, Any], old: dict[str, Any], guarded_keys: Any) -> bool:
    """Put one step's address keys back as they were, and make its shadows follow what code may have changed.
    True when an address key had been changed."""
    import copy

    changed = False
    answered = _effect_answer(step)
    for k in guarded_keys:
        if step.get(k) == old.get(k) or (k == "url" and _templated_from(old.get(k), step.get(k))):
            continue
        changed = True
        if k in old:
            step[k] = copy.deepcopy(old[k])
        else:
            step.pop(k, None)
    # The person's "can / cannot be undone" lives inside two address keys (`signals.semantic`, `identity_bundle`); it is
    # not an address and must survive the restore, or the chat card says Applied and nothing changes (EZ-70).
    if answered and answered != _effect_answer(old):
        from conxa_compile.compiler.patch import record_effect_answer

        record_effect_answer(step, answered == "irreversible")
    if step.get("url") != old.get("url"):
        if isinstance(step.get("action"), dict) and "url" in step["action"]:
            step["action"]["url"] = step.get("url")
        ctx = (step.get("signals") or {}).get("context") if isinstance(step.get("signals"), dict) else None
        if isinstance(ctx, dict) and "page_url" in ctx:
            ctx["page_url"] = step.get("url")
    # The packager prefers `action.value` over `value`, so a value chat changed must not be undone by putting the old
    # `action` back: the step would ship the old text while showing the new (BUILD-105 (2), as Human Edit writes it).
    if step.get("value") != old.get("value") and isinstance(step.get("action"), dict) and "value" in step["action"]:
        step["action"]["value"] = step.get("value")
    if step.get("intent") != old.get("intent"):
        sem = (step.get("signals") or {}).get("semantic") if isinstance(step.get("signals"), dict) else None
        for f in ("final_intent", "llm_intent"):
            if isinstance(sem, dict) and f in sem:
                sem[f] = step.get("intent")
    return changed


def _effect_answer(step: dict[str, Any]) -> str | None:
    semantic = (step.get("signals") or {}).get("semantic") if isinstance(step.get("signals"), dict) else None
    judgement = semantic.get("effect_judgement") if isinstance(semantic, dict) else None
    person = judgement.get("person") if isinstance(judgement, dict) else None
    return person if person in ("irreversible", "reversible") else None


def _templated_from(old: Any, new: Any) -> bool:
    """True when ``new`` is ``old`` with parts turned into {{inputs}} ("this changes each run", written by code),
    never an address that points somewhere else."""
    import re

    if not isinstance(old, str) or not isinstance(new, str) or "{{" not in new:
        return False
    parts = re.split(r"\{\{[^{}]+\}\}", new)
    return len(parts) > 1 and re.fullmatch("(.+?)".join(map(re.escape, parts)), old, re.S) is not None


def _refuse_address_edit(doc: dict[str, Any], step_index: int, patch: Any, path: Any = None, kind: str | None = None) -> None:
    """Apply-time half of the one chat gate (``chat_may_write``): a card made before a rule changed, or any
    payload, is checked again against the step it lands on. ``kind`` names a step about to be inserted."""
    from conxa_compile.compiler.action_semantics import action_name
    from conxa_compile.editor.capability_manifest import ADDRESS_REFUSAL, chat_may_write
    from conxa_compile.editor.step_path import StepPathError, get_nested_step, parse_nested_step_path

    if kind is None:
        step = (((doc.get("skills") or [{}])[0] or {}).get("steps") or [])[step_index]
        if path:
            try:
                nested = parse_nested_step_path(str(path))
                step = get_nested_step(step, nested) if nested else step
            except StepPathError as exc:
                raise _CommandError("invalid_input", "That step inside the body no longer exists.") from exc
        kind = action_name(step).lower()
    if not chat_may_write(kind, patch):
        raise _CommandError("chat_cannot_repoint", ADDRESS_REFUSAL)


class CopilotMixin:
    def cmd_copilot_turn(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.editor.copilot_proposals import gate_all
        from conxa_compile.editor.evidence import EvidenceError, build_evidence_bundle
        from conxa_compile.llm.copilot import copilot_turn
        from conxa_core.storage.json_store import read_skill
        from services.llm_proxy_client import (
            CloudUnreachable,
            EntitlementBlocked,
            ProxyUnavailable,
            QuotaExceeded,
            plain_ai_error,
        )

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        message = str(payload.get("message") or "").strip()
        if not message:
            raise _CommandError("invalid_input", "message is required")
        transcript = payload.get("transcript") if isinstance(payload.get("transcript"), list) else []
        run_id = payload.get("run_id")
        run_id = str(run_id).strip() if run_id else None

        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")

        try:
            # BUILD-26 stage g: the DIGEST, not the old always-full bundle — every step, no heavy
            # fields. The copilot pulls detail on demand via the need[] retrieval loop instead
            # (conxa_compile/editor/copilot_retrieval.py, driven from llm/copilot.py).
            evidence = build_evidence_bundle(skill_id, run_id=run_id, detail="digest")
        except EvidenceError as exc:
            raise _CommandError(exc.code, exc.message) from exc

        screenshot_path = (evidence.get("runtime_evidence") or {}).get("failure_screenshot_path")

        sink = _event_sink(rid)
        self._install_proxy_router(sink=sink, usage_class="ai_credits")
        try:
            result = copilot_turn(
                skill_id=skill_id,
                evidence=evidence,
                transcript=transcript,
                message=message,
                screenshot_path=screenshot_path,
                on_delta=lambda text: sink({"phase": "copilot_delta", "text": text}),
            )
        except EntitlementBlocked as exc:
            raise _CommandError(exc.code, self._entitlement_error_message(exc.code)) from exc
        except QuotaExceeded as exc:
            raise _CommandError("quota_exceeded", plain_ai_error(exc)) from exc
        except ProxyUnavailable as exc:
            # Above CloudUnreachable (its parent) on purpose: the cloud answered, it just couldn't
            # get an answer out of any provider. Reporting that as "check your internet connection"
            # sends the reviewer to debug a network that is working fine.
            raise _CommandError("llm_no_output", plain_ai_error(exc)) from exc
        except CloudUnreachable as exc:
            raise _CommandError("cloud_unreachable", plain_ai_error(exc)) from exc

        raw_proposals = result.get("proposals") or []
        # BUILD-26 stages f and g: three proposal KINDS from the one model call (patch_step, an overlay
        # insertion that needs the run's observed_overlays, typed structural ops), each gated by its own
        # gate and concatenated by gate_all: the renderer only ever shows proposals[0].
        observed_overlays = (evidence.get("runtime_evidence") or {}).get("observed_overlays") or []
        proposals = gate_all(doc, raw_proposals, observed_overlays)
        return {"reply": result.get("reply") or "", "proposals": proposals}

    def cmd_accept_copilot_proposal(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Every accepted chat / copilot proposal, from a change card or the review panel: the edit, then the
        address keys put back as they were (``_keep_address_keys``)."""
        from conxa_core.storage.json_store import read_skill, write_skill

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        before = read_skill(skill_id)
        result = self._accept_copilot_proposal_unguarded(payload, rid)
        guarded = _keep_address_keys(before, read_skill(skill_id) or {}) if before else None
        if guarded is not None:
            write_skill(skill_id, guarded)
            result = {**result, **_skill_response(skill_id, guarded)} if isinstance(result, dict) else result
        return result

    def _accept_copilot_proposal_unguarded(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        # BUILD-26 stage f: a second proposal kind branches here before the patch_step path below
        # even looks at step_key — insert_overlay_branch has no step_key of its own (it inserts a
        # new step, it doesn't edit an existing one).
        command = str(payload.get("command") or "").strip()
        if command == "insert_overlay_branch":
            return self._accept_overlay_branch_proposal(payload, rid)
        # BUILD-26 stage g: the third proposal kind — one or more typed structural ops, applied
        # as a single all-or-nothing batch with ONE undo entry (see _accept_structural_proposal).
        if command == "structural_op":
            return self._accept_structural_proposal(payload, rid)

        from conxa_compile.editor.copilot_proposals import ProposalError, resolve_step_index
        from conxa_core.storage.json_store import read_skill

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_key = str(payload.get("step_key") or "").strip()
        patch = payload.get("patch")
        if not step_key or not isinstance(patch, dict):
            raise _CommandError("invalid_input", "step_key and patch are required")

        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        try:
            step_index = resolve_step_index(doc, step_key)
        except ProposalError as exc:
            raise _CommandError(exc.code, exc.message) from exc
        _refuse_address_edit(doc, step_index, patch, payload.get("path"))

        # Delegates to the exact command a manual edit uses — its own patch_gate re-run, its own
        # undo entry, its own edits.jsonl lines. dispatch()'s edit-log hook attributes the write
        # to THIS command (accept_copilot_proposal, in _EDIT_COMMANDS), not "patch_step", so the
        # accepted line in edits.jsonl carries source="copilot" (backend.py's dispatch()).
        # `path` (optional) addresses a step inside this one's branch / loop body; cmd_patch_step parses it.
        return self.cmd_patch_step(
            {"skill_id": skill_id, "step_index": step_index, "patch": patch, "path": payload.get("path")}, rid
        )

    def _apply_change_set(self, skill_id: str, proposals: list[dict[str, Any]], rid: str) -> None:
        """Apply every proposal from one chat reply as one all-or-nothing change with ONE undo entry
        (the pattern `_accept_structural_proposal` uses within structural ops, extended to any mix
        of kinds). One failing proposal restores the document, so the person never ends up with half
        of what the reply described."""
        import copy

        from conxa_core.storage.json_store import read_skill, write_skill

        pre = read_skill(skill_id)
        if pre is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(pre)
        undo_stack = self._undo_stacks.setdefault(skill_id, [])
        depth = len(undo_stack)
        try:
            for proposal in proposals:
                self.cmd_accept_copilot_proposal({**proposal, "skill_id": skill_id, "proposal_id": proposal.get("id")}, rid)
        except _CommandError:
            del undo_stack[depth:]
            write_skill(skill_id, snapshot)
            raise
        guarded = _keep_address_keys(snapshot, read_skill(skill_id) or {})
        if guarded is not None:
            write_skill(skill_id, guarded)
        del undo_stack[depth:]
        undo_stack.append(snapshot)
        self._redo_stacks[skill_id] = []

    def _accept_overlay_branch_proposal(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Composes three existing, gate-validated RPCs — cmd_insert_step, cmd_patch_step, and
        (if_present only) cmd_insert_branch_step — rather than writing new mutation logic. All
        three run inside this one dispatch() call, so the edit-log's before/after doc diff (see
        backend.py) captures every change from a single accept as one attributed batch.

        Known ceiling: several internal cmd_* calls means several undo entries for one accept,
        not one compound entry — acceptable for now; only worth collapsing if reviewers complain.
        """
        from conxa_compile.compiler.step_key import step_keys
        from conxa_core.storage.json_store import read_skill

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        primitive = str(payload.get("primitive") or "").strip()
        after_step_key = payload.get("after_step_key")
        patch = payload.get("patch")
        nested_step = payload.get("nested_step")
        if primitive not in ("try_dismiss", "if_present") or not isinstance(patch, dict):
            raise _CommandError("invalid_input", "primitive and patch are required")

        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        skills = doc.get("skills") if isinstance(doc.get("skills"), list) else []
        block0 = skills[0] if skills and isinstance(skills[0], dict) else {}
        steps = block0.get("steps") if isinstance(block0.get("steps"), list) else []

        insert_after: int | None = None
        if after_step_key:
            keys = step_keys(steps)
            try:
                insert_after = keys.index(str(after_step_key))
            except ValueError as exc:
                raise _CommandError(
                    "proposal_stale",
                    "The step this was proposed after no longer exists — the workflow changed since this was proposed.",
                ) from exc
        new_index = (insert_after + 1) if insert_after is not None else len(steps)

        self.cmd_insert_step({"skill_id": skill_id, "action_kind": primitive, "insert_after": insert_after}, rid)
        result = self.cmd_patch_step({"skill_id": skill_id, "step_index": new_index, "patch": patch}, rid)

        if primitive == "if_present" and isinstance(nested_step, dict):
            self.cmd_insert_branch_step({"skill_id": skill_id, "step_index": new_index, "action_kind": "click"}, rid)
            result = self.cmd_patch_step(
                {"skill_id": skill_id, "step_index": new_index, "path": "branch.steps[0]", "patch": nested_step}, rid
            )
        return result

    def _accept_structural_proposal(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Apply one or more gated structural ops (`gate_structural_proposals`) as a single
        all-or-nothing batch, collapsed to exactly ONE undo entry — this is what fixes the
        multi-undo-entry ceiling `_accept_overlay_branch_proposal` above accepted as unavoidable.

        Each op still goes through the SAME cmd_* RPC a manual edit would use (cmd_insert_step,
        cmd_patch_step, cmd_delete_step, cmd_reorder_steps, cmd_update_workflow_inputs,
        cmd_replace_literals) — no new mutation logic — so every individual op re-runs the patch
        gate and re-resolves its own step_key against the CURRENT document. Accepts either a
        single op at the top level (`payload["op"]` + its own fields) or a batch (`payload["ops"]`
        — a list of the same shape), so a renderer can send one proposal or several accepted
        together.

        Any op failing mid-batch aborts the WHOLE batch: the document is restored to its
        pre-batch snapshot and every undo entry the batch's own cmd_* calls pushed is discarded,
        so a partial structural change is never left half-applied.
        """
        import copy

        from conxa_compile.editor.copilot_proposals import ProposalError
        from conxa_core.storage.json_store import read_skill, write_skill

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        ops = payload.get("ops") if isinstance(payload.get("ops"), list) else [payload]
        ops = [op for op in ops if isinstance(op, dict) and op.get("op")]
        if not ops:
            raise _CommandError("invalid_input", "op or ops is required")

        pre_batch_doc = read_skill(skill_id)
        if pre_batch_doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(pre_batch_doc)
        undo_stack = self._undo_stacks.setdefault(skill_id, [])
        depth_before = len(undo_stack)

        result: dict[str, Any] = {}
        try:
            for op in ops:
                result = self._apply_one_structural_op(skill_id, op, rid)
        except _CommandError:
            del undo_stack[depth_before:]
            write_skill(skill_id, snapshot)
            raise
        except ProposalError as exc:
            del undo_stack[depth_before:]
            write_skill(skill_id, snapshot)
            raise _CommandError(exc.code, exc.message) from exc

        # Collapse however many undo entries this batch's cmd_* calls pushed into exactly ONE —
        # the pre-batch snapshot — so a reviewer's single Undo after accepting reverses the whole
        # proposal, not just its last op.
        del undo_stack[depth_before:]
        undo_stack.append(snapshot)
        self._redo_stacks[skill_id] = []
        return result

    def _apply_one_structural_op(self, skill_id: str, op: dict[str, Any], rid: str) -> dict[str, Any]:
        from conxa_compile.editor.copilot_proposals import _STEP_SCOPED_OPS, _fields_patch, identity_patch_from_source, resolve_step_index
        from conxa_core.storage.json_store import read_skill

        kind = str(op.get("op") or "").strip()
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")

        if kind == "insert_step":
            after_step_key = op.get("after_step_key")
            insert_after = resolve_step_index(doc, after_step_key) if after_step_key else None
            skills = doc.get("skills") if isinstance(doc.get("skills"), list) else []
            block0 = skills[0] if skills and isinstance(skills[0], dict) else {}
            pre_len = len(block0.get("steps") or [])
            action_kind = str(op.get("action_kind") or "").strip()
            fields = op.get("fields") if isinstance(op.get("fields"), dict) else {}
            if fields:
                _refuse_address_edit(doc, 0, _fields_patch(fields), kind=action_kind.lower())
            result = self.cmd_insert_step(
                {"skill_id": skill_id, "action_kind": action_kind, "insert_after": insert_after}, rid
            )
            new_index = (insert_after + 1) if insert_after is not None else pre_len

            identity_from_step_key = op.get("identity_from_step_key")
            patch: dict[str, Any] = {}
            if identity_from_step_key:
                source_index = resolve_step_index(doc, identity_from_step_key)
                source_step = (block0.get("steps") or [])[source_index]
                patch.update(identity_patch_from_source(action_kind, source_step))
            for field, value in fields.items():
                nested = patch
                parts = field.split(".")
                for part in parts[:-1]:
                    nested = nested.setdefault(part, {})
                nested[parts[-1]] = value
            if patch:
                result = self.cmd_patch_step({"skill_id": skill_id, "step_index": new_index, "patch": patch}, rid)
            return result

        if kind == "delete_step":
            step_key = str(op.get("step_key") or "").strip()
            step_index = resolve_step_index(doc, step_key)
            return self.cmd_delete_step({"skill_id": skill_id, "step_index": step_index}, rid)

        if kind == "move_step":
            step_key = str(op.get("step_key") or "").strip()
            after_step_key = op.get("after_step_key")
            step_index = resolve_step_index(doc, step_key)
            after_index = resolve_step_index(doc, after_step_key) if after_step_key else None
            skills = doc.get("skills") if isinstance(doc.get("skills"), list) else []
            block0 = skills[0] if skills and isinstance(skills[0], dict) else {}
            n = len(block0.get("steps") or [])
            order = [i for i in range(n) if i != step_index]
            target_pos = 0 if after_index is None else (order.index(after_index) + 1)
            new_order = order[:target_pos] + [step_index] + order[target_pos:]
            return self.cmd_reorder_steps({"skill_id": skill_id, "new_order": new_order}, rid)

        if kind == "update_inputs":
            inputs = op.get("inputs") if isinstance(op.get("inputs"), list) else []
            return self.cmd_update_workflow_inputs({"skill_id": skill_id, "inputs": inputs}, rid)

        if kind == "parameterize":
            # Same command the understanding check's "varies" answer uses; one call per rewrite the
            # gate's dry run found (click label, page address / row id). Each declares the input.
            if not op.get("kinds"):
                raise _CommandError("invalid_input", "Nothing to make an input from.")
            result = {}
            for rewrite in op["kinds"]:
                result = self.cmd_parameterize_literal({
                    "skill_id": skill_id, "literal": op.get("literal"), "name": op.get("name"),
                    "default": op.get("literal"), "kind": "click" if rewrite == "click" else "value",
                }, rid)
            return result

        if kind == "replace_literals":
            find = str(op.get("find") or "")
            replace = str(op.get("replace") or "")
            return self.cmd_replace_literals({"skill_id": skill_id, "find": find, "replace_with": replace}, rid)

        if kind == "rename_workflow":
            return self.cmd_rename_skill({"skill_id": skill_id, "title": op.get("name")}, rid)

        if kind in ("set_loop_table", "make_table_loop", "click_to_address", "restore_step"):
            # One code-owned write: the table input and the loop's source change together (EXEC-63).
            import copy

            from conxa_compile.editor.copilot_proposals import apply_table_loop_op, resolve_step_index
            from conxa_compile.editor.workflow_mutations import click_to_address, restore_archived_step
            from conxa_core.storage.json_store import write_skill

            snapshot = copy.deepcopy(doc)
            try:
                if kind == "restore_step":
                    doc = restore_archived_step(doc, str(op.get("step_key") or ""))
                elif kind == "click_to_address":
                    doc = click_to_address(doc, resolve_step_index(doc, str(op.get("step_key") or "")), str(op.get("name") or ""))
                else:
                    doc = apply_table_loop_op(doc, op)
            except ValueError as exc:
                raise _CommandError("proposal_stale", "The steps changed since this was offered, so it could not be applied.") from exc
            self._push_undo(skill_id, snapshot)
            write_skill(skill_id, doc)
            result = _skill_response(skill_id, doc)
            result.update(self._history_flags(skill_id))
            return result

        # Every op below acts on one existing step; step_key is re-resolved against the CURRENT document.
        if kind in _STEP_SCOPED_OPS:
            return self._apply_step_scoped_op(skill_id, doc, op, kind, resolve_step_index(doc, str(op.get("step_key") or "").strip()), rid)

        raise _CommandError("unsupported_structural_op", f"Unknown structural op: {kind!r}")

    def _apply_step_scoped_op(
        self, skill_id: str, doc: dict[str, Any], op: dict[str, Any], kind: str, step_index: int, rid: str
    ) -> dict[str, Any]:
        from conxa_compile.compiler.action_semantics import action_name
        from conxa_compile.editor.copilot_proposals import identity_patch_from_source, resolve_step_index, _fields_patch, _merge_nested

        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        # body_* ops edit the body of the step they name: a loop's steps for a for_each, else an if-present's.
        container = "for_each" if action_name(steps[step_index]).lower() == "for_each" else "branch"
        base = {"skill_id": skill_id, "step_index": step_index}

        if kind == "body_delete_step":
            return self.cmd_delete_branch_step({**base, "nested_index": op.get("nested_index"), "container": container}, rid)
        if kind == "body_move_step":
            return self.cmd_reorder_branch_steps({**base, "new_order": op.get("new_order"), "container": container}, rid)
        if kind == "set_popup_decision":
            return self.cmd_set_fork_policy({**base, "state_id": op.get("state_id"), "policy": op.get("policy")}, rid)
        if kind == "flatten_popup":
            return self.cmd_flatten_fork({**base, "state_id": op.get("state_id")}, rid)
        if kind == "set_date_offset":
            return self.cmd_set_date_offset({**base, "days": op.get("days")}, rid)

        if kind == "body_insert_step":
            action_kind = str(op.get("action_kind") or "").strip()
            fields = op.get("fields") if isinstance(op.get("fields"), dict) else {}
            if fields:
                _refuse_address_edit(doc, step_index, _fields_patch(fields), kind=action_kind.lower())
            nested_before = len(((steps[step_index].get(container) or {}).get("steps")) or [])
            after_nested = op.get("after_nested_index")
            result = self.cmd_insert_branch_step({**base, "action_kind": action_kind, "insert_after": after_nested, "container": container}, rid)
            new_nested = nested_before if after_nested is None else after_nested + 1
            patch: dict[str, Any] = {}
            if op.get("identity_from_step_key"):
                source = steps[resolve_step_index(doc, str(op["identity_from_step_key"]).strip())]
                patch.update(identity_patch_from_source(action_kind, source))
            _merge_nested(patch, _fields_patch(fields))
            if patch:
                result = self.cmd_patch_step({**base, "path": f"{container}.steps[{new_nested}]", "patch": patch}, rid)
            return result

        raise _CommandError("unsupported_structural_op", f"Unknown structural op: {kind!r}")

    def cmd_copilot_load_session(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.editor.copilot_sessions import load_last_session

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        return {"messages": load_last_session(skill_id)}

    def cmd_copilot_save_session(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.editor.copilot_sessions import save_copilot_session

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        transcript = payload.get("transcript") if isinstance(payload.get("transcript"), list) else []
        save_copilot_session(skill_id, transcript)
        return {"ok": True}

    def cmd_copilot_verify(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Rebuild + retest a workflow after an accepted copilot proposal, then log the verdict.

        Two-phase, matching the renderer's confirm-then-run flow: `confirmed=False` (the default)
        only counts steps whose compiled `consequence` is "irreversible" and returns them for a
        confirmation prompt — no build, no browser. `confirmed=True` runs the exact commands a
        reviewer would click by hand (cmd_build_skill_package, then cmd_test_workflow) and derives
        a fixed/still_failing/progressed verdict by comparing the new run's failing step (if any)
        to the step under verification, written into edits.jsonl via append_verification.
        """
        from conxa_core.storage.json_store import read_skill

        from conxa_compile.compiler.step_key import step_keys
        from conxa_compile.editor.edit_log import append_verification
        from conxa_compile.editor.describe import describe_step
        from conxa_compile.editor.evidence import EvidenceError, build_evidence_bundle, find_workflow_for_skill

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_key = str(payload.get("step_key") or "").strip()
        proposal_id = str(payload.get("proposal_id") or "").strip() or None
        confirmed = bool(payload.get("confirmed"))

        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        workflow = find_workflow_for_skill(skill_id)
        if workflow is None:
            raise _CommandError("workflow_not_found", f"No workflow compiles skill {skill_id}")

        skills = doc.get("skills") if isinstance(doc.get("skills"), list) else []
        block0 = skills[0] if skills and isinstance(skills[0], dict) else {}
        steps = block0.get("steps") if isinstance(block0.get("steps"), list) else []

        if not confirmed:
            # Pre-flight only — CLAUDE.md/PROD-3's own consequence classification, not a re-typed
            # copy of the runtime's step-type idempotency table (they'd disagree). Known ceiling:
            # classify_consequence only marks a destructive/commit CLICK irreversible, so an
            # upload/keyboard-shortcut/checkbox-toggle step counts as 0 here even though the
            # runtime's isNonIdempotent guard treats it as non-reversible too. The dialog names
            # what it actually counted rather than implying a full audit.
            keys = step_keys(steps)
            irreversible = [
                {"step_key": key, "description": describe_step(step, i)}
                for i, (step, key) in enumerate(zip(steps, keys))
                if step.get("consequence") == "irreversible"
            ]
            return {"status": "confirm_required", "irreversible_count": len(irreversible), "irreversible_steps": irreversible}

        # BUILD-116 (3): secrets live only in memory, so after a restart a run would go ahead without them.
        if _secret_not_held(workflow.id, last_test_inputs(workflow)):
            raise _CommandError("inputs_required", "Studio doesn’t keep a password or other secret after it restarts. "
                                "Test this workflow from its conversation and type it again, then check the fix.")

        sink = _event_sink(rid)

        def _relay(message: str) -> None:
            sink({"phase": "copilot_verify", "text": message})

        _relay("Rebuilding skill package…")
        try:
            self.cmd_build_skill_package({"skill_slug": workflow.slug, "for_test": True}, rid)
        except _CommandError as exc:
            _relay(f"Build failed: {exc.message}")
            raise

        _relay(f"Running {workflow.name!r}…")
        try:
            result = self.cmd_test_workflow(
                {"workflow_id": workflow.id, "inputs": last_test_inputs(workflow), "headless": False},
                rid,
            )
        except _CommandError as exc:
            if exc.code != "workflow_test_failed":
                raise
            new_run_id = exc.run_id
            try:
                evidence = build_evidence_bundle(skill_id, run_id=new_run_id) if new_run_id else None
            except EvidenceError:
                evidence = None
            failed_step_key = evidence.get("failed_step_key") if evidence else None
            verdict = "still_failing" if failed_step_key == step_key else "progressed"
            if proposal_id:
                append_verification(
                    skill_id, proposal_id=proposal_id, step_key=step_key, verdict=verdict,
                    run_id=new_run_id or "", message=exc.message,
                )
            _relay(f"Retest failed: {exc.message}")
            return {"status": "verified", "verdict": verdict, "run_id": new_run_id, "message": exc.message}

        if result.get("status") == "cancelled":
            # EXEC-35: a user-initiated cancel is neither a pass nor a failure — writing a verdict
            # for it would poison the correction dataset with a false "fixed"/"still_failing".
            _relay("Verification cancelled.")
            return {"status": "cancelled", "run_id": result.get("run_id")}

        new_run_id = result.get("run_id")
        if proposal_id:
            append_verification(
                skill_id, proposal_id=proposal_id, step_key=step_key, verdict="fixed",
                run_id=new_run_id or "", message=result.get("message") or "",
            )
        _relay("Retest passed.")
        return {"status": "verified", "verdict": "fixed", "run_id": new_run_id, "message": result.get("message")}

    def cmd_reject_copilot_proposal(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_compile.editor.edit_log import append_decision

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_key = str(payload.get("step_key") or "").strip()
        proposal_id = str(payload.get("proposal_id") or "").strip()
        if not proposal_id:
            raise _CommandError("invalid_input", "proposal_id is required")
        if not step_key:
            # insert_overlay_branch proposals (BUILD-26 stage f) insert a new step rather than
            # editing an existing one, so they carry no step_key — log against the overlay
            # instead of leaving the field empty, so the decision log stays one shape.
            overlay_id = str(payload.get("overlay_id") or "").strip()
            step_key = f"overlay:{overlay_id}" if overlay_id else "overlay:unknown"

        append_decision(
            skill_id,
            proposal_id=proposal_id,
            decision="rejected",
            command=str(payload.get("command") or "patch_step"),
            field=str(payload.get("field") or ""),
            why=str(payload.get("why") or ""),
            step_key=step_key,
        )
        return {"ok": True}

    def cmd_accept_for_each_suggestion(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Accept a `compiler/loop_suggestion.py` finding (a one-click "generalize this to a
        loop" suggestion — no LLM involved in producing it, unlike the copilot proposals above,
        but sharing their accept/reject/undo/edit-log machinery since the governance story is
        the same: a compiler-computed change never applies itself).

        One atomic mutation (`apply_for_each_loop_suggestion`), not a composition of several
        cmd_* calls like `_accept_overlay_branch_proposal` — the wrap, the body rewrite, the
        upload rebind, and the new input all land in a single document write, so this is one
        undo entry, not several.

        `remove_redundant_click` (default true) answers the SEPARATE "remove this leftover
        click too?" popup Human Edit only asks when the suggestion has a
        `redundant_click_key` — a distinct Yes/No from accepting the loop itself
        (ReviewQuestionsDialog.tsx)."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import apply_for_each_loop_suggestion

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        suggestion = payload.get("suggestion")
        if not isinstance(suggestion, dict):
            raise _CommandError("invalid_input", "suggestion is required")
        remove_redundant_click = bool(payload.get("remove_redundant_click", True))
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = apply_for_each_loop_suggestion(doc, suggestion, remove_redundant_click=remove_redundant_click)
        except ValueError as exc:
            raise _CommandError(str(exc), f"Could not apply this suggestion: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_reject_for_each_suggestion(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Log the dismissal so `loop_suggestion.py::filter_rejected` (via
        `handlers/compile.py`) excludes this exact suggestion from the next compile's findings —
        writes into the SAME edits.jsonl every other proposal decision uses, so this feature's
        accept/reject rate is visible in the same place, not a second log."""
        from conxa_compile.editor.edit_log import append_decision

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        suggestion = payload.get("suggestion")
        if not isinstance(suggestion, dict):
            raise _CommandError("invalid_input", "suggestion is required")
        upload_step_key = str(suggestion.get("upload_step_key") or "").strip()
        suggestion_id = str(suggestion.get("id") or "").strip()
        if not upload_step_key or not suggestion_id:
            raise _CommandError("invalid_input", "suggestion.upload_step_key and suggestion.id are required")

        append_decision(
            skill_id,
            proposal_id=suggestion_id,
            decision="rejected",
            command="reject_for_each_suggestion",
            field="for_each_suggestion",
            why=str(suggestion.get("why") or ""),
            step_key=upload_step_key,
        )
        return {"ok": True}
