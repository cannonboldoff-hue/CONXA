"""Phase 3 — compile normalized events into a SkillPackage (no runtime execution)."""

from __future__ import annotations

import json
import time
from urllib.parse import urlsplit
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from conxa_compile.compiler.action_policy import no_recovery_block, recovery_enabled_for_action
from conxa_compile.compiler.build_checks import (
    _build_validation, _flag_weak_evidence, _proof_for, follow_judgement,
)
from conxa_compile.compiler.build_common import _compile_log
from conxa_compile.compiler.build_follow import (
    _deduplicate_input_bindings, _recorded_page, bind_suggestion_picks, follow_newest_version,
    link_pasted_values, mark_typed_rechecks, rebind_searched_clicks,
)
from conxa_compile.compiler.build_identity import (
    _build_identity_bundle, _build_structural_fingerprint, _build_target, _fingerprint_is_weak,
    _load_step_snapshot, _populate_hover_chains,
)
from conxa_compile.compiler.build_prepare import (
    _mark_choose_file_presses, _record_drops, _record_unaccounted, link_upload_picks, prepare_compile_events,
)
from conxa_compile.compiler.build_reads import (
    _finish_extract_steps, _keep_read_names_off_inputs, _name_reads_from_intent, _unpin_searched_reads,
)
from conxa_compile.compiler.build_report import _build_compile_report
from conxa_compile.compiler.build_review import (
    _apply_second_opinion, _box_opening_sequences, _describe_without_left_out_drawing,
    _drop_hints_no_popup_explains, _element_changing_sequences, _join_date_groups, _review_loop_candidates,
    _rewrite_loop_suggestions_for_review,
)
from conxa_compile.compiler.choice import collapse_choice_group_runs, derive_choice
from conxa_compile.compiler.commit_ordering import lint_commit_ordering
from conxa_compile.compiler.content_free_identity import strip_input_words
from conxa_compile.compiler.date_picker import collapse_date_picker_runs, convert_typed_date_steps
from conxa_compile.compiler.decision_layer import rank_merged_anchors
from conxa_compile.compiler.destructive_semantics import (
    classify_consequence, destructive_compiler_step, undoable_by_effect,
)
from conxa_compile.compiler.entity_binding import (
    unify_panel_scopes, collect_input_literal_values, detect_entity_binding, POSITIONAL_ENGINES,
    edited_values, row_action_in_list, typed_values, upgrade_entity_binding_identifiers,
)
from conxa_compile.compiler.input_binding import derive_input_binding
from conxa_compile.compiler.loop_suggestion import detect_download_upload_loop_candidates
from conxa_compile.compiler.outcome_fork import build_outcome_forks
from conxa_compile.compiler.proof_picker import add_page_side_proof, run_proof_picker
from conxa_compile.compiler.recovery_policy import (
    default_recovery_block, merge_recovery_strategies_for_wait_shape,
)
from conxa_compile.compiler.second_opinion import popup_fingerprint
from conxa_compile.compiler.selector_filters import filter_selectors_dict
from conxa_compile.compiler.start_and_tabs import (
    _insert_start_navigate_step, _navigate_step, _secret_values_as_inputs, secret_start_refusal,
)
from conxa_compile.compiler.start_origin import stamp_start_origin
from conxa_compile.compiler.state_validation import (
    capture_state_snapshot, compare_state, merge_dom_diff_evidence, optimize_scroll, scroll_payload,
)
from conxa_compile.compiler.step_anchors import clean_anchors
from conxa_compile.compiler.step_key import assign_compile_ids
from conxa_compile.compiler.upload_binding import apply_bindings_to_compiled_steps
from conxa_compile.compiler.video_context import apply_video_context
from conxa_compile.compiler.virtualized import detect_virtualized_container
from conxa_compile.conversation import decisions
from conxa_compile.editor.action_registry import MARKER_ACTIONS
from conxa_compile.llm import model_ledger
from conxa_compile.policy.bundle import PolicyBundle, get_policy_bundle
from conxa_compile.policy.intent_ontology import intent_specificity_score, normalize_compiler_intent
from conxa_core.config import settings
from conxa_core.models.events import RecordedEvent
from conxa_core.models.skill_spec import (
    DecisionPolicy, HandlerHints, RecoveryBlock, SkillBlock, SkillMeta, SkillPackage, SkillPolicies,
    SkillStep, ValidationBlock,
)


def _default_confidence_protocol(bundle: PolicyBundle) -> dict[str, Any]:
    return bundle.as_confidence_protocol_fragment()


def _build_frame_context(ev: dict[str, Any]) -> dict[str, Any]:
    """Structural iframe-chain marker (url/url_pattern per level).

    Frame element resolution at runtime is driven by `identity_bundle.frame_chain`; this carries
    only the chain depth + url markers needed for frame_enter/frame_exit and diagnostics.
    """
    frame = ev.get("frame")
    if not isinstance(frame, dict):
        return {}
    chain = frame.get("chain")
    if not isinstance(chain, list):
        return {}
    out_chain: list[dict[str, Any]] = []
    for raw in chain:
        if not isinstance(raw, dict):
            continue
        if not (raw.get("fingerprint") or {}).get("signals"):
            continue
        out_chain.append(
            {
                "url": str(raw.get("url") or "").strip(),
                "url_pattern": str(raw.get("url_pattern") or "").strip(),
            }
        )
    return {"chain": out_chain} if out_chain else {}


def _build_tab_context(ev: dict[str, Any]) -> dict[str, Any]:
    """Which browser tab this event was recorded on (RecordedEvent.tab). The runtime resolves
    each step's page from this at replay time — see runtime/app/page/tabs.js::resolveStepPage.

    Every tab gets an explicit block, including tab_0. The earlier convention ("empty block
    means tab_0") made a return-to-the-initial-tab `tab_switch` marker destination-less, so the
    runtime's mis-stamp guard (tabs.js::stepInheritsPage) swallowed it and the switch back to
    tab_0 replayed as a no-op — see FIX.md 2026-08-23. Absent/blank tab (recordings made before
    multi-tab support) still means "tab_0" at runtime, so old skills replay unchanged."""
    tab = ev.get("tab")
    if not isinstance(tab, dict):
        return {}
    tab_id = str(tab.get("id") or "").strip()
    if not tab_id:
        return {}
    return {
        "id": tab_id,
        "index": tab.get("index", 0),
        "opened_by": str(tab.get("opened_by") or "initial"),
        "opener_tab": tab.get("opener_tab"),
        # Editor display only (WorkflowViewer.tsx's tab-boundary divider) — the runtime-facing
        # copy in execution.json (see _sanitize_runtime_tab) deliberately drops this.
        "url": str(tab.get("url") or "").strip(),
    }


# What a marker step is called on screen. Markers carry no LLM intent, so without these every one reads
# as its action name ("Tab open").
_MARKER_TITLES = {
    "tab_switch": "Switch to another tab",
    "download_observed": "A file downloads",
    "dialog_appeared": "A browser dialog appears",
    "dialog_accept": "Accept the browser dialog",
    "dialog_dismiss": "Dismiss the browser dialog",
}


def _merge_compile_warnings(
    protocol: dict[str, Any],
    ev_with_intent: dict[str, Any],
    merged_anchors: list[dict[str, Any]],
    policy: dict[str, Any],
    *,
    weak_fingerprint: bool = False,
) -> dict[str, Any]:
    out = dict(protocol)
    cw = dict(out.get("compile_warnings") or {})
    if weak_fingerprint:
        cw["weak_fingerprint"] = True
    unc = policy.get("uncertainty") if isinstance(policy.get("uncertainty"), dict) else {}
    min_a = int(unc.get("destructive_min_anchors_warn", 2))
    # The full-sentence entry (relation == "target_sentence") isn't a discriminative
    # short anchor — exclude it so it can't silently mask a genuinely low anchor count.
    discriminative_count = sum(1 for a in merged_anchors if a.get("relation") != "target_sentence")
    if destructive_compiler_step(ev_with_intent, policy) and discriminative_count < min_a:
        cw["destructive_low_anchor_count"] = True
    if cw:
        out["compile_warnings"] = cw
    return out


def _fallback_anchors_from_event(ev_with_intent: dict[str, Any], policy: dict[str, Any]) -> list[dict[str, Any]]:
    anchors = clean_anchors(
        ev_with_intent.get("anchors") or [],
        ev_with_intent.get("context") or {},
        policy,
        target=dict(ev_with_intent.get("target") or {}),
        semantic=dict(ev_with_intent.get("semantic") or {}),
    )
    target = ev_with_intent.get("target") if isinstance(ev_with_intent.get("target"), dict) else {}
    semantic = ev_with_intent.get("semantic") if isinstance(ev_with_intent.get("semantic"), dict) else {}
    direct = ""
    for key in ("inner_text", "aria_label", "name", "placeholder"):
        direct = str(target.get(key) or "").strip()
        if direct:
            break
    if not direct:
        direct = str(semantic.get("normalized_text") or "").strip()
    direct = " ".join(direct.lower().split())[:96]
    if direct and direct not in {"button", "input", "link", "element"}:
        target_anchor = {"element": direct, "relation": "target"}
        anchors = [target_anchor, *[a for a in anchors if str(a.get("element") or "").lower() != direct]]
    return anchors


# Kept for the copilot's screenshot lookup (editor/copilot_retrieval.py); the
# compiler itself no longer records screenshot paths on steps.
def _persisted_visual_asset_path(
    ev: dict[str, Any],
    rel: str | None,
    *,
    session_id_fallback: str = "",
) -> str:
    """Turn recorder-relative paths (files under sessions/<id>/) into paths under data_dir."""
    if not rel or not isinstance(rel, str):
        return ""
    r = rel.strip().replace("\\", "/")
    if not r or ".." in r:
        return ""
    if r.startswith("sessions/"):
        return r
    session_id = str((ev.get("extras") or {}).get("session_id") or "").strip()
    if not session_id:
        session_id = str(session_id_fallback or "").strip()
    if session_id:
        return f"sessions/{session_id}/{r}"
    return r


def _extract_visited_hosts(cleaned_events: list[dict[str, Any]]) -> list[str]:
    """Every hostname this recording actually navigated to — main frame
    (ev.page.url) and any tab opened during the recording (ev.tab.url) — so
    SkillMeta.visited_hosts can flag unclaimed_hosts from everywhere the workflow
    goes, not just where it starts. See group_store.unclaimed_hosts."""
    from conxa_compile.recorder.session_common import extract_visited_hosts

    return extract_visited_hosts(cleaned_events)


def build_signal_reference(ev: dict[str, Any]) -> dict[str, Any]:
    return {
        "action_kind": ev.get("action", {}).get("action"),
        "target": ev.get("target") or {},
        "selectors": ev.get("selectors") or {},
        "semantic": ev.get("semantic") or {},
        "context": ev.get("context") or {},
        "anchors": ev.get("anchors") or [],
        "visual": {
            "bbox": (ev.get("visual") or {}).get("bbox") or {},
            "viewport": (ev.get("visual") or {}).get("viewport") or "",
            "scroll_position": (ev.get("visual") or {}).get("scroll_position") or "",
        },
        "state_after": (ev.get("state_change") or {}).get("after") or "",
        "page_url": (ev.get("page") or {}).get("url") or "",
        "page_title": (ev.get("page") or {}).get("title") or "",
    }


def _read_environment_sidecar(session_root: Path) -> dict[str, Any]:
    """EXEC-36: read the recording environment sidecar written by
    recorder/session_payloads.py::_write_environment_sync. Best-effort — a missing sidecar (a session
    recorded before this field existed, or a page that never finished loading) compiles cleanly
    with an empty dict, which the runtime treats as "unknown," never as a mismatch."""
    path = session_root / "environment.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return {}
    return data if isinstance(data, dict) else {}


def _read_login_drops_sidecar(session_root: Path) -> list[dict[str, Any]]:
    """Events the recorder dropped because they happened while signing in (recorder/session.py
    writes login_drops.json). Entries carry only the pass and the action name, never a value, so a
    typed password cannot reach the compile report. Missing or malformed: nothing to report."""
    try:
        data = json.loads((session_root / "login_drops.json").read_text(encoding="utf-8"))
    except Exception:  # noqa: BLE001
        return []
    if not isinstance(data, list):
        return []
    return [{"pass": "login_page", "action": str(d.get("action") or "")} for d in data if isinstance(d, dict)]


def _build_signals(
    ev: dict[str, Any],
    *,
    resolved_intent: str,
    policy: dict[str, Any],
    anchors_override: list[dict[str, Any]] | None = None,
) -> dict[str, Any]:
    visual = ev.get("visual") or {}
    target = dict(ev.get("target") or {})
    selectors = filter_selectors_dict(dict(ev.get("selectors") or {}))
    semantic = dict(ev.get("semantic") or {})
    semantic.pop("llm_confidence", None)
    semantic.pop("llm_source", None)
    semantic["final_intent"] = resolved_intent
    semantic["llm_intent"] = resolved_intent
    semantic.pop("intent_hint", None)
    is_scroll = str((ev.get("action") or {}).get("action") or "") == "scroll"
    sig_cfg = policy.get("signals") if isinstance(policy.get("signals"), dict) else {}
    text_max = int(sig_cfg.get("build_inner_text_max", 240))
    sib_max = int(sig_cfg.get("pipeline_siblings_max", 4))
    if is_scroll:
        target.pop("inner_text", None)
    else:
        target["inner_text"] = str(target.get("inner_text") or "")[:text_max]
    compact_context = dict(ev.get("context") or {})
    compact_context["siblings"] = list(compact_context.get("siblings") or [])[:sib_max]
    post_condition = ev.get("post_condition") if isinstance(ev.get("post_condition"), dict) else {}
    signals = {
        "dom": target,
        # BUILD-25 stage d: stashed here (compile-internal only, never copied
        # into the shipped pack by skill_package_builder_saved_skill.py) so
        # _review_inputs can read it back later, once steps no longer
        # align 1:1 with cleaned_events. Mirrors _build_assertions's own
        # classified_effect read from the same field.
        "post_condition_effect": str(post_condition.get("classified_effect") or ""),
        "selectors": {
            "aria": selectors.get("aria"),
            "text_based": selectors.get("text_based"),
            "css": selectors.get("css"),
            "xpath": selectors.get("xpath"),
        },
        "semantic": semantic,
        "context": {
            **compact_context,
            "page_url": (ev.get("page") or {}).get("url") or "",
            "page_title": (ev.get("page") or {}).get("title") or "",
            "timing": ev.get("timing") or {},
        },
        "anchors": (
            anchors_override
            if anchors_override is not None
            else clean_anchors(
                ev.get("anchors") or [],
                ev.get("context") or {},
                policy,
                target=dict(ev.get("target") or {}),
                semantic=dict(ev.get("semantic") or {}),
            )
        ),
        "visual": {
            "bbox": visual.get("bbox") or {},
            "viewport": visual.get("viewport") or "",
            "scroll_position": visual.get("scroll_position") or "",
        },
    }
    if is_scroll:
        return {"visual": {"scroll_position": visual.get("scroll_position") or ""}}
    return signals


def _derive_input_binding(ev: dict[str, Any], policy: dict[str, Any]) -> tuple[Any, str | None]:
    """Delegate to derive_input_binding with priority signals (label_text → placeholder → aria_label → value pattern → input_type)."""
    value, binding = derive_input_binding(ev, policy)
    # Emptying a box is not a value anyone supplies: as an input it was required and could not be left blank,
    # so the test could not even start (WF-3 Leg A: clearing the search box).
    if binding and (ev.get("action") or {}).get("value") == "":
        return "", None
    # BUILD-38: the person said, while recording, that this typed value stays exactly as recorded.
    # That is their meaning, not a selector — it keeps the literal and drops the input. Absent a
    # hint (the usual case) nothing changes.
    if binding and (ev.get("extras") or {}).get("user_varies") is False:
        raw = (ev.get("action") or {}).get("value")
        if isinstance(raw, str) and raw:
            return raw, None
    return value, binding


def _build_step(
    ev: dict[str, Any],
    bundle: PolicyBundle,
    *,
    session_root: Path,
    step_index: int,
    graph_intent_token: str | None = None,
    typed_before: list[str] | None = None,
    edited: set[str] | frozenset[str] = frozenset(),
) -> SkillStep:
    policy = bundle.data
    action_payload = optimize_scroll(ev)
    started = time.perf_counter()
    _compile_log(
        "compile_step",
        f"Compiling step {step_index + 1}.",
        {"phase": "step_start", "step_index": step_index, "action": action_payload},
    )
    if action_payload == "scroll":
        scroll_action = scroll_payload(ev, policy)
        visual = ev.get("visual") or {}
        scroll_position = visual.get("scroll_position") or ""
        visual_signals: dict[str, Any] = {"scroll_position": scroll_position}
        step = SkillStep(
            action=scroll_action,
            intent="scroll_viewport",
            frame=_build_frame_context(ev),
            tab=_build_tab_context(ev),
            signals={
                "visual": visual_signals,
            },
            recovery=RecoveryBlock(**no_recovery_block("scroll_viewport")),
        )
        _compile_log(
            "compile_step",
            f"Compiled step {step_index + 1}.",
            {
                "phase": "step_done",
                "step_index": step_index,
                "action": action_payload,
                "intent": step.intent,
                "duration_ms": round((time.perf_counter() - started) * 1000, 2),
            },
        )
        return step
    if action_payload in MARKER_ACTIONS:
        # download_observed's recorded value ({"url", "suggested_filename"}) must survive to
        # execution.json — skill_package_builder_saved_skill.py::_bind_downloads_to_uploads
        # matches it against a later upload step's recorded filename to wire a same-run
        # download->upload handoff (EXEC-10/W-2). dialog_accept/dialog_dismiss's recorded value
        # ({"type","message","value"}, see session.py::_drain_js_dialog_sync) is kept the same
        # way so runtime/app/handlers/dialogs.js can replay the human's actual answer instead of always
        # accepting with empty text. Other markers carry no payload worth keeping.
        marker_value = None
        marker_input_binding = None
        if action_payload == "download_observed":
            raw_value = (ev.get("action") or {}).get("value")
            if raw_value:
                marker_value = str(raw_value)
        elif action_payload in ("dialog_accept", "dialog_dismiss"):
            raw_value = (ev.get("action") or {}).get("value")
            if raw_value:
                try:
                    dialog_payload = json.loads(raw_value)
                except (TypeError, ValueError):
                    dialog_payload = None
                # A prompt's typed answer becomes a named skill input rather than a literal —
                # the agent replaying this skill may need to answer differently than the human
                # did while recording. alert/confirm carry no free text, and an empty prompt
                # answer has nothing worth parameterizing.
                if (
                    isinstance(dialog_payload, dict)
                    and dialog_payload.get("type") == "prompt"
                    and dialog_payload.get("value")
                ):
                    marker_input_binding = "dialog_answer"
                    dialog_payload["value"] = "{{dialog_answer}}"
                    marker_value = json.dumps(dialog_payload)
                else:
                    marker_value = str(raw_value)
        tab_ctx = _build_tab_context(ev)
        title = _MARKER_TITLES.get(str(action_payload), "")
        if action_payload == "tab_open":
            # Ctrl+T (the person) vs a link / window.open (the page): same marker, different story.
            title = "Open a new tab" if tab_ctx.get("opened_by") == "user" else "The click opens a new tab"
        step = SkillStep(
            action=action_payload,
            intent=str(action_payload),
            semantic_description=title,
            frame=_build_frame_context(ev),
            tab=tab_ctx,
            value=marker_value,
            input_binding=marker_input_binding,
            recovery=RecoveryBlock(**no_recovery_block(str(action_payload))),
        )
        _compile_log(
            "compile_step",
            f"Compiled step {step_index + 1}.",
            {
                "phase": "step_done",
                "step_index": step_index,
                "action": action_payload,
                "intent": str(action_payload),
                "duration_ms": round((time.perf_counter() - started) * 1000, 2),
            },
        )
        return step
    if action_payload in {"browser_back", "browser_forward"}:
        # Real executable navigation step (NOT a marker): replay calls page.goBack()/
        # page.goForward() on the recorded tab, so the browser's own history machinery
        # reproduces the navigation exactly as the user performed it — never a guessed
        # URL. No element target, no LLM intent, no vision anchors (same reasoning as
        # scroll: nothing to select). The recorded value carries {from_url, to_url}; to_url
        # feeds the wait_for validation so the next step starts on the settled page.
        raw_value = str((ev.get("action") or {}).get("value") or "")
        to_url = ""
        try:
            parsed = json.loads(raw_value) if raw_value else {}
            if isinstance(parsed, dict):
                to_url = str(parsed.get("to_url") or "").strip()
        except Exception:  # noqa: BLE001
            to_url = ""
        intent = "history_back" if action_payload == "browser_back" else "history_forward"
        step = SkillStep(
            action=action_payload,
            intent=intent,
            url=to_url,
            frame=_build_frame_context(ev),
            tab=_build_tab_context(ev),
            recovery=RecoveryBlock(**no_recovery_block(intent)),
            validation=ValidationBlock(
                wait_for={"type": "url_change", "target": to_url, "timeout": 60000} if to_url else {},
                success_conditions={"url": to_url} if to_url else {},
            ),
        )
        _compile_log(
            "compile_step",
            f"Compiled step {step_index + 1}.",
            {
                "phase": "step_done",
                "step_index": step_index,
                "action": action_payload,
                "intent": intent,
                "duration_ms": round((time.perf_counter() - started) * 1000, 2),
            },
        )
        return step
    if action_payload == "manual_navigate":
        # The user retyped the address bar (or used a bookmark) mid-recording — CDP's
        # Page.frameRequestedNavigation told the recorder no click/submit/script on the page
        # asked for this, so no other recorded step will ever reproduce it. Compile straight to
        # the same `navigate` step type _insert_start_navigate_step and the synthetic
        # manual_navigate event _make_tab_navigate_event inserts for user-opened tabs already
        # use for tab-open/start navigations — page.goto(to_url) on replay, no element target,
        # no LLM intent, no vision anchors.
        raw_value = str((ev.get("action") or {}).get("value") or "")
        to_url = ""
        try:
            parsed = json.loads(raw_value) if raw_value else {}
            if isinstance(parsed, dict):
                to_url = str(parsed.get("to_url") or "").strip()
                typed_url = str(parsed.get("typed_url") or "").strip()
                # The site sent the typed address on to one with a one-time value in it: nobody could supply that value,
                # so the run opens what the person typed and the site sends it on again (MD-30).
                typed_parts = urlsplit(typed_url)
                if (typed_url and not (typed_parts.username or typed_parts.password)
                        and _secret_values_as_inputs(to_url) != to_url):
                    to_url = typed_url
        except Exception:  # noqa: BLE001
            to_url = ""
        step = _navigate_step(to_url, _build_tab_context(ev))
        _compile_log(
            "compile_step",
            f"Compiled step {step_index + 1}.",
            {
                "phase": "step_done",
                "step_index": step_index,
                "action": "navigate",
                "intent": step.intent,
                "duration_ms": round((time.perf_counter() - started) * 1000, 2),
            },
        )
        return step
    # Single-source intent: resolved by the one workflow-intent LLM call that ran
    # before the step loop. A step it left tokenless gets a blank intent — no
    # per-step LLM call. normalize_compiler_intent still validates/normalizes below.
    llm_raw = graph_intent_token or ""
    intent = normalize_compiler_intent(ev, llm_raw, policy)
    state_before = capture_state_snapshot(ev, before=True)
    state_after = capture_state_snapshot(ev, before=False)
    if (ev.get("post_condition") or {}).get("document") == "same":
        # A route change inside one page: the address changed but the page was not left (the done-when question reads this).
        state_after["document"] = "same"
    state_diff = compare_state(state_before, state_after)
    state_diff = merge_dom_diff_evidence(ev, state_diff)
    ev_with_intent = dict(ev)
    semantic = dict(ev_with_intent.get("semantic") or {})
    pipeline_candidate = str(semantic.get("llm_intent") or "").strip()
    if pipeline_candidate and pipeline_candidate != intent:
        semantic["intent_candidate"] = pipeline_candidate
    # Not when the recording saw it send a change: a page's script can create something from a form marked "get" (EZ-86).
    if _only_changes_address(ev):
        semantic["get_form_submit"] = True   # a GET form only changes the address, so it can be undone (owner, 2026-12-11)
    if undoable_by_effect(ev, policy):
        semantic["undoable_effect"] = True   # a download, plain link or menu opener (owner, 2026-12-13)
    semantic["final_intent"] = intent
    semantic["llm_intent"] = intent
    semantic["intent_specificity_score"] = intent_specificity_score(intent, policy)
    ev_with_intent["semantic"] = semantic
    # Anchors come from the recorded DOM (neighbours, labels, relations). No model looks at the page here:
    # what the video model saw is attached to the step later, as words (compiler/video_context.py).
    merged_anchors = _fallback_anchors_from_event(ev_with_intent, policy)
    merged_anchors = rank_merged_anchors(merged_anchors, ev_with_intent, intent, policy)
    validation = _build_validation(ev_with_intent, state_diff, policy)
    if recovery_enabled_for_action(action_payload):
        recovery_dict = default_recovery_block(intent, merged_anchors, policy)
        recovery_dict = merge_recovery_strategies_for_wait_shape(
            recovery_dict,
            dict(validation.wait_for) if validation.wait_for else {},
            policy,
        )
    else:
        recovery_dict = no_recovery_block(intent)
    recovery = RecoveryBlock(**recovery_dict)
    dom_html, a11y_tree = _load_step_snapshot(ev_with_intent, session_root.name)
    identity_bundle = _build_identity_bundle(ev_with_intent, dom_html=dom_html, a11y_tree=a11y_tree)
    target = _build_target(ev, policy, identity_bundle=identity_bundle, dom_html=dom_html)
    # PROD-3: replaces the dead `ev.get("destructive", False)` default — RecordedEvent has no
    # such field, so this line was the only writer of identity_bundle.destructive and it never
    # fired. classify_consequence is the real, policy-driven classification.
    consequence = classify_consequence(ev_with_intent, policy)
    identity_bundle.destructive = consequence == "irreversible"
    # EXEC-38: entity binding used to be detected only for irreversible steps (the only case
    # PROD-3's publish gate/runtime enforcement cared about). A for_each loop body needs row
    # scoping on its ORDINARY steps too — the whole point of {{row_id}} entity binding inside a
    # loop is that every step in the body targets the current row, not just its destructive one
    # — so detection now always runs; only the PUBLISH-GATE CONFIRMATION requirement stays
    # irreversible-only (see patch_gate.py::irreversible_step_requires_confirmed_entity_binding).
    # A step that cannot do harm and whose own address is already unique on the recorded page needs no row binding
    # (entity_binding.py says why). "Unique" counts only durable engines (test id, attribute, role): a unique
    # positional path or generated id can change on the next visit, and the row is what would still find it.
    address_unique = any(
        getattr(sig, "unique_at_compile", False) and getattr(sig, "durability", 0.0) >= 0.9
        for sig in (identity_bundle.signals or [])
    )
    entity_binding = detect_entity_binding(
        ev_with_intent,
        dom_html=dom_html,
        destructive=bool(identity_bundle.destructive),
        address_unique=address_unique,
        typed_before=typed_before,
        edited=edited,
    )
    # A whole table or list read is the list, not a row of one: a row binding on its parent would name the page's outer
    # container as "the row" and the read would return that container's children (EZ-49).
    if str((ev_with_intent.get("action") or {}).get("action") or "").lower() == "extract" \
            and ((ev_with_intent.get("extras") or {}).get("extract") or {}).get("shape") == "rows":
        entity_binding = None
    # A row's Edit/Delete that no row binding names is never found by its place in the list: with only look-alike
    # signals left the runtime refuses to choose (uniqueMargin) instead of acting on whoever is third now (WF-7 7.1).
    if entity_binding is None and not address_unique and row_action_in_list(ev_with_intent, dom_html=dom_html):
        identity_bundle.signals = [s for s in identity_bundle.signals or [] if s.engine not in POSITIONAL_ENGINES]
    signals = _build_signals(
        ev_with_intent,   # carries the "can be undone" facts set above; the person's and judge's readers look here (EZ-18)
        resolved_intent=intent,
        policy=policy,
        anchors_override=merged_anchors,
    )
    # The popup this action was made inside, with every button it offered (recorder dialog_context).
    # Transient: compiler/outcome_fork.py reads it to decide whether this step is a decision
    # ("Replace / Keep both / Cancel") and always strips it again, so popup message text never
    # outlives compilation.
    if isinstance(ev.get("dialog_context"), dict):
        signals = {**signals, "dialog_context": ev["dialog_context"]}
    # Which popup it was, for a recorded close (older recordings: a marked dialog only).
    popup = popup_fingerprint(ev.get("popup_seen") or ev.get("dialog_context"))
    if popup:
        signals = {**signals, "popup": popup}
    facts = _click_facts(ev)
    if facts:
        signals = {**signals, "click_facts": facts}
    value, input_binding = _derive_input_binding(ev, policy)
    # Multiple-choice controls (radio/select/ARIA radiogroup/listbox -- checkbox groups are
    # handled separately by collapse_choice_group_runs, a post-pass below since one group spans
    # several events): override the label-derived binding above with one named after the
    # QUESTION ("gender"), never the recorded ANSWER ("male"), and stash the full option set for
    # the runtime to validate a caller's value against. Takes priority over
    # _derive_input_binding's label/placeholder chain, which is what produced {{male}} before
    # this existed -- see CLAUDE.md's multiple-choice plan.
    choice_hints = derive_choice(ev)
    # BUILD-30: a step whose target sits inside a scroll container that virtualizes its rows
    # (AG Grid, react-window, TanStack Virtual, ...) needs this at replay — see
    # runtime/app/resolution/resolve_step.js, which scrolls the container and re-gathers before giving up on
    # a step whose row isn't in the DOM yet. "" (the common case) means no virtualization hint.
    virtualized_container = detect_virtualized_container(ev)
    repeat = int((ev.get("extras") or {}).get("repeat_count") or 1)
    handler_hints = HandlerHints(virtualized_container=virtualized_container, repeat_count=min(repeat, 200) if repeat >= 3 else 1,
                                 new_tab=(ev.get("extras") or {}).get("new_tab") is True)
    if choice_hints is not None:
        value = choice_hints["value"]
        input_binding = choice_hints["input_binding"]
        handler_hints = HandlerHints(
            control_kind="choice",
            choice=choice_hints["choice"],
            virtualized_container=virtualized_container,
        )
    confidence_protocol = _merge_compile_warnings(
        _default_confidence_protocol(bundle),
        ev_with_intent,
        merged_anchors,
        policy,
        weak_fingerprint=_fingerprint_is_weak(identity_bundle.fingerprint),
    )
    sel_conf = target.get("selector_confidence", 1.0)
    if sel_conf <= 0.5:
        cw = dict(confidence_protocol.get("compile_warnings") or {})
        cw["selector_confidence"] = sel_conf
        confidence_protocol = {**confidence_protocol, "compile_warnings": cw}
    # A recorded frame level lacking fingerprint.signals is silently dropped from
    # identity_bundle.frame_chain (see _build_identity_bundle) — without this warning the runtime
    # then treats the whole chain as absent (rootCandidates -> [page], see runtime/app/resolution/roots.js) with no
    # diagnostic trail, silently mis-scoping or resolve-missing at runtime for a step that was
    # actually recorded inside an iframe.
    raw_frame_chain = (ev_with_intent.get("frame") or {}).get("chain") or []
    if isinstance(raw_frame_chain, list) and len(raw_frame_chain) > len(identity_bundle.frame_chain):
        cw = dict(confidence_protocol.get("compile_warnings") or {})
        cw["frame_chain_incomplete"] = True
        confidence_protocol = {**confidence_protocol, "compile_warnings": cw}
    validation = _proof_for(ev_with_intent, validation, policy, target, value, consequence)
    confidence_protocol = _flag_weak_evidence(confidence_protocol, validation)
    snapshot = ev.get("snapshot") or {}
    # Conditional-state observation (Priority 2): carry the recorder's optional-interstitial hint
    # onto the step verbatim. It changes nothing in this per-step loop (see _build_assertions
    # above, which never reads it). Downstream, the second-opinion pass may convert the step into
    # a try_dismiss branch; any hint it leaves alone stays advisory until a human confirms it in
    # Human Edit (popup_mutations.confirm_optional_interstitial).
    optional_hint = None
    if ev.get("optionality") == "stochastic" and isinstance(ev.get("branch_hint"), dict):
        optional_hint = ev["branch_hint"]
    step = SkillStep(
        action=action_payload,
        intent=intent,
        frame=_build_frame_context(ev),
        tab=_build_tab_context(ev),
        target=target,
        identity_bundle=identity_bundle,
        handler_hints=handler_hints,
        signals=signals,
        state={"before": state_before, "after": state_after},
        value=value,
        input_binding=input_binding,
        validation=validation,
        recovery=recovery,
        confidence_protocol=confidence_protocol,
        decision_policy=DecisionPolicy(),
        snapshot_ref=str(snapshot.get("ref") or ""),
        snapshot_dom_hash=str(snapshot.get("dom_hash") or ""),
        optional_hint=optional_hint,
        consequence=consequence,
        entity_binding=entity_binding,
    )
    _compile_log(
        "compile_step",
        f"Compiled step {step_index + 1}.",
        {
            "phase": "step_done",
            "step_index": step_index,
            "action": action_payload,
            "intent": step.intent,
            "selector": (step.target or {}).get("primary_selector"),
            "selector_confidence": (step.target or {}).get("selector_confidence"),
            "duration_ms": round((time.perf_counter() - started) * 1000, 2),
        },
    )
    return step


def _only_changes_address(ev: dict[str, Any]) -> bool:
    extras = ev.get("extras") or {}
    return str(extras.get("form_method") or "") == "get" and not extras.get("sent_routes")


def _click_facts(ev: dict[str, Any]) -> dict[str, Any]:
    """What the recording saw about a press, for the model that judges whether it can be undone: the form it submits,
    the data-changing requests it sent and the box it sat in (title and button names only, never the message)."""
    extras, box = ev.get("extras") or {}, ev.get("dialog_context") or {}
    facts: dict[str, Any] = {}
    if extras.get("form_method") in ("get", "post"):
        facts["form_method"] = extras["form_method"]
    if extras.get("sent_routes"):
        facts["requests_sent"] = extras["sent_routes"]
    if box:
        buttons = [str(b.get("name") or "")[:60] for b in box.get("buttons") or [] if isinstance(b, dict)]
        facts["box"] = {"title": str(box.get("title") or "")[:80], "buttons": [b for b in buttons if b][:8]}
    return facts


def compile_skill_package(
    events: list[dict[str, Any]],
    *,
    skill_id: str,
    source_session_id: str | None,
    title: str,
    version: int,
    policy_bundle: PolicyBundle | None = None,
    task_description: str = "",
    segment: bool = False,
    pipeline_drops: list[dict[str, Any]] | None = None,
) -> SkillPackage:
    """Build a package from already pipeline-normalized event dicts.

    ``pipeline_drops`` are ledger rows for events ``run_pipeline`` removed before this call
    (``pipeline.run.pipeline_drops``); they join the compile report's ``dropped`` list.

    ``task_description`` is what the person said the workflow is for. It rides to the second
    opinion as meaning-only context (never a selector input), so a name or phase can be chosen
    knowing the goal."""
    bundle = policy_bundle or get_policy_bundle()
    pol = bundle.data
    for e in events:
        RecordedEvent.model_validate(e)
    sid = str(source_session_id or "").strip()
    if not sid:
        raise ValueError("source_session_id_required")
    session_root = (settings.data_dir / "sessions" / sid).resolve()
    _compile_log(
        "compile_phase",
        "Preparing compiler inputs.",
        {"phase": "compiler_prepare", "event_count": len(events), "session_id": sid},
    )
    drop_ledger: list[dict[str, Any]] = _read_login_drops_sidecar(session_root) + list(pipeline_drops or [])
    from conxa_compile.before_task import chosen_start, drop_before_task, refusal  # noqa: PLC0415
    from conxa_compile.compiler.input_binding import sign_in_entries  # noqa: PLC0415

    signing_in = sign_in_entries(events)
    start = chosen_start(session_root)
    if start is not None:   # the person agreed the task starts later than the recording does
        task_events = drop_before_task(events, start)
        _record_drops(drop_ledger, events, task_events, "before_task")
        if task_events is events:
            _compile_log("compile_phase", "The earlier clicks could not be left out: " + refusal(events, start),
                         {"phase": "before_task_refused", "session_id": sid})
        events = task_events
    cleaned_events = prepare_compile_events(events, pol, drop_ledger)
    if not segment:
        # The start the workflow will use: after the sign-in cut and the search hop, before any model is called.
        secret_start_refusal(cleaned_events)
    _compile_log(
        "compile_phase",
        "Compiler inputs prepared.",
        {"phase": "compiler_prepare_done", "cleaned_event_count": len(cleaned_events)},
    )
    # The workflow-intent LLM call used to run here, ahead of the step loop, to
    # seed every step's intent token before vision-anchor selection and
    # _build_step ran. It's now merged with the second-opinion call (BUILD-26,
    # see llm/workflow_review.py) and runs once, after every step below is
    # fully compiled, so it can see the compiled context and each step's
    # chosen anchor image. Vision-anchor selection and _build_step fall back to
    # the recorder's own heuristic intent (normalize_compiler_intent's
    # content-derived path) instead of an LLM token — see workflow_review.py's
    # module docstring for the quality trade this accepts.
    page_urls = sorted({(ev.get("page") or {}).get("url") or "" for ev in cleaned_events} - {""})
    _mark_choose_file_presses(cleaned_events, session_root)
    for e in cleaned_events:   # read before the cuts above, which can drop the password while keeping the email
        if (e.get("extras") or {}).get("sequence") in signing_in:
            e["extras"] = {**(e.get("extras") or {}), "signing_in": True}
    # What was typed before each step names the row a search (or a new entry) produced; text the workflow types over
    # never names a row (compiler/entity_binding.py).
    edited = edited_values(cleaned_events)
    steps = [
        _build_step(e, bundle, session_root=session_root, step_index=i,
                    typed_before=typed_values(cleaned_events[:i]), edited=edited)
        for i, e in enumerate(cleaned_events)
    ]
    # A value the person marked "read this" while recording becomes an extract step (needs the 1:1
    # alignment with cleaned_events that holds right here).
    _finish_extract_steps(steps, cleaned_events)
    for step, ev in zip(steps, cleaned_events):
        step.source_event = (ev.get("extras") or {}).get("sequence")
    # Phase 7: populate hover_chain handler hints from hover-then-act sequences. Each pass below finds a
    # step's event by its source_event (compiler/step_events.py), so none of them depends on the
    # others having run first or on the step count still matching the event count.
    _populate_hover_chains(steps, cleaned_events, session_id=sid)
    # Checkbox-group collapse: a "pick all that apply" run of individual set_checkbox toggles becomes
    # one multi-valued step (conxa_compile/compiler/choice.py).
    absorbed: dict[str, list[dict[str, Any]]] = {"choice_collapsed": [], "date_collapsed": []}
    if settings.compile_pass("collapse_choice"):
        steps = collapse_choice_group_runs(steps, cleaned_events, pol, absorbed=absorbed["choice_collapsed"])
    # Typed-text dates ("25/09/2026" into a plain field) become date_pick steps that remember the
    # field's format; an ambiguous day/month order falls back to the recording browser's locale sample.
    # Custom date-picker click runs (open -> nav -> day cell) collapse into one parameterized date_pick
    # step per bridge.js's date_context tagging (conxa_compile/compiler/date_picker.py).
    environment = _read_environment_sidecar(session_root)
    convert_typed_date_steps(steps, cleaned_events, pol, str(environment.get("date_format_sample") or ""))
    if settings.compile_pass("collapse_dates"):
        steps = collapse_date_picker_runs(steps, cleaned_events, pol, absorbed=absorbed["date_collapsed"])
    for label, evs in absorbed.items():
        _record_drops(drop_ledger, evs, [], label)
    # A segment picks up on a page that is already open, so there is no start page to navigate to.
    if not segment:
        steps = _insert_start_navigate_step(steps, cleaned_events)

    # The workflow-level intent graph was already built before the step loop —
    # it is the single source of per-step intent tokens and review prose, so no
    # further LLM work happens here.

    _deduplicate_input_bindings(steps, cleaned_events)
    apply_bindings_to_compiled_steps(steps, cleaned_events)
    _keep_read_names_off_inputs(steps)
    _unpin_searched_reads(steps, collect_input_literal_values(cleaned_events, pol).values())
    # PROD-3: a literal entity-binding identifier detected per-step (build.py's per-step loop
    # above) can now be upgraded to a run-input reference — this needs the full, deduplicated
    # set of declared inputs across the workflow, which only exists after the two calls above.
    input_values = collect_input_literal_values(cleaned_events, pol)
    upgrade_entity_binding_identifiers(steps, input_values)
    for step in steps:
        strip_input_words(step, input_values.values())
    unify_panel_scopes(steps, _recorded_page)
    # BUILD-22b: after input names and row bindings are settled, so a clicked result shares the search box's input.
    search_rebinds = rebind_searched_clicks(steps, cleaned_events)
    bind_suggestion_picks(steps, cleaned_events)
    # A run of clicks made inside one decision popup ("file already exists: Replace / Keep both /
    # Cancel") becomes ONE outcome_fork step instead of a replayed click or a try_dismiss. After
    # bindings (the fork copies finished steps) and before the report, the second opinion and the
    # step keys, so everything downstream sees the final shape. Steps with no dialog_context
    # (every older recording) pass through untouched.
    if settings.compile_outcome_forks:
        steps = build_outcome_forks(steps, sid)
    # Each step gets its own id now, before the first step key is read (BUILD-104 (1)).
    assign_compile_ids(steps)
    link_upload_picks(steps)

    _compile_log(
        "compile_phase",
        "Building compile confidence report.",
        {"phase": "compile_report_start", "step_count": len(steps)},
    )
    compile_report = _build_compile_report(steps)
    _compile_log(
        "compile_phase",
        "Compile confidence report finished.",
        {
            "phase": "compile_report_done",
            "status": compile_report.get("status"),
            "min_confidence": compile_report.get("min_confidence"),
            "steps_with_warnings": compile_report.get("steps_with_warnings"),
        },
    )

    # BUILD-25: the compiler's second opinion — one whole-workflow LLM call that
    # decides the four things no per-step rule can decide correctly, and writes
    # them onto the steps. Sited after bindings are deduplicated (naming needs
    # them to exist) and after the report itself (routing needs per-step
    # confidence). Disabled/failed/empty all leave the SkillPackage below
    # byte-identical to a compile that never ran this pass; a pass that finds
    # something deliberately does not — Human Review is the gate.
    visited_hosts = _extract_visited_hosts(cleaned_events)
    _compile_log(
        "compile_phase",
        "Asking for a second opinion on the whole workflow.",
        {"phase": "second_opinion_start", "step_count": len(steps)},
    )
    # BUILD-55: the same call also judges the values this recording may have pinned to one thing
    # (the "does it match what I said?" check) and words the download→upload loop suggestion, so
    # neither costs a call of its own. Both are asked of the steps as they are right now; the
    # answers are matched back by step key.
    # What the video model saw goes onto the steps first, so the review call can read it too (a
    # recording that was never watched has no merged timeline, so this is a no-op for it).
    apply_video_context(steps, session_root)
    follow_newest_version(steps, decisions.load(session_root))
    # The understanding written before this compile and the person's answers to it. When it exists
    # the description check below is already answered there (handlers/compile_flow.py uses that one
    # and discards this call's), so it is not asked twice.
    try:
        from conxa_compile.conversation.timeline_understanding import review_context  # noqa: PLC0415

        understanding_ctx = review_context(session_root)
    except Exception:  # noqa: BLE001 -- advisory: no context is today's behaviour, never a failed compile
        understanding_ctx = None
    review_inputs: dict[str, Any] = {}
    if task_description.strip() and understanding_ctx is None:
        try:
            from conxa_compile.conversation.understanding import review_inputs as _review_inputs_for  # noqa: PLC0415

            review_inputs = _review_inputs_for(
                {"skills": [{"steps": [s.model_dump(mode="json") for s in steps]}], "inputs": []})
        except Exception:  # noqa: BLE001 -- advisory: a failure here is "no description check", not a failed compile
            review_inputs = {}
    try:
        loop_candidates = _review_loop_candidates(steps)
    except Exception:  # noqa: BLE001
        loop_candidates = []
    review_extras: dict[str, Any] = {}
    _drop_hints_no_popup_explains(steps)
    steps, compile_report, intent_graph = _apply_second_opinion(
        compile_report,
        steps,
        keep_sequences=_element_changing_sequences(cleaned_events) | _box_opening_sequences(cleaned_events),
        skill_id=skill_id,
        page_urls=page_urls,
        visited_hosts=visited_hosts,
        task_description=task_description,
        sidecar=session_root / "second_opinion.json",
        review_inputs=review_inputs,
        loop_candidates=loop_candidates,
        extras_out=review_extras,
        understanding_ctx=understanding_ctx,
        rejudge=lambda built: follow_judgement(built, cleaned_events, pol, search_rebinds),
    )
    if review_extras.get("date_groups") and settings.compile_pass("collapse_dates"):
        steps, compile_report = _join_date_groups(
            steps, compile_report, cleaned_events, review_extras["date_groups"], pol, drop_ledger)
    _name_reads_from_intent(steps, cleaned_events)   # after the second opinion, which wrote the intents
    if any(d.get("pass") == "unsupported" for d in drop_ledger):
        _describe_without_left_out_drawing(steps)
    if review_extras.get("understanding"):
        # Read back by the question flow (conversation/understanding.py::understand), tied to this
        # compile so a stale file beside the recording can never be mistaken for it.
        compile_report["understanding"] = review_extras["understanding"]
    # Engine v2 C1: what the second opinion's guard dropped, counted. Only when something was dropped,
    # so a compile that dropped nothing stays byte-identical to one that never counted.
    second_opinion_ledger = review_extras.get("ledger") or {}
    if second_opinion_ledger and model_ledger.enabled():
        compile_report["model_ledger"] = {
            "second_opinion": {**model_ledger.summary(second_opinion_ledger), "report": second_opinion_ledger}}
        model_ledger.append(session_root, model_ledger.entry(
            "second_opinion", second_opinion_ledger, applied=len(compile_report.get("second_opinion") or [])))
    # Which recorded actions did not become a step of their own, and why: 10 actions in and 9
    # steps out should never be a mystery. Choice and date-picker merges are listed too
    # (`choice_collapsed` / `date_collapsed`, with `merged_into`); outcome forks and second-opinion removals are not
    # (those live in the fork step itself and `archived_steps`). Anything else is listed as `unaccounted` (BUILD-23).
    _record_unaccounted(drop_ledger, events, cleaned_events, steps, compile_report.get("archived_steps") or [])
    compile_report["events_total"] = len(events)
    if search_rebinds:
        by_event = {s.source_event: s.step_id for s in steps}
        compile_report["search_rebinds"] = [{"step": by_event.get(r["event"], ""), "input": r["input"]}
                                            for r in search_rebinds]
    if drop_ledger:
        compile_report["dropped"] = drop_ledger[:200]
    _compile_log(
        "compile_phase",
        "Second opinion finished.",
        {
            "phase": "second_opinion_done",
            "applied": len(compile_report.get("second_opinion") or []),
        },
    )
    # Proof of Done picker: a decision model ranks which proof fits each step that starts work. It only adds
    # checks code can build from the recording, and its picks are recorded in proof_picks.json; a failure here
    # leaves every step exactly as it is (compiler/proof_picker.py).
    try:
        run_proof_picker(steps, session_root)
    except Exception:  # noqa: BLE001 -- advisory pass: never fail a compile
        pass
    add_page_side_proof(steps)
    # Last of the passes that write address checks: mark those that name the start site (runtime/app/page/start_origin.js).
    stamp_start_origin(steps)
    link_upload_picks(steps)   # again: the second opinion or the proof pass may have rebuilt a step's checks
    link_pasted_values(steps, cleaned_events)   # BUILD-110 (2): after the second opinion, so input names are final
    mark_typed_rechecks(steps)                  # BUILD-110 (1): needs final step keys and effects

    # PROD-3-DRYRUN layer 4: advisory stage-then-commit lint — never blocks compile/save/publish.
    commit_ordering_warnings = lint_commit_ordering(steps)
    if commit_ordering_warnings:
        compile_report["commit_ordering_warnings"] = commit_ordering_warnings

    # A one-click "generalize this to a loop" suggestion for a single-file download->upload
    # workflow — a pure pattern match over facts already computed above (no LLM), run against
    # the FINAL steps (second opinion above may have renamed bindings or archived steps, both of
    # which would shift step_keys). Advisory only; a reviewer already-rejected suggestion is
    # filtered out later by skill_id-aware code in handlers/compile.py, same layering
    # filter_runtime_only_inputs already uses there.
    loop_suggestions = detect_download_upload_loop_candidates(steps)
    _rewrite_loop_suggestions_for_review(
        loop_suggestions, steps,
        {str(r.get("id") or ""): str(r.get("text") or "") for r in review_extras.get("loop_copy") or []},
    )
    compile_report["for_each_suggestions"] = loop_suggestions

    now = datetime.now(timezone.utc).isoformat()
    structural_fp = _build_structural_fingerprint(steps, cleaned_events)
    meta = SkillMeta(
        id=skill_id,
        version=version,
        title=title or skill_id,
        created_at=now,
        source_session_id=source_session_id,
        compiler_policy_version=bundle.version,
        compiler_policy_hash=bundle.content_hash,
        structural_fingerprint=structural_fp,
        environment=environment,
        visited_hosts=visited_hosts,
    )
    return SkillPackage(
        meta=meta,
        inputs=[],
        skills=[SkillBlock(name="recorded", steps=steps)],
        policies=SkillPolicies(),
        llm={
            "max_calls_per_step": settings.llm_max_calls_per_step,
            "timeout_ms": settings.llm_pack_timeout_ms,
        },
        intent_graph=intent_graph,
        compile_report=compile_report,
    )
