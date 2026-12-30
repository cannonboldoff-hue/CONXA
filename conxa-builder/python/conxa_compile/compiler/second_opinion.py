"""Apply the second-opinion pass's findings to the compiled steps (BUILD-25).

The pass (llm/workflow_semantics.py) looks at the whole workflow at once and
decides four things no per-step rule can decide correctly. This module is what
writes those decisions into the steps, so a reviewer opening Human Review sees
finished work rather than a list of chips to approve.

  rename_binding        {{email_2}}          -> {{sender_email}}
  parameterize_literal  "INV-2024-0891"      -> {{reference_number}}
  label_phase           step.phase           -> login|navigate|act|verify|cleanup
  suggest_optional      (suggestion only; the person's answer decides, see below)
  suggest_assertion     (nothing)            -> an advisory validation.assertions entry
  flag_noise            a no-op step         -> removed from `steps`, archived (see below)

What this module deliberately does NOT touch: selectors, identity bundles,
compiled_selectors, wait_for/success_conditions, frame/tab chains, or anything
else describing *how* an element is found. CLAUDE.md's "LLM does not write
selector strings on the primary compile path" invariant is intact —
suggest_assertion may only append a text/URL/state Assertion (never a
selector-bearing type) and always forces required=False, so a wrong one can
never halt a run. flag_noise is the pass's one destructive kind; see
archive_flagged_steps below for why it archives rather than deletes.

Human Review is the gate. Every field written here is one a reviewer can edit
in Human Edit, and nothing marks it as machine-written — an applied rename is
indistinguishable from one the fixed rules produced, by design.

`suggest_optional` is NOT applied here: a branch step compiles only from an
observed state plus the person's own answer (EZ-76). The model's suggestion is
dropped, the recorder's hint stays, and the build asks "does it appear every
time, or only sometimes?"; editor/popup_mutations.py::confirm_optional_interstitial
then builds the branch through build_try_dismiss_from_hint below.
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any

from conxa_core.models.skill_spec import Assertion, SkillStep

from conxa_compile.compiler.action_policy import no_recovery_block
from conxa_compile.compiler.step_key import step_keys
from conxa_compile.editor.action_registry import is_marker_action
from conxa_compile.editor.placeholder_grammar import PLACEHOLDER_RE

TRY_DISMISS_INTENT = "try_dismiss_interstitial"


def rewrite_placeholder(value: Any, old: str, new: str) -> Any:
    """Rewrite {{old}} -> {{new}} wherever it appears in a step value.

    Not an equality check: a mixed value like "prefix {{name}}" would otherwise
    keep {{name}} while its binding became something else — a value/binding
    mismatch (audit finding L-2). Optional inner whitespace matches the
    placeholder grammar. Non-string values pass through untouched.
    """
    if not isinstance(value, str) or not old:
        return value
    return re.sub(r"\{\{\s*" + re.escape(old) + r"\s*\}\}", f"{{{{{new}}}}}", value)


def rename_binding_in_step(step: SkillStep, old: str, new: str) -> None:
    """Rename one input everywhere this step names it: its value and its checks. A check left on the old name
    can never hold once the value is renamed (WF-3 Leg A: the second search box typed {{add_2}} and checked {{add}})."""
    step.value = rewrite_placeholder(step.value, old, new)
    validation = getattr(step, "validation", None)
    for a in (validation.assertions if validation else None) or []:
        a.target = rewrite_placeholder(a.target, old, new)
        a.expected = rewrite_placeholder(a.expected, old, new)


def popup_fingerprint(said: Any) -> str:
    """The popup a recorded close was made in, title and text without the numbers in them, as a fingerprint: the words are
    never shipped. Mirrors runtime/app/popups/dismiss_patterns.js::popupFingerprint. "" when the recording did not see one."""
    if not isinstance(said, dict) or not (said.get("title") or said.get("message")):
        return ""
    words = re.sub(r"[0-9\s]+", "", f"{said.get('title') or ''}|{said.get('message') or ''}")
    return hashlib.sha256(words.encode("utf-8")).hexdigest()


def build_try_dismiss_from_hint(primary_selector: str, popup: str = "") -> dict[str, Any]:
    """The try_dismiss shape a recorder optional_hint converts into.

    Its only candidate is the button the person pressed. The popup's own box is never one: a click on the box lands
    on whatever is in its middle (owner, 2026-12-26). ``popup`` (popup_fingerprint) says which popup it may close; without
    it a run closes none and leaves the popup to a person. Returns plain data so both callers can apply it in their own
    shape — the compiler onto a SkillStep model, the editor onto a saved step dict.
    """
    button = str(primary_selector or "").strip()
    return {
        "intent": TRY_DISMISS_INTENT,
        "branch": {"candidates": [button] if button else [], "timeout_ms": 1000, **({"popup": popup} if popup else {})},
        "recovery": no_recovery_block(TRY_DISMISS_INTENT),
    }


_GENERIC_INPUT_NAMES = frozenset({"text", "number", "value", "input", "field", "item", "record_name", "page_address", "date", "date_time"})


def _is_made_up_input_name(name: str) -> bool:
    """A de-duplicated name (``email_2``) or a generic fallback: the cases where code had no label to name it from."""
    return bool(re.search(r"_\d+$", name)) or name in _GENERIC_INPUT_NAMES


def _apply_one(step: SkillStep, kind: str, current: str, proposed: str) -> bool:
    """Write one finding onto one step. Returns whether anything changed."""
    if kind == "rename_binding":
        # An input named from the field's own label or placeholder is named by code and stays: the same recording
        # must give the same input names on every compile (BUILD-97). Only a name code had to make up may be reworded.
        if not step.input_binding or not _is_made_up_input_name(step.input_binding):
            return False
        rename_binding_in_step(step, step.input_binding, proposed)
        step.input_binding = proposed
        return True

    if kind == "parameterize_literal":
        # Only ever freezes a recorded LITERAL into a variable — never re-points a value that
        # already holds a placeholder. `input_binding` alone doesn't catch every such case:
        # upload_binding.py deliberately writes {{downloaded_file}} into `value` while setting
        # input_binding to None (a download-populated placeholder must never become a
        # user-facing input), which the old `step.input_binding or ...` guard read as "unbound"
        # and clobbered — the exact bug this comment used to describe without enforcing.
        # A read-a-value step's `value` is the name of what it reads, not something typed: made an input, the person
        # was asked to supply the price the step was meant to read (WF-4 Leg C).
        if (
            step.input_binding
            or step.extract
            or not isinstance(step.value, str)
            or not step.value
            or PLACEHOLDER_RE.search(step.value)
        ):
            return False
        step.input_binding = proposed
        step.value = f"{{{{{proposed}}}}}"
        return True

    if kind == "label_phase":
        step.phase = proposed
        return True

    # `suggest_optional` is deliberately not applied (owner, 2026-12-17, EZ-76): the model only suggests, and only the
    # person's answer to "how often should this happen?" makes a step optional
    # (editor/popup_mutations.py::confirm_optional_interstitial). The recorder's hint, or this mark on a step the
    # recorder saw nothing special about, stays on the step so that question is asked (conversation/clarify.py, "popup").
    if kind == "suggest_optional":
        if not step.optional_hint and str((step.action or {}).get("action") or "") in ("click", "dblclick"):
            step.signals.setdefault("semantic", {})["maybe_not_every_time"] = True
        return False

    if kind == "suggest_assertion":
        try:
            parsed = json.loads(proposed)
        except (ValueError, TypeError):
            return False
        if not isinstance(parsed, dict):
            return False
        # A check that the address changes belongs only on the step that changed it: one the recording saw leave its
        # address, or a navigate. On the typing before an Enter it fails every run once ticked (BUILD-117 (6)).
        if str(parsed.get("type") or "") in ("url_changed", "url_pattern"):
            before, after = ((step.state.get(k) or {}).get("url") for k in ("before", "after"))
            act = step.action.get("action") if isinstance(step.action, dict) else step.action
            if act != "navigate" and not (before and after and before != after):
                return False
        new_assertion = Assertion(
            type=str(parsed.get("type") or ""),
            target=str(parsed.get("target") or ""),
            required=False,  # advisory only — a wrong call here can never halt a run
        )
        if any(
            a.type == new_assertion.type and a.target == new_assertion.target
            for a in step.validation.assertions
        ):
            return False  # idempotent: already have this exact check (e.g. across recompiles)
        step.validation = step.validation.model_copy(
            update={"assertions": [*step.validation.assertions, new_assertion]}
        )
        return True

    return False


def apply_second_opinion(steps: list[SkillStep], findings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Write every finding that maps onto a real step, returning the subset
    actually applied (the compile-report audit record). Findings arrive keyed on
    step_key, already validated by llm/workflow_semantics.py — this only guards
    the shape mismatches that validation can't see (a rename on a step with no
    binding, an optional conversion on a step whose hint is gone)."""
    if not findings:
        return []
    by_key = dict(zip(step_keys(steps), steps))
    applied: list[dict[str, Any]] = []
    for item in findings:
        step = by_key.get(str(item.get("step_key") or ""))
        if step is None:
            continue
        if _apply_one(
            step,
            str(item.get("kind") or ""),
            str(item.get("current") or ""),
            str(item.get("proposed") or ""),
        ):
            applied.append(item)
    return applied


def apply_effect_judgements(steps: list[SkillStep], effects: list[dict[str, Any]]) -> int:
    """Write the model's "can this be undone?" judgement onto each step it names, as meaning only
    (``signals.semantic.effect_judgement``; never a target, selector, wait or address). Code reads it through
    action_semantics.judged_irreversible. Returns how many steps were judged."""
    by_key = dict(zip(step_keys(steps), steps))
    written = 0
    for item in effects or []:
        step = by_key.get(str(item.get("step_key") or ""))
        if step is None:
            continue
        semantic = step.signals.setdefault("semantic", {}) if isinstance(step.signals, dict) else None
        if semantic is None:
            continue
        previous = semantic.get("effect_judgement") if isinstance(semantic.get("effect_judgement"), dict) else {}
        judgement = {k: item[k] for k in ("reversible", "kind", "confidence", "reason") if k in item}
        if previous.get("person"):
            judgement["person"] = previous["person"]  # a person's answer is never replaced by a rebuild's judgement
        semantic["effect_judgement"] = judgement
        written += 1
    return written


def popup_option_steps(step: SkillStep) -> list[dict[str, Any]]:
    """The presses inside a popup step's options (plain dicts: outcome_fork.py dumps them)."""
    fork = step.outcome_fork if isinstance(step.outcome_fork, dict) else {}
    return [s for state in fork.get("states") or [] for o in state.get("options") or [] for s in o.get("steps") or []
            if isinstance(s, dict)]


_CHECKED_ACTIONS = frozenset({"click", "dblclick", "dialog_accept", "keyboard_shortcut"})


def _name(step: dict[str, Any]) -> str:
    action = step.get("action")
    return str((action.get("action") if isinstance(action, dict) else action) or "")


def _panel_opened(steps: list[SkillStep], i: int) -> str:
    """The heading of the embedded page the person went on in, when nothing before this press was done in it: the press
    brought it up, so the requests that loaded it follow the press (PG-38, HubSpot's "Add"). "" when there is none."""
    def frame(s: SkillStep) -> tuple[str, ...]:
        return tuple(f.url_pattern or f.url or "" for f in s.identity_bundle.frame_chain or [])

    after = next((s for s in steps[i + 1:] if not is_marker_action(_name({"action": s.action}))), None)
    if after is None or (after.tab or {}).get("id") != (steps[i].tab or {}).get("id"):
        return ""
    there = frame(after)
    if not any(there) or any(frame(s) == there for s in steps[: i + 1]):
        return ""
    return str(after.identity_bundle.fingerprint.section_heading or "")[:80]


def check_effects(steps: list[SkillStep]) -> int:
    """A second, narrow question to the model (owner, 2026-12-17): "does this press create, send, pay, delete or save
    anything?" Asked about a press it first judged undoable although the recording shows a form post, a request or a
    box, and about every press inside a popup's options, which the first pass never sees. A yes, "unsure" or no answer
    means it cannot be undone. Meaning only; a person's own answer is never touched. Returns how many were written."""
    asked: list[tuple[dict[str, Any], dict[str, Any], bool]] = []  # (signals, what is sent, first judged undoable)
    for i, step in enumerate(steps):
        for body, popup in [(None, False), *((b, True) for b in popup_option_steps(step))]:
            signals = body.setdefault("signals", {}) if popup else step.signals
            if not isinstance(signals, dict) or _name(body if popup else {"action": step.action}) not in _CHECKED_ACTIONS:
                continue
            semantic = signals.get("semantic") or {}
            judgement = semantic.get("effect_judgement") or {}
            facts = signals.get("click_facts") or {}
            if judgement.get("person") or (not popup and (judgement.get("reversible") is not True or not facts)):
                continue
            fp = (body.get("identity_bundle") or {}).get("fingerprint") or {} if popup else step.identity_bundle.fingerprint
            text = fp.get("inner_text") or fp.get("aria_label") if popup else fp.inner_text or fp.aria_label
            item = {"ref": str(len(asked)), "button": str(text or "")[:120],
                    "intent": str((body if popup else {"intent": step.intent}).get("intent") or ""), **facts}
            if not popup and (panel := _panel_opened(steps, i)):
                item["opened"] = panel
            asked.append((signals, item, not popup))
    if not asked:
        return 0
    from conxa_compile.llm.openapi_client import check_step_effects

    answers = check_step_effects([item for _, item, _ in asked])
    written = 0
    for signals, item, was_judged in asked:
        answer = answers.get(item["ref"]) or {}
        undoable = answer.get("changes") == "no"
        if not was_judged and not answer:
            continue  # nothing came back and no one judged it: the word rules for unjudged steps still hold
        if was_judged and undoable:
            continue  # the first judgement stands
        semantic = signals.setdefault("semantic", {})
        semantic["effect_judgement"] = {"reversible": undoable, "kind": "other", "confidence": 0.9,
                                        "reason": str(answer.get("reason") or "could not be checked")[:200]}
        written += 1
    return written


def _step_causes_observed_effect(steps: list[SkillStep], i: int) -> bool:
    """True when the step at index i is immediately followed (past pure
    navigation markers) by a download or a file-chooser upload — the two
    shapes where a click's job is to trigger something invisible on the page
    itself. This mirrors build_review.py::_next_effect_cause exactly, but is
    recomputed here from the real `steps` list rather than trusted from the
    review payload's "causes" field: this is the pass's one destructive kind,
    so the invariant belongs where it cannot be bypassed by a stale/absent
    context field or a model that ignored the prompt. The compiler must never
    delete the step that causes an observed side effect."""
    for j in range(i + 1, len(steps)):
        name = steps[j].action.get("action") if isinstance(steps[j].action, dict) else steps[j].action
        if is_marker_action(name) and name in {"tab_open", "popup", "tab_switch", "frame_enter", "frame_exit"}:
            continue
        return name == "download_observed" or name in {"upload", "upload_intent"}
    return False


def _page_moved_on_after(steps: list[SkillStep], i: int) -> bool:
    """True when the next step on the same tab was recorded on a different page and no navigate of the person's own
    sits between them: the page moved on after step i, so the recorder's "no effect" for it was never observed (a
    Search click whose results page loaded after the recorder looked, WF-4 Leg C)."""
    def page_url(s: SkillStep) -> str:
        return str(((s.signals or {}).get("context") or {}).get("page_url") or "")

    def tab(s: SkillStep) -> str:
        return str((s.tab or {}).get("id") or "")

    here = page_url(steps[i])
    for later in steps[i + 1:]:
        name = later.action.get("action") if isinstance(later.action, dict) else later.action
        if is_marker_action(name) or tab(later) != tab(steps[i]):
            continue
        there = page_url(later)
        return name != "navigate" and bool(here and there) and there != here
    return False


def archive_flagged_steps(
    steps: list[SkillStep], findings: list[dict[str, Any]], *, keep_sequences: set[Any] | None = None,
) -> tuple[list[SkillStep], list[dict[str, Any]]]:
    """Remove every step a validated flag_noise finding matched, archiving each
    one in full rather than discarding it.

    This is the pass's one destructive kind, and the only BUILD-25 kind that
    changes the *shape* of `steps` rather than a field on one step — a wrong
    call here would otherwise permanently lose a step's IdentityBundle (only
    ever produced from a DOM snapshot at record time). Archiving instead of
    deleting makes it reversible: the removed step is saved in full under
    compile_report["archived_steps"] (never shipped to the customer pack —
    skill_package_builder_saved_skill.py only copies from the *returned*,
    filtered `steps`), so a person can restore one later if the compiler was
    wrong. Intentionally not folded into apply_second_opinion/_apply_one,
    which assume a 1:1 walk over unchanged-length `steps`.

    Refuses any finding whose step triggers an observed download or opens a
    file-chooser upload (_step_causes_observed_effect): such a click leaves
    post_condition_effect at "none" by design (the page itself doesn't
    visibly react), which is exactly the evidence flag_noise otherwise reads
    as "did nothing" — a real bug this caught (see TODO.md).
    """
    flagged = {
        str(f.get("step_key") or ""): f for f in findings if f.get("kind") == "flag_noise"
    }
    if not flagged:
        return steps, []
    kept: list[SkillStep] = []
    archived: list[dict[str, Any]] = []
    keys = step_keys(steps)
    for i, (step, key) in enumerate(zip(steps, keys)):
        finding = flagged.get(key)
        # An outcome fork has no page effect of its own to observe (its job is the branch it
        # takes), which is exactly what flag_noise reads as "did nothing". Never archive one.
        is_fork = (step.action.get("action") if isinstance(step.action, dict) else step.action) == "outcome_fork"
        is_fork = is_fork or step.handler_hints.new_tab  # its effect is on the tab it opens, which this page never shows
        # A step that changed the element a later step acts on (build_review.py::_element_changing_sequences) is what
        # makes that later step findable on a replay: never noise.
        changes_later = step.source_event is not None and step.source_event in (keep_sequences or set())
        if finding is None or is_fork or changes_later or _step_causes_observed_effect(steps, i) \
                or _page_moved_on_after(steps, i):
            kept.append(step)
            continue
        archived.append({
            "step_key": key,
            "step": step.model_dump(mode="json"),
            "category": str(finding.get("proposed") or ""),
            "why": str(finding.get("why") or ""),
        })
    return kept, archived


if __name__ == "__main__":
    assert rewrite_placeholder("prefix {{ name }} suffix", "name", "sender") == "prefix {{sender}} suffix"
    assert rewrite_placeholder("{{name}}", "name", "sender") == "{{sender}}"
    assert rewrite_placeholder(None, "name", "sender") is None
    assert rewrite_placeholder("{{other}}", "name", "sender") == "{{other}}"

    def _step(**kw: Any) -> SkillStep:
        return SkillStep(action={"action": "type"}, **kw)

    rename = _step(input_binding="email_2", value="{{email_2}}")
    literal = _step(value="INV-2024-0891")
    phase = _step()
    optional = _step(
        target={"primary_selector": "#cookie-ok"},
        optional_hint={"container_signal": ".cookie-banner"},
    )
    steps = [rename, literal, phase, optional]
    keys = step_keys(steps)
    applied = apply_second_opinion(
        steps,
        [
            {"step_key": keys[0], "kind": "rename_binding", "current": "email_2", "proposed": "sender_email"},
            {"step_key": keys[1], "kind": "parameterize_literal", "current": "INV-2024-0891", "proposed": "reference_number"},
            {"step_key": keys[2], "kind": "label_phase", "current": "", "proposed": "login"},
            {"step_key": keys[3], "kind": "suggest_optional", "current": "", "proposed": "true"},
            {"step_key": "not-a-real-key#1", "kind": "label_phase", "current": "", "proposed": "act"},
        ],
    )
    assert len(applied) == 3, applied   # suggest_optional is a suggestion only (EZ-76)
    assert rename.input_binding == "sender_email" and rename.value == "{{sender_email}}"
    assert literal.input_binding == "reference_number" and literal.value == "{{reference_number}}"
    assert phase.phase == "login"
    assert optional.action["action"] != "try_dismiss" and not optional.branch
    assert optional.optional_hint == {"container_signal": ".cookie-banner"}   # kept: the person is asked

    # Shape guard: nothing to rename; a suggestion never applies.
    leftovers = step_keys([phase, optional])
    assert (
        apply_second_opinion(
            [phase, optional],
            [
                {"step_key": leftovers[0], "kind": "rename_binding", "current": "", "proposed": "x"},
                {"step_key": leftovers[1], "kind": "suggest_optional", "current": "", "proposed": "true"},
            ],
        )
        == []
    )

    # suggest_assertion: appends an advisory (required=False) assertion; a
    # duplicate proposal is a no-op.
    asserted = _step()
    (akey,) = step_keys([asserted])
    proposal = json.dumps({"type": "text_present", "target": "Payment successful"})
    applied_assertion = apply_second_opinion(
        [asserted],
        [{"step_key": akey, "kind": "suggest_assertion", "current": "", "proposed": proposal}],
    )
    assert len(applied_assertion) == 1
    assert len(asserted.validation.assertions) == 1
    assert asserted.validation.assertions[0].type == "text_present"
    assert asserted.validation.assertions[0].required is False
    dup_applied = apply_second_opinion(
        [asserted],
        [{"step_key": akey, "kind": "suggest_assertion", "current": "", "proposed": proposal}],
    )
    assert dup_applied == []
    assert len(asserted.validation.assertions) == 1

    # archive_flagged_steps: removes the matched step, keeps the rest, and the
    # archived entry round-trips the full step.
    keep_a, drop_b, keep_c = _step(), _step(), _step()
    kept, archived = archive_flagged_steps(
        [keep_a, drop_b, keep_c],
        [
            {
                "step_key": step_keys([keep_a, drop_b, keep_c])[1],
                "kind": "flag_noise",
                "current": "",
                "proposed": "no_op_action",
                "why": "click had no observed effect",
            }
        ],
    )
    assert kept == [keep_a, keep_c]
    assert len(archived) == 1
    assert archived[0]["category"] == "no_op_action"
    assert archived[0]["step"]["action"] == {"action": "type"}

    print("ok")
