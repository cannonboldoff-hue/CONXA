"""Applying the model's review of a compiled workflow: wording, inputs, grouping and loops."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from conxa_compile.compiler.build_common import _step_action_name
from conxa_compile.compiler.build_follow import _deduplicate_input_bindings
from conxa_compile.compiler.build_prepare import _record_drops
from conxa_compile.compiler.build_report import _build_compile_report
from conxa_compile.compiler.date_picker import apply_date_groups
from conxa_compile.compiler.destructive_semantics import classify_consequence
from conxa_compile.compiler.loop_suggestion import detect_download_upload_loop_candidates
from conxa_compile.compiler.second_opinion import (
    apply_effect_judgements, check_effects, popup_option_steps, apply_second_opinion, archive_flagged_steps,
)
from conxa_compile.compiler.step_key import step_key_index_map, step_keys
from conxa_compile.display_text import has_machine_words, person_text
from conxa_compile.policy.bundle import get_policy_bundle
from conxa_core.config import settings
from conxa_core.models.skill_spec import SkillStep, WorkflowIntentGraph


def _is_practice(page_urls: list[str]) -> bool:
    from conxa_compile.practice import replay  # noqa: PLC0415

    return not replay.capturing() and any(replay.demo_for(u) for u in page_urls)


_NAVIGATION_WORDS = re.compile(r"^\s*(?:open|go to|navigate|visit|load|browse)(?![a-z])", re.IGNORECASE)
_NON_NAVIGATING_ACTIONS = frozenset({"type", "fill", "select", "drag_drop", "drag", "set_checkbox", "set_radio", "keyboard_shortcut", "date_pick"})
_DRAWING_WORDS = re.compile(r"\b(?:draw\w*|canvas\w*|sketch\w*)\b", re.IGNORECASE)


def _describe_without_left_out_drawing(steps: list[SkillStep]) -> None:
    """When drawing was left out, no kept step may be described as doing it: a model that saw the drawing wrote
    "Click the canvas to draw the rectangle" on the Selection tool's click (WF-8 8.12). Such a step gets its plain
    code-built name instead. A control really named for drawing (a "Draw" tool) keeps its words."""
    from conxa_compile.compiler.input_binding import _snake_case  # noqa: PLC0415
    from conxa_compile.conversation.step_naming import _action_title  # noqa: PLC0415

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
