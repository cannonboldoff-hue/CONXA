"""Workflow-editor mutation command handlers (patch/reorder/undo/redo/sign-off)."""

from __future__ import annotations

from typing import Any

from handlers.protocol import _CommandError, _deep_merge, _event_sink, _safe_id, _skill_response
from conxa_compile.editor.step_path import (
    StepPathError,
    get_nested_step,
    is_best_effort_body,
    parse_nested_step_path,
    with_nested_step,
)


def _body_container(payload: dict[str, Any]) -> str:
    """Which nested body a body-step RPC edits: an if_present step's `branch` (default) or a for_each loop."""
    return "for_each" if payload.get("container") == "for_each" else "branch"


_EMPTY = (None, "", [], {})


def _patch_is_noop(step: dict[str, Any], patch: dict[str, Any]) -> bool:
    """True when every value the patch sets is already the step's, as the editor shows it: a bare action kind is
    {"action": kind} with the step's own address, and a null / absent field equals an empty one (WF-5: an unedited
    "Save step" on a navigate step rewrote `action`, an address key, and revoked the approval)."""
    def same(cur: Any, new: Any) -> bool:
        if isinstance(new, dict):
            return (cur in _EMPTY or isinstance(cur, dict)) and all(same((cur or {}).get(k), v) for k, v in new.items())
        return cur == new or (cur in _EMPTY and new in _EMPTY)

    act = step.get("action")
    if not isinstance(act, dict):
        act = {"action": act or ""}
    if act.get("action") == "navigate" and not act.get("url") and step.get("url"):
        act = {**act, "url": step["url"]}
    return same({**step, "action": act}, patch)


SIGN_IN_REFUSAL = ("Signing in is never part of a workflow, so a step can't type a password or open a sign-in page. "
                   "Studio signs in for the workflow with the app's saved sign-in.")


def _refuse_sign_in_edit(step: dict[str, Any], patch: dict[str, Any]) -> None:
    """Human Edit's half of the chat's sign-in refusal (``copilot_proposals.refuses_sign_in``, BUILD-102 (3)): both paths
    refuse the same change. Only what the save changes counts; the form re-sends a navigate step's unchanged address."""
    from conxa_compile.compiler.action_semantics import action_name
    from conxa_compile.editor.copilot_proposals import refuses_sign_in

    url = str(step.get("url") or "")
    changed = {k: v for k, v in patch.items() if v != step.get(k)
               and not (k == "action" and isinstance(v, dict) and str(v.get("url") or url) == url)}
    if refuses_sign_in(action_name(step).lower(), step, changed):
        raise _CommandError("sign_in_not_in_workflow", SIGN_IN_REFUSAL)


def _structural_refusal(exc: ValueError, fallback: str) -> _CommandError:
    """A refused structural change, in plain words: the shared span-before-irreversible rule always reads the same."""
    from conxa_compile.editor.patch_wording import SPAN_BEFORE_IRREVERSIBLE

    code = str(exc)
    return _CommandError(code, SPAN_BEFORE_IRREVERSIBLE if code == "agent_span_cannot_directly_precede_a_destructive_step" else fallback)


def _page_text_check_words(step: dict[str, Any], patch: dict[str, Any]) -> str:
    """The words of a "the page shows this text" check step with no element: such a step fails every run (it reads its
    words off an element, BUILD-104 (6)), so the words belong on the step before it. "" for anything else."""
    from conxa_compile.compiler.action_semantics import action_name

    if (action_name(step) not in ("check", "assert") or not {"check_kind", "check_text"} & set(patch)
            or str(step.get("check_kind") or "").strip().lower() != "text"
            or str((step.get("target") or {}).get("primary_selector") or "").strip()):
        return ""
    return str(step.get("check_text") or "").strip()


def _follow_renamed_input(steps: list[Any], old: str, new: str) -> None:
    """A box that was pasted into holds ``{{first box}}`` with no input of its own (compiler ``link_pasted_values``),
    so renaming the first box's input left it on the old name and a run asked for both (BUILD-110)."""
    from conxa_compile.compiler.second_opinion import rewrite_placeholder
    from conxa_compile.editor.step_path import walk_steps

    if not old or not new or old == new or any(s.get("input_binding") == old for s in walk_steps(steps)):
        return
    token = "{{%s}}" % old
    for s in walk_steps(steps):
        if s.get("input_binding") or str(s.get("value") or "").strip() != token:
            continue
        s["value"] = "{{%s}}" % new
        if isinstance(s.get("action"), dict) and "value" in s["action"]:
            s["action"] = {**s["action"], "value": s["value"]}
        for a in (s.get("validation") or {}).get("assertions") or []:
            for key in ("target", "expected"):
                if key in a:
                    a[key] = rewrite_placeholder(a[key], old, new)


def _source_event(step: dict[str, Any], doc: dict[str, Any]) -> dict[str, Any] | None:
    from conxa_compile.editor.source_event import find_source_event

    return find_source_event(step, doc)


def _saved_page(doc: dict[str, Any], ev: dict[str, Any]) -> str | None:
    from conxa_core.storage.snapshots import read_dom_snapshot

    session = str((doc.get("meta") or {}).get("source_session_id") or "")
    saved = str((ev.get("snapshot") or {}).get("dom_hash") or "")
    return read_dom_snapshot(session, saved) if session and saved else None


def _titled_pick_doc(doc: dict[str, Any], literal: str) -> dict[str, Any] | None:
    """The document with the clicked item picked by the search box's own input, when the item clicked right after typing
    carries the typed words as its title (compiler/first_row.py::titled_pick). None when it does not: the click then
    becomes an input of its own."""
    import re

    from conxa_compile.compiler.first_row import titled_pick
    from conxa_compile.editor.workflow_mutations import bind_titled_pick, cannot_be_undone, click_text_label

    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    want = " ".join(literal.split()).lower()
    action = lambda s: str(s.get("action") or "").lower()  # noqa: E731
    found = [i for i, s in enumerate(steps) if action(s) == "click" and not s.get("entity_binding")
             and click_text_label(s).lower() == want]
    if len(found) != 1 or cannot_be_undone(steps[found[0]]):
        return None
    click, tab = steps[found[0]], (steps[found[0]].get("tab") or {}).get("id")
    before = next((s for s in reversed(steps[:found[0]]) if action(s) not in ("scroll", "focus")), None)
    if before is None or action(before) not in ("type", "fill") or (before.get("tab") or {}).get("id") != tab:
        return None
    named = re.fullmatch(r"\{\{(\w+)\}\}", str(before.get("value") or ""))
    typed_ev, click_ev = _source_event(before, doc), _source_event(click, doc)
    if not named or not typed_ev or not click_ev:
        return None
    typed = str((typed_ev.get("action") or {}).get("value") or "")
    container = titled_pick(click_ev, typed, _saved_page(doc, click_ev))
    return bind_titled_pick(doc, found[0], named.group(1), " ".join(typed.split()), container) if container else None


class WorkflowEditorMixin:
    def _move_text_check(self, skill_id: str, doc: dict[str, Any], steps: list[Any], index: int, step: dict[str, Any],
                         words: str) -> dict[str, Any]:
        """The same edit chat makes for "add a check": the words become a check on the step before, and the check step
        that could never pass is removed."""
        from conxa_compile.editor.workflow_mutations import delete_step_at

        if index == 0:
            raise _CommandError("text_check_needs_a_step_before",
                                "There is no step before this check to put it on. Move the check after a step, then save.")
        previous = dict(steps[index - 1])
        kept = list((previous.get("validation") or {}).get("assertions") or [])
        moved = [a for a in (step.get("validation") or {}).get("assertions") or [] if a not in kept]
        steps[index - 1] = self._apply_step_patch(
            previous, {"validation": {"assertions": kept + moved + [{"type": "text_present", "target": words, "required": True}]}},
            previous_step=steps[index - 2] if index > 1 else None, next_step=steps[index + 1] if index + 1 < len(steps) else None,
            earlier_steps=steps[: index - 1])
        doc["skills"][0]["steps"] = steps
        try:
            return delete_step_at(doc, index)
        except ValueError as exc:
            raise _structural_refusal(exc, "That check couldn't be saved. Please try again.") from exc

    def _apply_step_patch(
        self,
        step: dict[str, Any],
        patch: dict[str, Any],
        *,
        in_branch_body: bool = False,
        previous_step: dict[str, Any] | None = None,
        next_step: dict[str, Any] | None = None,
        earlier_steps: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Validate + deep-merge a patch into a single (possibly nested) step dict, rebuilding
        identity_bundle.signals when the target selector list changed. Shared by cmd_patch_step's
        top-level and path-addressed (branch-body) flows so both go through the same gate.

        `previous_step` (top-level patches only — see validate_editor_patch's docstring) is the
        step immediately before this one, for the destructive-after-agent_span lint."""
        from conxa_compile.compiler.selector_filters import selector_passes_filters
        from conxa_compile.compiler.selector_grammar import (
            compute_merged_display_target,
            rebuild_identity_signals_from_target,
        )
        from conxa_compile.compiler.build import _confidence_from_identity_bundle
        from conxa_compile.compiler.patch import sync_derived_step_fields
        from conxa_compile.editor.patch_gate import validate_editor_patch
        from conxa_compile.policy.bundle import get_policy_bundle

        try:
            validate_editor_patch(step, patch, get_policy_bundle().data, in_branch_body=in_branch_body,
                                   previous_step=previous_step, next_step=next_step,
                                   earlier_steps=earlier_steps)
            _refuse_sign_in_edit(step, patch)
            # A plain deep-merge leaves every DERIVED field stale — semantic.final_intent (which
            # wins over top-level intent everywhere it matters), input_binding, the url shadows,
            # and the recovery block. Re-derive them here so the saved step is internally
            # consistent (audit findings C-2/M-1/M-2). Branch-body leaf steps never enter the
            # recovery cascade, so their recovery block is left untouched.
            merged = sync_derived_step_fields(_deep_merge(dict(step), patch), patch,
                                              sync_recovery=not in_branch_body)
        except ValueError as exc:
            # The code stays machine-readable (the UI branches on it); the message is what a person reads.
            from conxa_compile.editor.patch_wording import plain_patch_error

            raise _CommandError(str(exc), plain_patch_error(str(exc))) from exc

        if "target" in patch and isinstance(patch.get("target"), dict):
            tgt = merged.get("target") if isinstance(merged.get("target"), dict) else {}
            primary = str(tgt.get("primary_selector") or "").strip()
            if primary and not selector_passes_filters(primary):
                raise _CommandError("invalid_selector", f"primary_selector failed quality gates: {primary!r}")
            fallbacks = [str(fb).strip() for fb in (tgt.get("fallback_selectors") or []) if str(fb).strip()]
            for fb_s in fallbacks:
                if not selector_passes_filters(fb_s):
                    raise _CommandError("invalid_selector", f"fallback_selector failed quality gates: {fb_s!r}")

            # The form round-trips target: {primary_selector, fallback_selectors} on every save
            # (StepConfigForm.tsx), even ones that only touched intent/assertions — and that
            # display list already has the DTO's "recovery extras" (legacy/recovery-only
            # selectors) folded in. Only rebuild identity_bundle.signals — which promotes those
            # extras into the runtime hot path and can reset compile-time uniqueness/provenance
            # — when the saved selector list actually differs from what was displayed (audit H-4).
            displayed_primary, displayed_fallbacks = compute_merged_display_target(step)
            if primary != displayed_primary or fallbacks != displayed_fallbacks:
                if (merged.get("extract") or {}).get("caption"):   # re-pointed: look where told, not by the caption
                    merged["extract"] = {k: v for k, v in merged["extract"].items() if k != "caption"}
                # Rebuild identity_bundle.signals from the edited target selector list so the
                # runtime hot path reflects exactly what the editor shows. Editor order = priority.
                new_signals = rebuild_identity_signals_from_target(merged)
                if new_signals:
                    bundle = dict(merged.get("identity_bundle") or {})
                    bundle["signals"] = new_signals
                    merged["identity_bundle"] = bundle
                    try:
                        merged.setdefault("target", {})
                        merged["target"]["selector_confidence"] = _confidence_from_identity_bundle(bundle)
                    except Exception:
                        pass  # Non-critical — confidence will be recomputed on next compile.

        return merged

    def cmd_patch_step(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.compiler.patch import revalidate_step
        from conxa_compile.editor.workflow_mutations import reconcile_inputs_with_step_values

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        patch = dict(payload.get("patch") or {})
        # Optional path addressing a nested body step — "branch.steps[N]" (if_present, EXEC-1) or
        # "for_each.steps[N]" (EXEC-38). Absent for ordinary top-level step patches (unchanged
        # behavior). See conxa_compile/editor/step_path.py.
        path = payload.get("path")
        try:
            nested_path = parse_nested_step_path(path)
        except StepPathError as exc:
            raise _CommandError(exc.code, exc.message) from exc
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(doc)
        doc = dict(doc)
        skills = list(doc.get("skills") or [])
        if not skills:
            raise _CommandError("invalid_document", "No skills block")
        block = dict(skills[0])
        steps = list(block.get("steps") or [])
        if step_index < 0 or step_index >= len(steps):
            raise _CommandError("step_not_found", f"Step {step_index} out of range")
        parent_step = dict(steps[step_index])

        if nested_path is not None:
            try:
                nested_step = get_nested_step(parent_step, nested_path)
            except StepPathError as exc:
                raise _CommandError(exc.code, exc.message) from exc
            # A for_each loop body runs through the real recovery cascade (unlike a branch body —
            # see validate_editor_patch's docstring), so it must NOT set in_branch_body=True: that
            # would wrongly reject the Validation phase's own recovery/validation patches.
            merged_nested = self._apply_step_patch(nested_step, patch, in_branch_body=is_best_effort_body(parent_step, nested_path))
            if _page_text_check_words(merged_nested, patch):
                raise _CommandError("text_check_needs_element",
                                    "A check for words on the page can't be a step of its own here. Add “Text appears” "
                                    "to the checks of the step before it instead.")
            try:
                step = with_nested_step(parent_step, nested_path, merged_nested)
            except StepPathError as exc:
                raise _CommandError(exc.code, exc.message) from exc
            revalidation_target = merged_nested
        else:
            previous_step = steps[step_index - 1] if step_index > 0 else None
            following = steps[step_index + 1] if step_index + 1 < len(steps) else None
            step = self._apply_step_patch(parent_step, patch, in_branch_body=False, previous_step=previous_step,
                                          next_step=following, earlier_steps=steps[:step_index])
            revalidation_target = step
            words = _page_text_check_words(step, patch)
            if words:
                doc = self._move_text_check(skill_id, doc, steps, step_index, step, words)
                self._push_undo(skill_id, snapshot)
                write_skill(skill_id, doc)
                result = _skill_response(skill_id, doc, revalidate_step(doc["skills"][0]["steps"][step_index - 1]))
                result.update(self._history_flags(skill_id))
                return result
            if _patch_is_noop(parent_step, patch):
                # "Save step" with nothing edited: no write, so no new version, no reset test or approval, and the
                # step's address keeps its exact form (re-deriving turned a bare "navigate" into {"action", "url"}
                # and added signals.context, WF-5).
                result = _skill_response(skill_id, snapshot, revalidate_step(parent_step))
                result.update(self._history_flags(skill_id))
                return result

        steps[step_index] = step
        if "value" in patch:
            before = nested_step if nested_path is not None else parent_step
            steps = copy.deepcopy(steps)
            _follow_renamed_input(steps, str(before.get("input_binding") or ""),
                                  str(revalidation_target.get("input_binding") or ""))
        block["steps"] = steps
        skills[0] = block
        doc["skills"] = skills
        # A value edit can introduce a brand-new {{var}} — declare it so the runtime prompts
        # for it instead of substituting empty, and so a renamed variable's old declaration
        # isn't the only one left (audit finding M-3). Orphans are left for the drawer to flag.
        if "value" in patch:
            doc, _ = reconcile_inputs_with_step_values(doc)
        meta = dict(doc.get("meta") or {})
        meta["version"] = int(meta.get("version", 1)) + 1
        doc["meta"] = meta
        revalidation = revalidate_step(revalidation_target)
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc, revalidation)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_insert_branch_step(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Insert a leaf step into an if_present step's nested body (structural — mirrors
        cmd_insert_step, scoped to `steps[step_index]["branch"]["steps"]`), or, with
        `container: "for_each"`, into a for_each step's loop body."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import insert_branch_step

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        action_kind = str(payload.get("action_kind") or "click")
        insert_after = payload.get("insert_after")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = insert_branch_step(doc, step_index, action_kind, insert_after, _body_container(payload))
        except ValueError as exc:
            raise _CommandError(str(exc), f"Could not insert branch step: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_delete_branch_step(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import delete_branch_step

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        nested_index = int(payload.get("nested_index") or 0)
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = delete_branch_step(doc, step_index, nested_index, _body_container(payload))
        except ValueError as exc:
            raise _CommandError(str(exc), f"Could not delete branch step: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_reorder_branch_steps(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import reorder_branch_steps

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        new_order = list(payload.get("new_order") or [])
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = reorder_branch_steps(doc, step_index, new_order, _body_container(payload))
        except ValueError as exc:
            raise _CommandError(str(exc), f"Could not reorder branch steps: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_confirm_optional_interstitial(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Human confirms a recorder-flagged optional interstitial (recording-next-steps.md
        Priority 2) should be treated as one — converts the step into a real try_dismiss branch.
        Structural mutation, same shape as cmd_insert_branch_step: no patch_gate involved, the
        step's action/branch are rewritten wholesale by workflow_mutations.py."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import confirm_optional_interstitial

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        keep_as_step = bool(payload.get("keep_as_step"))
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = confirm_optional_interstitial(doc, step_index, keep_as_step=keep_as_step,
                                                may_be_missing=payload.get("may_be_missing"))
        except ValueError as exc:
            raise _CommandError(str(exc), f"Could not confirm optional interstitial: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_confirm_effect(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The author agreed, in the "How can we tell it worked?" question, that a step's completion checks are how
        they know it worked. Structural, code-only mutation: nothing here writes a check."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import confirm_effect

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = confirm_effect(doc, step_index)
        except ValueError as exc:
            raise _CommandError(str(exc), f"Could not confirm how this step is known to have worked: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_set_fork_policy(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The author's decision for one popup state of an outcome fork. Structural mutation (the
        fork's policy is not patchable) and the only place a policy gains ``author_approved``."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import set_fork_policy

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        policy = payload.get("policy") if isinstance(payload.get("policy"), dict) else {}
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = set_fork_policy(doc, step_index, str(payload.get("state_id") or ""), policy)
        except ValueError as exc:
            raise _CommandError(str(exc), f"Could not set the popup decision: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_remove_popup_answer(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Forget one popup answer kept in the workflow: that popup is asked about again."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import remove_popup_answer

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = remove_popup_answer(doc, int(payload.get("index") or 0))
        except ValueError as exc:
            raise _CommandError(str(exc), "That popup answer is no longer there.") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_flatten_fork(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The popup shows up every time and the recorded choice is the answer: replace the fork with the
        ordinary recorded steps (see workflow_mutations.flatten_fork_to_recorded_option)."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import flatten_fork_to_recorded_option

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = flatten_fork_to_recorded_option(doc, step_index, str(payload.get("state_id") or ""))
        except ValueError as exc:
            raise _structural_refusal(exc, f"Could not make the popup a normal step: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_add_known_popup_fork(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Add a fork for a popup the app map knows from other workflows (asks a person by default)."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import add_known_popup_fork

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        popup = payload.get("popup") if isinstance(payload.get("popup"), dict) else {}
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        try:
            doc = add_known_popup_fork(doc, step_index, popup)
        except ValueError as exc:
            raise _CommandError(str(exc), f"Could not add the popup: {exc}") from exc
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_validate_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        from conxa_core.storage.json_store import read_skill
        from conxa_compile.editor.workflow_mutations import validate_skill_document

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        return validate_skill_document(doc)

    def cmd_reorder_steps(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import reorder_steps

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        new_order = list(payload.get("new_order") or [])
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(doc)
        try:
            doc = reorder_steps(doc, new_order)
        except ValueError as exc:
            raise _structural_refusal(exc, "Those steps couldn't be moved. Please try again.") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_insert_step(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import insert_step_after

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        action_kind = str(payload.get("action_kind") or "click")
        insert_after = payload.get("insert_after")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(doc)
        try:
            doc = insert_step_after(doc, action_kind, insert_after, confirm_only=bool(payload.get("confirm_only")))
        except ValueError as exc:
            raise _structural_refusal(exc, "That step couldn't be added. Please try again.") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_delete_step(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import delete_step_at

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        step_index = int(payload.get("step_index") or 0)
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(doc)
        try:
            doc = delete_step_at(doc, step_index)
        except ValueError as exc:
            raise _structural_refusal(exc, "That step couldn't be removed. Please try again.") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_left_out_steps(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """The actions the build left out that Human Edit can put back (EZ-16), named in plain words."""
        from conxa_core.storage.json_store import read_skill
        from conxa_compile.conversation.clarify import step_name

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        report = doc.get("compile_report") if isinstance(doc.get("compile_report"), dict) else {}
        # Only the ones restore_archived_step can put back (it needs where the step was recorded).
        items = [
            {"step_key": str(a.get("step_key") or ""), "title": step_name(a.get("step") or {})}
            for a in report.get("archived_steps") or []
            if isinstance(a, dict) and a.get("step_key") and isinstance((a.get("step") or {}).get("source_event"), int)
        ]
        return {"steps": items}

    def cmd_restore_left_out_step(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import restore_archived_step

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(doc)
        try:
            doc = restore_archived_step(doc, str(payload.get("step_key") or ""))
        except ValueError as exc:
            raise _structural_refusal(exc, "That step couldn't be put back. Please try again.") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_update_workflow_inputs(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import merge_skill_inputs

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        inputs = list(payload.get("inputs") or [])
        title = payload.get("title")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(doc)
        try:
            doc = merge_skill_inputs(doc, inputs, title)
        except ValueError as exc:
            raise _CommandError(str(exc), f"Invalid variables: {exc}") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        return {"skill_id": skill_id, "ok": True}

    def cmd_splice_segment(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Replace everything from a step onward with the steps of a separately compiled segment (a
        re-recording that picked up at that step). The steps before it keep their keys, so Clarify answers
        about them stay true; answers about replaced steps are flagged ``stale``. Undoable like any edit."""
        import copy
        from conxa_compile.conversation import clarify_store
        from conxa_compile.compiler.step_key import step_keys
        from conxa_compile.editor.copilot_proposals import ProposalError, resolve_step_index
        from conxa_compile.editor.workflow_mutations import replace_step_range
        from conxa_core.storage.json_store import read_skill, write_skill

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        segment_id = _safe_id(payload.get("segment_skill_id"), "segment_skill_id")
        doc, segment = read_skill(skill_id), read_skill(segment_id)
        if doc is None or segment is None:
            raise _CommandError("skill_not_found", "The workflow or the new recording is missing.")
        try:
            start = resolve_step_index(doc, str(payload.get("from_step_key") or ""))
        except ProposalError as exc:
            raise _CommandError(exc.code, exc.message) from exc
        new_steps = [s for s in ((segment.get("skills") or [{}])[0] or {}).get("steps") or [] if isinstance(s, dict)]
        if not new_steps:
            raise _CommandError("empty_segment", "The new recording has no steps to add.")
        snapshot = copy.deepcopy(doc)
        try:
            doc = replace_step_range(doc, start, new_steps)
        except ValueError as exc:
            raise _structural_refusal(exc, f"Couldn\u2019t replace those steps: {exc}") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        workflow = next((w for w in __import__("conxa_core.storage.workflow_store", fromlist=["list_workflows"]).list_workflows() if w.skill_id == skill_id), None)
        stale = clarify_store.mark_stale(workflow.id, set(step_keys(steps))) if workflow is not None else 0
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        result.update({"replaced_from": start, "added": len(new_steps), "stale_answers": stale})
        return result

    def cmd_branch_segment(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        """Add a separately compiled segment (a recording that picked up at a step) as a second way the
        workflow can go from that step on, instead of replacing what is there. Undoable like any edit."""
        import copy
        from conxa_compile.conversation import clarify_store
        from conxa_compile.compiler.step_key import step_keys
        from conxa_compile.editor.copilot_proposals import ProposalError, resolve_step_index
        from conxa_compile.editor.workflow_mutations import wrap_variant_branch
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_core.storage.workflow_store import list_workflows

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        segment_id = _safe_id(payload.get("segment_skill_id"), "segment_skill_id")
        doc, segment = read_skill(skill_id), read_skill(segment_id)
        if doc is None or segment is None:
            raise _CommandError("skill_not_found", "The workflow or the new recording is missing.")
        try:
            start = resolve_step_index(doc, str(payload.get("from_step_key") or ""))
        except ProposalError as exc:
            raise _CommandError(exc.code, exc.message) from exc
        new_steps = [s for s in ((segment.get("skills") or [{}])[0] or {}).get("steps") or [] if isinstance(s, dict)]
        snapshot = copy.deepcopy(doc)
        try:
            doc = wrap_variant_branch(doc, start, new_steps)
        except ValueError as exc:
            raise _CommandError(str(exc), f"Couldn\u2019t add that as another way: {exc}") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        workflow = next((w for w in list_workflows() if w.skill_id == skill_id), None)
        stale = clarify_store.mark_stale(workflow.id, set(step_keys(steps))) if workflow is not None else 0
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        result.update({"branched_from": start, "added": len(new_steps), "stale_answers": stale})
        return result

    def cmd_parameterize_literal(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Make one recorded value (a page address, a row identifier) a run input. See
        workflow_mutations.parameterize_literal for exactly what it rewrites."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import parameterize_click_text, parameterize_literal

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(doc)
        try:
            # "click": the visible text of a clicked item (identity signals); else a page address / record id
            mutate = parameterize_click_text if payload.get("kind") == "click" else parameterize_literal
            picked = _titled_pick_doc(doc, str(payload.get("literal") or "")) if payload.get("kind") == "click" else None
            doc, changed = (picked, 1) if picked else mutate(
                doc, str(payload.get("literal") or ""), str(payload.get("name") or ""),
                default=str(payload.get("default") or ""))
        except ValueError as exc:
            why = ("It is already filled in each time, or it is no longer in the workflow."
                   if str(exc) == "literal_not_found" else str(exc))
            raise _CommandError(str(exc), f"Could not make that value an input. {why}") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        result["changed"] = changed
        return result

    def cmd_set_date_offset(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        """Make a date step "today plus N days". See workflow_mutations.set_date_offset."""
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import set_date_offset

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        snapshot = copy.deepcopy(doc)
        try:
            doc = set_date_offset(doc, int(payload.get("step_index")), payload.get("days"))
        except (TypeError, ValueError) as exc:
            raise _CommandError("date_offset_invalid", f"Could not make that date relative: {exc}") from exc
        self._push_undo(skill_id, snapshot)
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_replace_literals(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill
        from conxa_compile.editor.workflow_mutations import (
            reconcile_inputs_with_step_values,
            replace_string_literals_in_skill_document,
        )

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        find = str(payload.get("find") or "")
        replace_with = str(payload.get("replace_with") or "")
        doc = read_skill(skill_id)
        if doc is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._push_undo(skill_id, copy.deepcopy(doc))
        doc, match_count = replace_string_literals_in_skill_document(doc, find, replace_with)
        # A replace that turns literal text into {{var}} must declare that variable too (M-3).
        doc, _ = reconcile_inputs_with_step_values(doc)
        write_skill(skill_id, doc)
        result = _skill_response(skill_id, doc)
        result.update(self._history_flags(skill_id))
        result["match_count"] = match_count
        return result

    def cmd_undo_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        undo_stack = self._undo_stacks.get(skill_id, [])
        if not undo_stack:
            raise _CommandError("nothing_to_undo", "No undo history for this skill")
        current = read_skill(skill_id)
        if current is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._redo_stacks.setdefault(skill_id, []).append(copy.deepcopy(current))
        prev_doc = undo_stack.pop()
        prev_doc = dict(prev_doc)
        meta = dict(prev_doc.get("meta") or {})
        meta["version"] = int(meta.get("version", 1)) + 1
        prev_doc["meta"] = meta
        write_skill(skill_id, prev_doc)
        result = _skill_response(skill_id, prev_doc)
        result.update(self._history_flags(skill_id))
        return result

    def cmd_redo_workflow(self, payload: dict[str, Any], _rid: str) -> dict[str, Any]:
        import copy
        from conxa_core.storage.json_store import read_skill, write_skill

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        redo_stack = self._redo_stacks.get(skill_id, [])
        if not redo_stack:
            raise _CommandError("nothing_to_redo", "No redo history for this skill")
        current = read_skill(skill_id)
        if current is None:
            raise _CommandError("skill_not_found", f"No skill {skill_id}")
        self._undo_stacks.setdefault(skill_id, []).append(copy.deepcopy(current))
        next_doc = redo_stack.pop()
        next_doc = dict(next_doc)
        meta = dict(next_doc.get("meta") or {})
        meta["version"] = int(meta.get("version", 1)) + 1
        next_doc["meta"] = meta
        write_skill(skill_id, next_doc)
        result = _skill_response(skill_id, next_doc)
        result.update(self._history_flags(skill_id))
        return result

    @staticmethod
    def _open_next_version(workflow: Any, sink: Any) -> None:
        """An approved workflow that was changed is being tested or approved: that starts its next chat."""
        if not workflow.changed_since_approval:
            return
        from conxa_compile.conversation import chat_versions
        from conxa_core.storage.workflow_store import save_workflow

        chat_versions.start(workflow.id)
        workflow.changed_since_approval = False
        save_workflow(workflow)
        sink({"phase": "thread_reset", "thread_id": f"wf:{workflow.id}"})

    def cmd_sign_off_workflow(self, payload: dict[str, Any], rid: str) -> dict[str, Any]:
        import time
        from conxa_core.storage.workflow_store import list_workflows, save_workflow
        from conxa_core.workspace import LOCAL_WORKSPACE_ID

        skill_id = _safe_id(payload.get("skill_id"), "skill_id")
        workspace_id = str(payload.get("workspace_id") or "").strip() or LOCAL_WORKSPACE_ID
        target_workflow = None
        for wf in list_workflows(workspace_id):
            if wf.skill_id == skill_id:
                from conxa_compile.practice import replay

                if replay.is_demo(wf):
                    raise _CommandError("practice_workflow", "This is a practice workflow, made on the practice company, so it can’t be approved or published. Record your own workflow to publish.")
                self._require_no_unanswered_questions([wf])  # an unanswered question blocks approval
                self._open_next_version(wf, _event_sink(rid))
                wf.edited_at = time.time()
                wf.signed_off = True
                save_workflow(wf)
                target_workflow = wf
                break

        if target_workflow is None:
            return {"skill_id": skill_id, "signed_off": True, "built": False, "waiting_on": []}

        # Sign-off gates the build (skill_package_builder.py's raise-on-uncompiled/unedited
        # is the enforcement point); auto-build fires the moment THIS workflow satisfies
        # that gate — scoped to only_workflow_id, so a sibling workflow that isn't
        # compiled/edited yet never blocks or gets swept into this workflow's build.
        from conxa_compile.skill_package_builder import build_skill_package

        sink = _event_sink(rid)
        try:
            # company_name is only used the first time this workspace ever builds a
            # skill package (SkillPack.get_or_create) — falls back to this workflow's
            # own name, matching the old company_name = plugin.name default.
            build_skill_package(
                workspace_id,
                company_name=target_workflow.name,
                only_workflow_id=target_workflow.id,
                realtime_sink=sink,
            )
            return {"skill_id": skill_id, "signed_off": True, "built": True, "waiting_on": []}
        except Exception as exc:
            sink({"kind": "skill_package_build", "message": f"Auto-build failed: {exc}"})
            return {
                "skill_id": skill_id,
                "signed_off": True,
                "built": False,
                "waiting_on": [],
                "build_error": str(exc),
            }

