"""A workflow's inputs: what the steps use, what a run needs, and keeping the two in step."""

from __future__ import annotations

import copy
import json
import re
from typing import Any
from pydantic import ValidationError as PydanticValidationError

from conxa_compile.compiler.action_semantics import action_name
from conxa_compile.compiler.upload_binding import (
    _RUNTIME_ONLY_PLACEHOLDER_RE, for_each_loop_variable_names, is_recorded_file_metadata,
)
from conxa_compile.editor.dto import SkillInputVariable
from conxa_compile.editor.placeholder_grammar import PLACEHOLDER_RE
from conxa_compile.editor.step_path import steps_of, walk_steps


def _input_error_code(input_id: str, exc: PydanticValidationError) -> str:
    """Collapse a Pydantic ValidationError into the compact `code:detail` string the RPC layer
    surfaces. `cmd_update_workflow_inputs` uses str(exc) as the machine-readable error code, so
    a raw multi-line Pydantic message must never reach it."""
    first = exc.errors()[0]
    field = str(first["loc"][0]) if first.get("loc") else "input"
    if field == "id":
        return f"invalid_input_id:{input_id}"
    # A model_validator raises its own already-compact code (e.g. select_default_not_in_options).
    if first.get("type") == "value_error":
        return str(first.get("ctx", {}).get("error") or first.get("msg") or f"invalid_input:{input_id}")
    return f"invalid_input_{field}:{input_id}"


def _validate_skill_inputs(inputs: list[dict[str, Any]]) -> None:
    """Trust boundary for every saved input row. Shape/field rules live in SkillInputVariable so
    the declared DTO and the enforced contract can't drift; only the cross-row uniqueness check
    stays here, because no single-row model can see its siblings."""
    seen: set[str] = set()
    for item in inputs:
        if not isinstance(item, dict):
            raise ValueError("input_must_be_object")
        input_id = str(item.get("id") or "").strip()
        if not input_id:
            raise ValueError("input_id_required")
        # Validates the id grammar, the text/select type, and that a select's default is one of
        # its options — the form already enforces these, but the Advanced JSON editor and direct
        # RPC bypass the form (audit finding L-5).
        try:
            SkillInputVariable.model_validate({**item, "id": input_id})
        except PydanticValidationError as exc:
            raise ValueError(_input_error_code(input_id, exc)) from exc
        # Ids collide case-insensitively at runtime ({{Email}} and {{email}} bind the same
        # slot), so uniqueness must be enforced the same way — matching the frontend
        # rowsToServerPayload check so the Advanced JSON editor / direct RPC can't slip a
        # pair past the trust boundary (audit finding L-4/L-5 sibling).
        id_key = input_id.lower()
        if id_key in seen:
            raise ValueError(f"duplicate_input_id:{input_id}")
        seen.add(id_key)


def _scan_placeholder_ids(value: Any, out: set[str]) -> None:
    """Collect every {{id}} variable referenced anywhere in a step (matches the frontend's
    collectVariableIdsFromSteps whole-step scan so 'spotted' means the same on both sides)."""
    if isinstance(value, str):
        for m in PLACEHOLDER_RE.finditer(value):
            out.add(m.group(1))
    elif isinstance(value, list):
        for item in value:
            _scan_placeholder_ids(item, out)
    elif isinstance(value, dict):
        for item in value.values():
            _scan_placeholder_ids(item, out)


def _date_pick_defaults(steps: list[Any]) -> dict[str, str]:
    """{{input_binding}} -> recorded ISO date/datetime, for every date_pick step the custom-
    calendar collapse pass produced (compiler/date_picker.py). Native `<input type=date>` steps
    carry the same shape once collapsed through the same handler_hints.date_picker contract, so
    this covers both without distinguishing them."""
    out: dict[str, str] = {}
    for step in steps:
        if not isinstance(step, dict):
            continue
        action = step.get("action")
        action_name = action if isinstance(action, str) else (action or {}).get("action")
        if action_name != "date_pick":
            continue
        binding = str(step.get("input_binding") or "").strip()
        if not binding:
            continue
        hints = step.get("handler_hints") or {}
        date_picker = hints.get("date_picker") if isinstance(hints, dict) else None
        recorded = (date_picker or {}).get("recorded_value") if isinstance(date_picker, dict) else None
        if recorded:
            out[binding] = str(recorded)
    return out


def _choice_specs(steps: list[Any]) -> dict[str, dict[str, Any]]:
    """{{input_binding}} -> {type, options, default} for every choice step compiler/choice.py
    produced (radio/select/aria_radio/aria_listbox/checkbox-group). Mirrors _date_pick_defaults's
    shape/role: options come from the group's own recorded label set, never the answer, so the
    auto-declared input is a real MCQ (`enum` in input.json, constrained in the MCP tool schema)
    instead of a free-text field."""
    out: dict[str, dict[str, Any]] = {}
    for step in steps:
        if not isinstance(step, dict):
            continue
        hints = step.get("handler_hints") or {}
        if not isinstance(hints, dict) or hints.get("control_kind") != "choice":
            continue
        choice = hints.get("choice")
        if not isinstance(choice, dict):
            continue
        binding = str(step.get("input_binding") or "").strip()
        if not binding:
            continue
        options = [
            str(o.get("label") or o.get("value") or "")
            for o in (choice.get("options") or [])
            if isinstance(o, dict) and (o.get("label") or o.get("value"))
        ]
        if not options:
            continue
        if choice.get("multi"):
            values_by_value = {str(o.get("value") or ""): str(o.get("label") or o.get("value") or "") for o in (choice.get("options") or []) if isinstance(o, dict)}
            default_labels = [values_by_value.get(v, v) for v in (choice.get("recorded_values") or [])]
            out[binding] = {"type": "multiselect", "options": options, "default": default_labels}
        else:
            default_label = str(choice.get("recorded_label") or "")
            out[binding] = {"type": "select", "options": options, "default": default_label if default_label in options else ""}
    return out


def run_produced_names(steps: list[Any]) -> set[str]:
    """Names the run fills in itself, so nobody is ever asked for them (lower-case): an agent span's answer and
    ``<name>_<field>`` for each field of its schema, an extract's or a clipboard read's name. Mirrors the
    packager's ``_produced_names`` on the saved-document shape (top-level steps; a span never runs in a body)."""
    out: set[str] = set()
    for step in steps:
        if not isinstance(step, dict):
            continue
        act = action_name(step).lower()
        if act == "agent_span" and isinstance(step.get("agent_span_answer_schema"), dict):
            name = str(step.get("agent_span_output_name") or "").strip()
            if name:
                props = step["agent_span_answer_schema"].get("properties")
                out |= {name.lower()} | {f"{name}_{f}".lower() for f in (props if isinstance(props, dict) else {})}
        elif act in ("extract", "clipboard_read"):
            name = str(step.get("value") or "").strip()
            if name:
                out.add(name.lower())
    return out


def reconcile_inputs_with_step_values(document: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """Auto-declare any {{var}} referenced in a step but missing from the inputs list.

    Without this, editing a value to reference {{new}} left the runtime prompting for the
    old, now-dead variable while {{new}} resolved to empty at execution (audit finding M-3).
    Orphaned declarations are deliberately left in place — an unrelated value edit shouldn't
    silently drop a variable the user may still be wiring up; the drawer flags those as unused.
    Returns (possibly-mutated document, whether anything was added).
    """
    document, unpinned = _unpin_reads_for_inputs(document)
    steps = ((document.get("skills") or [{}])[0] or {}).get("steps") or []
    spotted: set[str] = set()
    for step in steps:
        if isinstance(step, dict):
            _scan_placeholder_ids(step, spotted)
    if not spotted:
        return document, unpinned
    date_defaults = _date_pick_defaults(steps)
    choice_specs = _choice_specs(steps)
    # Two families of {{placeholder}} are populated automatically at replay time and must never
    # become a user-facing input: a for_each loop's own {{<as>_id}}/{{<as>_index}} (run/nested_steps.js sets
    # them from the loop's row/items list) and the {{downloaded_file*}}/{{downloaded_files_dir}}
    # family (handlers/files.js's download_observed handler binds them from an earlier download in the same
    # run — see upload_binding.py). The compile handler used to rely on a SEPARATE downstream
    # filter_runtime_only_inputs() call to strip the latter after this function ran, but two
    # editor RPCs (handlers/workflow_editor.py's patch-value and replace-literal paths) call this
    # function directly with no such follow-up — a step whose value already held
    # {{downloaded_file}} (e.g. via upload_binding's own rewrite) would have that surfaced as a
    # real "supply a value" input the moment either RPC ran. Excluding both families right here
    # is the fix that covers every caller, not just the compile handler's.
    loop_vars = for_each_loop_variable_names(steps)
    produced = run_produced_names(steps)
    inputs = list(document.get("inputs") or [])
    declared = {str(i.get("id") or "").strip().lower() for i in inputs if isinstance(i, dict)}
    added = False
    for sid in sorted(spotted):
        if sid in loop_vars or _RUNTIME_ONLY_PLACEHOLDER_RE.match(sid) or sid.lower() in produced:
            continue
        if sid.lower() not in declared:
            spec = choice_specs.get(sid)
            if spec is not None:
                row = {"id": sid, "type": spec["type"], "default": spec["default"], "options": spec["options"]}
            else:
                default = date_defaults.get(sid)
                row = {"id": sid, "type": "date" if default else "text", "default": default, "options": []}
            inputs.append(row)
            declared.add(sid.lower())
            added = True
    if not added:
        return document, unpinned
    doc = dict(document)
    doc["inputs"] = inputs
    return doc, True


def inputs_a_run_needs(document: dict[str, Any]) -> list[dict[str, Any]]:
    """The inputs a run of this workflow needs: every declared input some step still mentions, plus every ``{{name}}`` a
    step uses that was never declared. The test card asks for exactly these; the package builder applies the same two
    rules (``_merge_saved_inputs_with_execution_placeholders`` + ``_drop_unreferenced_inputs``) to what it ships, so a
    test never asks for a value the package does not need, and never lacks one it does (BUILD-95 (7))."""
    doc, _ = reconcile_inputs_with_step_values(_uploads_as_packaged(document))
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    blob = json.dumps(steps, ensure_ascii=False, default=str)
    return [r for r in doc.get("inputs") or [] if isinstance(r, dict) and r.get("id") and names_input(blob, str(r["id"]))]


def recorded_file_input(document: dict[str, Any], ref: str, label: str) -> tuple[str, list[dict[str, Any]]]:
    """The input that always sends the file picked while recording, and the input list with it (owner's choice "Always send
    this file"). The row holds a reference; the path stays on this computer (compiler/upload_binding.py, PG-20)."""
    if not ref:
        raise ValueError("file_place_unknown")
    inputs = [i for i in document.get("inputs") or [] if isinstance(i, dict)]
    for row in inputs:
        if row.get("recorded_file") == ref:
            return str(row["id"]), inputs
    taken = {str(i.get("id") or "").lower() for i in inputs}
    name = next(n for n in ("recorded_file", *(f"recorded_file_{k}" for k in range(2, len(taken) + 3))) if n not in taken)
    return name, [*inputs, {"id": name, "type": "text", "label": label, "recorded_file": ref}]


def names_input(blob: str, name: str) -> bool:
    """Whether steps written as JSON use the input ``name``: inside ``{{...}}``, or as a whole value of its own (a loop's
    list, a popup's or "skip when empty" input). The same letters inside a page's words or address are not a use (PG-10)."""
    word = re.escape(name)
    return re.search(r"\{\{[^{}]*(?<!\w)" + word + r"(?!\w)[^{}]*\}\}|\"" + word + r'\\*"', blob) is not None


def _uploads_as_packaged(document: dict[str, Any]) -> dict[str, Any]:
    """The document with each upload step reading what the package will make it read: a browser records a file's name and
    never where it is, so without a real path the step asks for ``{{file_path}}`` (PG-20)."""
    def no_path(step: dict[str, Any]) -> bool:
        value = step.get("value")
        text = (value if isinstance(value, str) else json.dumps(value) if value else "").strip()
        return action_name(step).lower() in ("upload", "upload_intent") and (not text or is_recorded_file_metadata(text))

    if not any(no_path(s) for s in walk_steps(steps_of(document))):
        return document
    doc = copy.deepcopy(document)
    for step in walk_steps(steps_of(doc)):
        if no_path(step):
            step["value"] = "{{file_path}}"
    return doc


def _fix_picks_of_dropped_inputs(doc: dict[str, Any], gone: dict[str, str]) -> None:
    """A click that picks a suggestion named an input; once that input is gone the pick never refers to it again (MD-22).
    Straight after the typing step it takes "the words that step types now" (``suggestion_after_typed``, read when the
    package is built, as for EZ-74), so a later edit of the typed text is followed. With another step between them it
    keeps the typing step's fixed text, else the input's old default. In place. Only the nearest typing step before the pick
    counts: one that types another input or a mixed text clears what was read, so a text typed in another box never leaks
    into this pick, and each body (branch, loop, popup option) starts with nothing read. A pick whose nearest typing step still
    says ``{{input}}`` is left alone: that input is still in use."""
    from conxa_core.models.step_identity import child_step_lists  # noqa: PLC0415

    def typed_now(step: dict[str, Any]) -> tuple[str, str] | None:
        """(text, binding) of a typing step, else None."""
        if action_name(step).lower() not in ("type", "fill"):
            return None
        return str(step.get("value") or "").strip(), str(step.get("input_binding") or "")

    def fix(steps: list[Any]) -> None:
        prev: dict[str, Any] | None = None
        nearest: tuple[str, str] | None = None   # the nearest typing step before this point, in this body
        for step in steps:
            if not isinstance(step, dict):
                continue
            hints = step.get("handler_hints")
            name = str(hints.get("suggestion_input") or "") if isinstance(hints, dict) else ""
            if name in gone and not (nearest and "{{" + name + "}}" in nearest[0]):
                # A fixed text this input's own typing step types now. "Nothing changes" puts the text back and drops the
                # step's input_binding first, so an unbound fixed text counts as the input's own.
                fixed = nearest[0] if nearest and nearest[1] in ("", name) and nearest[0] and "{{" not in nearest[0] else ""
                prev_typing = prev is not None and typed_now(prev) is not None
                if prev_typing and fixed:
                    new = {"suggestion_after_typed": True, "suggestion_text": ""}
                else:
                    words = fixed or gone[name]
                    # Never both empty without the flag: the build then refuses a pick that has no words to look for.
                    new = {"suggestion_text": words} if words else {"suggestion_after_typed": True, "suggestion_text": ""}
                step["handler_hints"] = {**hints, "suggestion_input": "", **new}
            typed = typed_now(step)
            if typed is not None:
                nearest = typed
            for _suffix, body in child_step_lists(step):
                fix(body)
            prev = step

    fix(steps_of(doc))


def merge_skill_inputs(document: dict[str, Any], inputs: list[dict[str, Any]], title: str | None) -> dict[str, Any]:
    _validate_skill_inputs(inputs)
    doc = dict(document)
    kept = {str(i.get("id")) for i in inputs if isinstance(i, dict)}
    gone = {str(i.get("id")): str(i.get("default") or "").strip() for i in document.get("inputs") or []
            if isinstance(i, dict) and str(i.get("id")) not in kept}
    if gone and any(isinstance(s.get("handler_hints"), dict) and s["handler_hints"].get("suggestion_input") in gone
                    for s in walk_steps(steps_of(document))):
        doc["skills"] = copy.deepcopy(document.get("skills"))   # the caller's own document is left as it was
        _fix_picks_of_dropped_inputs(doc, gone)
    # The variables screen sends back only the fields it shows: an "always send this file" row keeps what makes it one.
    files = {i.get("id"): i["recorded_file"] for i in document.get("inputs") or [] if isinstance(i, dict) and i.get("recorded_file")}
    doc["inputs"] = [{**i, "recorded_file": files[i["id"]]} if i["id"] in files else i for i in inputs]
    if title is not None:
        meta = dict(doc.get("meta") or {})
        meta["title"] = title
        doc["meta"] = meta
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def _action_of(step: dict[str, Any]) -> str:
    act = step.get("action")
    return str(act.get("action") if isinstance(act, dict) else act or "").lower()


def _unpin_reads(steps: list[Any], literal: str) -> bool:
    """A step that reads text the run's input now picks (the heading of the guide that was clicked, the title of the
    searched book) must not be found by the recorded words: on another run those words belong to another page, or to
    a menu link that holds them on every page (BUG-42, BUG-43). The words come out of its identity; where it sits and
    what is around it find it. Never leaves a step with no way to be found: when every address names the words they stay."""
    want = _words(literal).lower()
    changed = False
    if len(want) < 3:
        return changed
    for step in walk_steps(steps):
        bundle = step.get("identity_bundle")
        spec = step.get("extract")
        if (_action_of(step) != "extract" or not isinstance(bundle, dict)
                or str((spec if isinstance(spec, dict) else {}).get("source") or "text") != "text"):
            continue
        fp = bundle.get("fingerprint") if isinstance(bundle.get("fingerprint"), dict) else {}
        # The section the read sat in, and the words around it, hold the recorded search word too ("Dune"): another
        # search is never in that section (BUG-43: "First published in 1965" read tied to the Dune result).
        said = lambda text: len(text) >= 3 and want in text  # noqa: E731
        heading = _words(fp.get("section_heading")).lower()
        if said(heading):
            fp["section_heading"] = ""
            changed = True
        anchors = fp.get("anchor_phrases")
        if isinstance(anchors, list) and any(said(_words(a).lower()) for a in anchors):
            fp["anchor_phrases"] = [a for a in anchors if not said(_words(a).lower())]
            changed = True
        read = _words(fp.get("inner_text")).lower()
        if len(read) < 3 or not (read == want or want in read or read in want):
            continue
        signals = [s for s in bundle.get("signals") or [] if isinstance(s, dict)]
        kept = [s for s in signals if read not in str(s.get("selector") or "").lower()]
        if not kept or len(kept) == len(signals):
            continue
        changed = True
        bundle["signals"] = kept
        bundle["stable_hash"] = ""   # it named the recorded words; the runtime then skips its hash tie-break
        for field in _FINGERPRINT_TEXT_FIELDS:
            if read in _words(fp.get(field)).lower():
                fp[field] = ""
        step["compiled_selectors"] = [c for c in step.get("compiled_selectors") or [] if read not in str(c).lower()]
        target = step.get("target")
        if isinstance(target, dict) and read in str(target.get("primary_selector") or "").lower():
            target["primary_selector"] = str(kept[0].get("selector") or "").replace("internal:", "", 1)
    return changed


def _unpin_reads_for_inputs(document: dict[str, Any]) -> tuple[dict[str, Any], bool]:
    """``_unpin_reads`` for every declared input whose recorded value a text read repeats: a typed search whose result is
    read back (BUG-43). Works on a copy; the caller's document is left alone when nothing changes."""
    steps = ((document.get("skills") or [{}])[0] or {}).get("steps") or []
    defaults = [str(i.get("default") or "") for i in document.get("inputs") or [] if isinstance(i, dict)]
    if not any(len(_words(d)) >= 3 for d in defaults) or not any(
            isinstance(s, dict) and _action_of(s) == "extract" for s in walk_steps(steps)):
        return document, False
    doc = copy.deepcopy(document)
    copied = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    changed = any([_unpin_reads(copied, d) for d in defaults])
    return (doc, True) if changed else (document, False)


_FINGERPRINT_TEXT_FIELDS = ("inner_text", "aria_label", "name", "title", "alt", "label_text", "placeholder")


def _words(text: Any) -> str:
    return " ".join(str(text or "").split())
