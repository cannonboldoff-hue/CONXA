"""Rules that make a step follow the run's own values: typed, pasted, picked and searched items."""

from __future__ import annotations

import json
import re
from typing import Any

from conxa_compile.compiler.action_semantics import file_version
from conxa_compile.compiler.build_common import _TYPED_ACTIONS, _step_action_name
from conxa_compile.compiler.entity_binding import _NON_IDENTIFYING_TOKENS, _outer_role, row_holds_only_inside
from conxa_compile.compiler.second_opinion import rename_binding_in_step
from conxa_compile.compiler.step_key import step_keys
from conxa_core.models.skill_spec import SkillStep, ValidationBlock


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
    can check, just before sending, that each still holds what was typed (runtime/app/run/typed_boxes.js::checkTypedBoxes). A box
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
    one row containing the input"; none or several fail at run time (resolution/rows.js::entityRoots). Code only, no model.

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
    from conxa_compile.editor.parameterize import _template_assertion_targets  # noqa: PLC0415 -- editor imports the compiler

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
    from conxa_compile.editor.parameterize import (  # noqa: PLC0415 -- editor imports the compiler
        _scrub_recorded_echoes, _template_assertion_targets, _templated_click_step,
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
