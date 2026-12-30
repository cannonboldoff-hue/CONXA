"""Making steps repeat: list loops, repeated entries and table loops."""

from __future__ import annotations

import copy
import json
from typing import Any

from conxa_compile.compiler.action_semantics import action_name
from conxa_compile.compiler.loop_suggestion import replace_url_literal, url_contains_literal
from conxa_compile.compiler.step_key import step_keys
from conxa_compile.editor.input_mutations import _scan_placeholder_ids, _validate_skill_inputs
from conxa_compile.editor.mutation_common import (
    _invalidate_compile_report, _new_manual_step, _remap_intent_graph_indices,
)
from conxa_compile.editor.parameterize import _template_assertion_targets
from conxa_compile.editor.placeholder_grammar import FULL_PLACEHOLDER_RE


def apply_for_each_loop_suggestion(
    document: dict[str, Any], suggestion: dict[str, Any], *, remove_redundant_click: bool = True
) -> dict[str, Any]:
    """Apply a `compiler/loop_suggestion.py` finding: wrap the steps between (and including) a
    navigate whose URL names one recorded file and its matching `download_observed` into a new
    `for_each` step driven by a runtime input, then rebind the later upload step to the whole
    run's download folder.

    One atomic document write, not insert-then-patch: `patch_gate.py::_validate_for_each_patch`
    rejects a `steps` key in a `for_each` patch (`for_each_steps_not_patchable_here`), and there
    is no `for_each.steps[N]` path-addressed patch route today (`_BRANCH_STEP_PATH_RE` is
    `branch`-only) — an empty-bodied `for_each` also silently vanishes from `execution.json` at
    package time (`_saved_for_each_step` returns None for an empty body). So the wrap, the body
    rewrite, the upload rebind, and the new input all land in this one document transformation.

    Re-resolves every step_key at apply time (never trusts a stale index) — the same staleness
    discipline `copilot_proposals.py::resolve_step_index` established for chat-driven proposals.

    `remove_redundant_click` is the reviewer's answer to the SEPARATE "remove this leftover
    click too?" question Human Edit asks only when `suggestion["redundant_click_key"]` is set —
    the loop question itself never implies an answer to it (ReviewQuestionsDialog.tsx asks them
    as two distinct popups). The click is never wrapped into the loop body either way (a
    hardcoded click on one fixed filename would fire on every iteration only to have the
    per-item navigate override it) — the only choice is whether it's archived (default) or left
    in place as an inert standalone step immediately before the new loop.
    """
    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    keys = step_keys(steps)
    key_to_index = {k: i for i, k in enumerate(keys)}

    start = key_to_index.get(str(suggestion.get("wrap_start_key") or ""))
    end = key_to_index.get(str(suggestion.get("wrap_end_key") or ""))
    upload_index = key_to_index.get(str(suggestion.get("upload_step_key") or ""))
    if start is None or end is None or upload_index is None or start > end or upload_index <= end:
        raise ValueError("suggestion_stale")

    # A hardcoded click on the one recorded file, right before the per-item navigate, is
    # redundant once the loop navigates straight to each item's URL — the detector
    # (compiler/loop_suggestion.py) already folded it into wrap_start_key when present. Split
    # it back out here: it gets archived, not wrapped into the loop body, since wrapping it
    # would click one fixed filename on every iteration only to have the navigate override it.
    redundant_click_key = suggestion.get("redundant_click_key")
    redundant_index: int | None = None
    if redundant_click_key:
        redundant_index = key_to_index.get(str(redundant_click_key))
        if redundant_index is None or redundant_index != start or start == end:
            raise ValueError("suggestion_stale")
    keep_click = redundant_index is not None and not remove_redundant_click
    body_start = start + 1 if redundant_index is not None else start

    template_literal = str(suggestion.get("template_literal") or "")
    as_name = str(suggestion.get("as_name") or "row").strip() or "row"
    input_name = str(suggestion.get("suggested_input_name") or "files").strip() or "files"
    if not template_literal:
        raise ValueError("suggestion_missing_template_literal")

    # Defensive re-check: an intervening manual edit may have changed the very URL this
    # suggestion is about to template — refuse rather than substitute blindly. Decodes
    # percent-encoding before checking (url_contains_literal) — a raw substring check here
    # would wrongly refuse every filename containing a URL-reserved character, since the
    # recorded literal is decoded but the step's own url field is not (see that function's
    # docstring — this is the same bug that had to be fixed in the detector itself).
    if not any(
        url_contains_literal(str(steps[i].get("url") or ""), template_literal)
        for i in range(body_start, end + 1)
    ):
        raise ValueError("suggestion_stale")

    archived_click: dict[str, Any] | None = None
    if redundant_index is not None and not keep_click:
        archived_click = {
            "step_key": str(redundant_click_key),
            "step": copy.deepcopy(steps[redundant_index]),
            "category": "superseded_by_loop_navigate",
            "why": (
                "This click picked one fixed file by name; the new loop navigates straight to "
                "each item's URL, so the click is redundant and was removed."
            ),
        }

    body = []
    for i in range(body_start, end + 1):
        wrapped = copy.deepcopy(steps[i])
        url = str(wrapped.get("url") or "")
        # replace_url_literal decodes percent-encoding before matching/replacing — a raw
        # `url.replace(template_literal, ...)` would silently no-op whenever the literal
        # contains a URL-reserved character (the recorded filename is decoded, the step's own
        # url field is not), leaving the loop hardcoded to one file with no error. The returned
        # URL is the decoded form, which page.goto() (runtime/app/handlers/navigation.js) accepts fine.
        templated = replace_url_literal(url, template_literal, f"{{{{{as_name}_id}}}}")
        if templated is not None:
            wrapped["url"] = templated
        # EXEC-44: url is not the only field that can carry the recorded filename. A body step's
        # entity_binding.identifier is what runtime/app/resolution/rows.js::entityRoots actually
        # narrows the live page to on EVERY iteration — left as the one recorded row's literal
        # text, iteration 1 (matching the original recording) passes and every other iteration
        # fails closed (entityRoots requires exactly one hasText match). Same match rule and same
        # literal→{{var}} rewrite compiler/entity_binding.py::upgrade_entity_binding_identifiers
        # already applies elsewhere — adapted here for a dict-shaped step rather than the
        # pydantic SkillStep that helper expects.
        eb = wrapped.get("entity_binding")
        if isinstance(eb, dict) and eb.get("source") == "literal" and eb.get("identifier"):
            ident_lower = str(eb["identifier"]).lower()
            literal_lower = template_literal.lower().strip()
            if literal_lower and (literal_lower in ident_lower or ident_lower in literal_lower):
                eb = dict(eb)
                eb["identifier"] = f"{{{{{as_name}_id}}}}"
                eb["source"] = "input"
                wrapped["entity_binding"] = eb
        # Deliberately not generalized further: a wrapped step's `value` or an assertion's text
        # is left untouched even if it happens to contain the filename — entity_binding is the
        # only field with a proven runtime consequence, and blindly substring-replacing arbitrary
        # text risks corrupting content that merely coincides with the filename.
        body.append(wrapped)

    wrapper = _new_manual_step("for_each", "")
    wrapper["intent"] = "download_each_selected_file"
    wrapper["for_each"] = {
        "items": input_name,
        "as": as_name,
        "max_iterations": 50,
        "on_row_error": "stop",
        "steps": body,
    }

    original_len = len(steps)
    kept_click_step = [steps[start]] if keep_click else []
    new_steps = steps[:start] + kept_click_step + [wrapper] + steps[end + 1:]
    block["steps"] = new_steps
    skills[0] = block
    doc["skills"] = skills

    # The upload step's own content is unchanged by the splice, so its step_key is stable —
    # re-resolve its new position rather than doing splice-index arithmetic by hand.
    new_keys = step_keys(new_steps)
    new_upload_index = new_keys.index(keys[upload_index])
    upload_step = dict(new_steps[new_upload_index])
    upload_step["value"] = "{{downloaded_files_dir}}"
    upload_step["input_binding"] = None
    new_steps[new_upload_index] = upload_step
    block["steps"] = new_steps
    skills[0] = block
    doc["skills"] = skills

    inputs = list(doc.get("inputs") or [])
    if not any(str(i.get("id") or "").strip().lower() == input_name.lower() for i in inputs if isinstance(i, dict)):
        # `optional` is deliberately left at the model default (False, required) — the loop
        # cannot run without a value for `files`, so requiring it is correct, not an oversight.
        inputs.append({
            "id": input_name, "type": "text", "default": None, "options": [],
            "description": "Filenames to download, comma-separated.",
        })
    # EXEC-44: this used to append straight to doc["inputs"] with no shape/uniqueness check,
    # unlike every other input-declaring path (merge_skill_inputs runs this same validator). A
    # bad id or a case-insensitive collision with an existing input landed silently.
    _validate_skill_inputs(inputs)
    doc["inputs"] = inputs

    # Old index `start` is the click when one was absorbed (redundant_index == start),
    # otherwise the first body step. Either way it maps to `start` unchanged: with no click,
    # `start` becomes the new for_each step's own slot; with a kept click, the click itself
    # stays at `start` (unmoved) and the wrapper is the one that lands at start+1 instead.
    # start+1..end are merged into the wrapper (no single new index to point at — dropped,
    # same as a delete); everything after `end` shifts down by however many steps the wrap
    # actually collapsed away — one fewer than the remove-click case when the click was kept,
    # since it's still occupying a slot rather than having been dropped. Advisory-only per-step
    # data, same "gone is honest, misattributed is not" reasoning as delete_step_at above.
    collapsed = (end - start - 1) if keep_click else (end - start)
    old_to_new = {}
    for i in range(original_len):
        if i < start:
            old_to_new[i] = i
        elif i == start:
            old_to_new[i] = start
        elif i <= end:
            old_to_new[i] = None
        else:
            old_to_new[i] = i - collapsed
    doc = _remap_intent_graph_indices(doc, old_to_new)
    _invalidate_compile_report(doc)

    # Clear ALL pending suggestions, not just the applied one: `download_observed`'s fallback
    # step_key (compiler/step_key.py) hashes on action+url alone, which is identical across
    # every download_observed step in a workflow — moving one occurrence out of the top-level
    # list (into this wrap's nested body) shifts the OCCURRENCE ORDINAL of every remaining
    # sibling download_observed still at top level, invalidating any other pending suggestion's
    # step_key silently. Matches `_invalidate_compile_report`'s own philosophy just above: wipe
    # derived data that can no longer be trusted rather than risk it pointing at the wrong step
    # — a recompile regenerates whatever is still genuinely there.
    report = doc.get("compile_report")
    if isinstance(report, dict) and report.get("for_each_suggestions"):
        report = dict(report)
        report["for_each_suggestions"] = []
        doc["compile_report"] = report

    if archived_click is not None:
        # EXEC-44: NOT compile_report["archived_steps"] — compiler/build_review.py::_apply_second_opinion
        # rebuilds compile_report from scratch on every recompile from that compile's OWN
        # flag_noise findings alone; anything written here would be silently discarded the next
        # time this workflow is compiled. editor_archived_steps is a document-level field the
        # compile pipeline never reads or writes, so an editor-time archive (this one) actually
        # survives a recompile, unlike the docs' prior "stays reversible" claim implied.
        doc["editor_archived_steps"] = list(doc.get("editor_archived_steps") or []) + [archived_click]

    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def wrap_repeated_entries(document: dict[str, Any], suggestion: dict[str, Any], *, input_name: str = "entries") -> dict[str, Any]:
    """Turn N back-to-back copies of one block (``compiler/loop_suggestion.py::detect_repeated_entries``) into one
    table loop over a ``rows`` input whose default is the N recorded rows. The person chose this ("a list I give each
    time"); code does every rewrite. One atomic document write, like ``apply_for_each_loop_suggestion``.

    Body = the first copy. A value that differed between copies becomes ``{{row.<column>}}`` (in the step and in any
    check that names it); a value typed the same in every copy is typed as recorded. Copies 2..N are removed: the
    rows default keeps every recorded value. Re-checks the repeat on the document as it is now (``suggestion_stale``)."""

    from conxa_compile.compiler.loop_suggestion import repeat_signature

    doc = dict(document)
    skills = list(doc.get("skills") or [])
    if not skills:
        raise ValueError("no_skills_block")
    block = dict(skills[0])
    steps = list(block.get("steps") or [])
    keys = step_keys(steps)
    start = keys.index(str(suggestion.get("start_key") or "")) if suggestion.get("start_key") in keys else None
    block_len, count = int(suggestion.get("block_len") or 0), int(suggestion.get("count") or 0)
    columns = [c for c in suggestion.get("columns") or [] if isinstance(c, dict)]
    rows = [r for r in suggestion.get("rows") or [] if isinstance(r, dict)]
    # count 1 is chat's "repeat these steps for each row of a list" (make_table_loop): one recorded copy, no re-check.
    if start is None or block_len < 1 or count < 1 or not columns or len(rows) != count:
        raise ValueError("suggestion_stale")
    end = start + block_len * count
    sig = repeat_signature(steps)
    if end > len(steps) or any(sig[start + c * block_len:start + (c + 1) * block_len] != sig[start:start + block_len]
                               for c in range(1, count)):
        raise ValueError("suggestion_stale")

    def rewrite(step: dict[str, Any], new_value: str) -> dict[str, Any]:
        old = str(step.get("value") or "")
        step["value"], step["input_binding"] = new_value, None
        validation = step.get("validation") if isinstance(step.get("validation"), dict) else None
        if validation and old:
            validation["assertions"] = [
                {**a, **{k: a[k].replace(old, new_value) for k in ("target", "expected") if isinstance(a.get(k), str)}}
                if isinstance(a, dict) else a for a in validation.get("assertions") or []]
        return step

    body = [copy.deepcopy(s) for s in steps[start:start + block_len]]
    old_ids: set[str] = set()
    for s in steps[start:end]:
        _scan_placeholder_ids(s, old_ids)
    def swap(node: Any, old: str, new: str) -> Any:
        if isinstance(node, str):
            return node.replace(old, new)
        if isinstance(node, dict):
            return {k: swap(v, old, new) for k, v in node.items()}
        return [swap(v, old, new) for v in node] if isinstance(node, list) else node

    for c in columns:
        step = body[int(c["offset"])]
        old, new = str(step.get("value") or ""), f"{{{{row.{c['name']}}}}}"
        rewrite(step, new)
        # Other steps in the loop (a check after "Create", a click into the box) name the same input: they follow the
        # row too, or the old single-value input would stay and be asked for twice.
        if FULL_PLACEHOLDER_RE.match(old):
            body = swap(body, old, new)
    # A later step's checks name the first copy's typed words too (the Add click: "Alice" is on the page). Left as
    # recorded they would look for row 1 on every row, so they follow the row (or, optional, are dropped) (WF-11).
    # Longest first: "alice@example.com" is the email, not "Alice" plus "@example.com".
    for c in sorted(columns, key=lambda c: -len(str(rows[0].get(c["name"]) or "").strip())):
        literal = str(rows[0].get(c["name"]) or "").strip()
        if literal:
            _template_assertion_targets(body, literal, f"{{{{row.{c['name']}}}}}")
    for f in suggestion.get("fixed") or []:
        if isinstance(f, dict):
            rewrite(body[int(f["offset"])], str(f.get("value") or ""))

    names = [str(c["name"]) for c in columns]
    wrapper = _new_manual_step("for_each", "")
    wrapper["intent"] = "repeat_for_each_entry"
    wrapper["for_each"] = {"items_rows": input_name, "columns": names, "as": "row",
                           "max_iterations": max(50, count), "on_row_error": "stop", "steps": body}
    new_steps = steps[:start] + [wrapper] + steps[end:]
    block["steps"] = new_steps
    skills[0] = block
    doc["skills"] = skills

    still: set[str] = set()
    for s in new_steps:
        _scan_placeholder_ids(s, still)
    inputs = [i for i in doc.get("inputs") or []
              if not (isinstance(i, dict) and str(i.get("id")) in old_ids and str(i.get("id")) not in still)]
    if any(isinstance(i, dict) and str(i.get("id") or "").lower() == input_name.lower() for i in inputs):
        raise ValueError(f"duplicate_input_id:{input_name}")
    inputs.append({"id": input_name, "type": "rows", "columns": names, "label": "Entries",
                   "default": json.dumps([{n: str(r.get(n, "")) for n in names} for r in rows]),
                   "description": "One row per entry to add."})
    _validate_skill_inputs(inputs)
    doc["inputs"] = inputs

    collapsed = end - start - 1
    doc = _remap_intent_graph_indices(doc, {i: (i if i < start else start if i == start else None if i < end else i - collapsed)
                                            for i in range(len(steps))})
    _invalidate_compile_report(doc)
    report = doc.get("compile_report")
    if isinstance(report, dict) and report.get("for_each_suggestions"):
        doc["compile_report"] = {**report, "for_each_suggestions": []}  # step keys moved
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def _table_columns(columns: Any) -> list[str]:
    """1-12 unique column names: the same rule the loop's own patch gate holds."""
    from conxa_compile.editor.patch_gate import _validate_for_each_patch

    cols = [str(c).strip() for c in columns] if isinstance(columns, list) else columns
    _validate_for_each_patch({"columns": cols})
    return cols


def set_loop_table(document: dict[str, Any], step_index: int, columns: Any) -> dict[str, Any]:
    """Chat's "make this loop go through a list with these columns" (EXEC-63): in one write, the loop's input becomes
    (or stays) a table with ``columns`` and the loop reads it (``items_rows``), so the one-row-source rule never sees a
    half state. The loop body is not touched: ``{{row_id}}`` is the first column's value. A loop that reads rows off
    the page is refused (where it reads them is a person's change in Human Edit), and so is dropping a column a body
    step still uses. Recorded rows carry over when every row still has a value in every column."""

    cols = _table_columns(columns)
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    if not (0 <= step_index < len(steps)) or action_name(steps[step_index]).lower() != "for_each":
        raise ValueError("not_a_loop")
    fe = steps[step_index].get("for_each") if isinstance(steps[step_index].get("for_each"), dict) else {}
    if str((fe.get("rows") or {}).get("container_selector") or "").strip():
        raise ValueError("loop_reads_the_page")
    input_id = str(fe.get("items_rows") or fe.get("items") or "").strip()
    if not input_id:
        raise ValueError("loop_has_no_input")
    used: set[str] = set()
    _scan_placeholder_ids(fe.get("steps"), used)
    prefix = f"{fe.get('as') or 'row'}."
    gone = sorted(u[len(prefix):] for u in used if u.startswith(prefix) and u[len(prefix):] not in cols)
    if gone:
        raise ValueError(f"column_in_use:{gone[0]}")
    elsewhere: set[str] = set()
    _scan_placeholder_ids([s for i, s in enumerate(steps) if i != step_index], elsewhere)
    if input_id.lower() in {u.lower() for u in elsewhere}:
        raise ValueError(f"input_used_elsewhere:{input_id}")

    inputs = [dict(i) for i in doc.get("inputs") or [] if isinstance(i, dict)]
    old = next((i for i in inputs if str(i.get("id") or "").lower() == input_id.lower()), {})
    raw = str(old.get("default") or "").strip()
    if old.get("type") == "rows":
        try:
            parsed = json.loads(raw) if raw else []
        except ValueError:
            parsed = []
        rows = [r for r in parsed if isinstance(r, dict)] if isinstance(parsed, list) else []
    else:  # a comma list fills a one-column table only
        rows = [{cols[0]: v.strip()} for v in raw.split(",") if v.strip()] if len(cols) == 1 else []
    rows = [{c: str(r.get(c) or "").strip() for c in cols} for r in rows]
    row = {"id": input_id, "type": "rows", "columns": cols, "label": old.get("label") or "Entries",
           "description": old.get("description") or "One row per entry."}
    if rows and all(all(r.values()) for r in rows):
        row["default"] = json.dumps(rows)
    inputs = [row if i is old else i for i in inputs] if old else inputs + [row]
    _validate_skill_inputs(inputs)
    doc["inputs"] = inputs

    new_fe = {k: v for k, v in fe.items() if k not in ("items", "rows")}
    new_fe.update(items_rows=input_id, columns=cols)
    steps[step_index]["for_each"] = new_fe
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def make_table_loop(document: dict[str, Any], from_key: str, to_key: str, columns: Any, *, input_name: str = "entries") -> dict[str, Any]:
    """Chat's "repeat these steps for every row of a list" (EXEC-63): the recorded steps ``from_key``..``to_key`` become
    one table loop, each named typing step's value becomes ``{{row.<name>}}``. The same rewrite as a recording that made
    the entry several times (``wrap_repeated_entries`` with one copy); the list starts with the one recorded row.
    ``columns`` is ``[{name, step_key}]``; the model names them, code does every rewrite."""
    from conxa_compile.compiler.loop_suggestion import _REPEAT_EXCLUDED

    steps = ((document.get("skills") or [{}])[0] or {}).get("steps") or []
    keys = step_keys(steps)
    if from_key not in keys or to_key not in keys or keys.index(from_key) > keys.index(to_key):
        raise ValueError("steps_not_found")
    start, end = keys.index(from_key), keys.index(to_key) + 1
    while end < len(steps) and action_name(steps[end]).lower() == "scroll":
        end += 1   # a scroll of the page the loop leaves behind means nothing once the loop is over
    if any(action_name(s).lower() in _REPEAT_EXCLUDED for s in steps[start:end]):
        raise ValueError("cannot_repeat_these_steps")
    cols = [c for c in columns if isinstance(c, dict)] if isinstance(columns, list) else []
    names = _table_columns([c.get("name") for c in cols])
    defaults = {str(i.get("id") or ""): str(i.get("default") or "") for i in document.get("inputs") or [] if isinstance(i, dict)}
    out, row = [], {}
    for name, c in zip(names, cols):
        key = str(c.get("step_key") or "")
        if key not in keys[start:end] or action_name(steps[keys.index(key)]).lower() not in ("type", "fill"):
            raise ValueError(f"column_not_a_typed_step:{name}")
        value = str(steps[keys.index(key)].get("value") or "")
        whole = FULL_PLACEHOLDER_RE.match(value)
        row[name] = (defaults.get(whole.group(1), "") if whole else value).strip()
        out.append({"name": name, "offset": keys.index(key) - start})
    if len({c["offset"] for c in out}) != len(out):
        raise ValueError("two_columns_one_step")
    doc = wrap_repeated_entries(document, {"start_key": from_key, "block_len": end - start, "count": 1,
                                           "columns": out, "rows": [row], "fixed": []}, input_name=input_name)
    if not all(row.values()):  # a blank column ends the run: no default beats a broken one
        for i in doc.get("inputs") or []:
            if isinstance(i, dict) and i.get("id") == input_name:
                i.pop("default", None)
    return doc
