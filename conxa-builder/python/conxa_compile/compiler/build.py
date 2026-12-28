"""Phase 3 — compile normalized events into a SkillPackage (no runtime execution)."""

from __future__ import annotations

import json
import re
import time
from urllib.parse import urlsplit
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from conxa_compile.compiler.action_policy import no_recovery_block, recovery_enabled_for_action
from conxa_compile.editor.action_registry import MARKER_ACTIONS
from conxa_compile.compiler.decision_layer import rank_merged_anchors
from conxa_compile.display_text import has_machine_words, person_text
from conxa_compile.compiler.action_semantics import commit_intent_hit, file_version, is_editable_field_click, judged_irreversible
from conxa_compile.compiler.destructive_semantics import classify_consequence, destructive_compiler_step, undoable_by_effect
from conxa_compile.compiler.effects import build_effect
from conxa_compile.compiler.proof_picker import add_page_side_proof, run_proof_picker
from conxa_compile.compiler.step_events import events_for_steps
from conxa_compile.compiler.video_context import apply_video_context
from conxa_compile.compiler.commit_ordering import lint_commit_ordering
from conxa_compile.conversation import decisions
from conxa_compile.compiler.entity_binding import (
    _NON_IDENTIFYING_TOKENS,
    _outer_role,
    row_holds_only_inside,
    unify_panel_scopes,
    collect_input_literal_values,
    detect_entity_binding,
    POSITIONAL_ENGINES,
    edited_values,
    row_action_in_list,
    typed_values,
    upgrade_entity_binding_identifiers,
)
from conxa_compile.compiler.input_binding import derive_input_binding
from conxa_compile.compiler.choice import collapse_choice_group_runs, derive_choice
from conxa_compile.compiler.date_picker import apply_date_groups, collapse_date_picker_runs, convert_typed_date_steps
from conxa_compile.compiler.navigation_effects import decided_by as nav_decided_by
from conxa_compile.compiler.navigation_effects import _timestamp, fold_action_caused_navigations, generalize_url_pattern
from conxa_compile.compiler.upload_binding import apply_bindings_to_compiled_steps
from conxa_compile.compiler.loop_suggestion import detect_download_upload_loop_candidates
from conxa_compile.compiler.outcome_fork import build_outcome_forks
from conxa_compile.compiler.virtualized import detect_virtualized_container
from conxa_compile.compiler.recovery_policy import (
    default_recovery_block,
    merge_recovery_strategies_for_wait_shape,
)
from conxa_compile.compiler.selector_filters import (
    drop_personal_target_text,
    scrub_email,
    filter_selectors_dict,
    is_dynamic_id,
    is_low_quality_anchor,
    selector_passes_filters,
    uniqueness_gate,
)
from conxa_compile.compiler.selector_score import (
    durability_score,
    rank_selectors_scored,
    score_selector_row,
)
from conxa_compile.compiler.stable_hash import compute_stable_hash, stable_hash_input
from conxa_compile.llm import model_ledger
from conxa_compile.compiler.second_opinion import (
    apply_effect_judgements,
    check_effects,
    popup_fingerprint,
    popup_option_steps,
    apply_second_opinion,
    archive_flagged_steps,
    rename_binding_in_step,
)
from conxa_compile.compiler.content_free_identity import address_names_value, repeated_names, strip_input_words, strip_value_from_identity
from conxa_compile.compiler.start_origin import stamp_start_origin
from conxa_compile.compiler.step_key import assign_compile_ids, step_key_index_map, step_keys
from conxa_compile.compiler.identity_bundle import generate_deterministic_signals
from conxa_compile.compiler.selector_score import has_usable_unique_signal
from conxa_compile.compiler.selector_grammar import display_to_signal, signal_to_display
from conxa_compile.compiler.state_validation import capture_state_snapshot, compare_state, mark_document_changes, merge_dom_diff_evidence, optimize_scroll, scroll_payload, validation_from_diff
from conxa_compile.compiler.step_anchors import clean_anchors, clean_steps, fix_step_order, generate_stable_selector
from conxa_core.config import settings
from conxa_core.models.events import RecordedEvent
from conxa_core.models.skill_spec import (
    Assertion,
    DecisionPolicy,
    ElementFingerprint,
    FrameFingerprint,
    HandlerHints,
    IdentityBundle,
    IdentitySignal,
    RecoveryBlock,
    ShadowHost,
    SkillBlock,
    SkillMeta,
    SkillPackage,
    SkillPolicies,
    SkillStep,
    ValidationBlock,
    WorkflowIntentGraph,
)
from conxa_compile.policy.bundle import PolicyBundle, get_policy_bundle
from conxa_compile.policy.intent_ontology import intent_specificity_score, normalize_compiler_intent
from conxa_core.storage import snapshots
from conxa_core.progress import append_current_job_event




def _compile_log(event: str, message: str, data: dict[str, Any] | None = None) -> None:
    append_current_job_event(event, message, data or {})


def _default_confidence_protocol(bundle: PolicyBundle) -> dict[str, Any]:
    return bundle.as_confidence_protocol_fragment()


def _infer_selector_kind(selector: str) -> str:
    """Infer selector kind from its string pattern for confidence scoring."""
    s = selector.strip()
    if s.startswith("label:has-text("):
        return "label"
    if s.startswith("[aria-label="):
        return "aria"
    if s.startswith("role=") or s.startswith("internal:role="):
        # Executable Playwright role engine — matches by accessible name, not HTML name attribute.
        # public:   role=button[name="New"]        → passes through root.locator() in fallback path
        # internal: internal:role=button[name="Y"] → pre-parsed by resolve_adapter.js into getByRole
        return "aria"
    if re.match(r"\[role=", s):
        # CSS [role=...][name=...] selectors look semantic but aren't: CSS [name=...] matches the
        # HTML `name` attribute only, not an element's accessible name. A <button>New</button> has
        # no `name` HTML attribute so [role="button"][name="New"] can never match it. Score as "css"
        # (70) rather than "aria" (100) so these brittle CSS attribute selectors don't win the
        # primary slot over proper Playwright internal:role= signals.
        return "css"
    if re.match(r"input\[name=", s):
        return "name"
    if s.lower().startswith("text="):
        return "text_based"
    if s.startswith("/") or s.startswith("(//"):
        return "xpath"
    if re.match(r"#[a-zA-Z][\w-]*$", s):
        return "name"  # ID selectors are as stable as name attrs — score 95, not generic css 70
    return "css"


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
    each step's page from this at replay time — see runtime/tabs.js::resolveStepPage.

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


def _make_tab_marker_event(action: str, tab: dict[str, Any], url: str) -> dict[str, Any]:
    """A synthetic event for a tab_open/tab_switch marker step — same shape a real recorded
    event has, but only the fields _build_step's MARKER_ACTIONS branch reads (action, frame,
    tab) are populated. Not written through RecordedEvent.model_validate (that already ran on
    the real recorded events before this function is called), so no need to fill every field
    that model requires."""
    return {
        "action": {"action": action, "timestamp": "", "value": url},
        "target": {},
        "frame": {},
        "tab": tab,
        "page": {"url": url, "title": ""},
    }


def _make_tab_navigate_event(tab: dict[str, Any], url: str) -> dict[str, Any]:
    """A synthetic `manual_navigate` event immediately following a user-opened tab's `tab_open`
    marker — _build_step's existing manual_navigate branch (not a MARKER_ACTIONS no-op) turns
    this into a real `navigate` step. Same minimal-fields shape as _make_tab_marker_event, for
    the same reason (never round-tripped through RecordedEvent.model_validate).

    Inserted here, at the EVENT level, rather than as a step spliced in after the fact
    (the old _insert_user_tab_navigate_steps): every later pass that walks `steps` and `events`
    in lockstep (hover-chain population, choice-group collapse, date-picker collapse) depends on
    steps[i] mapping 1:1 onto events[i], and a step inserted without a matching event silently
    breaks that for everything downstream. Producing the extra event here instead keeps the
    invariant true by construction all the way through the step-building loop.
    """
    return {
        "action": {"action": "manual_navigate", "timestamp": "", "value": json.dumps({"to_url": url})},
        "target": {},
        "frame": {},
        "tab": tab,
        "page": {"url": url, "title": ""},
    }


def _insert_tab_markers(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Insert a tab_open/tab_switch marker event immediately before the first event recorded
    on a different tab than the previous event — the tab-context twin of frame_enter/
    frame_exit, and compiled through the same no-op MARKER_ACTIONS path. tab_open the first
    time a tab id is seen, tab_switch when returning to one already seen (including back to
    the initial tab). The very first event never gets a marker — that's just the recording's
    starting tab, not something that "opened" mid-workflow.

    A `tab_open` for a tab the *user* opened (Ctrl+T or similar — nothing on the recorded page
    ever opens it) is immediately followed by a synthetic `manual_navigate` event to the tab's
    destination URL (see _make_tab_navigate_event). runtime/tabs.js::resolveStepPage creates a
    blank page for opened_by="user" tabs and relies on "the recorded first action on this tab"
    being a navigate; without this, a user-opened tab replays as a permanently blank page and
    every subsequent step on it fails with "Element not found". opened_by="site" tabs (a
    link/window.open) get no such event — the click that triggers them is itself replayed
    normally and the browser navigates them as a natural side effect, exactly like it did at
    record time."""
    if not events:
        return events
    out: list[dict[str, Any]] = []
    first_tab = events[0].get("tab") if isinstance(events[0].get("tab"), dict) else {}
    prev_tab_id = str(first_tab.get("id") or "tab_0")
    seen_tabs = {prev_tab_id}
    for i, ev in enumerate(events):
        tab = ev.get("tab") if isinstance(ev.get("tab"), dict) else {}
        tab_id = str(tab.get("id") or "tab_0")
        if i > 0 and tab_id != prev_tab_id:
            marker_action = "tab_switch" if tab_id in seen_tabs else "tab_open"
            url = str((ev.get("page") or {}).get("url") or "")
            out.append(_make_tab_marker_event(marker_action, tab, url))
            # A tab whose first recorded event is already a navigation needs no second one.
            if (marker_action == "tab_open" and str(tab.get("opened_by") or "") == "user" and url
                    and str((ev.get("action") or {}).get("action") or "") != "manual_navigate"):
                out.append(_make_tab_navigate_event(tab, url))
            seen_tabs.add(tab_id)
        out.append(ev)
        prev_tab_id = tab_id
    return out


def _site_of(url: str) -> str:
    """The host of an http(s) address, for a title. Host only: the path is often the very value a
    person turns into an input, and a title must not keep describing the recorded one."""
    from urllib.parse import urlsplit

    parts = urlsplit(str(url or ""))
    return (parts.hostname or "").removeprefix("www.") if parts.scheme in ("http", "https") else ""


# What a marker step is called on screen. Markers carry no LLM intent, so without these every one reads
# as its action name ("Tab open").
_MARKER_TITLES = {
    "tab_switch": "Switch to another tab",
    "download_observed": "A file downloads",
    "dialog_appeared": "A browser dialog appears",
    "dialog_accept": "Accept the browser dialog",
    "dialog_dismiss": "Dismiss the browser dialog",
}


def _secret_values_as_inputs(url: str) -> str:
    """`url` with each address value the recording hid (`?token=REDACTED`, conxa_core.redact) turned into a run input
    (`{{token}}`, `{{secret_code}}`), so an invite or magic link can be opened with the value the person fills in. The
    input's name always reads as secret, so the test card hides it and Studio never saves it."""
    from conxa_core.redact import REDACTED, is_secret_input  # noqa: PLC0415

    def one(m: re.Match[str]) -> str:
        name = re.sub(r"[^a-z0-9]+", "_", m.group(2).lower()).strip("_") or "value"
        return f"{m.group(1)}{m.group(2)}={{{{{name if is_secret_input(name) else 'secret_' + name}}}}}"

    return re.sub(rf"([?&#])([^=&#?]+)={REDACTED}(?=$|[&#])", one, url) if REDACTED in url else url


class SecretStartAddress(ValueError):
    """The recording starts on a private link; the build stops (owner, 2026-12-23)."""


def secret_start_refusal(events: list[dict[str, Any]]) -> None:
    """Stop the build when the workflow's start address, typed or landed on, looks like a one-time private link
    (`conxa_core.redact.secret_looking_path`): it is never kept in the package (owner, 2026-12-23)."""
    from conxa_core.redact import secret_looking_path  # noqa: PLC0415

    first = next((e for e in events if str((e.get("page") or {}).get("url") or "").startswith(("http://", "https://"))), None)
    if first is None:
        return
    # A first action inside a frame starts the run on its tab's address (`_insert_start_navigate_step`).
    addresses = [str((first.get("page") or {}).get("url") or ""), str((first.get("tab") or {}).get("url") or "")]
    if str((first.get("action") or {}).get("action") or "") == "manual_navigate":
        try:
            nav = json.loads(str((first.get("action") or {}).get("value") or "")) or {}
        except ValueError:
            nav = {}
        if isinstance(nav, dict):
            addresses += [str(nav.get("to_url") or ""), str(nav.get("typed_url") or "")]
    if any(secret_looking_path(a) for a in addresses):
        raise SecretStartAddress(
            "This recording starts on a private link, like a password reset or an invitation. Conxa does not keep "
            "such an address. Please record again, starting from an ordinary page of the site."
        )


def _navigate_step(url: str, tab: dict[str, Any]) -> SkillStep:
    """A synthetic `navigate` step to `url` — used everywhere the compiler has to insert a page
    load the recording itself never performed as a user action (a tab open, the recording's own
    starting page)."""
    url = _secret_values_as_inputs(url)
    site = _site_of(url)
    return SkillStep(
        action="navigate",
        intent="navigate_to_page",
        semantic_description=f"Open {site}" if site else "",
        url=url,
        tab=dict(tab),
        recovery=RecoveryBlock(**no_recovery_block("navigate_to_page")),
        validation=ValidationBlock(
            wait_for={"type": "url_change", "target": url, "timeout": 60000},
            success_conditions={"url": url},
        ),
    )


def _insert_start_navigate_step(
    steps: list[SkillStep], cleaned_events: list[dict[str, Any]]
) -> list[SkillStep]:
    """Give the recording's own starting tab the same leading `navigate` step every
    user-opened tab already gets (via the synthetic manual_navigate event
    _insert_tab_markers inserts for it — see _make_tab_navigate_event).

    _insert_tab_markers deliberately emits no tab_open marker for the recording's initial tab —
    "that's just the recording's starting tab, not something that 'opened' mid-workflow." That's
    correct for markers, but it means tab_0 is the one tab with no recorded navigation: nothing
    in the compiled skill says where step 1 is supposed to run. The runtime used to guess (the
    group app's landing page), which fails whenever that's a different site than the recording —
    see FIX.md. This makes tab_0 consistent with every other tab: the skill's own first step is
    a `navigate` to wherever the recording actually started.

    Must run AFTER _populate_hover_chains and the choice/date-picker collapses (it prepends,
    which would desync their steps[i]-against-events[i] indexing if run first).
    """
    if not steps or not cleaned_events:
        return steps
    if steps[0].action == "navigate":
        return steps  # the recording already opens with a real navigation
    first = cleaned_events[0]
    url = str((first.get("page") or {}).get("url") or "").strip()
    # A first step inside a frame reports the frame's own document as its page; the tab is where the recording
    # started. Opening the frame's document directly drops the frame chain's whole point (WF-2 Segment D).
    if ((first.get("frame") or {}).get("chain")) and str((first.get("tab") or {}).get("url") or "").strip():
        url = str(first["tab"]["url"]).strip()
    if not url or url.split(":", 1)[0] == "about":
        return steps
    return [_navigate_step(url, steps[0].tab)] + steps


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
    from conxa_compile.recorder.session import extract_visited_hosts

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


def _section_heading(ev: dict[str, Any]) -> str:
    """The recorded section heading (bridge.js sectionHeading), or "" when it carries an account's email address."""
    from conxa_compile.compiler.selector_filters import has_personal_email

    text = str((ev.get("extras") or {}).get("section_heading") or "").strip()[:80]
    return "" if has_personal_email(text) else text


def _readable_element_id(target: dict[str, Any]) -> str:
    """The element's own id when a person could have written it (not generated, not a counter)."""
    from conxa_compile.compiler.selector_score import is_dynamic_id

    el_id = str(target.get("id") or "").strip()
    return el_id if el_id and not is_dynamic_id(f"#{el_id}") else ""


def _build_element_fingerprint(ev: dict[str, Any]) -> ElementFingerprint:
    """Extract stable element identity from recorded event signals."""
    target = ev.get("target") or {}
    semantic = ev.get("semantic") or {}
    selectors = ev.get("selectors") or {}
    anchors = ev.get("anchors") or []
    visual = ev.get("visual") or {}

    # Extract data-testid / data-test-id from CSS selector — highest-stability attribute
    data_testid = ""
    # `(?:-id)?` alone only matched the hyphenated "data-test-id" convention and missed
    # the far more common unhyphenated "data-testid" (React/testing-library) attribute
    # entirely — `(?:-?id)?` covers "data-test", "data-testid", and "data-test-id" alike.
    _TESTID_RE = re.compile(r'data-test(?:-?id)?=["\']?([^"\'>\s\]]+)')
    css = str(selectors.get("css") or "")
    m = _TESTID_RE.search(css)
    if m:
        data_testid = m.group(1)
    if not data_testid:
        aria = str(selectors.get("aria") or "")
        m2 = _TESTID_RE.search(aria)
        if m2:
            data_testid = m2.group(1)

    inner_text = str(target.get("inner_text") or semantic.get("normalized_text") or "").strip()[:120]

    # Only keep class tokens that look stable (no hash-like sequences, min length 3)
    raw_classes = " ".join(target.get("classes") or []) if isinstance(target.get("classes"), list) else str(target.get("classes") or "")
    class_tokens = [
        c for c in raw_classes.split()
        if len(c) >= 3 and not re.search(r"[0-9]{4,}|[a-f0-9]{6,}", c)
    ][:8]

    anchor_phrases = [
        str(a.get("element") or "").strip()
        for a in anchors
        if a.get("element") and str(a.get("element")).strip()
        and not a.get("ephemeral")
        and not is_low_quality_anchor(str(a.get("element") or ""))
    ][:6]

    bbox = visual.get("bbox") or {}
    vw = max(int(bbox.get("vw", 0)) or 1280, 1)
    vh = max(int(bbox.get("vh", 0)) or 800, 1)

    return ElementFingerprint(
        role=str(semantic.get("role") or target.get("role") or ""),
        tag=str(target.get("tag") or ""),
        inner_text=inner_text,
        aria_label=str(target.get("aria_label") or ""),
        name=str(target.get("name") or ""),
        placeholder=str(target.get("placeholder") or ""),
        label_text=str(target.get("label_text") or ""),
        label_tied=bool(target.get("label_text")) and target.get("label_nearby") is False,
        alt=str(target.get("alt") or ""),
        title=str(target.get("title") or ""),
        value_label=str(target.get("value_label") or ""),
        element_id=_readable_element_id(target),
        data_testid=data_testid,
        input_type=str(semantic.get("input_type") or ""),
        css_class_tokens=class_tokens,
        anchor_phrases=anchor_phrases,
        section_heading=_section_heading(ev),
        position_hint={
            "x_pct": round(int(bbox.get("x") or 0) / vw, 3),
            "y_pct": round(int(bbox.get("y") or 0) / vh, 3),
        },
    )


def _fingerprint_is_weak(fp: ElementFingerprint) -> bool:
    """No strong identity signal recorded — a future runtime recovery case waiting to happen.

    Mirrors the three fields runtime/resolver.js::scoreCandidate weights most heavily
    (testid, aria_label/name, inner_text). A fingerprint carrying none of them can only
    ever be rescued by the resolver's trusted-contract escape hatch or full recovery.
    """
    return not (fp.data_testid or fp.aria_label or fp.name or fp.inner_text)


def _load_step_snapshot(ev: dict[str, Any], session_id: str) -> tuple[str | None, dict[str, Any] | None]:
    """Load the recorded page's HTML + accessibility tree for compile-time uniqueness checks.

    The event only carries a `dom_hash` pointer (see session.py) — the actual blobs live in
    the session's content-addressable snapshot store and must be read from disk.
    """
    if not session_id:
        return None, None
    dom_hash = str((ev.get("snapshot") or {}).get("dom_hash") or "").strip()
    if not dom_hash:
        return None, None
    html = snapshots.read_dom_snapshot(session_id, dom_hash)
    a11y_tree = snapshots.read_a11y_snapshot(session_id, dom_hash)
    return html, a11y_tree


def _build_identity_bundle(
    ev: dict[str, Any],
    dom_html: str | None = None,
    a11y_tree: dict[str, Any] | None = None,
) -> IdentityBundle:
    """Build durability-ranked, orthogonality-deduplicated IdentityBundle from a recorded event.

    Uses the deterministic-floor generator (Playwright grammar, zero-LLM) as the signal base.
    The bundle also carries the scoring `fingerprint` (the resolver's oracle) — single source
    of truth for element identity.
    """
    target = ev.get("target") or {}
    selectors = ev.get("selectors") or {}

    # The scoring oracle the runtime resolver ranks candidates against.
    fingerprint = _build_element_fingerprint(ev)

    # Phase 4: use deterministic-floor generator (Playwright grammar)
    signals = generate_deterministic_signals(ev, dom_html=dom_html, a11y_tree=a11y_tree)

    distinct_classes = {s.orthogonality_class for s in signals}
    if len(distinct_classes) < 2:
        # Log only — single orthogonality class means the recorded data lacks role/text fields.
        # Capture richer data in the recorder (bridge.js) to improve signal diversity.
        _compile_log(
            "compile_step",
            f"Deterministic floor has {len(distinct_classes)} orthogonality class(es): {distinct_classes or set()} — consider enriching recorder capture.",
            {"phase": "identity_bundle_low_orthogonality", "classes": list(distinct_classes)},
        )

    s_hash = compute_stable_hash(stable_hash_input(target, ev.get("semantic")))

    # Extract testid for guid_like_attrs check
    data_testid = ""
    _TESTID_RE2 = re.compile(r'data-test(?:-?id)?=["\']?([^"\'>\s\]]+)')
    for key in ("css", "aria"):
        m = _TESTID_RE2.search(str(selectors.get(key) or ""))
        if m:
            data_testid = m.group(1)
            break
    guid_like_attrs = [data_testid] if data_testid and is_dynamic_id(f"#{data_testid}") else []

    # Phase 6: detect and populate shadow_path
    shadow_path_raw = ev.get("shadow_path") or (ev.get("extras") or {}).get("shadow_path") or []
    if not shadow_path_raw:
        for sel_key in ("css", "aria"):
            sel_val = str((ev.get("selectors") or {}).get(sel_key) or "")
            if "::part(" in sel_val or ":host(" in sel_val:
                shadow_path_raw = [{"host": "unknown", "mode": "open"}]
                break
    shadow_path = [
        ShadowHost(**h) if isinstance(h, dict) else h
        for h in shadow_path_raw
        if isinstance(h, (dict, ShadowHost))
    ]
    # Apply XPath guard: drop XPath signals when element is inside a shadow root
    if shadow_path:
        from conxa_compile.compiler.selector_filters import css_shadow_unverifiable, xpath_shadow_guard
        signals = [s for s in signals if xpath_shadow_guard(s.engine, shadow_path)]
        # A css-structural/css-id signal's unique_at_compile=True is meaningless for a
        # shadow-sourced element (see css_shadow_unverifiable) — correct the stamp rather than
        # drop the signal, since it can still serve as a fallback below role/text signals.
        signals = [
            s.model_copy(update={"unique_at_compile": False})
            if css_shadow_unverifiable(s.engine, shadow_path) and s.unique_at_compile
            else s
            for s in signals
        ]

    # Phase 5: build frame_chain from per-frame fingerprints (the sole frame identity source).
    frame_chain: list[FrameFingerprint] = []
    for spec in ((ev.get("frame") or {}).get("chain") or []):
        fp_dict = spec.get("fingerprint") or {}
        fp_signals = [
            IdentitySignal(**sig_dict)
            for sig_dict in (fp_dict.get("signals") or [])
            if isinstance(sig_dict, dict)
        ]
        if fp_signals:
            frame_chain.append(FrameFingerprint(
                signals=fp_signals,
                url=str(spec.get("url") or fp_dict.get("url") or ""),
                url_pattern=str(spec.get("url_pattern") or fp_dict.get("url_pattern") or ""),
            ))

    return IdentityBundle(
        signals=signals,
        fingerprint=fingerprint,
        stable_hash=s_hash,
        frame_chain=frame_chain,
        shadow_path=shadow_path,
        compat_fingerprint="",
        guid_like_attrs=guid_like_attrs,
        destructive=bool(ev.get("destructive", False)),
    )


def _populate_hover_chains(steps: list[SkillStep], events: list[dict[str, Any]], session_id: str = "") -> None:
    """Set handler_hints.hover_chain on steps whose recorded predecessor was a hover (Phase 7).

    Each step's own event is found by its `source_event`; the predecessor is the event recorded just
    before it, whatever the steps list looks like now."""
    from conxa_compile.compiler.action_semantics import detect_hover_precondition
    position = {id(ev): i for i, ev in enumerate(events)}
    for step, ev in zip(steps, events_for_steps(steps, events)):
        i = position.get(id(ev))
        if i is None:
            continue
        prev_ev = events[i - 1] if i > 0 else None
        if not detect_hover_precondition(ev, prev_ev):
            continue
        dom_html, a11y_tree = _load_step_snapshot(prev_ev, session_id)
        hover_signals = generate_deterministic_signals(prev_ev, dom_html=dom_html, a11y_tree=a11y_tree)
        if hover_signals:
            step.handler_hints.hover_chain = hover_signals


def action_name_is_click(ev: dict[str, Any]) -> bool:
    return str((ev.get("action") or {}).get("action") or "").lower() == "click"


_VALUE_ROLES = {"textbox", "searchbox", "combobox", "spinbutton", "slider"}


def _recorded_on_value_field(ev: dict[str, Any]) -> bool:
    """False only when the recording says the acted-on element is not a field that holds a value (a menu option or a
    card in a custom dropdown: its words are the option's whole description, and it is gone once the menu closes), so
    a "box still holds this" check on it can never be read (EZ-41). Only a pick is judged (typing into a rich-text box
    has no flag in the recording); unknown tag or role counts as a field."""
    if str((ev.get("action") or {}).get("action") or "").lower() not in {"select", "select_option"}:
        return True
    t = ev.get("target") if isinstance(ev.get("target"), dict) else {}
    tag, role = str(t.get("tag") or "").lower(), str(t.get("role") or "").lower()
    return not tag or tag in {"input", "textarea", "select"} or role in _VALUE_ROLES


def _address_moved(delta: Any) -> bool:
    """True when the recording saw the step end on another address (the part after ``#`` aside)."""
    delta = delta or {}
    after = str(delta.get("after") or "").split("#", 1)[0]
    return bool(after) and str(delta.get("before") or "").split("#", 1)[0] != after


def _build_assertions(
    ev: dict[str, Any],
    validation: ValidationBlock,
    policy: dict[str, Any],
    target: dict[str, Any],
    value: Any = None,
) -> list[Assertion]:
    """Compile verifiable post-action assertions from all available evidence.

    Deterministic "primary signal picker": every consequential action gets exactly one
    REQUIRED (enforced) assertion — the single post-condition the runtime must re-confirm
    after the action and after every recovery remedy. All other evidence stays advisory
    (required=False). focus/scroll have no observable post-action outcome and get nothing.
    """
    assertions: list[Assertion] = []
    action = str((ev.get("action") or {}).get("action") or "").lower()

    if action in {"focus", "scroll"}:
        return []

    wf = validation.wait_for
    wf_type = str(wf.get("type") or "")
    wf_target = str(wf.get("target") or "")
    wf_timeout = int(wf.get("timeout") or 5000)
    primary_selector = str(target.get("primary_selector") or "")

    # Post-condition distillation (recording-next-steps.md Priority 1): the recorder already
    # classified the observed delta in-page (bridge.js::buildPostCondition). Prefer that specific
    # evidence for the enforced assertion over the generic wait_for/success_conditions inference
    # below — it is captured live against the running page, not reconstructed after the fact.
    post_condition = ev.get("post_condition") if isinstance(ev.get("post_condition"), dict) else {}
    classified_effect = str(post_condition.get("classified_effect") or "")
    value_readback = post_condition.get("value_readback")
    dialog_signal = post_condition.get("dialog_signal")

    if classified_effect == "dialog_opened" and dialog_signal:
        assertions.append(Assertion(
            type="selector_present",
            target=str(dialog_signal),
            timeout_ms=wf_timeout,
            required=True,
        ))
    elif classified_effect == "dialog_closed" and not (
        # A move to another address took the box with it, and that page may keep its own box of the same kind (EZ-95).
        post_condition.get("document") == "left" and _address_moved(post_condition.get("url_delta"))
    ):
        # The click closed a box: it must be gone (the runtime only counts this as proof when it was there before).
        closed_sig = str((ev.get("dialog_context") or {}).get("container_signal") or "")
        if closed_sig:
            assertions.append(Assertion(
                type="selector_absent",
                target=closed_sig,
                timeout_ms=wf_timeout,
                required=True,
            ))

    # Text entry / selection: the enforced post-condition is that the field actually holds the
    # value we typed/selected — this is the action's own direct effect, independent of wait_for.
    # Prefer the live readback (catches framework normalization/combobox commits the recorded
    # intent value wouldn't show) over the recorded value; redacted/absent readback falls back.
    # Never override a templated {{binding}} value, though — the whole point of a bound input is
    # that a later run supplies a DIFFERENT value than what was recorded, and runtime's
    # assertions.js interpolates `expected` against that run's inputs. Overwriting it with the
    # literal recorded readback bakes in this recording's answer forever, so the assertion
    # fails on every subsequent run with different input (audit finding — see FIX.md).
    raw_value = (ev.get("action") or {}).get("value")
    is_key_event = isinstance(raw_value, str) and raw_value.strip().startswith("{")
    is_bound_value = isinstance(value, str) and value.startswith("{{")
    effective_value = value
    if (
        classified_effect == "value_set"
        and isinstance(value_readback, str)
        and value_readback
        and value_readback != "{{REDACTED}}"
        and not is_bound_value
    ):
        effective_value = value_readback
    if (
        not assertions
        and action in {"fill", "type", "select", "select_option", "date_pick"}
        and primary_selector
        and effective_value
        and not is_key_event
        and _recorded_on_value_field(ev)
    ):
        assertions.append(Assertion(
            type="value_equals",
            target=primary_selector,
            expected=str(effective_value),
            timeout_ms=wf_timeout,
            required=True,
        ))

    required_assigned = bool(assertions)  # dialog/value_equals already claimed the enforced slot

    # Primary wait_for assertion — becomes the enforced post-condition for actions that didn't
    # already claim one above (navigation / commit / destructive clicks with DOM evidence).
    # A click that downloads a file changes no page: its proof is the file (the download step), never a "page changed" check.
    if wf_type == "url_change" and not (ev.get("extras") or {}).get("caused_download"):
        before_url = str((ev.get("page") or {}).get("url") or "")
        # URL must change but we don't know to what — assert it differs from current.
        # Required only when the recorder itself saw the address change: a click that opened a panel or menu with the
        # address staying put is not held to a move the recording did not see (EZ-38).
        # An optional address check claims no slot: a consequential click still gets its required proof below.
        req = not required_assigned and classified_effect in ("", "navigation")
        assertions.append(Assertion(
            type="url_changed",
            target=before_url,
            timeout_ms=wf_timeout,
            required=req,
        ))
        required_assigned = required_assigned or req
    elif wf_type == "element_appear" and wf_target and wf_target not in _own_selectors(ev, primary_selector):
        # Several wait rules name the clicked element's own selector. "It is there afterwards" would hold had the
        # click done nothing, and after a delete it is the opposite of the result (WF-3 A: the row's bin icon was
        # required to be present after its row was deleted, failing every correct run). Never a check.
        assertions.append(Assertion(
            type="selector_present",
            target=wf_target,
            timeout_ms=wf_timeout,
            required=not required_assigned,
        ))
        required_assigned = True

    # A click only counts as "consequential" (submit/commit a form, destructive confirm) when
    # the deterministic action-semantics helpers say so — this gates BOTH the required_elements
    # promotion below and the state_changed synthesis, so an incidental click (menu toggle,
    # tooltip reveal) with unrelated DOM evidence never gets forced into a required assertion.
    is_consequential_click = (
        action == "click"
        and not is_editable_field_click(ev)
        and (commit_intent_hit(ev, policy) or destructive_compiler_step(ev, policy))
    ) or (action in _KEYED_PRESSES and judged_irreversible(ev) is True)
    # Uploads never get a wait_for/success_conditions match above (a file input rarely moves the
    # URL or visible DOM on its own — most sites don't react until a later, separate submit), so
    # without this they'd compile with zero assertions. Folded into the same evidence-less-commit
    # fallback below rather than its own branch.
    # A pick that only fills the file box (a later press sends the files: effects.py::choose_file_presses) changes nothing
    # an assertion could see; its proof is the box holding the files (its ``choose_files`` effect).
    is_upload_action = action in {"upload", "upload_intent"} and not (ev.get("extras") or {}).get("choose_files")

    # success_conditions evidence: for a consequential click, the first required_element is
    # promoted to the enforced post-condition if nothing has claimed that slot yet; everything
    # else (and all required_elements on non-consequential steps) stays advisory.
    sc = validation.success_conditions
    own = _own_selectors(ev, primary_selector)
    required_elements = [el for el in (sc.get("required_elements") or [])[:3] if el and isinstance(el, str) and el not in own]
    expected_tokens = [tok for tok in (sc.get("expected_text_tokens") or [])[:3] if tok and isinstance(tok, str)]

    for i, el in enumerate(required_elements):
        promote = not required_assigned and i == 0 and is_consequential_click
        assertions.append(Assertion(
            type="selector_present",
            target=el,
            timeout_ms=wf_timeout,
            required=promote,
        ))
        if promote:
            required_assigned = True

    control_words = {str(w).lower() for w in (sc.get("control_text") or [])}
    for tok in expected_tokens:
        assertions.append(Assertion(
            type="text_present",
            target=tok,
            timeout_ms=min(wf_timeout, 5000),
            required=False,
            source="control" if tok.lower() in control_words else "result",
        ))

    # Consequential clicks (and uploads — see is_upload_action above) that still have no enforced
    # signal (no URL change, no DOM evidence recorded) get a synthesized state_changed check:
    # confirms the action produced SOME observable effect instead of silently no-oping.
    # Deliberately stricter than leaving these advisory — accepted tradeoff for evidence-less
    # commits (see plan).
    if not required_assigned and (is_consequential_click or is_upload_action):
        assertions.append(Assertion(
            type="state_changed",
            timeout_ms=wf_timeout,
            required=True,
        ))
        required_assigned = True

    # Where an action's own navigation landed (a click that redirected, or one folded in from a
    # standalone navigation by navigation_effects.py) is evidence, never a target: advisory only,
    # with per-run ids/tokens generalized away, so the run follows wherever the app sends it.
    if classified_effect == "navigation" and not any(a.type == "url_pattern" for a in assertions):
        landed = generalize_url_pattern(str(((post_condition.get("url_delta") or {}).get("after")) or ""))
        if landed:
            assertions.append(Assertion(type="url_pattern", target=landed, timeout_ms=wf_timeout, required=False))

    return assertions


def _page_key(url: Any) -> str:
    """origin + path of a page address (no query or fragment), or "" when unknown."""
    try:
        u = urlsplit(str(url or ""))
    except ValueError:
        return ""
    return f"{u.scheme}://{u.netloc}{u.path}".rstrip("/") if u.scheme and u.netloc else ""


def _build_structural_fingerprint(steps: list[SkillStep], events: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """Fingerprint the first 3 interactive steps for pre-execution drift detection.

    The runtime checks these against the page the run STARTS on, before any step runs. A step on a later page
    (after a click that navigated, or in another tab) cannot be on that page yet, so it is never a landmark:
    its element being "missing" at start would be a false "the app was redesigned" warning.

    A form box with no name of its own but a caption tied to it by the page's markup (never one only guessed from
    nearby text) goes in ``label_landmarks`` (BUILD-116 (1), owner rule 2026-11-29): its own key, so an installed
    runtime that cannot look a caption up ignores it instead of reporting it missing."""
    tied = {(e.get("extras") or {}).get("sequence") for e in events or []
            if (e.get("target") or {}).get("label_nearby") is False}
    captions: dict[str, dict[str, Any]] = {}
    landmarks: list[dict[str, Any]] = []
    seen: set[Any] = set()
    first_tab = (getattr(steps[0], "tab", None) or {}) if steps else {}
    start_key = _page_key(first_tab.get("url") or getattr(steps[0], "url", "") if steps else "")
    left_start_page = False
    for step in steps[:5]:
        tab = getattr(step, "tab", None) or {}
        if left_start_page or (tab.get("id") and first_tab.get("id") and tab["id"] != first_tab["id"]):
            break  # a later page or another tab: not on screen when the run starts
        action = step.action if isinstance(step.action, str) else (step.action or {}).get("action", "")
        if action in {"navigate", "scroll", "browser_back", "browser_forward"}:
            # History navigations are non-interactive landmarks too — never fingerprinted.
            continue
        step_key = _page_key(tab.get("url") or getattr(step, "url", ""))
        # The step whose click moved the page still acted on the start page, so it is kept; the next one is not.
        left_start_page = bool(start_key and step_key and step_key != start_key)
        fp = step.identity_bundle.fingerprint
        primary = step.target.get("primary_selector", "")
        # A landmark must be named by something a person or the site gave the element (a test id, a label, its words).
        # A bare recorded selector path is the same fragile guess the step itself starts from, so it proves nothing.
        # One element is one landmark: a box that is focused, typed into and pressed Enter on is still one element,
        # and three copies of it read as "3/3 landmarks missing" when only that element broke (BUILD-90).
        element = primary or (fp.data_testid, fp.aria_label, fp.inner_text[:60], fp.tag)
        if "{{" in f"{primary}{fp.aria_label}{fp.inner_text}":
            continue  # found by a run input (BUILD-22b): the start page cannot be asked for it
        if (fp.data_testid or fp.aria_label or fp.inner_text) and element not in seen:
            seen.add(element)
            # No model wording in here: the same recording must fingerprint the same on every compile.
            landmarks.append({
                "primary_selector": primary,
                "data_testid": fp.data_testid,
                "aria_label": fp.aria_label,
                "inner_text": fp.inner_text[:60],
                "tag": fp.tag,
            })
        elif not (fp.data_testid or fp.aria_label or fp.inner_text) and fp.label_text and step.source_event in tied \
                and fp.tag in ("input", "textarea", "select") and "{{" not in fp.label_text:
            captions.setdefault(fp.label_text, {"label_text": fp.label_text[:60], "tag": fp.tag})
        if len(landmarks) >= 3:
            break
    found = {"landmarks": landmarks, "landmark_count": len(landmarks)}
    if captions and len(landmarks) < 3:
        found["label_landmarks"] = list(captions.values())[: 3 - len(landmarks)]
    return found


def _read_environment_sidecar(session_root: Path) -> dict[str, Any]:
    """EXEC-36: read the recording environment sidecar written by
    recorder/session.py::_write_environment_sync. Best-effort — a missing sidecar (a session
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


def _confidence_from_identity_bundle(bundle: Any) -> float:
    """Derive selector confidence from IdentityBundle signal quality (the runtime's resolver oracle).

    The deterministic floor is the sole selector generator; confidence reflects how strong that
    floor is for this element — more orthogonal classes and a unique top signal mean higher
    confidence. No LLM agreement is consulted.
    """
    from conxa_compile.compiler.selector_score import confidence_from_signal_rows

    return confidence_from_signal_rows([
        {
            "durability": getattr(s, "durability", 0.0),
            "orthogonality_class": getattr(s, "orthogonality_class", ""),
            "unique_at_compile": getattr(s, "unique_at_compile", False),
        }
        for s in (getattr(bundle, "signals", None) or [])
    ])


def _build_target(
    ev: dict[str, Any],
    policy: dict[str, Any],
    identity_bundle: IdentityBundle,
    dom_html: str | None = None,
) -> dict[str, Any]:
    if str((ev.get("action") or {}).get("action") or "").lower() in MARKER_ACTIONS:
        return {}
    raw_selectors = ev.get("selectors") or {}
    selectors = filter_selectors_dict(raw_selectors)
    target = ev.get("target") or {}
    semantic = ev.get("semantic") or {}
    stable = generate_stable_selector(
        {"target": target, "selectors": selectors, "semantic": semantic}, policy
    )
    ranked_scored = rank_selectors_scored(
        {
            "aria": selectors.get("aria"),
            "name": target.get("name"),
            "text_based": selectors.get("text_based"),
            "css": selectors.get("css"),
            "xpath": selectors.get("xpath"),
        },
        policy,
    )
    ranked = [v for _, _, v in ranked_scored]
    top_score = ranked_scored[0][0] if ranked_scored else 0.0
    # Score the stable synthesized primary.
    stable_primary = str(stable.get("primary_selector") or "").strip()
    stable_score = 0.0
    if stable_primary:
        stable_kind = _infer_selector_kind(stable_primary)
        stable_score = max(0.0, score_selector_row(stable_kind, stable_primary, policy))
        top_score = max(top_score, stable_score)
    selector_confidence = round(top_score / 100.0, 3)

    # Elect primary: whichever source scores highest wins.
    # If a recorded selector beats the stable synthesized primary, promote it and demote
    # stable_primary into the fallback pool — prevents e.g. a label selector (93) from
    # shadowing an aria selector (100) that came from the recorded selectors dict.
    ranked_top_score = ranked_scored[0][0] if ranked_scored else 0.0
    if ranked_scored and ranked_top_score > stable_score and selector_passes_filters(ranked[0]):
        primary = ranked[0]
        stable_pool = ([stable_primary] if stable_primary else []) + list(stable.get("fallback_selectors") or [])
        fallback_raw = stable_pool + [s for s in ranked[1:] if s not in set(stable_pool)]
    else:
        primary = stable_primary or (ranked[0] if ranked else str(selectors.get("css") or ""))
        ranked_extra = [s for s in ranked if s not in {stable_primary, *(stable.get("fallback_selectors") or [])}]
        fallback_raw = list(stable.get("fallback_selectors") or []) + ranked_extra

    _is_bare_tag = bool(re.fullmatch(r"[a-zA-Z][a-zA-Z0-9]*", primary.strip()))
    if not selector_passes_filters(primary) or _is_bare_tag:
        primary = next((r for r in ranked if selector_passes_filters(str(r))), "")
        if not primary:
            # Last resort: use the best raw (unfiltered) selector — brittle > bare tag
            primary = next(
                (str(v).strip() for v in [
                    raw_selectors.get("css"), raw_selectors.get("aria"),
                    raw_selectors.get("text_based"), raw_selectors.get("xpath"),
                ] if v and str(v).strip()),
                str(target.get("tag") or "input"),
            )
            selector_confidence = 0.0

    # Selector generation is fully deterministic — the LLM is never asked to write a selector
    # (SeeAct Finding 3: ~30% hallucination). `target.primary_selector`/`fallback_selectors` are
    # used only by the recovery cascade (layer 2+); the runtime hot path resolves off
    # `identity_bundle.signals`. Confidence therefore reflects the IdentityBundle's strength.
    selector_confidence = _confidence_from_identity_bundle(identity_bundle)

    # Promote the IdentityBundle's top signal as the authoritative primary selector so
    # skill_package_builder._step_selector writes the same durable selector the editor displays.
    # The rank_selectors_scored/stable-selector election above is demoted into the fallback
    # pool so it remains available to the recovery cascade but does not pollute execution.json.
    # Never promote relational or xpath signals as primary — they are recovery-tier only. When
    # the bundle has no promotable top signal (an element with only a relational/xpath
    # identity, or none at all), the election above stands as `primary` unchanged — tagged
    # "legacy_fallback" below so a reviewer can tell this step skipped IdentityBundle promotion
    # instead of reading a hardcoded "deterministic" that claims otherwise (REFACTOR-AUDIT H-4).
    selector_source = "legacy_fallback"
    _bundle_signals = identity_bundle.signals or []
    if _bundle_signals:
        _top = _bundle_signals[0]
        _top_engine = str(getattr(_top, "engine", "") or "")
        if _top_engine not in ("relational", "xpath"):
            _top_display = signal_to_display(_top_engine, str(getattr(_top, "selector", "") or ""))
            if _top_display:
                # Demote the elected primary into the fallback pool (if distinct).
                if primary and primary != _top_display and primary not in fallback_raw:
                    fallback_raw = [primary] + list(fallback_raw)
                primary = _top_display
                selector_source = "deterministic"

    # Re-rank the merged fallback pool: durability-descending → xpath always last.
    # Keep all admissible candidates (no over-aggressive orthogonality collapse against the
    # bundle — that's already done inside the IdentityBundle itself). Only collapse
    # near-identical structural strings that differ solely by CSS combinator (+/~).
    _seen_fb: set[str] = set()
    # (durability, engine, selector)
    _dur_fb: list[tuple[float, str, str]] = []
    for _s in fallback_raw:
        _s = str(_s).strip()
        if not _s or _s == primary or _s in _seen_fb:
            continue
        _engine, _stored = display_to_signal(_s)
        if not selector_passes_filters(_s) and _engine not in ("testid", "role", "text_based", "relational"):
            continue
        # Drop non-unique structural selectors when a DOM snapshot is available.
        if _engine in ("css-structural", "css", "css-id", "xpath") and dom_html is not None:
            if not uniqueness_gate(_s, dom_html):
                continue
        _seen_fb.add(_s)
        _dur = durability_score(_engine, _s)
        _dur_fb.append((_dur, _engine, _s))
    # Sort durability-descending (xpath ≈0.01 lands last by construction).
    _dur_fb.sort(key=lambda r: r[0], reverse=True)
    # Collapse near-duplicate CSS structural strings that differ only by combinator (+/~).
    # E.g. "label:has-text('X') + button" and "label:has-text('X') ~ button" → keep first seen.
    _seen_combinator_base: set[str] = set()
    fallback: list[str] = []
    for _dur, _engine, _s in _dur_fb:
        if _engine in ("css-structural", "css"):
            _base = re.sub(r"\s*[+~]\s*", " * ", _s)
            if _base in _seen_combinator_base:
                continue
            _seen_combinator_base.add(_base)
        fallback.append(_s)
    input_type = semantic.get("input_type")
    target_type = "input" if input_type else str(target.get("tag") or "")
    if target_type == "button" or semantic.get("role") == "button":
        target_type = "button"
    elif target_type not in {"button", "input"}:
        target_type = "input" if target_type in {"textarea", "select"} else target_type
    # Plain CSS/text selector for the recovery cascade (`run.js` baseSelector reads target.css)
    # and the drag_drop destination — both need a raw locator string, not Playwright internal:
    # grammar. Prefer the recorded css; fall back to the deterministic primary.
    css_for_recovery = str(selectors.get("css") or "").strip()
    if not css_for_recovery or not selector_passes_filters(css_for_recovery):
        css_for_recovery = primary
    return {
        "primary_selector": primary,
        "fallback_selectors": fallback,
        "css": css_for_recovery,
        "role": str(semantic.get("role") or target.get("role") or ""),
        "type": target_type or "input",
        "selector_confidence": selector_confidence,
        "selector_source": selector_source,
    }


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


def _build_validation(ev: dict[str, Any], state_diff: dict[str, Any], policy: dict[str, Any]) -> ValidationBlock:
    action = str((ev.get("action") or {}).get("action") or "")
    intent = str((ev.get("semantic") or {}).get("llm_intent") or "")
    timeout = int((ev.get("timing") or {}).get("timeout") or 5000)
    page_url = str((ev.get("page") or {}).get("url") or "")
    dynamic = validation_from_diff(
        action, intent, state_diff, timeout, page_url=page_url, source_step=ev, policy=policy
    )
    return ValidationBlock(
        wait_for=dynamic.get("wait_for") or {},
        success_conditions=dynamic.get("success_conditions") or {},
    )

def _proof_for(
    ev_with_intent: dict[str, Any], validation: ValidationBlock, policy: dict[str, Any], target: dict[str, Any],
    value: Any, consequence: str,
) -> ValidationBlock:
    """``validation`` with the checks and the effect checklist the recording supports for this step. Used when the step
    is first built and again when a model's judgement changes what kind of action it is (``follow_judgement``)."""
    assertions = _build_assertions(ev_with_intent, validation, policy, target, value)
    # Proof of Done: a step that starts work (an upload, a send, a delete, a long job) is not done when its button
    # was pressed. Give it a checklist of what must be true afterwards, built only from what the recording showed.
    destructive = destructive_compiler_step(ev_with_intent, policy)
    judgement = (ev_with_intent.get("semantic") or {}).get("effect_judgement")
    if isinstance(judgement, dict) and judgement.get("kind") not in (None, "deletes"):
        destructive = False  # judged to send, save or pay: its proof is never "what you removed is gone"
    kind = None
    if str((ev_with_intent.get("action") or {}).get("action") or "") in _KEYED_PRESSES \
            and judged_irreversible(ev_with_intent) is True:
        # classify_kind reads button words; a key or a drag has none, so the judgement names the work.
        kind = {"saves": "save", "deletes": "delete"}.get((judgement or {}).get("kind"), "send")
    effect = build_effect(
        ev_with_intent,
        consequence=consequence,
        is_commit=action_name_is_click(ev_with_intent) and commit_intent_hit(ev_with_intent, policy),
        destructive=destructive,
        kind=kind,
    )
    if not assertions and effect is None:
        return validation
    return ValidationBlock(wait_for=validation.wait_for, success_conditions=validation.success_conditions,
                           assertions=assertions, effect=effect)


def _flag_weak_evidence(protocol: dict[str, Any], validation: ValidationBlock) -> dict[str, Any]:
    """A synthesized state_changed assertion (the fallback for a consequential click with no other evidence: no address
    change, no recorded page change) means there was nothing real to verify against, only "something happened". Shown
    in the compile report, the same way a weak fingerprint is, instead of being found out at run time."""
    warnings = dict(protocol.get("compile_warnings") or {})
    warnings.pop("weak_evidence", None)
    if any(a.type == "state_changed" for a in validation.assertions):
        warnings["weak_evidence"] = True
    if not warnings and "compile_warnings" not in protocol:
        return protocol
    return {**protocol, "compile_warnings": warnings}


def follow_judgement(
    steps: list[SkillStep], events: list[dict[str, Any]], policy: dict[str, Any], rebinds: list[dict[str, Any]],
) -> int:
    """BUILD-111 (4), owner rule 2026-11-29: where a model's "can this be undone?" disagrees with what the button's words
    suggested when the step was built, the step's wait and proof are built again from the judgement. Code builds them;
    the model writes neither. How the element is found is never touched. Returns how many steps changed."""
    from conxa_compile.compiler.destructive_semantics import destructive_compiler_step as is_destructive  # noqa: PLC0415
    from conxa_compile.editor.workflow_mutations import _template_assertion_targets  # noqa: PLC0415

    by_seq = {(e.get("extras") or {}).get("sequence"): e for e in events}
    changed = 0
    for i, step in enumerate(steps):
        semantic = (step.signals or {}).get("semantic")
        ev = by_seq.get(step.source_event)
        if (ev is None or not isinstance(semantic, dict) or not isinstance(semantic.get("effect_judgement"), dict)
                or _step_action_name(step) not in _REJUDGED_ACTIONS or step.handler_hints.control_kind
                or step.extract or step.branch or step.outcome_fork):
            continue
        judged = {**ev, "semantic": semantic}
        unjudged = {**ev, "semantic": {k: v for k, v in semantic.items() if k != "effect_judgement"}}

        def big(candidate: dict[str, Any]) -> bool:
            return commit_intent_hit(candidate, policy) or is_destructive(candidate, policy)

        if _step_action_name(step) in _KEYED_PRESSES:
            if judged_irreversible(judged) is not True:
                continue  # these never had a proof from the words: only a "cannot be undone" adds one
        elif big(judged) == big(unjudged):
            continue
        before = capture_state_snapshot(ev, before=True)
        after = capture_state_snapshot(ev, before=False)
        if (ev.get("post_condition") or {}).get("document") == "same":
            after["document"] = "same"
        validation = _build_validation(judged, merge_dom_diff_evidence(ev, compare_state(before, after)), policy)
        validation = _proof_for(judged, validation, policy, step.target, step.value, step.consequence)
        # A result found by a run input (BUILD-22b) keeps its checks worded with that input.
        for rebind in rebinds:
            if any(s.source_event == rebind["event"] for s in steps[:i + 1]):
                data = {"validation": validation.model_dump(mode="json")}
                _template_assertion_targets([data], rebind["literal"], "{{" + rebind["input"] + "}}")
                validation = ValidationBlock.model_validate(data["validation"])
        step.validation = validation
        step.confidence_protocol = _flag_weak_evidence(step.confidence_protocol, validation)
        changed += 1
    return changed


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
        # way so runtime/app/handlers.js can replay the human's actual answer instead of always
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
    # runtime/app/resolution.js, which scrolls the container and re-gathers before giving up on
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
    # then treats the whole chain as absent (rootCandidates -> [page], see runtime/run.js) with no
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
    # Human Edit (workflow_mutations.confirm_optional_interstitial).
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


def _signal_rows(step: SkillStep) -> list[dict[str, Any]]:
    bundle = getattr(step, "identity_bundle", None)
    return [
        {
            "durability": getattr(sig, "durability", 0.0),
            "unique_at_compile": getattr(sig, "unique_at_compile", False),
        }
        for sig in (getattr(bundle, "signals", None) or [])
    ]


def _build_compile_report(
    steps: list[SkillStep], *, degraded: list[dict[str, Any]] | None = None
) -> dict[str, Any]:
    """Aggregate per-step selector confidence + LLM router stats into a single report.

    Status:
    - "ok" if all confidence >= 0.90 and no warnings, and nothing degraded
    - "review_needed" if any step is less certain, or an optional pass genuinely failed
      (see `degraded`) — a reviewer should look, but nothing here blocks the compile
    - "failed" only if a step has no unique, lasting way to find its element (or no selector)

    `degraded`: entries for an optional, non-primary pass (second opinion, vision-anchor
    prefetch, …) that failed outright rather than being cleanly disabled or finding
    nothing — each `{"pass": str, "reason": str, "detail": str}`. This is metadata about
    the report only; it never changes a compiled step's target/selectors/identity_bundle,
    so the Key Invariant that the LLM never writes selector strings on the primary path is
    unaffected. Its only effect is that a genuine failure is no longer indistinguishable
    from a disabled pass in the report a reviewer sees.
    """
    step_reports: list[dict[str, Any]] = []
    min_confidence = 1.0
    has_warnings = False
    steps_without_unique = 0

    for i, step in enumerate(steps):
        target = step.target or {}
        selector = str(target.get("primary_selector") or "")

        if not recovery_enabled_for_action(step.action):
            # Steps like scroll/navigate/wait/frame_enter/frame_exit have no element to select —
            # there's nothing here to score. Without this, an empty target reads as
            # selector_confidence=0.0 and both drags min_confidence to 0% and raises a spurious
            # "low_selector_confidence"/"empty_selector" warning on a step that was never
            # supposed to have a selector in the first place.
            step_reports.append({
                "index": i,
                "intent": step.intent,
                "selector": selector,
                "confidence": None,
                "source": str(target.get("selector_source") or "heuristic"),
                "reasoning": "",
                "input_binding": step.input_binding,
                "warnings": [],
            })
            continue

        confidence = float(target.get("selector_confidence") or 0.0)
        source = str(target.get("selector_source") or "heuristic")
        rationale = str(target.get("selector_rationale") or "")

        signal_rows = _signal_rows(step)
        # A step whose bundle was saved is judged on whether its element can be found uniquely;
        # one with no bundle (older packages) is still judged on its confidence number.
        no_unique = (not has_usable_unique_signal(signal_rows)) if signal_rows else confidence < 0.75
        if no_unique:
            steps_without_unique += 1

        warnings: list[dict[str, str]] = []
        if (no_unique if signal_rows else confidence < 0.50):
            warnings.append({
                "code": "low_selector_confidence",
                "message": f"Selector confidence {confidence:.2f} is below 0.50 — runtime may need to fall back to vision recovery",
            })
            has_warnings = True

        if not selector:
            warnings.append({
                "code": "empty_selector",
                "message": "No selector could be generated — step may fail at runtime",
            })
            has_warnings = True
            steps_without_unique += 1

        if confidence < min_confidence:
            min_confidence = confidence

        step_reports.append({
            "index": i,
            "intent": step.intent,
            "selector": selector,
            "confidence": round(confidence, 3),
            "source": source,
            "reasoning": rationale,
            "input_binding": step.input_binding,
            "warnings": warnings,
        })

    degraded_list = list(degraded or [])

    # "failed" means a step has no unique, lasting way to find its element (or no selector at all);
    # a step that is merely less certain is "review_needed".
    if steps_without_unique:
        status = "failed"
    elif min_confidence >= 0.90 and not has_warnings and not degraded_list:
        status = "ok"
    else:
        status = "review_needed"

    from conxa_core.llm import get_router
    router = get_router()
    if hasattr(router, "pool"):
        if not router.pool:
            raise RuntimeError(
                "LLM router has no providers configured. Compile cannot produce a "
                "trustworthy report without LLM verification. Set at least one "
                "*_API_KEYS + *_ENABLED=true in .env."
            )
        router_stats = router.stats()
    else:
        # Proxy client (Build Studio) — no local provider pool; stats not applicable.
        router_stats = {"provider": "cloud_proxy"}

    report: dict[str, Any] = {
        "status": status,
        "steps_total": len(steps),
        "steps_with_warnings": sum(1 for sr in step_reports if sr["warnings"]),
        "min_confidence": round(min_confidence, 3),
        "steps": step_reports,
        "llm_router_stats": router_stats,
    }
    if degraded_list:
        report["degraded"] = degraded_list
    return report


def _deduplicate_input_bindings(steps: list[SkillStep], events: list[dict[str, Any]] | None = None) -> None:
    """Ensure no two type/keyboard_shortcut steps share the same input_binding name.

    If two steps both resolve to {{name}}, the second becomes {{name_2}}, third {{name_3}}, etc.
    Keyboard shortcut steps (with input_binding=None) are left alone.
    """
    # A box typed into twice with the same words is one value, so one input (BUG-020).
    typed = {(e.get("extras") or {}).get("sequence"): " ".join(str((e.get("action") or {}).get("value") or "").split())
             for e in events or []}
    seen_counts: dict[str, int] = {}
    named: dict[tuple[str, str], str] = {}  # (binding, typed words) -> the name that value already has
    said: dict[str, str] = {}  # typed words -> the first input that holds them
    for step in steps:
        binding = step.input_binding
        if not binding:
            continue
        words = typed.get(getattr(step, "source_event", None)) or ""
        # What was typed into a search box and then into the form is one thing asked once (T-UX-48). Only across a
        # search box: two form fields that happen to hold the same word stay two.
        first = said.get(words.lower()) if len(words) >= 4 and "REDACTED" not in words else None
        if first and first != binding and any(re.search("search|filter|find", b) for b in (first, binding)):
            step.input_binding = first
            rename_binding_in_step(step, binding, first)
            continue
        if words:
            said.setdefault(words.lower(), binding)
        if words and "REDACTED" not in words and (binding, words) in named:
            if named[(binding, words)] != binding:
                step.input_binding = named[(binding, words)]
                rename_binding_in_step(step, binding, named[(binding, words)])
            continue
        if binding not in seen_counts:
            seen_counts[binding] = 1
            named[(binding, words)] = binding
            continue
        seen_counts[binding] += 1
        new_binding = f"{binding}_{seen_counts[binding]}"
        named[(binding, words)] = new_binding
        step.input_binding = new_binding
        # Rewrite the {{binding}} token wherever it appears in the value, not only when the
        # value is exactly "{{binding}}" — see rewrite_placeholder, shared with the
        # second-opinion applier so the two renaming paths cannot drift.
        rename_binding_in_step(step, binding, new_binding)


def _own_selectors(ev: dict[str, Any], primary_selector: str) -> set[str]:
    """Every way the recording names the acted-on element itself."""
    sels = ev.get("selectors") if isinstance(ev.get("selectors"), dict) else {}
    own = {str(v).strip() for v in sels.values() if isinstance(v, str) and v.strip()}
    return own | ({primary_selector} if primary_selector else set())


def _studio_file_pick(e: dict[str, Any]) -> bool:
    """Studio's own picker fills the file input (Playwright set_files), so the browser reports the
    change as untrusted — but the person chose the file. ``file_pick`` is attached only then."""
    extras = e.get("extras") if isinstance(e.get("extras"), dict) else {}
    return isinstance(extras.get("file_pick"), dict)


def _is_failed_navigation(ev: dict[str, Any]) -> bool:
    """A typed-address navigation whose page is the browser's own error page (chrome-error://...)."""
    action = ev.get("action") if isinstance(ev.get("action"), dict) else {}
    page = ev.get("page") if isinstance(ev.get("page"), dict) else {}
    return str(action.get("action") or "") == "manual_navigate" and str(page.get("url") or "").startswith("chrome-error://")


def _mark_typed_over(entries: list[dict[str, Any]], before: list[dict[str, Any]], kept: list[dict[str, Any]]) -> None:
    """A dropped value whose box was given a later value that the workflow keeps was typed over, not lost: the box's
    final value is the one that stands (WF-8 8.3). Named ``typed_over`` so it is never asked about as left out."""
    from conxa_compile.compiler.step_anchors import _VALUE_SET_ACTIONS, _target_key  # noqa: PLC0415

    by_seq = {(e.get("extras") or {}).get("sequence"): e for e in before}
    later = [((e.get("extras") or {}).get("sequence"), _target_key(e)) for e in kept
             if str((e.get("action") or {}).get("action") or "") in _VALUE_SET_ACTIONS]
    for entry in entries:
        ev, seq = by_seq.get(entry.get("sequence")), entry.get("sequence")
        if entry.get("value") and ev is not None and isinstance(seq, int) \
                and any(isinstance(s, int) and s > seq and k == _target_key(ev) for s, k in later):
            entry["pass"] = "typed_over"


def _drop_empty_typing(events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """BUILD-117 (7): typing that left a box empty is a step only when the box held text just before: the recorder saw
    it emptied (``extras.cleared``, recorder/bridge.js), or an earlier typing event on the same box on the same page
    (``extras.element_ref``) put text in it. Otherwise it is the recorder reporting an empty box it saw for the first
    time (a key released on the next page): never something the person did, so never "Clear the text" in the workflow."""
    held: set[str] = set()
    out: list[dict[str, Any]] = []
    for e in events:
        action = e.get("action") if isinstance(e.get("action"), dict) else {}
        extras = e.get("extras") if isinstance(e.get("extras"), dict) else {}
        ref = str(extras.get("element_ref") or "")
        if str(action.get("action") or "") in _TYPED_ACTIONS:
            if action.get("value") == "" and not extras.get("cleared") and ref not in held:
                continue
            # EZ-31: a box that goes empty within a moment of the person's Enter in it was reset by the page as it took
            # the pick (a labels list): not "Empty the text", which at run time takes the picked label off again.
            if action.get("value") == "" and ref in held and _reset_after_enter(out[-1] if out else None, e, ref):
                continue
            if action.get("value") and ref:
                held.add(ref)
        out.append(e)
    return out


_RESET_AFTER_ENTER_S = 1.5


def _reset_after_enter(prev: dict[str, Any] | None, e: dict[str, Any], ref: str) -> bool:
    """``e`` (an empty typing) follows, at once, an Enter press the person made in the same box."""
    if not prev or str((prev.get("action") or {}).get("action") or "") != "keyboard_shortcut":
        return False
    try:
        key = json.loads(str((prev.get("action") or {}).get("value") or ""))
    except ValueError:
        return False
    mods = key.get("modifiers") if isinstance(key, dict) and isinstance(key.get("modifiers"), dict) else {}
    if not isinstance(key, dict) or key.get("key") != "Enter" or any(mods.get(m) for m in ("ctrl", "alt", "meta", "shift")):
        return False
    t0, t1 = _timestamp(prev), _timestamp(e)
    return (str((prev.get("extras") or {}).get("element_ref") or "") == ref
            and t0 is not None and t1 is not None and 0 <= t1 - t0 <= _RESET_AFTER_ENTER_S)


def prepare_compile_events(
    events: list[dict[str, Any]],
    pol: dict[str, Any],
    drop_ledger: list[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """B2: the compiler's event clean-up (noise, order, folded navigations, tab markers), shared
    with the understanding-first merge so both see the same event list. ``drop_ledger`` collects
    what was removed when the compiler wants the record."""
    ledger = drop_ledger if drop_ledger is not None else []
    # No secret-looking value in a web address reaches a compiled step (an older recording saved them unscrubbed:
    # "done.html?pw=…" after a form sent by GET). The recorder already does this, with the typed secrets too.
    from conxa_core.redact import scrub_urls  # noqa: PLC0415

    events = [scrub_urls(e) for e in events]
    # Provenance gate, independent of keep-every-action: that setting keeps every action the
    # PERSON took; an event the page's own script fired (recorder `origin == "script"`, e.g. a
    # widget clicking its own account button) is not one, and replay re-runs the page's script by
    # itself. Ledgered, never silently lost.
    human = [e for e in events if e.get("origin") != "script" or _studio_file_pick(e)]
    _record_drops(ledger, events, human, "not_from_user")
    # An address the person typed that never loaded (a misspelt host: the browser's own error page) is not something
    # the workflow can repeat; they corrected it, and the correction is the step. Ledgered like the other drops.
    reachable = [e for e in human if not _is_failed_navigation(e)]
    _record_drops(ledger, human, reachable, "failed_navigation")
    human = reachable
    # Drawing on a canvas has no element a replay could find again, so it is never a step. Ledgered as "unsupported":
    # the person is told plainly and must acknowledge it (conversation/clarify.py, "unsupported"), never silently lost.
    replayable = [e for e in human if str((e.get("action") or {}).get("action") or "") != "unsupported_gesture"]
    _record_drops(ledger, human, replayable, "unsupported")
    human = replayable
    # A robot check (reCAPTCHA, hCaptcha, Turnstile) is a wall no workflow may get past by itself: what the person did
    # inside it is never a step. Ledgered as "human_check": the person is asked whether someone should do it on each
    # run (a hand-over step) or it stays out (conversation/clarify.py, "human_check").
    from conxa_compile.compiler.human_check import in_human_check  # noqa: PLC0415

    outside = [e for e in human if not in_human_check(e)]
    _record_drops(ledger, human, outside, "human_check")
    human = outside
    # The Google search that only led to the site is not a step; the click's landing address is the first one.
    from conxa_compile.search_hop import drop_search_hop  # noqa: PLC0415

    hopped = drop_search_hop(human)
    _record_drops(ledger, human, hopped, "search_hop")
    human = hopped
    typed = _drop_empty_typing(human)
    _record_drops(ledger, human, typed, "empty_typing")
    human = typed
    # The signed-in person's own name/email shown on an account chip must not become a selector or fingerprint in a
    # package other people run. Taken out here, once, so nothing built later can carry it.
    events = drop_personal_target_text(human)
    cleaned_events = list(events)
    if settings.compile_pass("cleanup"):
        cleaned_events = fix_step_order(clean_steps(events, pol), pol)
        first_new = len(ledger)
        _record_drops(ledger, events, cleaned_events, "cleanup")
        # A click folded into a repeat count was not left out: the step runs it that many times.
        counted = {s for e in cleaned_events if int((e.get("extras") or {}).get("repeat_count") or 1) >= 3
                   for s in ((e.get("extras") or {}).get("repeat_sequences") or [])}
        if counted:
            ledger[first_new:] = [r for r in ledger[first_new:] if r.get("sequence") not in counted]
        _mark_typed_over(ledger[first_new:], events, cleaned_events)
    # A navigation an action caused (click Submit -> redirect to /orders/847291) is that action's
    # effect, not a step: drop it and keep only a generalized post-condition on the action.
    # Before _insert_tab_markers so the deliberate navigate it adds for a user-opened tab (and
    # _insert_start_navigate_step's start URL) are never candidates.
    if settings.compile_pass("fold_navigations"):
        before_fold = cleaned_events
        cleaned_events = fold_action_caused_navigations(cleaned_events)
        first_new = len(ledger)
        _record_drops(ledger, before_fold, cleaned_events, "navigation_folded")
        by_sequence = {(e.get("extras") or {}).get("sequence"): e for e in before_fold}
        for entry in ledger[first_new:]:
            if (ev := by_sequence.get(entry.get("sequence"))) is not None:
                entry["decided_by"] = nav_decided_by(ev)
    # The tab a link opened to show or fetch the file sits between the click and its download (PG-02).
    pressed = [e for e in cleaned_events if str((e.get("action") or {}).get("action")) != "popup"]
    for click, nxt in zip(pressed, pressed[1:]):
        if str((click.get("action") or {}).get("action")) == "click" and str((nxt.get("action") or {}).get("action")) == "download_observed":
            extras = click.get("extras") or {}
            seen = _opened_file(nxt)
            if seen.get("posted"):
                click["extras"] = {**extras, "form_method": "post"}  # sent by a script, so the button itself did not say so
            elif not seen or extras.get("link_get") is True or extras.get("form_method") == "get":
                click["extras"] = {**extras, "caused_download": True}
    typed: list[str] = []
    for ev in cleaned_events:
        if str((ev.get("action") or {}).get("action")) in {"fill", "type"}:
            typed.append(str((ev.get("action") or {}).get("value") or "")[:200])
        elif typed:
            ev["extras"] = {**(ev.get("extras") or {}), "typed_words": " ".join(typed)}
    # Insert tab_open/tab_switch markers at tab-boundary crossings — after clean_steps/
    # fix_step_order so the synthetic marker events never have to satisfy those functions'
    # assumptions about real recorded event shape.
    cleaned_events = mark_document_changes(cleaned_events)
    return _insert_tab_markers(cleaned_events)


def link_upload_picks(steps: list[SkillStep]) -> None:
    """A press that sends files an earlier step chose looks for THAT step's file name when the page is opened again
    (BUILD-103 (4)): its fresh_look check carries the pick's event number (effects._mine_checks); here it becomes the
    pick's step id, which the runtime echoes as the step's source_step_key. A pick that is no longer a step leaves the
    check unlinked, and the runtime then says "can't tell" rather than looking for nothing."""
    by_event = {s.source_event: s.step_id for s in steps if s.source_event is not None and s.step_id}
    for step in steps:
        effect = step.validation.effect
        for check in (effect.checks if effect is not None else []):
            probe = check.probe
            if probe.get("type") == "fresh_look" and "file_from_event" in probe:
                pick_id = by_event.get(probe.pop("file_from_event"))
                if pick_id:
                    probe["file_from"] = pick_id


_TYPED_ACTIONS = frozenset({"type", "fill"})
_KEYED_PRESSES = frozenset({"keyboard_shortcut", "drag_drop"})   # judged since BUILD-111 (6)
_REJUDGED_ACTIONS = frozenset({"click", "dblclick"}) | _KEYED_PRESSES
_SENDING_KINDS = frozenset({"send", "save", "delete", "upload", "long_job"})


def _sends_form(steps: list[SkillStep], i: int) -> bool:
    """A step that sends what was typed: one the compiler already gave work to prove (its effect, from the same
    commit and consequence rules), a press judged as one that can't be undone, a click the recording saw leave its page,
    or Enter pressed straight after typing. No word list of its own."""
    step = steps[i]
    effect = step.validation.effect
    if effect is not None:
        return effect.kind in _SENDING_KINDS
    # The model's can't-be-undone judgement lands after effects are built (build.py's second-opinion pass), so a real
    # "Send order" can carry no effect: its consequence still says it sends (BUILD-117 (1)).
    if step.consequence == "irreversible" and _step_action_name(step) not in _TYPED_ACTIONS:
        return True
    # A plain click that the recording saw leave its page ("Search") takes what was typed with it (BUILD-117 (1)).
    if _step_action_name(step) == "click" and _recorded_page(step) != _recorded_page(step, "after"):
        return True
    return (_step_action_name(step) == "keyboard_shortcut" and step.value == "Enter"
            and i > 0 and _step_action_name(steps[i - 1]) in _TYPED_ACTIONS)


def _recorded_page(step: SkillStep, when: str = "before") -> tuple[str, str]:
    """The tab and address (without its #part) a step was recorded on, or left for (``when="after"``). A compiled
    step's own ``url`` is empty unless it is a navigate step, so the recorded page state is what tells pages apart."""
    url = str((step.state.get(when) or {}).get("url") or (step.state.get("before") or {}).get("url") or step.url or "")
    return str(step.tab.get("id") or ""), url.split("#", 1)[0]


def mark_typed_rechecks(steps: list[SkillStep]) -> None:
    """BUILD-110 (1): a step that sends a form names the boxes typed on its page since the last send, so the runtime
    can check, just before sending, that each still holds what was typed (runtime/app/run.js::checkTypedBoxes). A box
    the person filled from a suggestion list (a combobox, or an option picked before the send) is left out: the list
    puts its own words in the box, so "what was typed" is not what it holds. Only boxes on the send's own page count:
    the walk back stops at a step recorded on another page or one that left its page (BUILD-117 (1): a box typed on
    the page before was looked for on the next page, found as a hidden empty copy, and stopped the run).
    The plan's last press counts as a send even with nothing of its own to prove: the run's "Done" rests on it
    (LFB-026)."""
    keys = step_keys(steps)
    last_press = max((i for i, s in enumerate(steps) if _step_action_name(s) in {"click", "dblclick", "keyboard_shortcut"}), default=-1)
    last_send = -1
    for i, step in enumerate(steps):
        if not (_sends_form(steps, i) or i == last_press):
            continue
        boxes: list[str] = []
        picked_after = False
        page = _recorded_page(step)
        for j in range(i - 1, last_send, -1):
            s = steps[j]
            if _step_action_name(s) == "navigate" or _recorded_page(s) != page or _recorded_page(s, "after") != page:
                break
            role = str(s.identity_bundle.fingerprint.role or "").lower()
            if role == "option":
                picked_after = True
            if _step_action_name(s) in _TYPED_ACTIONS and role != "combobox" and not picked_after:
                boxes.append(keys[j])
        step.handler_hints.recheck_typed = boxes[::-1]
        last_send = i


def link_pasted_values(steps: list[SkillStep], events: list[dict[str, Any]]) -> None:
    """BUILD-110 (2), owner rule 2026-11-21: copy in one box, paste in another. Only when the recorder saw a paste into
    a box (``extras.pasted_from``: the box the copied text came from, recorder/bridge.js) and the pasted text is exactly
    what that box was given by an earlier step, the second box takes "the same value as the first box": the first box's
    run input. Without a recorded paste nothing changes. A secret box is never linked this way. Runs after the second
    opinion, so a renamed input is the name both boxes share."""
    by_seq = {(e.get("extras") or {}).get("sequence"): e for e in events}
    typed_on: dict[str, list[tuple[SkillStep, Any]]] = {}   # element token -> (step, recorded value), in order

    def secret(ev: dict[str, Any], raw: Any) -> bool:
        return "REDACTED" in str(raw) or str((ev.get("semantic") or {}).get("input_type") or "").lower() == "password"

    for step in steps:
        ev = by_seq.get(step.source_event)
        if ev is None or _step_action_name(step) not in _TYPED_ACTIONS:
            continue
        extras = ev.get("extras") or {}
        raw = (ev.get("action") or {}).get("value")
        source_ref = str(extras.get("pasted_from") or "")
        if source_ref and isinstance(raw, str) and raw and not secret(ev, raw):
            first = next((s for s, v in reversed(typed_on.get(source_ref, [])) if v == raw), None)
            if (first is not None and first.input_binding and first.value == "{{" + first.input_binding + "}}"
                    and first is not step):
                if step.input_binding:
                    rename_binding_in_step(step, step.input_binding, first.input_binding)
                else:
                    step.value = "{{" + first.input_binding + "}}"
                step.input_binding = None   # not an input of its own: it is the first box's
        ref = str(extras.get("element_ref") or "")
        if ref and not secret(ev, raw):
            typed_on.setdefault(ref, []).append((step, raw))


_NOT_A_RESULT_TAGS = frozenset({"input", "textarea", "select", "button"})
_NAVIGATION_ROLES = frozenset({"navigation", "menubar", "tablist", "toolbar"})


def _is_control_not_result(ev: dict[str, Any]) -> bool:
    """A button, a tab or anything inside the page's navigation: its words are its own, even when they match what was
    typed (a typed "Admin" must never rewrite the "Admin" menu button)."""
    target = ev.get("target") or {}
    if str(target.get("tag") or "").lower() in _NOT_A_RESULT_TAGS or _outer_role(target) in ("button", "tab"):
        return True
    return any(str(a.get("tag") or "").lower() in ("nav", "button") or _outer_role(a) in _NAVIGATION_ROLES
               for a in ev.get("ancestors") or [] if isinstance(a, dict))


def bind_suggestion_picks(steps: list[SkillStep], events: list[dict[str, Any]]) -> None:
    """A suggestion picked right after typing is, at run time, the one option containing that input's value (owner
    decision 2026-12-05, BUG-028). The recorded option's words (often a name and address) are not needed to find it."""
    by_seq = {(e.get("extras") or {}).get("sequence"): e for e in events}
    bound = {s.source_event: s.input_binding for s in steps
             if s.input_binding and s.value == "{{" + s.input_binding + "}}"}

    def fixed_words_ok(seq: Any) -> bool:
        """The box was typed in with a fixed text the pick can follow: at least 3 letters (the recorder's own minimum), not
        a secret, not an email address that can belong to someone."""
        from conxa_compile.compiler.selector_filters import has_personal_email

        typed = by_seq.get(seq) or {}
        raw = (typed.get("action") or {}).get("value")
        secret = "REDACTED" in str(raw) or str((typed.get("semantic") or {}).get("input_type") or "").lower() == "password"
        return isinstance(raw, str) and len(raw.strip()) >= 3 and not secret and not has_personal_email(raw)

    for i, step in enumerate(steps):
        ev = by_seq.get(step.source_event) or {}
        extras = ev.get("extras") or {}
        name = bound.get(extras.get("suggestion_of"))
        if name and _step_action_name(step) == "click" and "{{" not in json.dumps(step.identity_bundle.model_dump(mode="json")):
            step.handler_hints.suggestion_input = name
        elif i and _enter_picks_suggestion(ev, by_seq.get(steps[i - 1].source_event) or {}, step):
            # A bare Enter sent before the list loads picks nothing (EZ-74), whether the typed words are an input or a fixed
            # text. Only a flag is kept: the words are read from the typing step when the package is built, so they never
            # go stale and a typed value is never copied here.
            before = steps[i - 1]
            name = bound.get(before.source_event)
            if name or fixed_words_ok(before.source_event):
                step.handler_hints.suggestion_input = name or ""
                step.handler_hints.suggestion_after_typed = True


def _enter_picks_suggestion(ev: dict[str, Any], typed_ev: dict[str, Any], step: SkillStep) -> bool:
    """Enter pressed in the same suggestion box right after it was typed in, with the page staying put, picked the offered
    option (a label, a name): the recording shows no click, so nothing else would say what was picked, and a bare Enter
    replayed before the list loads picks nothing (EZ-29). An Enter that left the page was a search, not a pick. Only when
    the recorder saw an option list open at the key press: a filter box is a combobox too, and has no option to pick."""
    if _step_action_name(step) != "keyboard_shortcut" or step.value != "Enter" or not typed_ev:
        return False
    if (ev.get("extras") or {}).get("options_open") is not True:
        return False
    same_box = (ev.get("extras") or {}).get("element_ref") == (typed_ev.get("extras") or {}).get("element_ref")
    box_role = str((ev.get("semantic") or {}).get("role") or (ev.get("target") or {}).get("role") or "").lower()
    sc = ev.get("state_change") or {}
    stayed = str(sc.get("before") or "").split("|")[0] == str(sc.get("after") or "").split("|")[0]
    return bool(same_box and box_role == "combobox" and stayed and (typed_ev.get("action") or {}).get("action") == "type")


def _follow_searched_row(step: SkillStep, typed: dict[tuple[str, str], tuple[str, str]], tab: str,
                         rest_steps: list[SkillStep], ev: dict[str, Any] | None = None) -> str:
    """A click inside the result row of the searched item follows the input (owner decision 2026-12-11, BUG-05): "search
    for a book, open its Borrow link" must find the row of the book searched for, not the recorded one. Only a click on
    a row bound to words the person typed earlier on this tab, and never one that cannot be undone. The row becomes "the
    one row containing the input"; none or several fail at run time (resolution.js::entityRoots). Code only, no model.

    Returns the typed words the row now follows, "" when it was left as it was."""
    eb = step.entity_binding
    if eb is None or not eb.identifier or not eb.container_selector:
        return ""
    if step.consequence == "irreversible" or step.identity_bundle.destructive:
        return ""
    row = eb.identifier.lower()
    if "{{" in row:
        # upgrade_entity_binding_identifiers already named the row for its input. A whole-value match still works when
        # the row shows those words on their own; inside longer ones only "contains" finds the row (MD-09).
        if eb.match != "whole" or eb.confirmed or ev is None:
            return ""
        hits = [(lit, found) for (t, lit), found in typed.items()
                if t == tab and row == "{{" + found[0].lower() + "}}" and row_holds_only_inside(ev, found[1])]
    else:
        hits = [(lit, found) for (t, lit), found in typed.items() if t == tab and lit in row]
    if not hits:
        return ""
    _lit, (name, literal) = max(hits, key=lambda h: len(h[0]))
    token = "{{" + name + "}}"
    step.entity_binding = eb.model_copy(update={"identifier": token, "source": "input", "match": "contains",
                                                "confirmed": True, "recorded_matches": 0})
    from conxa_compile.editor.workflow_mutations import _template_assertion_targets  # noqa: PLC0415 -- editor imports the compiler

    rest = [s.model_dump(mode="json") for s in rest_steps]
    _template_assertion_targets(rest, literal, token)   # later checks that name the recorded item follow the input too
    for s, d in zip(rest_steps, rest):
        s.validation = type(s.validation).model_validate(d.get("validation") or {})
    return literal


_VERSION_PART = r"\d+(?:\.\d+)+"


def follow_newest_version(steps: list[SkillStep], decided: list[dict[str, Any]]) -> None:
    """The person answered "the newest one each time" about a version page (owner, 2026-12-13, T-BUG-35): the exact
    release address becomes the latest one, and a click on a name carrying that version follows the name's shape.
    ``literal`` is the version itself (the address question) or a file name carrying it (the file question)."""
    for literal in (str(x) for d in decided for x in d.get("newest") or []):
        tag = re.fullmatch(r"v?(\d+(?:\.\d+)+)", literal)  # an address's version tag may be a date, a file's date is not
        version = tag.group(1) if tag else file_version(literal)
        if not version:
            continue
        for step in steps:
            action = _step_action_name(step)
            if action == "navigate" and f"/releases/tag/{literal}" in step.url:
                step.url = step.url.split("/releases/tag/")[0] + "/releases/latest"
                step.validation = ValidationBlock(wait_for={"type": "url_change", "target": step.url, "timeout": 60000})
            elif action in ("click", "dblclick"):
                fp = step.identity_bundle.fingerprint
                words = " ".join(str(fp.inner_text or fp.aria_label or "").split())
                if version in words:
                    step.name_pattern = "^\\s*" + re.escape(words).replace(re.escape(version), _VERSION_PART) + "\\s*$"
            # A check that waits for the recorded version would fail on the next release.
            kept = [a for a in step.validation.assertions if version not in str(a.target or "").replace("\\", "")]
            if len(kept) != len(step.validation.assertions):
                step.validation = step.validation.model_copy(update={"assertions": kept})


def rebind_searched_clicks(steps: list[SkillStep], events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """BUILD-22b (owner rule 2026-11-29): "search, then click the result" follows the input. A click whose own words are
    exactly what an earlier step typed on the same tab finds its item by that step's input. Code does the rewrite
    (the one the editor uses for a clicked label); no model, no word of the selector is invented. A row binding named by
    another value, a secret, a button or a menu item is left as recorded. Returns what was rewritten."""
    from conxa_compile.editor.workflow_mutations import (  # noqa: PLC0415 -- editor imports the compiler
        _scrub_recorded_echoes,
        _template_assertion_targets,
        _templated_click_step,
    )

    by_seq = {(e.get("extras") or {}).get("sequence"): e for e in events}
    typed: dict[tuple[str, str], tuple[str, str]] = {}   # (tab, words) -> (input name, the words as typed)
    done: list[dict[str, Any]] = []
    for i in range(len(steps)):
        step = steps[i]
        ev = by_seq.get(step.source_event)
        if ev is None:
            continue
        action = _step_action_name(step)
        tab = str(step.tab.get("id") or "")
        if action in _TYPED_ACTIONS:
            literal = " ".join(str((ev.get("action") or {}).get("value") or "").split())
            secret = ("REDACTED" in literal
                      or str((ev.get("semantic") or {}).get("input_type") or "").lower() == "password")
            # shortcut: under 3 characters ("ok", "no") is too little to tell a result from a control.
            if (not secret and len(literal) >= 3 and literal.lower() not in _NON_IDENTIFYING_TOKENS
                    and step.input_binding and step.value == "{{" + step.input_binding + "}}"):
                typed[(tab, literal.lower())] = (step.input_binding, literal)
            continue
        if action == "extract" and not step.optional_hint:
            # A value read inside the searched item's row is read from whichever item was asked for (T-BUG-42).
            followed = _follow_searched_row(step, typed, tab, rest_steps=steps[i + 1:], ev=ev)
            if followed:
                done.append({"event": step.source_event, "input": step.entity_binding.identifier.strip("{}"), "row": True,
                             "literal": followed})   # follow_judgement words the rebuilt checks with it
            continue
        if action not in ("click", "dblclick", "right_click") or step.optional_hint or _is_control_not_result(ev):
            continue
        fp = step.identity_bundle.fingerprint
        label = " ".join(str(fp.inner_text or fp.aria_label or fp.label_text or fp.title or fp.alt or "").split())
        found = typed.get((tab, label.lower()))
        if found is None:
            followed = _follow_searched_row(step, typed, tab, rest_steps=steps[i + 1:], ev=ev)
            if followed:
                done.append({"event": step.source_event, "input": step.entity_binding.identifier.strip("{}"), "row": True,
                             "literal": followed})   # follow_judgement words the rebuilt checks with it
            continue
        name, literal = found
        token = "{{" + name + "}}"
        if step.entity_binding is not None and token not in step.entity_binding.identifier:
            continue
        new = _templated_click_step(step.model_dump(mode="json"), literal, token)
        if new is None:
            continue
        # This step and what follows may check for the item by name (a page address, an "Opened X" message).
        rest = [new] + [s.model_dump(mode="json") for s in steps[i + 1:]]
        _template_assertion_targets(rest, literal, token)
        _scrub_recorded_echoes({"skills": [{"steps": rest}]}, literal, token)
        steps[i:] = [SkillStep.model_validate(d) for d in rest]
        done.append({"event": step.source_event, "input": name, "literal": literal})
    return done


def _only_changes_address(ev: dict[str, Any]) -> bool:
    extras = ev.get("extras") or {}
    return str(extras.get("form_method") or "") == "get" and not extras.get("sent_routes")


def _is_practice(page_urls: list[str]) -> bool:
    from conxa_compile.practice import replay  # noqa: PLC0415

    return not replay.capturing() and any(replay.demo_for(u) for u in page_urls)


def _opened_file(download: dict[str, Any]) -> dict[str, Any]:
    """What a download step recorded about a file that opened in a tab, {} for an ordinary download. Such a file is all
    the click did only for a plain link or a GET form: a press that posted something may show its receipt in a tab, and
    the model judges that one (PG-02)."""
    try:
        seen = json.loads(str((download.get("action") or {}).get("value") or "{}"))
    except ValueError:
        return {}
    return seen if isinstance(seen, dict) and seen.get("opened_in_tab") else {}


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


def _mark_choose_file_presses(events: list[dict[str, Any]], session_root: Path) -> None:
    """Mark each file pick that sent nothing and the later press that sent its files (effects.choose_file_presses), so
    the pick is built as "choose the files" and the press carries the upload's checklist. Reads the recorder's request
    log; a recording without one is left as it is."""
    from conxa_compile.compiler.effects import choose_file_presses

    try:
        log = json.loads((session_root / "requests.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    from conxa_compile.compiler.effects import request_evidence

    sent_in = request_evidence(events, log)
    if sent_in is not None:
        for i, ev in enumerate(events):
            seen = sent_in(i)
            if seen is not None:
                ev["extras"] = {**(ev.get("extras") or {}), "sent_mutating_request": seen}
    from conxa_compile.compiler.effects import click_routes

    for i, routes in click_routes(events, log).items():
        events[i]["extras"] = {**(events[i].get("extras") or {}), "sent_routes": routes}
    pairs = choose_file_presses(events, log)
    for ev in events:
        seq = (ev.get("extras") or {}).get("sequence")
        if seq in pairs:
            ev["extras"] = {**(ev.get("extras") or {}), "choose_files": True}
        elif seq in pairs.values():
            ev["extras"] = {**(ev.get("extras") or {}), "completes_upload": next(u for u, p in pairs.items() if p == seq)}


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
    # Last of the passes that write address checks: mark those that name the start site (runtime/app/start_origin.js).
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


_NAVIGATION_WORDS = re.compile(r"^\s*(?:open|go to|navigate|visit|load|browse)(?![a-z])", re.IGNORECASE)
_NON_NAVIGATING_ACTIONS = frozenset({"type", "fill", "select", "drag_drop", "drag", "set_checkbox", "set_radio", "keyboard_shortcut", "date_pick"})


_DRAWING_WORDS = re.compile(r"\b(?:draw\w*|canvas\w*|sketch\w*)\b", re.IGNORECASE)


def _describe_without_left_out_drawing(steps: list[SkillStep]) -> None:
    """When drawing was left out, no kept step may be described as doing it: a model that saw the drawing wrote
    "Click the canvas to draw the rectangle" on the Selection tool's click (WF-8 8.12). Such a step gets its plain
    code-built name instead. A control really named for drawing (a "Draw" tool) keeps its words."""
    from conxa_compile.compiler.input_binding import _snake_case  # noqa: PLC0415
    from conxa_compile.conversation.clarify import _action_title  # noqa: PLC0415

    for step in steps:
        title = _action_title(step.model_dump(mode="json")) or str(_step_action_name(step) or "").replace("_", " ").capitalize()
        if _DRAWING_WORDS.search(f"{step.semantic_description or ''} {step.intent or ''}") and not _DRAWING_WORDS.search(title):
            step.semantic_description = title
            step.intent = _snake_case(title) or step.intent


# A step that only reads a value is never "picked", "clicked" or "opened" (WF-E2b: reading the first result's name was
# described as "Pick one repository from the search results").
_ACTING_WORDS = re.compile(r"^\s*(?:pick|choose|select|click|press|tap|open|go to|navigate|visit)(?![a-z])", re.IGNORECASE)


def _prose_contradicts_action(prose: str, action: str | None) -> bool:
    """True when a step that only types, picks or drags is described as opening a page, or a step that only reads
    a value is described as acting on the page."""
    kind = str(action or "").lower()
    if kind == "extract":
        return bool(_ACTING_WORDS.match(prose or ""))
    return kind in _NON_NAVIGATING_ACTIONS and bool(_NAVIGATION_WORDS.match(prose or ""))


_WORD_RE = re.compile(r"[a-z0-9]{3,}")
# Words any step's name may share; they say nothing about WHICH element is meant.
_COMMON_NAME_WORDS = frozenset({
    "the", "and", "for", "with", "into", "from", "then", "that", "this", "your", "you", "its", "page", "button", "link",
    "click", "open", "enter", "type", "typed", "select", "choose", "press", "field", "box", "tab", "menu", "item", "new",
})


def _step_own_words(step: SkillStep) -> set[str]:
    """Words that belong to this step's own element: its name, text, label, placeholder, the row it acts on
    and a literal value it types. What the model may call the step by; a word that belongs to another step may not."""
    parts: list[str] = []
    bundle = getattr(step, "identity_bundle", None)
    fp = getattr(bundle, "fingerprint", None)
    if fp is not None:
        for field in ("inner_text", "aria_label", "placeholder", "label_text", "value_label", "alt", "title"):
            parts.append(str(getattr(fp, field, "") or ""))
    binding = getattr(step, "entity_binding", None)
    parts.append(str(getattr(binding, "identifier", "") or "") if binding is not None else "")
    value = step.value
    if isinstance(value, str) and "{{" not in value:
        parts.append(value)
    return set(_WORD_RE.findall(" ".join(parts).lower())) - _COMMON_NAME_WORDS


def _prose_borrows_from_neighbour(prose: str, own_words: list[set[str]], i: int) -> bool:
    """True when the prose names something that is another nearby step's element and not this step's own."""
    near: set[str] = set()
    for j in range(max(0, i - 2), min(len(own_words), i + 3)):
        if j != i:
            near |= own_words[j]
    foreign = {w for w in _WORD_RE.findall(prose.lower()) if w in near and w not in own_words[i] and w not in _COMMON_NAME_WORDS}
    return bool(foreign) and bool(own_words[i] or near)


def _like_steps_words(steps: list[SkillStep]) -> list[set[str]]:
    """For each step, the words that name ANOTHER step's element with the same caption and not its own.

    Six "Add to cart" buttons share their words; only what the site gave each one (its test id, the row it sits in)
    tells them apart. A name that uses another one's words (saucedemo: "Add the bolt t-shirt" on the onesie's button,
    BUILD-95 (3)) is checked against the recorded target here, not against a list of meanings. The test id is used
    only among like elements: next to unlike ones its words ("shopping-cart-link") are too loose to judge a name."""
    def fingerprint(step: SkillStep) -> Any:
        return getattr(getattr(step, "identity_bundle", None), "fingerprint", None)

    def caption(step: SkillStep) -> str:
        fp = fingerprint(step)
        return " ".join(str(getattr(fp, "inner_text", "") or getattr(fp, "aria_label", "") or "").lower().split())

    def identity(step: SkillStep) -> set[str]:
        testid = str(getattr(fingerprint(step), "data_testid", "") or "")
        return _step_own_words(step) | (set(_WORD_RE.findall(testid.lower())) - _COMMON_NAME_WORDS)

    captions = [caption(s) for s in steps]
    words = [identity(s) for s in steps]
    by_caption: dict[str, set[str]] = {}
    for c, w in zip(captions, words):
        if c:
            by_caption.setdefault(c, set()).update(w)
    out: list[set[str]] = []
    for c, w in zip(captions, words):
        # Words shared by every like element ("add", "cart", "sauce", "labs") are in this step's own set, so drop out.
        out.append(by_caption[c] - w if c else set())
    return out


def _readable(words: str) -> str:
    """The model's words as a person may read them, or "" when they carry a machine's word for a thing."""
    text = person_text(words, 300)
    return "" if has_machine_words(text) else text


def _apply_workflow_review_to_steps(steps: list[SkillStep], graph: WorkflowIntentGraph) -> int:
    """Write the merged review call's per-step prose onto the already-compiled,
    already-collapsed `steps` list, and backfill `step.intent` from
    `intent_token` wherever the recorder's own heuristic left it blank.

    Unlike the old pre-loop intent graph (indexed by *event* position, applied
    before any collapse/reorder pass touched `steps`), this call runs after
    every collapse/insert pass has already run — see the call site in
    _apply_second_opinion. `graph.steps[i].index` is therefore just this call's
    own request-payload position (0..len(steps)-1 at request time), which still
    lines up 1:1 against `steps[i]` because nothing reorders `steps` between
    building that request and applying this response.

    Returns the number of steps whose `intent` was backfilled, so the caller
    knows whether the compile report (built before this ran) needs rebuilding."""
    # A person reads the goal and these intents: no web address, selector or email gets through (BUILD-78).
    graph.goal = _readable(graph.goal)
    for planned in graph.steps:
        planned.intent = _readable(planned.intent)
    prose_by_index = {s.index: s for s in graph.steps if s.intent}
    own_words = [_step_own_words(st) for st in steps]
    like_words = _like_steps_words(steps)
    backfilled = 0
    for i, step in enumerate(steps):
        entry = prose_by_index.get(i)
        prose = entry.intent if entry else None
        # A name built from a neighbour's words is a line shifted by one, and a name that is another like element's
        # (another row's "Add to cart") came from a misread video: drop it for the step's own wording.
        if prose and (_prose_borrows_from_neighbour(prose, own_words, i)
                      or set(_WORD_RE.findall(prose.lower())) & like_words[i]):
            prose = None
        # The model's wording is a guess about what a step does; the step's own action is a fact. A drag, a typed
        # value or a pick described as "Open the page" was wrongly lined up with a neighbour: drop that wording and
        # let the step be described from its own action.
        if prose and _prose_contradicts_action(prose, _step_action_name(step)):
            prose = None
        if step.signals.get("label_owner") == "code":
            pass  # named by code from the popup's own title (outcome_fork.py); the model's wording never replaces it
        elif prose:
            step.semantic_description = prose
        elif step.intent and not step.semantic_description:
            step.semantic_description = step.intent
        if entry and entry.intent_token and not step.intent:
            step.intent = entry.intent_token
            backfilled += 1
    return backfilled


def _step_action_name(step: SkillStep) -> str | None:
    action = step.action
    return action.get("action") if isinstance(action, dict) else action


def _next_effect_cause(steps: list[SkillStep], i: int) -> str | None:
    """What the step at index i's click sets in motion, looking past pure
    navigation markers (tab_switch, frame_enter/exit) to the first real thing
    that follows it — a download, or a file-chooser upload. A click that only
    starts one of these is EXPECTED to leave post_condition_effect at "none"
    (the page itself doesn't change), which is exactly the signal flag_noise
    otherwise reads as "did nothing" — see compiler/second_opinion.py and
    llm/workflow_semantics.py, which both refuse to flag a step this
    identifies. Purely structural: no LLM, no new per-step signal, just a scan
    over the step list this function already has."""
    for j in range(i + 1, len(steps)):
        name = _step_action_name(steps[j])
        if name in {"tab_open", "popup", "tab_switch", "frame_enter", "frame_exit"}:
            continue
        if name == "download_observed":
            return "file_download"
        if name in {"upload", "upload_intent"}:
            return "file_chooser"
        return None
    return None


def _understanding_for_review(ctx: dict[str, Any] | None) -> dict[str, Any] | None:
    """The part of the understanding the review call is told as a whole (goal, the values the
    person or the pre-compile check settled, the points it decided itself). The per-step lines
    ride on each step as `summary` instead."""
    if not ctx:
        return None
    out = {k: ctx[k] for k in ("goal", "settled", "decided") if ctx.get(k)}
    return out or None


def _review_inputs(
    steps: list[SkillStep],
    compile_report: dict[str, Any],
    understanding_ctx: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Compact per-step payload for the merged workflow-review call (BUILD-25's
    second opinion + BUILD-26's intent-graph merge) — action, text, url,
    binding, and (when the vision-anchor stage chose one) the step's target
    screenshot. No DOM. Keyed on step_key (never step_index) so a finding, or
    the goal/intent graph's own per-step entry, survives the reorders/inserts
    that already happened by the time this call runs."""
    keys = step_keys(steps)
    confidence_by_index = {
        sr.get("index"): sr.get("confidence")
        for sr in (compile_report.get("steps") or [])
        if isinstance(sr, dict)
    }
    out: list[dict[str, Any]] = []
    for i, step in enumerate(steps):
        action_name = _step_action_name(step)
        confidence = confidence_by_index.get(i)
        value = step.value if isinstance(step.value, str) else None
        if action_name == "download_observed":
            # The file's name only: its address is random each time ("blob:..."), and a path is this computer's.
            try:
                value = str(json.loads(value or "").get("suggested_filename") or "") or None
            except (ValueError, AttributeError):
                value = None
        item: dict[str, Any] = {
            # Stated, not left to counting: a model that counted from 1 put every step's description on the next one.
            "index": i,
            "key": keys[i],
            "action": action_name,
            "target_text": (step.identity_bundle.fingerprint.inner_text or "")[:120],
            "url": step.url,
            # Compared by flag_noise's navigate path to confirm two navigates are truly the
            # same replay location, not just the same URL string on different tabs.
            "tab_id": str((step.tab or {}).get("id") or ""),
            "intent": step.intent,
            "input_binding": step.input_binding,
            "value": value,
            "has_optional_hint": bool(step.optional_hint),
            "low_confidence": bool(confidence is not None and confidence < 0.75),
            # BUILD-25 stage d — recorder-observed evidence for flag_noise, and
            # a required-assertion check so it never flags a step something
            # downstream already relies on.
            "post_condition_effect": str(step.signals.get("post_condition_effect") or ""),
            "has_required_assertion": any(a.required for a in step.validation.assertions),
        }
        # What the control is called on the page (an input box has no text of its own).
        fp = step.identity_bundle.fingerprint
        field_label = next((v for v in (fp.aria_label, fp.label_text, fp.placeholder, fp.name) if v), "")
        if field_label:
            item["field_label"] = field_label[:80]
        # One caption can stand over several boxes ("Employee Full Name"): the box's own grey text says which it is (PG-56).
        if fp.placeholder and fp.placeholder != field_label:
            item["field_hint"] = fp.placeholder[:80]
        vc = step.video_context
        if vc is not None:
            seen = {k: v[:160] for k, v in (("visible_target", vc.visible_target), ("screen_after", vc.screen_after),
                                            ("purpose", vc.purpose)) if v}
            if seen:
                item["seen"] = seen
        line = (understanding_ctx or {}).get("summary_by_event", {}).get(str(step.source_event))
        if line:
            item["summary"] = line
        item.update(step.signals.get("click_facts") or {})
        causes = _next_effect_cause(steps, i)
        if causes:
            item["causes"] = causes
        out.append(item)
    return out


# ponytail: full-document reads over the 20 most recent local skills, per
# compile — fine at Build Studio's single-vendor local scale; index binding
# names by host if this ever needs to scale past that.
_SIBLING_LOOKUP_LIMIT = 20


def _sibling_bindings(visited_hosts: list[str], exclude_skill_id: str) -> dict[str, list[str]]:
    """Binding names other local workflows for the same host(s) already use —
    turns naming from a guess into a lookup (BUILD-25 stage b2). Returns {}
    when this workflow visits no hosts (nothing to match against)."""
    if not visited_hosts:
        return {}
    from conxa_core.storage.json_store import list_skill_summaries, read_skill  # noqa: PLC0415

    host_set = set(visited_hosts)
    out: dict[str, set[str]] = {}
    for summary in list_skill_summaries()[:_SIBLING_LOOKUP_LIMIT]:
        sid = str(summary.get("skill_id") or "")
        if not sid or sid == exclude_skill_id:
            continue
        doc = read_skill(sid)
        if not doc:
            continue
        sib_hosts = set((doc.get("meta") or {}).get("visited_hosts") or []) & host_set
        if not sib_hosts:
            continue
        sib_steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
        names = {
            str(s.get("input_binding") or "").strip()
            for s in sib_steps
            if isinstance(s, dict) and s.get("input_binding")
        }
        if not names:
            continue
        for host in sib_hosts:
            out.setdefault(host, set()).update(names)
    return {host: sorted(names) for host, names in out.items()}


# Words that name a part of a page, never what was read from it.
_STRUCTURAL_NAMES = frozenset({"header", "footer", "section", "main", "content", "container", "panel", "region", "div", "body",
                               "nav", "article", "aside", "wrapper", "page", "table", "list", "row", "cell", "column"})


def _extract_label(ev: dict[str, Any], target: dict[str, Any]) -> str:
    """What a captured value is called: the element's label, then the nearest words ("Total"), then the heading of its
    section as a last resort (a heading names the page, not the value: BUILD-117 (11)). Its own text is the value
    itself when it holds a digit ("Rs. 400"), so that never names it; a label-like text ("Order total") may."""
    for field in ("aria_label", "label_text", "placeholder", "name"):
        if str(target.get(field) or "").strip():
            return str(target[field])
    column = str((ev.get("extras") or {}).get("column_header") or "").strip()
    if column:
        return column   # a table cell is named for its column ("Email"), its own text is the data, never page furniture (BUG-19)
    own = str(target.get("inner_text") or "").strip()
    if own and not re.search(r"\d", own):
        return own
    for anchor in ev.get("anchors") or []:
        text = str((anchor or {}).get("element") or "").strip() if isinstance(anchor, dict) else ""
        # A landmark's whole text (a menu bar read as one line) names nothing: only a short label may name the value.
        if text and not re.search(r"\d", text) and len(text.split()) <= 3 and "navigation" not in text.lower():
            return text
    # A whole paragraph or forecast read under a heading is not "the heading": it named a 7-day forecast "Washington dc" (UX-37).
    if len(own) > 60:
        return "text"
    heading = _section_name(ev.get("extras") or {})
    # A heading that is also the page's title names the page ("New York NY"), not what was read on it (T-UX-01).
    if heading and heading.lower() in str((ev.get("page") or {}).get("title") or "").lower():
        return "result"
    return heading


def _section_name(extras: dict[str, Any]) -> str:
    """The section heading a value sits under, "" for the heading of a menu ("Repository navigation"): it is the page's
    own furniture and names nothing that was read (MD-10)."""
    heading = str(extras.get("section_heading") or "").strip()
    return "" if "navigation" in heading.lower() else heading


# Names that say nothing about what was read.
_EMPTY_NAMES = frozenset({"", "value", "result", "text", "extracted_value"})


def _record_words(events: list[dict[str, Any]]) -> list[str]:
    """What the person typed or clicked: a record's own words (a customer's name), which never find or name a read."""
    said = (str((e.get("action") or {}).get("value") or "") if str((e.get("action") or {}).get("action") or "") == "type"
            else str((e.get("target") or {}).get("inner_text") or "") if "click" in str((e.get("action") or {}).get("action") or "")
            else "" for e in events)
    return [w for w in (" ".join(t.lower().split()) for t in said) if len(w) >= 3]


def _field_words(ev: dict[str, Any], target: dict[str, Any]) -> list[str]:
    """Words that name the field itself and not the record on it: the section's heading (unless it is the page's own
    title) and the element's class names, which are the site's code ("issueNumberText")."""
    heading = _section_name(ev.get("extras") or {})
    if heading.lower() in str((ev.get("page") or {}).get("title") or "").lower():
        heading = ""
    said = " ".join([heading, *(str(c) for c in target.get("classes") or [])])
    return sorted({w.lower() for w in re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])", said)})


def _name_reads_from_intent(steps: list[SkillStep], events: list[dict[str, Any]]) -> None:
    """A read nothing on the page names takes the name the second opinion gave the step: "read_issue_number" shows as
    "issue_number" (MD-10). Meaning only, never how the value is found. Only words that name the field are taken
    (``_field_words``): the model may write a record's own name ("read_john_smith_phone"). A name another step already
    uses is left alone."""
    taken = {str(s.value) for s in steps if _step_action_name(s) == "extract"} | {
        str(s.input_binding) for s in steps if s.input_binding}
    used = json.dumps([s.model_dump(mode="json") for s in steps])
    data = [f"_{re.sub(r'[^a-z0-9]+', '_', w).strip('_')}_" for w in _record_words(events)]
    for step in steps:
        field_words = (step.signals or {}).get("read_name_words")   # set only on a read nothing on the page names
        if _step_action_name(step) != "extract" or field_words is None:
            continue
        named = re.fullmatch(r"read_([a-z_]{3,40})", str(step.intent or ""))   # no digits: those would be the data
        name = named.group(1).strip("_") if named else ""
        if (name in _EMPTY_NAMES or name in _STRUCTURAL_NAMES or name in taken or "{{%s}}" % step.value in used
                or not set(name.split("_")) <= set(field_words) or any(w in f"_{name}_" for w in data)):
            continue
        taken.add(name)
        step.value = name


def _finish_extract_steps(steps: list[SkillStep], events: list[dict[str, Any]]) -> None:
    """Turn each recorded ``extract`` event's step into a read-a-value step.

    The target (identity bundle, selectors) was built exactly as for a click -- nothing about how
    the element is found is special. What this adds is meaning, all of it from the recording and
    never from a model: the output name (the recorder's suggestion, made unique), what to read
    (``extras.extract``: text, an input's value, or an attribute) and no assertions, since the
    step has no effect on the page to verify."""
    # A run's input and a value it reads back must never share a name: the read would count as "produced by the run" and
    # the input would never be declared (BUG-32: a date field read back as "date" left a date step with no input).
    inputs: set[str] = {str(s.input_binding) for s in steps
                        if s.input_binding and (s.action if isinstance(s.action, str) else str((s.action or {}).get("action") or "")) != "extract"}
    taken = set(inputs)
    typed = [t for e in events if str((e.get("action") or {}).get("action") or "") == "type"
             if len(t := " ".join(str((e.get("action") or {}).get("value") or "").lower().split())) >= 3]
    record_words = _record_words(events)
    for step, ev in zip(steps, events):
        act = step.action if isinstance(step.action, str) else str((step.action or {}).get("action") or "")
        if act != "extract":
            continue
        extras = ev.get("extras") if isinstance(ev.get("extras"), dict) else {}
        raw = extras.get("extract") if isinstance(extras.get("extract"), dict) else {}
        source = str(raw.get("source") or "text")
        spec: dict[str, Any] = {"source": source if source in ("text", "value", "attribute") else "text"}
        if spec["source"] == "attribute" and raw.get("attribute"):
            spec["attribute"] = str(raw["attribute"])
        if raw.get("pattern"):
            spec["pattern"] = str(raw["pattern"])[:200]
        rows = raw.get("shape") == "rows"   # a whole table or list, not one value
        if rows:
            spec = {"source": "text", "shape": "rows", "max_rows": 50}
            if isinstance(raw.get("recorded_rows"), int) and raw["recorded_rows"] > 0:
                spec["recorded_rows"] = raw["recorded_rows"]   # the count at the pick; a run that reads fewer is flagged (EZ-51)
            # Link-buttons the person pressed while picking the list (Read, Borrow): the read keeps those columns (EZ-53).
            marked = [str(t)[:60] for t in (raw.get("button_classes") or []) if isinstance(t, str) and t.strip()][:4]
            if marked:
                spec["button_classes"] = marked
        target = ev.get("target") if isinstance(ev.get("target"), dict) else {}
        column = str(extras.get("column_header") or "").strip()
        eb = step.entity_binding
        # The words beside the value ("stars", "Phone number") find it and name it when nothing else does: its own
        # words are the data and the rest is a place on the page (MD-12, MD-14). Never a row's step, never typed words.
        caption = " ".join(str(raw.get("caption") or "").split())[:40]
        if (caption and not rows and spec["source"] == "text" and not column and not (eb and eb.container_selector)
                and not any(w in caption.lower() for w in record_words) and _found_only_by_place_or_value(step, target)):
            spec["caption"] = caption
        labelled = any(str(target.get(f) or "").strip() for f in ("aria_label", "label_text", "placeholder", "name"))
        wanted = str((ev.get("action") or {}).get("value") or "") or (
            _list_label(raw) or "table" if rows
            else caption if spec.get("caption") and not labelled else _extract_label(ev, target))
        read_words = " ".join(str(target.get("inner_text") or "").lower().split())
        if not rows and any(t in read_words for t in typed) and not (target.get("aria_label") or extras.get("column_header")):
            wanted = "result"   # the words read are what was searched for: the data, never the value's name (UX-37)
        if wanted.strip().lower() in _STRUCTURAL_NAMES:
            # "Header" names a part of the page, not the value (UX-23): the section's own heading does, else a plain word.
            wanted = _section_name(extras) or ("table" if rows else "value")
        weak = not rows and not labelled and not column and not spec.get("caption") and (
            wanted.strip().lower() in _EMPTY_NAMES or wanted.strip() == str(extras.get("section_heading") or "").strip())
        base = re.sub(r"[^a-z0-9]+", "_", wanted.lower()).strip("_")[:40].strip("_")
        base = re.sub(r"^[0-9_]+", "", base) or "extracted_value"
        words = [w for w in base.split("_") if w]
        half = len(words) // 2
        if half and len(words) == half * 2 and words[:half] == words[half:]:
            base = "_".join(words[:half])   # a name that is its owner and itself ("markdown_it_markdown_it") reads once (BUG-04)
        if base in inputs:
            base = f"{base}_shown"   # "date_shown" reads as what it is; "date_2" read as a second date (UX-58)
        name, n = base, 2
        while name in taken:
            name = f"{base}_{n}"
            n += 1
        taken.add(name)
        if column and not rows and eb is not None and eb.identifier and eb.container_selector:
            spec["column"] = column[:60]   # the row is found by its words; the cell is the one under this column header (BUG-20)
        if not rows and spec["source"] != "attribute" and _looks_numeric(str(target.get("inner_text") or "")):
            spec["expect"] = "number"   # checked at run time: a different line of words is never returned (BUG-014)
        own = str(target.get("inner_text") or "").strip()
        # A bold line or a column title is a heading too, whatever its tag (the forecast page's is a <b>, BUG-03).
        title_tags = ("h1", "h2", "h3", "h4", "h5", "h6", "b", "strong", "th", "caption", "legend", "dt")
        heading = str(target.get("tag") or "").lower() in title_tags or str(target.get("role") or "").lower() == "heading"
        if weak:
            step.signals["read_name_words"] = _field_words(ev, target)
        if rows:
            step.signals["extract_hint"] = {"rows": True, "label": _list_label(raw)[:60]}
        elif heading or (0 < len(own) < 12 and not re.search(r"\d", own)):
            # Only a heading or a word or two was read: ask whether the table or list under it was meant (BUG-03).
            step.signals["extract_hint"] = {"short": True}
        elif step.entity_binding is not None and step.entity_binding.container_selector:
            # One item out of a repeated list (a search result): ask whether the whole list was meant (BUG-04).
            step.signals["extract_hint"] = {"list_item": True}
        step.value = name
        step.input_binding = None
        step.extract = spec
        if spec["source"] == "text":
            strip_value_from_identity(step, target)   # the words are the data, never the way to find the element
        step.validation = ValidationBlock()


def _keep_read_names_off_inputs(steps: list[SkillStep]) -> None:
    """A value a step reads back never takes the name of an input. ``_finish_extract_steps`` checks this before the date
    picker and the typed boxes are bound, so a date field read back as "date" was named like the date that was picked, the
    run counted the input as made by the run, and no date was ever asked for (BUG-32)."""
    inputs = {str(s.input_binding) for s in steps if s.input_binding and _step_action_name(s) != "extract"}
    taken = inputs | {str(s.value) for s in steps if _step_action_name(s) == "extract"}
    for step in steps:
        if _step_action_name(step) != "extract" or str(step.value) not in inputs:
            continue
        base = f"{step.value}_shown"   # "date_shown" reads as what it is; "date_2" read as a second date (UX-58)
        step.value, n = base, 2
        while step.value in taken:
            step.value, n = f"{base}_{n}", n + 1
        taken.add(step.value)


def _unpin_searched_reads(steps: list[SkillStep], literals: Any) -> None:
    """A result read after a search is never found by the recorded result's words (BUG-43). A new build keeps no input
    default, so the editor's own unpinning, which works from defaults, never ran on it: here the typed words are known."""
    from conxa_compile.editor.workflow_mutations import _unpin_reads

    literals = list(literals)
    for i, step in enumerate(steps):
        if _step_action_name(step) != "extract":
            continue
        doc = step.model_dump()
        if any([_unpin_reads([doc], literal) for literal in literals]):
            steps[i] = SkillStep.model_validate(doc)


def _found_only_by_place_or_value(step: SkillStep, target: dict[str, Any]) -> bool:
    """True when every way the step finds its element counts along the page or names the value itself: neither finds
    the same field on another record."""
    own = target.get("inner_text")
    names = repeated_names(step.identity_bundle.fingerprint, own)
    return all(s.engine in ("xpath", "relational") or address_names_value(s.selector, own, names)
               for s in step.identity_bundle.signals)


def _list_label(raw: dict[str, Any]) -> str:
    """What a captured table or list is called. A heading that opens with a count ("370k results") names the list by what
    follows it ("results"): the count is this page's, and cut at its digits it read "K results" (EZ-56). Only a number
    that reads as a count goes: "2024 filings" and "10 largest clients" keep theirs."""
    label = str(raw.get("label") or "").strip()
    count = r"^(?:\d[\d.,]*\s*[kKmM]\+?|\d[\d.,]*\+|\d{1,3}(?:,\d{2,3})+|\d+(?=\s+(?:results?|items?|rows?|records?|matches|entries)\b))\s+(?=\D)"
    return re.sub(count, "", label, flags=re.I) or label


def _looks_numeric(text: str) -> bool:
    """Digits with at most a short unit or currency word beside them (mirrors handlers.js::looksNumeric)."""
    return bool(re.search(r"\d", text)) and len(re.sub(r"[\d\s.,:%+\-/()₹$€£]", "", text)) <= 4


# The actions whose `value` is something a person typed or picked. Anything else (a page change, a download, an upload,
# an action added later) can carry a data blob in `value` that nobody typed, so it is never asked about.
_TYPED_VALUE_ACTIONS = frozenset({"type", "fill", "select", "select_option", "date_pick", "set_checkbox", "set_radio"})


def _record_drops(ledger: list[dict[str, Any]], before: list[dict[str, Any]], after: list[dict[str, Any]], label: str) -> None:
    """Append one entry per recorded event (by its recorder sequence number) that is in ``before``
    and no longer in ``after``. Events without a sequence number can't be tracked and are skipped."""
    kept = {(e.get("extras") or {}).get("sequence") for e in after if isinstance(e, dict)}
    last_kept: Any = None
    for i, e in enumerate(before):
        seq = (e.get("extras") or {}).get("sequence") if isinstance(e, dict) else None
        if seq is not None and seq in kept:
            last_kept = seq
        if seq is None or seq in kept:
            continue
        act = e.get("action")
        entry = {"sequence": seq, "pass": label,
                 "action": str(act.get("action") if isinstance(act, dict) else act or "")}
        # What it was folded next to, so "2 actions were folded away" can say which ones and where:
        # the kept action just before it, and the one just after.
        next_kept = next(
            ((x.get("extras") or {}).get("sequence") for x in before[i + 1:]
             if isinstance(x, dict) and (x.get("extras") or {}).get("sequence") in kept), None)
        if last_kept is not None:
            entry["after_sequence"] = last_kept
        if next_kept is not None:
            entry["before_sequence"] = next_kept
        # A merge pass (choice / date-picker collapse) names the step that now carries this action.
        if e.get("merged_into") is not None:
            entry["merged_into"] = e["merged_into"]
        tgt = e.get("target") if isinstance(e.get("target"), dict) else {}
        label_text = next((str(tgt[k]).strip() for k in ("aria_label", "label_text", "inner_text", "name", "title") if tgt.get(k)), "")
        label_text = scrub_email(label_text)
        if label_text:
            entry["target"] = label_text[:60]
        # A dropped step that carried a typed/selected value is something the person may have
        # meant; Clarify asks about it (clarify.py, "dropped_value").
        # Only what a person typed or picked. A page change, a download or an upload carries a data blob in `value`
        # ({"from_url": ...}) that nobody typed, and asking about it makes no sense.
        val = act.get("value") if isinstance(act, dict) else None
        name = str(act.get("action") if isinstance(act, dict) else act or "")
        if val not in (None, "") and name in _TYPED_VALUE_ACTIONS:
            entry["value"] = str(val)[:200]
        ledger.append(entry)


def _record_unaccounted(
    ledger: list[dict[str, Any]], events: list[dict[str, Any]], cleaned_events: list[dict[str, Any]],
    steps: list[SkillStep], archived: list[dict[str, Any]],
) -> None:
    """BUILD-23: every recorded action must end up somewhere the report can show. It is a step's own event, inside a
    step (a popup decision's option, a click repeat count), archived by the second opinion, or on the ledger with the
    pass that took it out. One that is none of these was lost by a pass that kept no record: it goes on the ledger as
    ``unaccounted``, so a silent drop is named instead of vanishing (and the person is told, conversation/clarify.py)."""
    seen: set[Any] = {r.get("sequence") for r in ledger}

    def walk(node: Any) -> None:
        if isinstance(node, dict):
            seen.add(node.get("source_event"))
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    for e in cleaned_events:
        seen.update((e.get("extras") or {}).get("repeat_sequences") or [])
    for s in steps:
        seen.add(s.source_event)
        walk(s.outcome_fork)
    walk([a.get("step") for a in archived])
    _record_drops(ledger, events, [e for e in events if (e.get("extras") or {}).get("sequence") in seen], "unaccounted")


def record_unbuildable(doc: dict[str, Any]) -> None:
    """BUILD-24: name in the compile report what the build would leave out of this freshly compiled document, by the
    build's own rules (skill_package_builder_saved_skill.unbuildable_parts): each step it cannot carry goes on the
    ``dropped`` ledger as ``not_buildable``, and each input only those steps used goes in ``dropped_inputs``. Every
    input the document keeps then has a step in execution.json that uses it, or is named here."""
    from conxa_compile.packaging.skill_package_builder_saved_skill import _step_action_name as action_of  # noqa: PLC0415
    from conxa_compile.packaging.skill_package_builder_saved_skill import unbuildable_parts  # noqa: PLC0415

    lost, inputs = unbuildable_parts(doc)
    if not lost and not inputs:
        return
    report = doc["compile_report"] = doc.get("compile_report") or {}
    ledger = report["dropped"] = report.get("dropped") or []
    for step in lost:
        fp = (step.get("identity_bundle") or {}).get("fingerprint") or {}
        label = scrub_email(next((str(fp[k]).strip() for k in ("aria_label", "label_text", "inner_text", "name", "title")
                                  if str(fp.get(k) or "").strip()), ""))
        ledger.append({"sequence": step.get("source_event"), "pass": "not_buildable", "action": action_of(step),
                       **({"target": label[:60]} if label else {})})
    if inputs:
        report["dropped_inputs"] = inputs


def _element_changing_sequences(events: list[dict[str, Any]]) -> set[Any]:
    """Recorded sequences of steps whose element a LATER step acts on in a different shape (the same DOM node, by the
    recorder's ``element_ref``, described differently). That later step's description only exists once this one has
    run (a search box that becomes a combobox when pressed), so this step is never "noise", whatever it looks like."""
    from conxa_compile.compiler.step_anchors import _same_node, _target_key  # noqa: PLC0415

    out: set[Any] = set()
    for i, ev in enumerate(events):
        if any(_same_node(ev, later) and _target_key(ev) != _target_key(later) for later in events[i + 1:]):
            out.add((ev.get("extras") or {}).get("sequence"))
    out.discard(None)
    return out


_ENTRY_ACTIONS = frozenset({"type", "fill", "focus", "select", "select_option", "set_checkbox", "set_radio",
                            "date_pick", "upload", "upload_intent"})


def _box_opening_sequences(events: list[dict[str, Any]]) -> set[Any]:
    """Recorded sequences of clicks followed, on the same tab, by entry into a different box. The click may be what
    opened that box, and "the recorder saw no change" cannot rule it out: a panel inside a web component changes
    nothing the recorder reads. So such a click is never "noise"."""
    from conxa_compile.compiler.step_anchors import _same_node, _tab_signature  # noqa: PLC0415

    def name(ev: dict[str, Any]) -> str:
        return str((ev.get("action") or {}).get("action") or "")

    acted = [ev for ev in events if name(ev) not in {"scroll", "hover", "tab_switch", "frame_enter", "frame_exit"}]
    out: set[Any] = set()
    for ev, later in zip(acted, acted[1:]):
        enters = name(later) in _ENTRY_ACTIONS or (
            name(later) == "click" and str((later.get("target") or {}).get("tag") or "").lower() in {"input", "textarea"})
        if name(ev) in {"click", "dblclick"} and enters and _tab_signature(ev) == _tab_signature(later) \
                and not _same_node(ev, later):
            out.add((ev.get("extras") or {}).get("sequence"))
    out.discard(None)
    return out


def _drop_hints_no_popup_explains(steps: list[SkillStep]) -> None:
    """Clear an optional-popup hint that cannot mean "close it if it shows up", before the second opinion or the
    questions read it (both turn a hint into a try_dismiss). Two cases, both general:
    - the step does not click: typing, focusing or picking a value in a window never dismisses it;
    - the person's own earlier step opened that window: its check requires it to appear (selector_present on the
      same container), so it is part of the task, not an interruption.
    WF-3 A: every field of a self-opened "Add" form became a try_dismiss, and the replay failed at the first one."""
    opened: set[str] = set()
    for step in steps:
        hint = step.optional_hint if isinstance(step.optional_hint, dict) else None
        if hint:
            container = str(hint.get("container_signal") or "").strip()
            name = step.action.get("action") if isinstance(step.action, dict) else step.action
            if name != "click" or (container and container in opened):
                step.optional_hint = None
        for a in (step.validation.assertions if step.validation else []) or []:
            if a.type == "selector_present" and a.required and a.target:
                opened.add(str(a.target).strip())


def _apply_second_opinion(
    compile_report: dict[str, Any],
    steps: list[SkillStep],
    *,
    keep_sequences: set[Any] | None = None,
    skill_id: str,
    page_urls: list[str],
    visited_hosts: list[str],
    task_description: str = "",
    sidecar: Path | None = None,
    review_inputs: dict[str, Any] | None = None,
    loop_candidates: list[dict[str, Any]] | None = None,
    extras_out: dict[str, Any] | None = None,
    understanding_ctx: dict[str, Any] | None = None,
    rejudge: Any = None,
) -> tuple[list[SkillStep], dict[str, Any], WorkflowIntentGraph]:
    """Run the merged workflow-review call (BUILD-25's second opinion merged
    with the workflow-intent graph, BUILD-26 — see llm/workflow_review.py) and
    write what it finds onto `steps`. Returns (steps, compile_report, graph):
    steps/compile_report are the ones passed in when nothing was applied,
    archived, or backfilled, freshly rebuilt/filtered ones otherwise, since a
    suggest_optional conversion, a flag_noise archive, or an intent backfill
    changes what the report handed in here was built against. `graph` is
    always returned (WorkflowIntentGraph() on any failure) — the caller needs
    its `goal` for SkillPackage.intent_graph regardless of whether any
    second-opinion finding applied.

    Applied field-rewrites are recorded under compile_report["second_opinion"];
    archived (flag_noise) steps are recorded in full under
    compile_report["archived_steps"] and removed from the returned `steps` —
    see compiler/second_opinion.py::archive_flagged_steps for why that's an
    archive, not a delete. Nothing in Human Edit reads either key yet: the
    field-rewrites are simply part of the compiled workflow now,
    indistinguishable from what the fixed rules produced, and a reviewer edits
    a wrong one the same way they edit any other compiler output.

    Never raises: any exception degrades the STEPS to the rules-only compile,
    exactly like a disabled pass or a drained provider pool — the Key Invariant
    that the LLM never writes selector strings on the primary path holds either
    way. What differs now: a genuine failure (an exception here, or an empty
    result with a populated error_detail — build_workflow_review's own contract
    is to never raise, so this is the signal a real call failed rather than
    finding nothing to say) is recorded into compile_report["degraded"], which
    _build_compile_report folds into `status`. A disabled pass or one that
    legitimately found nothing still reports clean."""
    from conxa_compile.llm.workflow_review import build_workflow_review  # noqa: PLC0415

    error_detail: list[str] = []
    try:
        graph, findings = build_workflow_review(
            _review_inputs(steps, compile_report, understanding_ctx),
            page_urls=page_urls,
            sibling_bindings=_sibling_bindings(visited_hosts, skill_id),
            task_description=task_description,
            sidecar=sidecar,
            error_detail=error_detail,
            review_inputs=review_inputs,
            loop_candidates=loop_candidates,
            extras_out=extras_out,
            prior_understanding=_understanding_for_review(understanding_ctx),
        )
    except Exception as exc:  # noqa: BLE001 — a second, non-primary LLM pass must never fail compile
        graph, findings = WorkflowIntentGraph(), []
        error_detail.append(f"{type(exc).__name__}: {exc}")

    degraded = list(compile_report.get("degraded") or [])
    not_reviewed = next((e for e in error_detail if e.startswith("steps_not_reviewed:")), None)
    if not_reviewed:
        # A long workflow is reviewed in windows; some steps got no answer (see llm/workflow_review.py).
        degraded.append({"pass": "second_opinion", "reason": "steps_not_reviewed", "detail": not_reviewed})
    elif error_detail and not findings and not graph.goal:
        degraded.append({
            "pass": "second_opinion",
            "reason": "llm_call_failed",
            "detail": "; ".join(error_detail),
        })

    # Always applied, even when the call above failed — mirrors the old
    # pre-loop intent graph, which called _apply_intent_graph_to_steps
    # unconditionally, outside whatever try/except guarded its own LLM call.
    # Keeping this outside the try below (unlike the findings application,
    # which depends on `findings` existing) is what keeps a disabled and a
    # failed compile's STEPS byte-identical: both end up applying an equally-
    # empty graph instead of one applying it and the other skipping it. Only
    # the report's `degraded`/`status` fields now tell the two apart.
    backfilled = _apply_workflow_review_to_steps(steps, graph)
    rejudged = 0

    try:
        noise_findings = [f for f in findings if f.get("kind") == "flag_noise"] if settings.compile_pass("flag_noise") else []
        rewrite_findings = [f for f in findings if f.get("kind") not in ("flag_noise", "group_steps")]
        # Joining changes the number of steps, so the caller does it with the recorded events beside it (BUILD-25 f).
        if extras_out is not None:
            extras_out["date_groups"] = [f for f in findings if f.get("kind") == "group_steps"]
        judged = apply_effect_judgements(steps, (extras_out or {}).get("effects") or [])
        # A practice demo never calls a model: an unanswered second question would mark its presses irreversible.
        if (0 if _is_practice(page_urls) else check_effects(steps)) or judged:
            # `consequence` was set per step before the model judged anything; read the judgement into it now so
            # the editor, the questions and the dry run all see what the model decided. Never the address.
            from conxa_compile.editor.step_view import skill_step_for_destructive_check  # noqa: PLC0415

            policy = get_policy_bundle().data
            for step in steps:
                if isinstance(step.signals, dict) and isinstance((step.signals.get("semantic") or {}).get("effect_judgement"), dict):
                    step.consequence = classify_consequence(skill_step_for_destructive_check(step.model_dump(mode="json")), policy)
                for body in popup_option_steps(step):
                    if isinstance((body.get("signals") or {}).get("semantic"), dict) and body["signals"]["semantic"].get("effect_judgement"):
                        body["consequence"] = classify_consequence(skill_step_for_destructive_check(body), policy)
            if rejudge is not None:
                rejudged = rejudge(steps)
        # A click that is part of choosing a date is not also an optional popup or noise: turning it into one first
        # would block the join (seen with the real model on a saved recording).
        grouped = _grouped_keys(steps, findings)
        noise_findings = [f for f in noise_findings if f.get("step_key") not in grouped]
        rewrite_findings = [f for f in rewrite_findings
                            if not (f.get("kind") == "suggest_optional" and f.get("step_key") in grouped)]
        # After the rebuild, so a check the review suggests is added to the new proof and not wiped by it.
        applied = apply_second_opinion(steps, rewrite_findings)
        steps, archived = archive_flagged_steps(steps, noise_findings, keep_sequences=keep_sequences)
    except Exception as exc:  # noqa: BLE001 — a second, non-primary LLM pass must never fail compile
        applied, archived = [], []
        degraded.append({
            "pass": "second_opinion_apply",
            "reason": "exception",
            "detail": f"{type(exc).__name__}: {exc}",
        })
    if not applied and not archived and not backfilled and not degraded and not rejudged:
        return steps, compile_report, graph
    # Rebuilt, not patched: _build_compile_report is a pure local function over
    # `steps`, so re-running it is cheaper than reasoning about which of its
    # aggregates a conversion/archive/backfill invalidated.
    fresh = _build_compile_report(steps, degraded=degraded)
    if applied:
        fresh["second_opinion"] = applied
    if archived:
        fresh["archived_steps"] = archived
    return steps, fresh, graph


def _grouped_keys(steps: list[SkillStep], findings: list[dict[str, Any]]) -> set[str]:
    """The keys of every step inside a proposed ``group_steps`` run (BUILD-25 f)."""
    if not settings.compile_pass("collapse_dates"):
        return set()
    keys = step_keys(steps)
    out: set[str] = set()
    for f in findings:
        if f.get("kind") != "group_steps":
            continue
        try:
            last = keys.index(str(json.loads(f.get("proposed") or "")["last_step_key"]))
            out.update(keys[keys.index(str(f.get("step_key") or "")):last + 1])
        except (ValueError, TypeError, KeyError):
            continue
    return out


def _join_date_groups(
    steps: list[SkillStep], compile_report: dict[str, Any], events: list[dict[str, Any]],
    findings: list[dict[str, Any]], policy: dict[str, Any], drop_ledger: list[dict[str, Any]],
) -> tuple[list[SkillStep], dict[str, Any]]:
    """Apply the ``group_steps`` findings and keep the books straight: every joined action is on the ledger under the
    step that now carries it, input names stay unique, and the report is rebuilt for the new list of steps."""
    try:
        joined, applied, merged = apply_date_groups(steps, events, findings, policy)
    except Exception as exc:  # noqa: BLE001 -- advisory pass: a failure here keeps the steps as they were
        compile_report["degraded"] = [*(compile_report.get("degraded") or []), {
            "pass": "group_steps", "reason": "exception", "detail": f"{type(exc).__name__}: {exc}"}]
        return steps, compile_report
    if not applied:
        return steps, compile_report
    carrier = {(e.get("extras") or {}).get("sequence"): e["merged_into"] for e in merged}
    for entry in drop_ledger:
        # an earlier collapse may point at a step that has just been joined into this one
        if entry.get("merged_into") in carrier:
            entry["merged_into"] = carrier[entry["merged_into"]]
    listed = {entry.get("sequence") for entry in drop_ledger}
    _record_drops(drop_ledger, [e for e in merged if (e.get("extras") or {}).get("sequence") not in listed], [],
                  "date_collapsed")
    _deduplicate_input_bindings(joined)
    fresh = _build_compile_report(joined, degraded=list(compile_report.get("degraded") or []))
    for key in ("second_opinion", "archived_steps"):
        if key in compile_report:
            fresh[key] = compile_report[key]
    fresh["date_groups"] = applied
    return joined, fresh


def _loop_pair(suggestion: dict[str, Any]) -> tuple[str, str]:
    """The pair of step keys that identifies a download→upload loop suggestion. Deterministic
    (unlike the suggestion's own random ``id``), so it can sit in the review call's cache key and
    match a candidate seen before the review to the same loop detected again after it."""
    return str(suggestion.get("wrap_start_key") or ""), str(suggestion.get("upload_step_key") or "")


def _loop_steps_context(suggestion: dict[str, Any], steps: list[Any], key_to_index: dict[str, int]) -> list[dict[str, Any]]:
    """The actual steps behind a loop suggestion, role-tagged (acquiring the file vs. uploading
    it), each with its own compile-time intent/semantic_description and never a selector
    (``compiler/step_description.py::describe_step``). Grounding the wording in the real steps
    matters: an earlier bare-facts version had the model guessing at what the workflow even does and
    inventing a wrong mechanism (e.g. describing a delete when the pattern is download-then-upload).

    Deliberately excludes the redundant click (when present): whether to remove it is a SEPARATE
    Yes/No question (``redundant_click_why``, built deterministically in
    ``compiler/loop_suggestion.py``) asked only after this loop question is answered Yes."""
    from conxa_compile.compiler.step_description import describe_step  # noqa: PLC0415

    context: list[dict[str, Any]] = []
    redundant_key = str(suggestion.get("redundant_click_key") or "")
    wrap_start_idx = key_to_index.get(str(suggestion.get("wrap_start_key") or ""))
    wrap_end_idx = key_to_index.get(str(suggestion.get("wrap_end_key") or ""))
    if wrap_start_idx is not None and wrap_end_idx is not None:
        for idx in range(wrap_start_idx, wrap_end_idx + 1):
            if key_to_index.get(redundant_key) == idx:
                continue
            context.append(describe_step(steps[idx], role="acquire"))
    upload_idx = key_to_index.get(str(suggestion.get("upload_step_key") or ""))
    if upload_idx is not None:
        context.append(describe_step(steps[upload_idx], role="upload"))
    return context


def _review_loop_candidates(steps: list[Any]) -> list[dict[str, Any]]:
    """Download→upload loops in ``steps`` as the review call is asked about them (BUILD-55): an id
    (the key pair) and the role-tagged steps. The model writes the sentence a reviewer reads next to
    Yes/No; every structural field of the suggestion stays code's."""
    key_to_index = step_key_index_map(steps)
    out: list[dict[str, Any]] = []
    for suggestion in detect_download_upload_loop_candidates(steps):
        try:
            context = _loop_steps_context(suggestion, steps, key_to_index)
        except Exception:  # noqa: BLE001 -- advisory only
            continue
        if context:
            out.append({"id": "|".join(_loop_pair(suggestion)), "steps": context})
    return out


_LOOP_COPY_MAX_CHARS = 400


def _rewrite_loop_suggestions_for_review(
    suggestions: list[dict[str, Any]], steps: list[Any], copy_by_pair: dict[str, str] | None = None
) -> None:
    """In-place: replace each suggestion's ``why`` with the review call's friendlier sentence for the
    mandatory Human Edit review popup (ReviewQuestionsDialog.tsx). Copy-only: never touches
    ``wrap_start_key``/``wrap_end_key``/``upload_step_key``/``template_literal``/
    ``redundant_click_key``, so a missing or unusable sentence changes nothing but the wording a
    reviewer reads; the deterministic ``why`` already there is the fallback, not a placeholder that
    needs a working provider. ``copy_by_pair`` maps a loop's id (``wrap_start_key|upload_step_key``)
    to the sentence; one that is empty, over 400 characters or holds a ``{{`` placeholder is
    ignored. Doesn't touch compile_report["degraded"]/status: a missing sentence is a plainer
    sentence, never a worse compile."""
    for suggestion in suggestions:
        text = " ".join(str((copy_by_pair or {}).get("|".join(_loop_pair(suggestion))) or "").split())
        if text and len(text) <= _LOOP_COPY_MAX_CHARS and "{{" not in text:
            suggestion["why"] = text
