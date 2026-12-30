"""How a compiled step finds its element again: fingerprints, identity bundle and target."""

from __future__ import annotations

import re
from urllib.parse import urlsplit
from typing import Any

from conxa_compile.compiler.build_common import _compile_log
from conxa_compile.compiler.identity_bundle import generate_deterministic_signals
from conxa_compile.compiler.selector_filters import (
    filter_selectors_dict, is_dynamic_id, is_low_quality_anchor, selector_passes_filters, uniqueness_gate,
)
from conxa_compile.compiler.selector_grammar import display_to_signal, signal_to_display
from conxa_compile.compiler.selector_score import durability_score, rank_selectors_scored, score_selector_row
from conxa_compile.compiler.stable_hash import compute_stable_hash, stable_hash_input
from conxa_compile.compiler.step_anchors import generate_stable_selector
from conxa_compile.compiler.step_events import events_for_steps
from conxa_compile.editor.action_registry import MARKER_ACTIONS
from conxa_core.models.skill_spec import (
    ElementFingerprint, FrameFingerprint, IdentityBundle, IdentitySignal, ShadowHost, SkillStep,
)
from conxa_core.storage import snapshots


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

    Mirrors the three fields runtime/app/page/resolver.js::scoreCandidate weights most heavily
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
    # Plain CSS/text selector for the recovery cascade (`page/locators.js` baseSelector reads target.css)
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


def _own_selectors(ev: dict[str, Any], primary_selector: str) -> set[str]:
    """Every way the recording names the acted-on element itself."""
    sels = ev.get("selectors") if isinstance(ev.get("selectors"), dict) else {}
    own = {str(v).strip() for v in sels.values() if isinstance(v, str) and v.strip()}
    return own | ({primary_selector} if primary_selector else set())
