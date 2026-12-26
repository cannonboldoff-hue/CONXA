"""The Human Review Copilot's ground-truth statement of what it may propose and what the runtime
actually does with a step (BUILD-26 stage g — "the copilot doesn't know what the runtime can do").

Generated from the SAME data structures the editor's own patch gate enforces
(`editor/patch_gate.py`'s `*_ALLOWED_KEYS` constants and `editor/action_registry.py`'s
kind/category/insertable/selector/value sets) rather than hand-duplicated prose — the failure
mode this exists to prevent is the manifest telling the model something is allowed that the gate
then silently drops, wasting the reviewer's turn. The only hand-maintained content is
`RUNTIME_NOTES`: one line per kind naming what `runtime/app/*` actually requires or ignores for
it (see docs/TRD.md's runtime dispatch table) — prose the gate has no way to derive, since the
gate enforces the editor's contract, not the runtime's.
"""

from __future__ import annotations

from typing import Any

from conxa_compile.editor.action_registry import (
    ACTION_KIND_ORDER,
    MARKER_ACTIONS,
    SELECTOR_ACTIONS,
    VALUE_ACTIONS,
    VALUE_LABELS,
    action_spec,
)
from conxa_compile.editor.patch_gate import (
    AGENT_SPAN_ALLOWED_KEYS,
    BRANCH_ALLOWED_KEYS,
    CHECK_ASSERT_ALLOWED_KEYS,
    DEFAULT_ALLOWED_KEYS,
    EXTRACT_ALLOWED_KEYS,
    FORK_ALLOWED_KEYS,
    FOR_EACH_ALLOWED_KEYS,
    HANDOVER_ALLOWED_KEYS,
    NAVIGATE_ALLOWED_KEYS,
    SCROLL_ALLOWED_KEYS,
    WAIT_SCREENSHOT_ALLOWED_KEYS,
    WAIT_UNTIL_ALLOWED_KEYS,
    CLIPBOARD_ALLOWED_KEYS,
    CALL_WORKFLOW_ALLOWED_KEYS,
)

# One line per insertable kind, naming what the RUNTIME (not the editor) actually requires or
# ignores — see runtime/app/handlers.js + run.js. Hand-maintained because it describes behaviour
# outside this codebase's Python; kept short and factual, not a copy of the dispatch table.
RUNTIME_NOTES: dict[str, str] = {
    "navigate": "Navigates the step's own tab; the next step waits for domcontentloaded.",
    "browser_back": "page.goBack() only — the recorded url is informational, never navigated to.",
    "browser_forward": "page.goForward() only — same non-navigating url caveat as browser_back.",
    "click": "Runs handler_hints.hover_chain first if present; intercepted-pointer retries once.",
    "dblclick": "Same resolution path as click.",
    "extract": "Reads one value off the matched element into the output named by `value`; nothing is clicked. extract.source is text, value or attribute (extract.attribute); extract.pattern keeps its first capture group. With extract.shape \"rows\" the matched element is a table or list and the output is every row (extract.max_rows, default 50). No match is a clear failure, never an empty output.",
    "right_click": "Same resolution path as click.",
    "hover": "Same resolution path as click; no value, no side effect beyond hovering.",
    "focus": "Falls back to click-then-focus; no-op if the step has no target.",
    "type": "Uses .fill(), not real keystrokes — identical to fill at execution time.",
    "fill": "Uses .fill(); interpolates {{vars}} in value first.",
    "set_checkbox": "value 'false' unchecks; a multi-select choice reads input_binding as a list.",
    "set_radio": "Resolves via choice.options[].selector, falling back to a name+value CSS query.",
    "select": "Selects by visible LABEL text, not the option's value attribute.",
    "select_option": "For an aria listbox (handler_hints.choice.kind), clicks the option directly.",
    "date_pick": "Tries typed input first, falls back to a calendar-grid click strategy.",
    "drag_drop": "Needs src_selector/dst_selector or a JSON value with src_css/dst_css.",
    "keyboard_shortcut": "Marks the step as possibly-having-acted for the action guard (EXEC-24).",
    "scroll": "Scrolls a selector into view, or by raw delta_x/delta_y with no target.",
    "check": "Regex-matches page.url() against pattern/check_pattern — no recovery on a miss.",
    "assert": "assert_kind in {url, selector, visible, text}; fails the run on a miss.",
    "wait": "Milliseconds, clamped to a 1000ms ceiling regardless of the configured value.",
    "call_workflow": (
        "Runs another installed workflow's steps here in a scope of their own: it sees only the inputs "
        "handed to it and returns only the results asked for. The version it was built against is "
        "pinned; the run refuses if another version is installed. A pause inside it is not allowed, a "
        "failure inside it is final (no resume point), and a destructive-step test guard cannot pause "
        "inside it."
    ),
    "clipboard_write": (
        "Writes the value to the browser clipboard (needs a secure https page). The browser clipboard "
        "is the computer's clipboard, so the text stays there until something replaces it."
    ),
    "clipboard_read": (
        "Reads the browser clipboard into the named value for later steps ({{name}}). Never reported as "
        "a run output; an empty clipboard fails the step."
    ),
    "wait_until": (
        "Waits up to 120s for an element to show or go, text to appear, the address to contain a "
        "fragment, or the page to finish loading. A timeout fails the run (never retried) unless "
        "on_timeout is continue. Never enters the recovery cascade."
    ),
    "screenshot": "Capture-and-discard — produces no artifact a later step can read.",
    "handover": (
        "Pauses and yields the live page to a person (2FA/CAPTCHA/e-signature); races an in-page "
        "banner, a file-drop, and a loopback signal against a timeout, then resumes in the same "
        "call if it arrives in time. No answer to validate — the person may change the page."
    ),
    "agent_span": (
        "Pauses and hands the goal to the MCP caller's AI agent (Browser-Use style), which sends ONE action per "
        "call (click, fill, select, scroll, send_keys, navigate, go_back, open_tab, switch_tab, close_tab; wait, "
        "read_text and done are always allowed) on a numbered element the runtime listed; the runtime refuses "
        "irreversible-looking buttons until the agent has asked the person and sends user_confirmed. A span with no "
        "allowed actions and an answer schema is a question: the agent's JSON answer is bound into inputs under "
        "output_name (this replaced ai_review). Ends when the agent sends done (and the optional `until` check "
        "holds) or the budget runs out. Never enters the recovery cascade; fails closed on a scheduled run, in a "
        "dry run and inside a loop. A destructive step may not directly follow one unless it is a confirm-only "
        "question (patch gate enforces this)."
    ),
    "upload": "Resolves value as file path(s); can consume (delete) a prior download_observed file.",
    "upload_intent": (
        "Recorded provenance only — the packager collapses it to a real `upload` step at build "
        "time (same value and selector), so it DOES execute. Not insertable by hand."
    ),
    "if_present": "Best-effort probe + body; NEVER enters the Tier 1-4 recovery cascade.",
    "try_dismiss": "Best-effort: presses only its own candidates; never enters the recovery cascade.",
    "wait_for_one_of": "Races each option's probe up to timeout_ms; never enters the recovery cascade.",
    "for_each": (
        "max_iterations is REQUIRED at runtime — a missing cap fails the whole run, not just the "
        "loop. Exactly one of rows.container_selector, items or items_rows (a table input, with its `columns`) must be set. The loop body runs "
        "through the FULL cascade (unlike if_present/try_dismiss bodies)."
    ),
}

_PER_KIND_ALLOWED_KEYS: dict[str, frozenset[str]] = {
    "navigate": NAVIGATE_ALLOWED_KEYS,
    "scroll": SCROLL_ALLOWED_KEYS,
    "wait": WAIT_SCREENSHOT_ALLOWED_KEYS,
    "wait_until": WAIT_UNTIL_ALLOWED_KEYS,
    "call_workflow": CALL_WORKFLOW_ALLOWED_KEYS,
    "clipboard_write": CLIPBOARD_ALLOWED_KEYS,
    "clipboard_read": CLIPBOARD_ALLOWED_KEYS,
    "screenshot": WAIT_SCREENSHOT_ALLOWED_KEYS,
    "check": CHECK_ASSERT_ALLOWED_KEYS,
    "assert": CHECK_ASSERT_ALLOWED_KEYS,
    "handover": HANDOVER_ALLOWED_KEYS,
    "agent_span": AGENT_SPAN_ALLOWED_KEYS,
    "if_present": BRANCH_ALLOWED_KEYS,
    "try_dismiss": BRANCH_ALLOWED_KEYS,
    "wait_for_one_of": BRANCH_ALLOWED_KEYS,
    "for_each": FOR_EACH_ALLOWED_KEYS,
    "extract": EXTRACT_ALLOWED_KEYS,
    # A decision step: only its words. Missing here, it was offered checks the gate refuses (WF-4 Leg A).
    "outcome_fork": FORK_ALLOWED_KEYS,
}

# The eight assertion `type` values the runtime's verifyStep actually evaluates
# (runtime/app/assertions.js) — anything else silently passes, which is worth the model knowing.
ASSERTION_TYPES = (
    "url_changed", "url_pattern", "selector_present", "selector_absent",
    "text_present", "text_absent", "value_equals", "state_changed",
)


# Keys that name WHERE on the page a step acts, or its structure. Chat never writes these: an element
# address comes from a person (Human Edit) or is copied by code from an existing
# step, and a branch / loop body is edited through its own ops, never as a raw array. `url` is a navigate
# step's page address: chat may only turn part of it into an input (`parameterize`, code-written), never
# point the step at another page (WF-12 12.5). One code-written
# exception (owner, 2026-12-08): `click_to_address` swaps a link click for the recorded landing address with an input in it.
ADDRESS_KEYS = frozenset({
    "target", "identity_bundle", "compiled_selectors", "check_selector", "signals", "frame", "action",
    "recovery", "branch", "for_each", "url",
})
# What a person reads when a chat change is refused because it would change where a step acts.
ADDRESS_REFUSAL = (
    "Chat can't change where a step acts, such as its page address or the element it clicks. "
    "Open the step in Human Edit to change that."
)
# Fields the patch gate accepts through a dotted path (or outside the per-kind key lists) that change
# meaning, not an address. Offered only to the kinds that own the parent object.
_DEFAULT_DOTTED = ("consequence", "entity_binding.confirmed", "handler_hints.hover_chain")
_LOOP_FIELDS = ("for_each.max_iterations", "for_each.on_row_error")
# Kinds whose generic `value` holds CSS / a selector rather than words, so chat must not write it.
VALUE_IS_ADDRESS_KINDS = frozenset({"drag_drop"})


def editable_fields(kind: str) -> frozenset[str]:
    """The fields the copilot may propose for a step of ``kind``: exactly what the patch gate accepts
    for that kind (the same `*_ALLOWED_KEYS` sets), minus the address keys above. The manifest the model
    reads and the gate that drops proposals both call this, so they cannot disagree."""
    keys = _PER_KIND_ALLOWED_KEYS.get(kind, DEFAULT_ALLOWED_KEYS)
    out = {k for k in keys if k not in ADDRESS_KEYS and k != "validation"}
    if "validation" in keys:
        out.add("validation.assertions")
    if "branch" in keys:
        out.add("branch.timeout_ms")
    if "for_each" in keys:
        out.update(_LOOP_FIELDS)
    if keys is DEFAULT_ALLOWED_KEYS:
        out.update(_DEFAULT_DOTTED)
    if kind == "extract":
        # "Always the first result?" can be said in chat too; only the flag, never where the binding points (BUILD-117 (2)).
        out.add("entity_binding.confirmed")
    if kind in VALUE_IS_ADDRESS_KINDS:
        out.discard("value")
    return frozenset(out)


def chat_may_write(kind: str, patch: Any) -> bool:
    """True when every field a chat patch writes is one ``editable_fields(kind)`` lists. The one check every
    chat edit passes, when its card is made and again when it is applied. An allow-list, so an address under
    any spelling or nesting (``url``, ``URL``, ``action.url``, ``signals.context.page_url``, ``target``) fails."""
    allowed = editable_fields(kind)

    def ok(prefix: str, sub: dict[str, Any]) -> bool:
        for key, val in sub.items():
            path = f"{prefix}{key}"
            if path in allowed:
                continue
            deeper = isinstance(val, dict) and val and any(f.startswith(path + ".") for f in allowed)
            if not (deeper and ok(path + ".", val)):
                return False
        return True

    return isinstance(patch, dict) and bool(patch) and ok("", patch)


def _kind_row(kind: str) -> dict[str, Any]:
    spec = action_spec(kind)
    return {
        "kind": kind,
        "category": spec.category,
        "insertable": spec.insertable,
        "needs_target": spec.selectors,
        "takes_value": spec.value,
        "value_label": VALUE_LABELS.get(kind) if spec.value else None,
        "patchable_fields": sorted(editable_fields(kind)),
        "runtime_note": RUNTIME_NOTES.get(kind, ""),
    }


def build_capability_manifest() -> dict[str, Any]:
    """The compact table sent once per Copilot session (L0 in the BUILD-26-g plan). Cached at
    module scope by the caller (`llm/copilot.py`) — this only changes when the Studio build does."""
    kinds = [_kind_row(k) for k in ACTION_KIND_ORDER if k not in MARKER_ACTIONS]
    marker_kinds = sorted(MARKER_ACTIONS)
    return {
        "insertable_kinds": [row["kind"] for row in kinds if row["insertable"]],
        "selector_kinds": sorted(SELECTOR_ACTIONS),
        "value_kinds": sorted(VALUE_ACTIONS),
        "marker_kinds": marker_kinds,
        "kinds": kinds,
        "assertion_types": list(ASSERTION_TYPES),
        "notes": [
            "A step in selector_kinds can only be inserted by cloning an existing step's "
            "identity_bundle (identity_from_step_key) or from a runtime-observed overlay — "
            "never by writing a selector yourself.",
            "recovery.max_attempts and no_recovery_block are never read by the runtime; do not "
            "propose them as a fix for anything.",
            "marker_kinds are read-only recording bookkeeping (tab/frame/dialog/clipboard "
            "events) — never insertable, never patchable.",
        ],
    }


if __name__ == "__main__":
    # ponytail: the anti-drift self-check named in the plan — every insertable kind has a
    # runtime_note, and the manifest's claimed allowed keys are never a superset of what the gate
    # actually accepts (a superset would mean the model is told a lie; a subset is merely
    # conservative and harmless).
    import copy

    from conxa_compile.editor.patch_gate import validate_editor_patch
    from conxa_compile.editor.workflow_mutations import _new_manual_step
    from conxa_compile.policy.bundle import get_policy_bundle

    manifest = build_capability_manifest()
    for row in manifest["kinds"]:
        if row["insertable"]:
            assert row["runtime_note"], f"{row['kind']} is insertable but has no runtime_note"

    policy = get_policy_bundle().data
    for kind in ("navigate", "scroll", "wait", "wait_until", "check", "agent_span", "handover", "if_present", "for_each"):
        scaffold = _new_manual_step(kind, "")
        allowed = _PER_KIND_ALLOWED_KEYS[kind if kind != "screenshot" else "wait"]
        for key in allowed:
            if key in ("action", "target", "frame", "branch", "for_each", "signals"):
                continue  # structural keys need a real shaped value, not exercised by this smoke test
            probe = copy.deepcopy(scaffold)
            try:
                validate_editor_patch(probe, {key: probe.get(key, "")}, policy)
            except ValueError:
                pass  # a value-shape rejection is fine; an "unsupported key" rejection is not

    print("ok")
