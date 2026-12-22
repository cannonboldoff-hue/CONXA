"""Compile-time destructive intent detection (shared tokens with confidence audit; policy-extensible)."""

from __future__ import annotations

from typing import Any

from conxa_compile.compiler.action_semantics import _has_word, action_name, commit_intent_hit, judged_irreversible
from conxa_compile.compiler.intent_access import get_effective_intent
from conxa_compile.confidence.uncertainty import default_destructive_tokens

Step = dict[str, Any]

# PROD-3: action kinds that never mutate page/application state — never irreversible regardless
# of intent text. Mirrors ActionKind (conxa_core.models.events) minus every mutating kind.
_READ_ONLY_ACTIONS = frozenset({
    "scroll", "hover", "screenshot", "wait", "wait_until", "clipboard_write", "clipboard_read", "focus", "check", "assert",
    "frame_enter", "frame_exit", "browser_back", "browser_forward",
    "clipboard_copy", "dialog_appeared", "file_chooser_opened",
})


def destructive_intent_tokens(policy: dict[str, Any]) -> tuple[str, ...]:
    """The default words (policy data) plus any a custom policy adds."""
    val = policy.get("validation") if isinstance(policy.get("validation"), dict) else {}
    extra = val.get("destructive_intent_substrings")
    if isinstance(extra, list):
        merged = list(default_destructive_tokens()) + [str(x).lower() for x in extra if x]
        return tuple(dict.fromkeys(merged))
    return default_destructive_tokens()


def label_has_destructive_word(label: str, policy: dict[str, Any] | None = None) -> bool:
    """True when a control's visible label names a destructive action (same words, same match as an intent)."""
    lowered = str(label or "").lower()
    return bool(lowered) and any(tok and tok in lowered for tok in destructive_intent_tokens(policy or {}))


def undoable_by_effect(ev: Step, policy: dict[str, Any]) -> bool:
    """A click whose only recorded effect is a file download, a page change by a plain link, or opening a menu, form or
    dialog can be undone, whatever the model thought of its words (owner, 2026-12-13, T-BUG-03). Never a POST form, and
    never a control whose own words name a commit or a destructive act."""
    if action_name(ev).lower() != "click":
        return False
    extras = ev.get("extras") or {}
    if str(extras.get("form_method") or "") == "post" or extras.get("sent_routes"):
        return False   # the recording saw this press send a data-changing request: the model judges it (EZ-88)
    semantic, target = ev.get("semantic") or {}, ev.get("target") or {}
    words = " ".join(str(v or "") for v in (semantic.get("normalized_text"), target.get("inner_text"), target.get("name"),
                                            target.get("aria_label"), get_effective_intent(semantic))).lower()
    wf = policy.get("workflow") if isinstance(policy.get("workflow"), dict) else {}
    nav = {str(t).lower() for t in (wf.get("navigation_text_tokens") or [])}
    commit = [str(t).lower() for t in (wf.get("submit_text_tokens") or []) if str(t).lower() not in nav]
    if any(_has_word(words, t) for t in commit) or label_has_destructive_word(words, policy):
        return False
    effect = str((ev.get("post_condition") or {}).get("classified_effect") or "")
    if extras.get("caused_download"):
        return True
    # Opened in a new tab, the link's page change is in that tab, so this page records none.
    if extras.get("link_get") and effect in (("", "none") if extras.get("new_tab") else ("navigation", "")):
        return True
    # A menu or search-box opener (recorder: it sits in an aria-haspopup / menu / tab) can also leave no mark the
    # classifier saw ("none"): two recordings of the same click then got different model judgements (EZ-52).
    return effect == "expansion" or (effect in ("dialog_opened", "none", "") and bool(extras.get("opens_popup")))


def step_has_destructive_intent(step: Step, policy: dict[str, Any]) -> bool:
    judged = judged_irreversible(step)
    if judged is not None:
        return judged  # a model judged this step from what it means; the intent words below are for unjudged steps
    semantic = step.get("semantic") or {}
    if semantic.get("is_destructive") is True:
        return True
    intent = get_effective_intent(semantic).lower()
    if not intent:
        return False
    for tok in destructive_intent_tokens(policy):
        if tok and tok in intent:
            return True
    return False


def destructive_compiler_step(step: Step, policy: dict[str, Any]) -> bool:
    """True when step is an actionable click under destructive intent (compiler record shape)."""
    if action_name(step).lower() != "click":
        return False
    return step_has_destructive_intent(step, policy)


def classify_consequence(step: Step, policy: dict[str, Any]) -> str:
    """PROD-3 danger class: "read_only" | "reversible" | "irreversible".

    Irreversible mirrors the click-only gate every existing destructive/commit check already
    uses (destructive_compiler_step, is_consequential_click in build.py, patch_gate.py) — a
    fill/select can feed a later irreversible click but is not itself the point of no return.
    """
    action = action_name(step).lower()
    if action in _READ_ONLY_ACTIONS:
        return "read_only"
    # A model's judgement reaches every kind it judged (an OK on a "delete?" box is a dialog answer, not a click).
    if judged_irreversible(step) is True:
        return "irreversible"
    if action == "click" and (destructive_compiler_step(step, policy) or commit_intent_hit(step, policy)):
        return "irreversible"
    return "reversible"
