"""Turning a person's answer into the edits that carry it out."""

from __future__ import annotations

import json
import re
from typing import Any

from conxa_compile.compiler.input_binding import input_name
from conxa_compile.compiler.step_key import step_keys
from conxa_compile.conversation.clarify import _ORDINALS
from conxa_compile.conversation.completion_checks import (
    _before_typing, _must_be_proven, irreversible_without_proof,
)
from conxa_compile.conversation.page_evidence import (
    ALREADY_SHOWN, _GOAL_TYPES, _can_hold_checks, step_where_words_appear, typed_in_workflow,
    words_on_final_page,
)
from conxa_compile.conversation.step_naming import _action_name, _humanize, _quoted, _steps, step_name
from conxa_compile.editor.step_path import body_address, split_body_address
from conxa_core.models.step_identity import child_step_lists


def _replace_token(value: Any, token: str, literal: str) -> Any:
    if isinstance(value, str):
        return value.replace(token, literal)
    if isinstance(value, list):
        return [_replace_token(v, token, literal) for v in value]
    if isinstance(value, dict):
        return {k: _replace_token(v, token, literal) for k, v in value.items()}
    return value


def _restore_ops(doc: dict[str, Any], literals: dict[str, str]) -> list[dict[str, Any]]:
    """Put the recorded words back wherever a step names an input that stops being one: its value, every check on it
    (WF-3 A: a "the entry shows up" probe kept {{department_5}} alive) and its description (MD-07). One patch per step,
    each input's rewrite built on the one before: a check that names three inputs is one field, so three separate
    patches would each put back only their own (MD-07)."""
    steps = _steps(doc)
    ops: list[dict[str, Any]] = []
    for key, step in zip(step_keys(steps), steps):
        patch: dict[str, Any] = {}
        for binding, literal in literals.items():
            token = "{{" + binding + "}}"
            now = {**step, **patch}
            if step.get("input_binding") == binding and step.get("value") == token:
                patch["value"] = literal
            for field in ("validation", "semantic_description"):
                if token in str(now.get(field) or ""):
                    patch[field] = _replace_token(now[field], token, literal)
        if patch:
            ops.append({"op": "patch", "step_key": key, "patch": patch})
    return ops


def _plan_repeat_rows(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any], ops: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str]:
    suggestion = question.get("suggestion") or {}
    if answer.get("choice") == "list":
        ops.append({"op": "wrap_rows_loop", "suggestion": suggestion})
        return ops, f"Enters each row of a list it is given (starts with your {suggestion.get('count')})"
    # Keep every recorded value in the repeated steps (they are this question's, never asked as "values"), and in
    # any check elsewhere that names one (a last step's "first name appears"), or the input stays alive.
    steps = _steps(doc)
    keyed = list(zip(step_keys(steps), steps))
    start = next((i for i, (k, _) in enumerate(keyed) if k == suggestion.get("start_key")), None)
    literal_of: dict[str, str] = {}
    if start is not None:
        block_len = int(suggestion.get("block_len") or 0)
        for r, row in enumerate(suggestion.get("rows") or []):
            at = {int(c["offset"]): row.get(c["name"]) for c in suggestion.get("columns") or []}
            at.update({int(f["offset"]): f["value"] for f in suggestion.get("fixed") or []})
            for off, literal in at.items():
                i = start + r * block_len + off
                step = keyed[i][1] if i < len(keyed) else {}
                binding = str(step.get("input_binding") or "")
                if literal is not None and binding and step.get("value") == "{{" + binding + "}}":
                    literal_of[binding] = str(literal)
    ops.extend(_restore_ops(doc, literal_of))
    if literal_of:
        ops.append({"op": "drop_inputs", "ids": sorted(literal_of)})
    return ops, f"Always enters these same {suggestion.get('count')}"


def _plan_relative_date(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any], ops: list[dict[str, Any]], keys: list[str]) -> tuple[list[dict[str, Any]], str]:
    if answer.get("choice") == "relative":
        ops.append({"op": "set_date_offset", "step_key": keys[0], "days": int(question["days"])})
        if question.get("binding"):
            ops.append({"op": "drop_inputs", "ids": [question["binding"]]})
        return ops, "Worked out from the day it is used"
    if answer.get("choice") == "fixed_date":
        if question.get("binding") and question.get("recorded_value"):
            ops.extend(_restore_ops(doc, {question["binding"]: question["recorded_value"]}))
        elif question.get("recorded_value"):
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"value": question["recorded_value"]}})
        if question.get("binding"):
            ops.append({"op": "drop_inputs", "ids": [question["binding"]]})
        return ops, "Always the date you picked"
    # "Which of these change?" is asked first and may have fixed this date already: make it an input again.
    if question.get("binding"):
        token = "{{%s}}" % question["binding"]
        steps = _steps(doc)
        if any(key == keys[0] and str(steps[i].get("value") or "") != token for i, key in enumerate(step_keys(steps))):
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"value": token}})
    return ops, "Whoever uses it still fills it in"


def _plan_prefilled(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any], ops: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str]:
    selected = set(answer.get("selected") or [])
    # A name another input already has would silently share its value: each ticked dropdown gets a free one.
    taken = {str(r.get("id") or "").lower() for r in doc.get("inputs") or [] if isinstance(r, dict)}
    taken |= {m.lower() for m in re.findall(r"\{\{(\w+)\}\}", json.dumps(_steps(doc), default=str))}
    at: dict[Any, list[dict[str, Any]]] = {}
    said = []
    for it in question.get("items") or []:
        each_run = f"ask:{it['ref']}" in selected      # beats "always" when both are ticked
        if not (each_run or it["ref"] in selected):
            continue
        said.append(f"Asks for {it['label']} each time" if each_run
                    else f"Always sets {it['label']} to {_quoted(it['value'])}")
        extra: dict[str, Any] = {}
        if each_run:
            base = name = input_name(it["label"]) or "choice"
            n = 2
            while name in taken:
                name, n = f"{base}_{n}", n + 1
            taken.add(name)
            extra = {"input": name}
        for a in it["at"]:
            at.setdefault(a["event"], []).append({**a["picker"], **extra})
    if at:
        ops.append({"op": "add_shown_values", "at": [{"event": e, "pickers": p} for e, p in at.items()]})
    return ops, "; ".join(said) or "Left to the page"


def _plan_fork(question: dict[str, Any], answer: dict[str, Any], ops: list[dict[str, Any]], keys: list[str]) -> tuple[list[dict[str, Any]], str]:
    choice = str(answer.get("choice") or "")
    if choice not in {c["id"] for c in question.get("choices") or []}:
        return ops, "Nothing changed \u2014 that is not one of the choices"
    label = next((c["label"] for c in question.get("choices") or [] if c["id"] == choice), "")
    if choice == "always":
        ops.append({"op": "flatten_fork", "step_key": keys[0], "state_id": question.get("fork_state_id")})
        return ops, "A normal step: " + label.split(": ", 1)[-1]
    if choice.startswith("option:"):
        policy = {"mode": "auto", "option_id": choice[len("option:"):]}
        receipt = f"Always: {label}"
    elif choice == "by_input":
        policy = {"mode": "by_input", "input": question.get("input_name") or "on_popup"}
        receipt = "Whoever uses it decides each time"
    elif choice == "ask_human":
        policy = {"mode": "ask_human"}
        receipt = "Stops and asks a person"
    else:
        policy = {"mode": "stop"}
        receipt = "Stops completely"
    ops.append({"op": "set_fork_policy", "step_key": keys[0], "state_id": question.get("fork_state_id"), "policy": policy})
    return ops, receipt


def _plan_values(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any], ops: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str]:
    selected = set(answer.get("selected") or [])
    recorded: dict[str, str] = question.get("recorded") or {}
    fixed: list[str] = []
    steps = _steps(doc)
    for choice in question.get("choices") or []:
        binding = choice["id"]
        if binding in selected:
            continue
        if not recorded.get(binding):
            continue  # nothing to restore: leave it an input rather than guess a value
        fixed.append(binding)
    # A check written from the input ("the box holds {{tags}}") keeps the input alive: drop_inputs refuses an id
    # still referenced, so the answer "nothing changes" was silently not applied (WF-2 F).
    ops.extend(_restore_ops(doc, {b: recorded[b] for b in fixed}))
    if fixed:
        drop: dict[str, Any] = {"op": "drop_inputs", "ids": fixed}
        # A row named by the input (compiler/entity_binding.py) is named by the recorded value again.
        rows = {b: recorded[b] for b in fixed if any(isinstance(st.get("entity_binding"), dict)
                                                     and "{{" + b + "}}" in str(st["entity_binding"].get("identifier") or "")
                                                     for st in steps)}
        if rows:
            drop["literals"] = rows
        ops.append(drop)
    kept = [c["label"] for c in question.get("choices") or [] if c["id"] in selected]
    return ops, (", ".join(kept) if kept else "Nothing changes — everything stays as you recorded")


def _plan_done_when(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any], ops: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str]:
    selected = set(answer.get("selected") or [])
    custom = str(answer.get("custom_text") or "").strip()[:120]
    by_step: dict[str, dict[int, bool]] = {}
    # New text checks for ticked inputs: (step key the words appeared after, or None to put it at the end, check).
    pending: list[tuple[str | None, dict[str, Any]]] = []
    not_proof: list[str] = []  # ticked inputs whose words the workflow types elsewhere too (EZ-64)
    for cid in sorted(selected):
        if cid.startswith("effect:"):
            # Agreeing to the completion checks the compiler built from the recording (Proof of Done).
            ops.append({"op": "confirm_effect", "step_key": cid[len("effect:"):]})
            continue
        if cid.startswith("input:"):
            iid = cid[len("input:"):]
            declared = {str(i.get("id")) for i in doc.get("inputs") or [] if isinstance(i, dict)}
            # Fixed by a later answer: check the recorded words. An input that no longer exists would be required
            # by the built workflow while the person is told it has none (WF-3 A: {{search_term_2}}).
            target = "{{" + iid + "}}" if iid in declared else str((question.get("recorded") or {}).get(iid) or "")
            if target and typed_in_workflow(doc, str((question.get("recorded") or {}).get(iid) or ""), skip=iid):
                not_proof.append(iid)
                target = ""
            if target:
                # The words belong on the step that brought them up (a modal's values are gone by the last
                # click that closes it); the end only when there is no recording to read.
                where = step_where_words_appear(doc, str((question.get("recorded") or {}).get(iid) or ""))                         if (question.get("recorded") or {}).get(iid) else None
                # Never before the input is typed: then it is checked at the end (EZ-23).
                if where in (order := step_keys(_steps(doc))) and _before_typing(_steps(doc), order.index(where), "{{" + iid + "}}"):
                    where = None
                if where not in ("", ALREADY_SHOWN):
                    pending.append((where, {"type": "text_present", "target": target, "required": True}))
            continue
        key, _, idx = cid.rpartition("#")  # step keys may contain "#" themselves
        by_step.setdefault(key, {})[int(idx)] = True
    # A completion check the person unticked is retired, as an unticked assertion is below (BUILD-103 (2)): it no
    # longer counts toward proving the step, nor is it listed as one. Only the person's own untick does this; a
    # default the harness assumed retires nothing.
    if not answer.get("assume"):
        ops.extend({"op": "retire_effect", "step_key": str(c["id"])[len("effect:"):]}
                   for c in question.get("choices") or [] if str(c.get("id") or "").startswith("effect:")
                   and c["id"] not in selected)
    steps = _steps(doc)
    keyed = dict(zip(step_keys(steps), steps))
    top_keys = list(keyed)
    # A step inside a popup option or loop body is named by its body address (the parent's key and its path), so a
    # check can be placed on it; only a top-level step can be "the end".
    for parent_key in top_keys:
        for suffix, body in child_step_lists(keyed[parent_key]):
            for j, child in enumerate(body):
                if isinstance(child, dict):
                    keyed[body_address(parent_key, f"{suffix}[{j}]")] = child
    # "What you see at the end" belongs on the last step that can hold a check: a trailing scroll, a
    # download/tab marker or a decision step cannot, and the patch gate would refuse it.
    end_key = next((k for k in reversed(top_keys) if _can_hold_checks(keyed[k])), None)
    # Typed words go on the step that brought them up on screen while recording; only words no saved page shows
    # are checked at the end, and the receipt says so.
    custom_key = (step_where_words_appear(doc, custom) if custom else None)
    already = custom_key == ALREADY_SHOWN or (bool(custom) and typed_in_workflow(doc, custom))
    custom_key = None if already else custom_key
    custom_unseen = custom_key == ""
    custom_key = custom_key or end_key
    # Words that show only after a popup's answer cannot be checked: a decision step holds no checks, and the step
    # before it runs before the answer (WF-4 Leg A: "Successfully Deleted" after "Yes, Delete").
    order = top_keys
    after_fork = bool(custom) and custom_unseen and custom_key in order and any(
        _action_name(keyed[k]) == "outcome_fork" for k in order[order.index(custom_key) + 1:])
    if after_fork:
        custom_key = None
    extra_by_step: dict[str, list[dict[str, Any]]] = {}
    for where, check in pending:
        key = where or end_key
        if key:
            extra_by_step.setdefault(key, []).append(check)
            by_step.setdefault(key, {})
    if already:
        custom_key = None
    if custom and custom_key:
        by_step.setdefault(custom_key, {})
    # A check that was offered and left unticked is retired: it is gone from the step, not kept as an advisory
    # check the run still evaluates (BUILD-91 (2)). A check can be added back in Human Edit.
    offered: dict[str, set[int]] = {}
    for c in question.get("choices") or []:
        cid = str(c.get("id") or "")
        if answer.get("assume") or cid.startswith(("effect:", "input:")) or "#" not in cid:
            continue
        key, _, idx = cid.rpartition("#")
        if idx.isdigit() and cid not in selected:
            offered.setdefault(key, set()).add(int(idx))
    for key in offered:
        by_step.setdefault(key, {})
    for key, idxs in by_step.items():
        step = keyed.get(key)
        if step is None or not _can_hold_checks(step):
            continue  # a question asked before EZ-22 may still carry a scroll's check
        assertions = [dict(a) for a in (step.get("validation") or {}).get("assertions") or []]
        for j in idxs:
            if j < len(assertions):
                assertions[j]["required"] = True
        ticked = [assertions[j] for j in idxs if j < len(assertions)]  # before retiring shifts the positions
        # Where the step landed is kept, still unticked (it can never fail a run): the runtime reads it to tell a
        # recorded "Log out" from a sign-in that expired (run/sign_in.js::landedAsRecorded, BUILD-117 (10)).
        retired = {j for j in offered.get(key, set()) if j < len(assertions) and not assertions[j].get("required")
                   and assertions[j].get("type") != "url_pattern"}
        assertions = [a for j, a in enumerate(assertions) if j not in retired]
        added = []
        for check in [*extra_by_step.get(key, []), *([{"type": "text_present", "target": custom, "required": True}]
                                                     if custom and key == custom_key else [])]:
            same = next((a for a in assertions + added
                         if (a.get("type"), a.get("target")) == (check["type"], check["target"])), None)
            if same is None:
                added.append(check)
            else:   # the step already has this check: it now counts, never twice (MD-38)
                same["required"] = True
                ticked.append(same)
        assertions += added
        # What was ticked or typed is also the workflow's goal when it belongs at the end: it sits on the last step,
        # or its words were still on the last page of the recording (a closed panel's words are not).
        for a in ticked + added:
            if a.get("type") not in _GOAL_TYPES or key not in top_keys:  # the run reads top-level steps
                continue
            words = re.sub(r"\{\{(\w+)\}\}", lambda m: str((question.get("recorded") or {}).get(m[1]) or m[0]),
                           str(a.get("target") or ""))
            if key == end_key or (a.get("type") == "text_present" and words_on_final_page(doc, words)):
                a["goal"] = True
        ops.append({"op": "patch", "step_key": key, "patch": {"validation": {"assertions": assertions}}})
    if custom and not already and not after_fork:
        # Typed words are how the person knows a step that cannot be undone worked: that is its proof (owner, 2026-12-11).
        words = re.findall(r"[^\W_]+", re.sub(r"\{\{\w+\}\}", " ", custom).lower())
        if words:
            # Only the last step that cannot be undone, up to where the words showed: the words are what the screen says once
            # everything has worked, so an earlier opener (a box that asks "are you sure?") can never show them (EZ-67).
            unproven = irreversible_without_proof(doc)
            shown = order.index(custom_key) if custom_key in order else len(order)
            # A body address (EZ-70c) sits where its parent top-level step sits in the order.
            pos = {k: order.index(split_body_address(k)[0]) for k in unproven if split_body_address(k)[0] in order}
            before = [k for k in unproven if k in pos and pos[k] <= shown]
            # EZ-84: a ticked recorded check already counts as agreed proof, so nothing is "unproven"; the typed words must
            # still become a check, or the Create step is judged only by the recording's own (longer) toast words.
            agreed = [k for k in order[:shown + 1] if k in keyed and _must_be_proven(keyed[k])]
            # A rebuild may judge that step undoable: the step whose recorded check the person ticked still takes the words.
            ticked_steps = [k for k in order if f"effect:{k}" in selected]
            target = (before or unproven or agreed or ticked_steps or [None])[-1]
            if target:
                ops.append({"op": "add_typed_proof", "step_key": target, "words": words})
    labels = [c["label"] for c in question.get("choices") or [] if c["id"] in selected and c["id"][len("input:"):] not in not_proof]
    labels.extend(f"I didn’t add a check for {_humanize(i)}: its words are also inside something else you typed, so seeing "
                  "them can’t tell whether it worked. Tell me words that only show once it’s done" for i in not_proof)
    if already:
        labels.append(f"I didn’t add “{custom}” as a check: it was already on the screen before that part ran or is part of what you typed, so "
                      "seeing it can’t tell whether it worked. Tell me words that only show once it’s done")
    elif after_fork:
        labels.append(f"I can’t check “{custom}” yet: it shows after the answer to the popup at the end, and a "
                      "check can’t go there. A test will show whether it appears")
    elif custom and custom_unseen:
        labels.append(f"Added: you see “{custom}” on the screen at the very end. I couldn’t find these words on the pages "
                      "saved while you recorded, so the first test will tell. If they show up earlier, tell me after which step")
    elif custom:
        where = step_name(keyed[custom_key]) if custom_key and custom_key != end_key else ""
        labels.append(f"You see “{custom}” on the screen" + (f" after “{where}”" if where else ""))
    return ops, "; ".join(labels) if labels else "No checks needed"


def plan_answer(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any]) -> tuple[list[dict[str, Any]], str]:
    """Turn an answer into ops for existing commands, plus the receipt line shown once applied.

    ``answer`` is ``{"choice": id}`` for a single-choice question or ``{"selected": [ids]}`` for a
    multi-choice one. Ops (run in order by the handler):

    ``{"op": "patch", "step_key", "patch"}``        — ``cmd_patch_step`` (the gated mutation)
    ``{"op": "insert_review", "before_step_key", "prompt", "title"}`` — insert + configure a confirm-only (question-only) agent span
    ``{"op": "effect_person", "step_key"}``         — the person's "this can't be undone", stored on the step
    ``{"op": "confirm_optional", "step_key", "keep_as_step"}``
    ``{"op": "drop_inputs", "ids"}``                — remove inputs nothing references any more
    ``{"op": "delete_step", "step_key"}``           — ``cmd_delete_step`` (an extract the person decided not to report)
    ``{"op": "parameterize", "literal", "name", "default"}`` — ``cmd_parameterize_literal``: a recorded
        page address / record identifier becomes a run input
    """
    kind = question["kind"]
    ops: list[dict[str, Any]] = []
    keys = question.get("step_keys") or []

    if answer.get("choice") == "first_row" and question.get("first_row") and keys:
        ops.append({"op": "bind_first_row", "step_key": keys[0], "binding": question["first_row"]})
        return ops, "Always the first row of the list"

    if kind == "upload":
        if answer.get("choice") == "fixed":
            # With no reference the op fails, so the question stays open instead of quietly meaning something else.
            ops.append({"op": "send_recorded_file", "step_key": keys[0], "recorded_file": question.get("recorded_file") or "",
                        "label": "File to send" + "".join(f" ({n})" for n in (question.get("file_names") or [])[:1])})
            ops.append({"op": "drop_inputs", "ids": ["file_path"]})
            return ops, "Always sends the file you recorded"
        return ops, "Whoever uses it picks the file"

    if kind == "repeat_rows":
        return _plan_repeat_rows(question, answer, doc, ops)

    if kind == "coverage":
        if answer.get("choice") == "incomplete":
            return ops, "A part is missing — tell me in the chat what it is, or add it in the editor"
        return ops, "Covers everything you wanted"

    if kind == "relative_date":
        return _plan_relative_date(question, answer, doc, ops, keys)

    if kind == "repeat_typed":
        # EZ-64b: the second typing (and the click just before it, when there is one) goes only on the person's "Keep one".
        if answer.get("choice") == "one":
            order = step_keys(_steps(doc))
            if keys[0] in order:
                # Only the typing: the click before it may have done something else, and a spare click is harmless.
                ops.append({"op": "delete_step", "step_key": keys[0]})
            return ops, "Types it once, the first time"
        return ops, "Types it every time, as recorded"

    if kind == "skip_when_empty":
        if answer.get("choice") == "skip":
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"run_if": {"input": question["binding"], "op": "not_empty"}}})
            return ops, "Skipped if left blank"
        return ops, "Always happens"

    if kind == "missing_item":
        if answer.get("choice") in ("skip", "ask"):
            # Every step on that row: a skip that covered only the first would fail on the next one.
            ops.extend({"op": "patch", "step_key": key, "patch": {"on_missing": answer["choice"]}} for key in keys)
            return ops, ("Skipped if the item isn’t there" if answer["choice"] == "skip"
                         else "Asks a person if the item isn’t there")
        return ops, "Stops and shows an error"

    if kind == "test_followup":
        if answer.get("choice") == "fixed":
            ops.extend(_restore_ops(doc, {question["binding"]: question["recorded_value"]}))
            ops.append({"op": "drop_inputs", "ids": [question["binding"]]})
            return ops, "Always what you recorded"
        return ops, "Whoever uses it still fills it in"

    if kind == "input_check":
        # No edit to the workflow either way; the handler acts on the choice (re-test, Auto-fix, or nothing).
        return ops, {"wrong": "Trying again with a corrected value",
                     "on_purpose": "Fine: the wrong value was on purpose, nothing changes"}.get(
                         answer.get("choice"), "Keeping the value — looking at the steps")

    if kind == "dropped_value":
        return ops, "Left out"

    if kind == "position_capture":
        if answer.get("choice") == "remove" and keys:
            ops.append({"op": "delete_step", "step_key": keys[0]})
            return ops, "Left out: nothing is read back there"
        return ops, "Reads it from the same place"

    if kind == "not_variable":
        return ops, "Always the one you recorded"

    if kind == "unsupported":
        return ops, "Kept without the drawing" if question.get("drawing", True) else "Kept without it"

    if kind == "human_check":
        if answer.get("choice") == "handover" and keys:
            ops.append({"op": "insert_handover", "after_step_key": keys[0],
                        "message": "Please do the robot check (for example tick “I’m not a robot”), then continue."})
            return ops, "A person does the robot check each time"
        return ops, "Left out: the workflow skips the robot check"

    if kind == "prefilled":
        return _plan_prefilled(question, answer, doc, ops)

    if kind == "chosen_values":
        selected = set(answer.get("selected") or [])
        names: list[str] = []
        for item in question.get("items") or []:
            if item.get("ref") in selected:
                ops.append({"op": "parameterize", "literal": item["literal"], "name": item["name"], "default": item["literal"],
                            **({"kind": "click"} if item.get("kind") == "click" else {})})
                names.append(_humanize(item["name"]))
        return ops, (", ".join(names) if names else "Nothing changes — everything stays as you recorded")

    if kind == "output":
        if answer.get("choice") == "remove":
            ops.append({"op": "delete_step", "step_key": keys[0]})
            return ops, "Not shown to the user"
        if answer.get("choice") == "table":
            ops.append({"op": "widen_read_to_rows", "step_key": keys[0]})
            return ops, f"Reads the table or list under \u201c{_humanize(str(question.get('output_name') or '')) or 'the heading'}\u201d"
        if answer.get("choice") == "list":
            ops.append({"op": "widen_read_to_rows", "step_key": keys[0], "whole_list": True})
            return ops, "Reads the whole list, not one item of it"
        if question.get("short"):
            # The person kept a short heading as the value: a page with only that heading is a real answer (BUG-31).
            ops.append({"op": "keep_heading_read", "step_key": keys[0]})
        return ops, f"Shown to the user as \u201c{_humanize(str(question.get('output_name') or '')) or 'the result'}\u201d"

    if kind == "confirm":
        if answer.get("choice") == "yes":
            name = question.get("step_name") or "this step"
            # The person's "ask first" is kept on the step, so a rebuild's model cannot talk it away (BUILD-111 (3)).
            # "No, just do it" writes nothing: not wanting to be asked does not mean it can be undone.
            # Not for "check first" asked before the build on a step nothing judged irreversible (replay.py).
            if question.get("cannot_undo"):
                ops.append({"op": "effect_person", "step_key": keys[0]})
            ops.append({"op": "insert_review", "before_step_key": keys[0], "title": f"Confirm before “{name}”",
                        "prompt": question.get("prompt") or f"About to run “{name}”, which can’t be undone. Should it go ahead?"})
            return ops, "Someone approves it first"
        return ops, "Goes ahead without asking"

    if kind == "confirm_row":
        if answer.get("choice") == "yes":
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"entity_binding": {"confirmed": True}}})
            return ops, "Only acts on that row"
        return ops, "Needs the right row chosen in the editor"

    if kind == "pick_match":
        if question.get("read_row"):
            if answer.get("choice") == "input":
                ops.append({"op": "parameterize", "literal": question["row_text"],
                            "name": question.get("input_name") or "row_name", "default": question["row_text"]})
                return ops, "Reads the row for the name it is given each time"
            ops.extend({"op": "patch", "step_key": k, "patch": {"entity_binding": {"confirmed": True}}} for k in keys)
            return ops, f"Always reads the row with \u201c{str(question.get('row_text') or '')[:60]}\u201d"
        nth = _ORDINALS[question["position"] - 1] if question.get("position") else ""
        if answer.get("choice") == "yes":
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"entity_binding": {"confirmed": True}}})
            return ops, f"Always reads the {nth} result" if nth else "Picks the suggestion that shows what it is given"
        if not nth and question.get("picked_text"):
            ops.append({"op": "patch", "step_key": keys[0], "patch": {"entity_binding": {
                "identifier": question["picked_text"], "match": "whole", "confirmed": True, "recorded_matches": 0}}})
        return ops, "Finds it the way it was recorded" if nth else "Always picks the same suggestion"

    if kind == "fork_then":
        how = {"same": "rejoin", "stop": "stop", "end": "end"}.get(str(answer.get("choice") or ""))
        if how is None:
            return ops, "Nothing changed \u2014 that is not one of the choices"
        ops.append({"op": "set_fork_policy", "step_key": keys[0], "state_id": question.get("fork_state_id"),
                    "policy": {"then": {oid: how for oid in question.get("other_option_ids") or []}}})
        return ops, {"rejoin": "Carries on with the same steps", "stop": "Stops there", "end": "Ends there, counted as done"}[how]

    if kind == "fork":
        return _plan_fork(question, answer, ops, keys)

    if kind == "known_popup":
        if answer.get("choice") == "add":
            title = str((question.get("popup") or {}).get("title") or "the popup")
            ops.append({"op": "add_known_popup_fork", "step_key": keys[0], "popup": question["popup"]})
            return ops, f"Added: a person decides what to do when “{title}” appears"
        return ops, "Left out"

    if kind == "popup":
        choice = answer.get("choice")
        if choice == "drop":
            ops.append({"op": "delete_step", "step_key": keys[0]})
            return ops, "Just once: left out"
        if choice in ("every", "once"):   # "once": the id older cards carry for "Every time"
            # A popup may be gone next time. An ordinary click that is missing stops the run or asks, as any step does.
            ops.append({"op": "confirm_optional", "step_key": keys[0], "keep_as_step": True, "may_be_missing": question.get("popup") is not False})
            return ops, "Every time"
        if question.get("popup") is False:
            ops.append({"op": "confirm_optional", "step_key": keys[0], "keep_as_step": True, "may_be_missing": True})
        else:
            ops.append({"op": "confirm_optional", "step_key": keys[0], "keep_as_step": False})
        return ops, "Sometimes: done if it shows up"

    if kind == "values":
        return _plan_values(question, answer, doc, ops)

    if kind == "done_when":
        return _plan_done_when(question, answer, doc, ops)

    return ops, ""
