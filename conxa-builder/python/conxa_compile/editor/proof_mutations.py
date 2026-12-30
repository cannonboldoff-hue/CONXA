"""How a step is proven to have worked: confirmed, typed and calibrated completion checks."""

from __future__ import annotations

from typing import Any

from conxa_compile.compiler.step_key import step_keys
from conxa_compile.editor.step_path import (
    StepPathError, get_nested_step, parse_nested_step_path, with_nested_step,
)


def confirm_effect(document: dict[str, Any], step_index: int) -> dict[str, Any]:
    """The author said, in plain words, that the step's completion checks are how they know it worked
    (Proof of Done). Marks the support checks that prove the work finished as ``confirmed``. Code only: chat
    never writes a check, it only agrees to the ones the compiler built from the recording."""
    from conxa_compile.compiler.effects import _finish_checks

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    validation = dict(step.get("validation") or {})
    effect = validation.get("effect")
    if not isinstance(effect, dict):
        raise ValueError("step_has_no_effect")
    live = {id(c) for c in _finish_checks(effect)}
    checks = [dict(c, confirmed=True) if id(c) in live else dict(c) for c in effect.get("checks") or []]
    validation["effect"] = {**effect, "checks": checks}
    step["validation"] = validation
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


def _with_typed_check(step: dict[str, Any], clean: list[str]) -> dict[str, Any]:
    validation = dict(step.get("validation") or {})
    effect = dict(validation.get("effect") or {})
    checks = [dict(c) for c in effect.get("checks") or []]
    if not any((c.get("probe") or {}).get("type") == "new_text" and (c.get("probe") or {}).get("words") == clean for c in checks):
        # Before the failure signal, which stays last: it is a veto that beats any good news.
        at = next((i for i, c in enumerate(checks) if c.get("role") == "veto"), len(checks))
        ids = {str(c.get("id") or "") for c in checks}
        n = len(checks) + 1
        while f"c{n}" in ids:
            n += 1
        checks.insert(at, {"id": f"c{n}", "rung": "completed", "witness": "renderer", "role": "support",
                           "probe": {"type": "new_text", "words": clean}, "plain": f"the app says “{' '.join(clean)}”",
                           "confirmed": True, "source": "typed"})
    validation["effect"] = {**effect, "checks": checks}
    step["validation"] = validation
    return step


def add_typed_proof(document: dict[str, Any], step_index: int, words: list[str], body_path: str | None = None) -> dict[str, Any]:
    """The author typed words they see on the screen once a step that cannot be undone has worked ("Created Task").
    Built by code from those words alone (owner, 2026-12-11): a ``new_text`` completion check the author has agreed to
    (``confirmed``), so the step's proof is no longer a guess. No model, no selector. Words already checked are not added twice.
    ``body_path`` (a step_path body route, e.g. ``outcome_fork.states[0].options[1].steps[0]``) puts the check on a step
    inside a popup option or loop body (EZ-70c); None puts it on the top-level step."""
    clean = [w for w in dict.fromkeys(str(w).lower() for w in words) if w][:12]
    if not clean:
        raise ValueError("no_words")
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    if body_path:
        try:
            nested = parse_nested_step_path(body_path)
            if nested is None:
                raise ValueError("step_not_found")
            step = with_nested_step(step, nested, _with_typed_check(get_nested_step(step, nested), clean))
        except StepPathError as exc:
            raise ValueError(exc.code) from exc
    else:
        step = _with_typed_check(step, clean)
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


# The basis written when the author unticked a completion check: never a check id, so it is never read as a test run's.
AUTHOR_UNTICKED = "author_unticked"


def widen_read_to_rows(document: dict[str, Any], step_index: int, *, whole_list: bool = False) -> dict[str, Any]:
    """The author said the heading a read step captured was only the title of a table or list ("the table under it").
    The step keeps its target and output name and now reads every row of the nearest table or list after that heading
    (``extract.below_heading``, read by ``page_scripts.readRows``). Code only; asked from the person's answer in Clarify,
    never from a model. Only a text read of a heading or a word or two may be widened.

    ``whole_list``: the read was one item of a repeated list (one search result) and the person meant the whole list
    (BUG-04). The runtime then finds the list by its rows' own selector (``extract.rows_selector``, the recorded row
    binding's container) and never looks for the one recorded item, which is not there on the next search."""
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    action = step.get("action")
    name = str(action if isinstance(action, str) else (action or {}).get("action") or "")
    extract = step.get("extract") if isinstance(step.get("extract"), dict) else None
    if name != "extract" or extract is None or extract.get("shape") == "rows" or str(extract.get("source") or "text") != "text":
        raise ValueError("step_is_not_a_text_read")
    if whole_list:
        rows_selector = str((step.get("entity_binding") or {}).get("container_selector") or "")
        if not rows_selector:
            raise ValueError("no_list_found")
        step["extract"] = {"source": "text", "shape": "rows", "max_rows": 50, "whole_list": True, "rows_selector": rows_selector}
    else:
        step["extract"] = {"source": "text", "shape": "rows", "max_rows": 50, "below_heading": True}
    # The step's name says what it now does, not "Read one result" (UX-58).
    step["semantic_description"] = "Read the whole list" if whole_list else "Read the table or list"
    signals = dict(step.get("signals") or {})
    signals["extract_hint"] = {"rows": True, "label": str((signals.get("extract_hint") or {}).get("label") or "")[:60]}
    step["signals"] = signals
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


def keep_heading_read(document: dict[str, Any], step_index: int) -> dict[str, Any]:
    """The author said the heading a read step captured is the value they want ("Yes, show it", BUG-31): a page that has
    only that heading (a "New Window" page) is a real answer, so the runtime must not call it "only the title". Code only,
    from the person's answer in Clarify. Only a text read may carry it."""
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    action = step.get("action")
    name = str(action if isinstance(action, str) else (action or {}).get("action") or "")
    extract = step.get("extract") if isinstance(step.get("extract"), dict) else None
    if name != "extract" or extract is None or extract.get("shape") == "rows":
        raise ValueError("step_is_not_a_text_read")
    step["extract"] = {**extract, "heading_ok": True}
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


def retire_effect(document: dict[str, Any], step_index: int) -> dict[str, Any]:
    """The author unticked a step's completion checks in "How can we tell it worked?" (BUILD-103 (2)): they no longer
    count. Written as the dead mark every reader already honours (``effects._dead``, the runtime's ``effect_probes`` /
    ``result_probes`` / ``run/prove.js``), so no proof path can still lean on one. Only the person's untick calls this; a step
    left with nothing to prove it ends "couldn't confirm", never a pass. Code only, the opposite of ``confirm_effect``."""
    from conxa_compile.compiler.effects import _finish_checks

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    if step_index < 0 or step_index >= len(steps):
        raise ValueError("step_index_out_of_range")
    step = dict(steps[step_index])
    validation = dict(step.get("validation") or {})
    effect = validation.get("effect")
    if not isinstance(effect, dict):
        raise ValueError("step_has_no_effect")
    live = {id(c) for c in _finish_checks(effect)}
    checks = [dict(c, confirmed=False, calibrated=False, calibration_basis=[AUTHOR_UNTICKED]) if id(c) in live else dict(c)
              for c in effect.get("checks") or []]
    validation["effect"] = {**effect, "checks": checks}
    # The compiler's stand-in "the page changes" goes with them: unticking must not leave a check behind (T-BUG-30).
    if isinstance(validation.get("assertions"), list):
        validation["assertions"] = [a for a in validation["assertions"] if not (isinstance(a, dict) and a.get("type") == "state_changed")]
    step["validation"] = validation
    steps[step_index] = step
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc


def calibrate_effects(document: dict[str, Any], observed_by_key: dict[str, dict[str, str]]) -> tuple[dict[str, Any], int]:
    """Apply what a PASSING test run showed to the steps' effects: ``{step_key: {check_id: answer}}``. Returns the new
    document and how many steps changed. A step whose key is not found, or that has no effect, is left alone."""
    from conxa_compile.compiler.effects import calibrate_effect

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        return doc, 0
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    keys = step_keys([s if isinstance(s, dict) else {} for s in steps])
    changed = 0
    for i, key in enumerate(keys):
        observed = observed_by_key.get(key)
        step = steps[i]
        effect = (step.get("validation") or {}).get("effect") if isinstance(step, dict) else None
        if not observed or not isinstance(effect, dict):
            continue
        new_effect = calibrate_effect(effect, observed)
        if new_effect != effect:
            step = dict(step)
            step["validation"] = {**(step.get("validation") or {}), "effect": new_effect}
            steps[i] = step
            changed += 1
    block["steps"] = steps
    skills[0] = block
    doc["skills"] = skills
    return doc, changed
