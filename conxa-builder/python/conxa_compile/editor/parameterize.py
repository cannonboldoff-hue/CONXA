"""Turning recorded values into inputs: typed literals, clicked item names, row picks and date offsets."""

from __future__ import annotations

import copy
import json
import re
from typing import Any
from urllib.parse import unquote, urlsplit, urlunsplit

from conxa_compile.compiler.action_semantics import action_name, judged_irreversible
from conxa_compile.compiler.entity_binding import template_identifier
from conxa_compile.compiler.loop_suggestion import replace_url_literal
from conxa_compile.editor.input_mutations import (
    _FINGERPRINT_TEXT_FIELDS, _action_of, _unpin_reads, _words, reconcile_inputs_with_step_values,
)
from conxa_compile.editor.mutation_common import _invalidate_compile_report
from conxa_compile.editor.placeholder_grammar import PLACEHOLDER_RE
from conxa_compile.editor.step_path import walk_steps
from conxa_compile.policy.bundle import get_policy_bundle


def _replace_outside_placeholders(val: str, find: str, replace: str) -> tuple[str, int]:
    """Replace `find` only in the literal segments between {{...}} placeholders, never inside
    a placeholder. Protects both a pure `{{id}}` value AND a mixed one like `{{db}}/extra` —
    a naive replace of `db`→`{{db_name}}` on the latter would nest braces into
    `{{{{db_name}}}}/extra`, which no scanner interpolates (audit finding L-3)."""
    out: list[str] = []
    count = 0
    last = 0
    for m in PLACEHOLDER_RE.finditer(val):
        segment = val[last : m.start()]
        count += segment.count(find)
        out.append(segment.replace(find, replace))
        out.append(m.group(0))  # placeholder span left untouched
        last = m.end()
    tail = val[last:]
    count += tail.count(find)
    out.append(tail.replace(find, replace))
    return "".join(out), count


def _replace_in_step(step: dict[str, Any], find: str, replace: str) -> tuple[dict[str, Any], int]:
    """Replace `find` with `replace` inside this step's own `value` field only (never
    selectors/URLs/identity signals — audit finding C1), recursing into if_present branch
    bodies. Only the literal text outside any {{id}} placeholder is touched, so an unrelated
    replace can't corrupt or nest braces inside an existing binding (audit findings M3/L-3)."""
    step = dict(step)
    count = 0
    val = step.get("value")
    if isinstance(val, str) and find in val:
        new_val, seg_count = _replace_outside_placeholders(val, find, replace)
        if seg_count:
            step["value"] = new_val
            count += seg_count
    branch = step.get("branch")
    if isinstance(branch, dict):
        nested = branch.get("steps")
        if isinstance(nested, list):
            new_nested = []
            for nested_step in nested:
                if isinstance(nested_step, dict):
                    nested_step, nested_count = _replace_in_step(nested_step, find, replace)
                    count += nested_count
                new_nested.append(nested_step)
            branch = dict(branch)
            branch["steps"] = new_nested
            step["branch"] = branch
    return step, count


def _template_assertion_targets(steps: list[Any], literal: str, token: str) -> None:
    """A page-address or message check recorded with the literal (``/orders/847291``, "Order 847291
    created") would fail on a run that supplies another value; the runtime interpolates an
    assertion's ``target`` per run, so the literal becomes the same token. Only these two types: a
    selector-type assertion's target is a raw selector and is never rewritten."""
    # shortcut: this repairs workflows built before validation_planner._drop_echoes stopped creating echo checks;
    # remove it once no such workflow is left.
    # Words of the literal on their own ("kicad", "gitignore" from "KiCad.gitignore"): an optional text check on one of
    # them was recorded for THIS value and would be wrong on a run that supplies another.
    parts = {p.lower() for p in re.split(r"\W+", literal) if len(p) >= 3}
    for step in walk_steps(steps):   # loop, branch and popup-option bodies too: a check there names the value as well
        validation = step.get("validation")
        if isinstance(validation, dict) and isinstance(validation.get("assertions"), list):
            validation["assertions"] = [
                a for a in validation["assertions"]
                if not (isinstance(a, dict) and a.get("type") == "text_present" and a.get("required") is False
                        and str(a.get("target") or "").strip().lower() in parts)
            ]
        for a in (step.get("validation") or {}).get("assertions") or []:
            if not isinstance(a, dict) or a.get("type") not in ("url_pattern", "url_changed", "text_present"):
                continue
            target = a.get("target")
            if not isinstance(target, str):
                continue
            # a url_pattern is a RegExp, so the recorded literal may appear escaped
            forms = {literal, re.escape(literal)} if a["type"] == "url_pattern" else {literal}
            # Only outside a {{token}} already there: a check naming two values ("Saved Alice Adams") gets both (WF-11).
            pieces = re.split(r"(\{\{.*?\}\})", target)
            for i in range(0, len(pieces), 2):
                for form in sorted(forms, key=len, reverse=True):
                    pieces[i] = re.sub(re.escape(form), lambda _m: token, pieces[i], flags=re.IGNORECASE)
            a["target"] = "".join(pieces)


def _scrub_recorded_echoes(doc: dict[str, Any], literal: str, token: str) -> None:
    """Once a recorded value becomes a run input, the places that only COPIED it stop being true.

    Parameterizing rewrites the steps that act on the value. A skill also carries copies of it that
    nothing acts on directly, and each would keep describing the recorded run:
    - ``meta.structural_fingerprint.landmarks``: the pre-run drift check looks for them on the live
      page, so a landmark named after the recorded item would read as "the page changed" on every
      run that picks another one. A landmark that names the value is dropped (fewer is safe; none
      skips the check).
    - ``target.fallback_selectors``: a selector that names the recorded item. Dropped.
    - ``video_context`` and ``intent_graph``: words for the Tier B agent and for a reader. The value
      becomes ``{{name}}`` so they describe any run, the same way the step descriptions do.
    Whole-word, case-insensitive; selectors and identity are never rewritten here."""
    if len(literal) < 3:
        return                      # too short to tell the value apart from ordinary words
    pattern = re.compile(r"(?<![\w])" + re.escape(literal) + r"(?![\w])", re.IGNORECASE)

    def mentions(node: Any) -> bool:
        if isinstance(node, str):
            return bool(pattern.search(node))
        if isinstance(node, dict):
            return any(mentions(v) for v in node.values())
        if isinstance(node, list):
            return any(mentions(v) for v in node)
        return False

    def reword(node: Any) -> Any:
        if isinstance(node, str):
            return pattern.sub(lambda _m: token, node)
        if isinstance(node, dict):
            return {k: reword(v) for k, v in node.items()}
        if isinstance(node, list):
            return [reword(v) for v in node]
        return node

    # Recovery anchors and intent names copy the clicked words; the failed-run report shows them as the target.
    slug = re.sub(r"\W+", "_", literal.lower()).strip("_")
    name = token.strip("{}")

    def reintent(node: Any) -> Any:
        if isinstance(node, str):
            node = node.replace("_" + slug, "_" + name) if slug else node
            return pattern.sub(lambda _m: token, node)
        if isinstance(node, dict):
            return {k: reintent(v) for k, v in node.items()}
        if isinstance(node, list):
            return [reintent(v) for v in node]
        return node

    fingerprint = (doc.get("meta") or {}).get("structural_fingerprint")
    if isinstance(fingerprint, dict) and isinstance(fingerprint.get("landmarks"), list):
        kept = [lm for lm in fingerprint["landmarks"] if not mentions(lm)]
        fingerprint["landmarks"], fingerprint["landmark_count"] = kept, len(kept)
    top_steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    # A step that READS a value (extract) is not told which word was searched: what it reads ("Dune") is the result of the
    # search, so it stays as recorded. Rewriting it made the step look for a heading that says the search word (BUG-11).
    reads = {i for i, s in enumerate(top_steps) if isinstance(s, dict) and _action_of(s) == "extract"}
    for step in walk_steps(top_steps):
        target = step.get("target")
        if isinstance(target, dict) and isinstance(target.get("fallback_selectors"), list):
            target["fallback_selectors"] = [s for s in target["fallback_selectors"] if not mentions(s)]
        if isinstance(step.get("video_context"), dict):
            step["video_context"] = reword(step["video_context"])
        for key in ("intent", "recovery"):
            if step.get(key) and not (key == "recovery" and _action_of(step) == "extract"):
                step[key] = reintent(step[key])
    graph = doc.get("intent_graph")
    if isinstance(graph, dict):
        kept = {i: (graph["steps"][i].get("verification_anchor") if isinstance(graph.get("steps"), list) and i < len(graph["steps"])
                    and isinstance(graph["steps"][i], dict) else None) for i in reads}
        doc["intent_graph"] = reword(graph)
        for i, anchor in kept.items():
            if anchor is not None and i < len(doc["intent_graph"].get("steps") or []):
                doc["intent_graph"]["steps"][i]["verification_anchor"] = anchor
    _unpin_reads(top_steps, literal)


_CLICK_TEXT_ENGINES = frozenset({"role", "text_based", "text", "aria"})
_CLICK_LABEL_FIELDS = ("inner_text", "aria_label", "label_text", "title", "alt")


def click_text_label(step: dict[str, Any]) -> str:
    """The visible label a clicked item is known by (same precedence the understanding check uses)."""
    fp = ((step.get("identity_bundle") or {}).get("fingerprint")) or {}
    for field in _CLICK_LABEL_FIELDS:
        text = _words(fp.get(field))
        if text:
            return text[:80]
    return ""


def _sub_ci(text: str, literal: str, token: str) -> str:
    return re.sub(re.escape(literal), lambda _m: token, text, flags=re.IGNORECASE)


def _templated_click_step(step: dict[str, Any], literal: str, token: str) -> dict[str, Any] | None:
    """A copy of one click step whose clicked item is named by ``token`` instead of ``literal``, or
    None when that is not safe. Substitution only, done in code. Not safe when no text signal names the
    item (nothing would find the run's item). Every other signal that could still pin the RECORDED
    item is dropped: one that contains the literal, or a structural one that matched exactly one node
    at compile time. The ones left match many items and are settled by fingerprint scoring and the
    resolver's uniqueness margin, which now compare against this run's text."""
    bundle = step.get("identity_bundle")
    if not isinstance(bundle, dict) or click_text_label(step).lower() != _words(literal).lower():
        return None
    needle = literal.lower()
    kept: list[dict[str, Any]] = []
    templated = 0
    dropped_testid = False
    for sig in bundle.get("signals") or []:
        if not isinstance(sig, dict):
            continue
        sel = str(sig.get("selector") or "")
        names_item = needle in sel.lower()
        if sig.get("engine") in _CLICK_TEXT_ENGINES and names_item:
            kept.append({**sig, "selector": _sub_ci(sel, literal, token)})
            templated += 1
        elif names_item or sig.get("unique_at_compile"):
            dropped_testid = dropped_testid or sig.get("engine") in ("testid", "css-id")
        else:
            kept.append(sig)
    if not templated:
        return None
    out = copy.deepcopy(step)
    out.pop("name_pattern", None)      # the runtime would follow the pattern and ignore what the person typed
    fp = dict(bundle.get("fingerprint") or {})
    for field in _FINGERPRINT_TEXT_FIELDS:
        if isinstance(fp.get(field), str) and needle in fp[field].lower():
            fp[field] = _sub_ci(fp[field], literal, token)
    if dropped_testid:
        fp["data_testid"] = ""      # it named the recorded item; it must neither reward nor veto this run's
    out["identity_bundle"] = {**bundle, "signals": kept, "fingerprint": fp}
    out["compiled_selectors"] = [_sub_ci(c, literal, token) for c in step.get("compiled_selectors") or []
                                 if isinstance(c, str) and needle in c.lower()]
    target = out.get("target")
    if isinstance(target, dict) and isinstance(target.get("primary_selector"), str):
        primary = target["primary_selector"]
        if needle in primary.lower():
            target["primary_selector"] = _sub_ci(primary, literal, token)
        else:
            # a structural display selector would pin the recorded item in string mode
            target["primary_selector"] = next(
                (str(sg["selector"]).replace("internal:", "", 1) for sg in kept if token in str(sg.get("selector"))), "")
    return out


def click_text_templatable(step: dict[str, Any]) -> bool:
    """True when a click's visible text can become a run input (see ``_templated_click_step``)."""
    label = click_text_label(step)
    return bool(label) and _templated_click_step(step, label, "{{x}}") is not None


def cannot_be_undone(step: dict[str, Any]) -> bool:
    """A saved step's own verdict: the label set at build time counts as well as the judgement, which sits inside the
    step's signals and is not read off the raw step (PG-33)."""
    from conxa_compile.compiler.destructive_semantics import classify_consequence
    from conxa_compile.editor.step_view import skill_step_for_destructive_check

    return bool(step.get("consequence") == "irreversible" or step.get("destructive")
                or (step.get("identity_bundle") or {}).get("destructive") or judged_irreversible(step)
                or classify_consequence(skill_step_for_destructive_check(step), get_policy_bundle().data) == "irreversible")


def _address_step(step: dict[str, Any], literal: str, token: str) -> dict[str, Any] | None:
    """A "open this address" step in place of a link click whose recorded landing address names ``literal``
    (owner, 2026-12-08): a list on the page shows only some items, the address reaches any of them. The address
    is the recorded one with that path part replaced by ``token``; code only, no model input. None unless the
    click is a link, not irreversible, and the whole path part(s) match."""
    from conxa_compile.compiler.start_and_tabs import _navigate_step  # noqa: PLC0415 -- editor imports the compiler

    if action_name(step).lower() != "click" or cannot_be_undone(step):
        return None
    if (step.get("handler_hints") or {}).get("new_tab"):
        return None   # later steps run on the tab this click opens; an address in this tab would open none
    fp = (step.get("identity_bundle") or {}).get("fingerprint") or {}
    if str(fp.get("role") or "").lower() != "link" and str(fp.get("tag") or "").lower() != "a":
        return None
    state = step.get("state") or {}
    before = str((state.get("before") or {}).get("url") or "")
    after = str((state.get("after") or {}).get("url") or "")
    if not after or after == before:
        return None
    parts = urlsplit(after)
    if parts.scheme not in ("http", "https"):
        return None
    path = unquote(parts.path)
    found = re.search(r"(?<=/)" + re.escape(literal) + r"(?=/|$)", path, flags=re.IGNORECASE)
    if not found:
        return None
    url = urlunsplit((parts.scheme, parts.netloc, path[:found.start()] + token + path[found.end():], parts.query, ""))
    out = _navigate_step(url, step.get("tab") or {}).model_dump(mode="json")
    for key in ("step_id", "phase", "state", "run_if"):
        if step.get(key) is not None:
            out[key] = step[key]
    out["semantic_description"] = f"Open the {token.strip('{}').replace('_', ' ')} page"
    return out


_ITEM_CHECKS = frozenset({"text_present", "text_absent", "url_pattern", "value_equals"})


def _follow_row_file(steps: list[dict[str, Any]], row_words: str) -> None:
    """After "Always the first row", a later click that saves the recorded row's own file ("Download attachment A.txt")
    takes the one control with the same words around another file's name (PG-32); none or several stop the run, and so
    does a control whose words hold no file name ("Open settings"). Only when the recording shows it three times over:
    the row showed the file's name, the control is named after it, and that very file came straight from the click.
    Anything else named after the old item stays as recorded."""
    for i, step in enumerate(steps):
        if action_name(step).lower() not in ("click", "dblclick") or cannot_be_undone(step):
            continue
        came = next((s for s in steps[i + 1:] if action_name(s).lower() not in ("tab_open", "popup")), None)
        if came is None or action_name(came).lower() != "download_observed":
            continue
        try:
            name = _words(json.loads(str(came.get("value") or "{}")).get("suggested_filename"))
        except (ValueError, AttributeError):
            continue
        fp = (step.get("identity_bundle") or {}).get("fingerprint") or {}
        words = _words(fp.get("aria_label") or fp.get("inner_text"))
        if not re.search(r"\.\w+$", name) or name not in row_words or words.count(name) != 1:
            continue
        if re.search(r"[^\W\d_]{2,}", words.replace(name, "")):    # words of its own say what the control does
            step["name_pattern"] = r"^\s*" + re.escape(words).replace(re.escape(name), r".+\.\w+") + r"\s*$"


def bind_first_row(document: dict[str, Any], step_index: int, binding: dict[str, Any]) -> dict[str, Any]:
    """The person's "Always the first row" (owner, 2026-12-25): the click acts on the row on top of the recorded list, at
    the spot that was clicked, instead of on the recorded item. ``binding`` is what compiler/first_row.py read off the
    recorded page. The recorded item's words leave the step, and the checks that named them too, or every other item would
    fail. Never for a step that cannot be undone."""
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    if not 0 <= step_index < len(steps) or not isinstance(steps[step_index], dict):
        raise ValueError("step_index_out_of_range")
    step = steps[step_index]
    container, spot = str(binding.get("container_selector") or ""), str(binding.get("target") or "")
    if not container or not binding.get("like") or action_name(step).lower() not in ("click", "dblclick"):
        raise ValueError("no_first_row")
    if cannot_be_undone(step):
        raise ValueError("first_row_cannot_be_undone")
    step["entity_binding"] = {"container_selector": container, "position": 1, "spot": spot,
                              "spot_like": dict(binding.get("like") or {}), "self_target": not spot, "confirmed": True}
    bundle = step.get("identity_bundle") or {}
    was = bundle.get("fingerprint") or {}
    _follow_row_file(steps[step_index + 1:], _words(was.get("inner_text") or was.get("aria_label")))
    # The signal is only what an older runtime reads: it looks for it inside the first row, and nowhere else.
    step["identity_bundle"] = {
        **bundle, "stable_hash": "", "compat_fingerprint": "", "guid_like_attrs": [],
        "fingerprint": {k: was[k] for k in ("role", "tag", "input_type") if was.get(k)},
        "signals": [{"engine": "css-structural", "selector": spot or ":scope", "durability": 0.4,
                     "orthogonality_class": "structural", "unique_at_compile": True, "source": "compiler"}]}
    step["target"] = {"primary_selector": spot or ":scope", "fallback_selectors": [], "css": spot or ":scope",
                      **{k: v for k, v in (step.get("target") or {}).items() if k in ("role", "type")}}
    step["compiled_selectors"] = []
    step["name_pattern"] = ""
    step["handler_hints"] = {**(step.get("handler_hints") or {}), "suggestion_input": "", "suggestion_text": "", "suggestion_after_typed": False}
    if isinstance(step.get("recovery"), dict):
        step["recovery"] = {**step["recovery"], "anchors": []}
    checks = step.get("validation") if isinstance(step.get("validation"), dict) else {}
    success = checks.get("success_conditions") if isinstance(checks.get("success_conditions"), dict) else {}
    step["validation"] = {**checks, "effect": None,
                          "success_conditions": {**success, "expected_text_tokens": [], "control_text": []},
                          "assertions": [a for a in checks.get("assertions") or [] if a.get("type") not in _ITEM_CHECKS]}
    step["video_context"] = None
    step["semantic_description"] = "Open the first row of the list"
    _invalidate_compile_report(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def click_to_address(document: dict[str, Any], step_index: int, name: str) -> dict[str, Any]:
    """Chat's version of the same swap, for a click already made to follow the input ``name``. The recorded
    words are the input's default (set when the click was parameterized)."""
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    if not 0 <= step_index < len(steps) or not isinstance(steps[step_index], dict):
        raise ValueError("step_index_out_of_range")
    row = next((r for r in doc.get("inputs") or [] if isinstance(r, dict) and r.get("id") == name), None)
    literal = _words((row or {}).get("default"))
    token = "{{%s}}" % name
    step = steps[step_index]
    if not literal or token not in str(step.get("identity_bundle")):
        raise ValueError("no_address")
    new = _address_step(step, literal, token)
    if new is None:
        raise ValueError("no_address")
    steps[step_index] = new
    _invalidate_compile_report(doc)
    doc, _ = reconcile_inputs_with_step_values(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def item_words(step: dict[str, Any]) -> str:
    """What a clicked item is called in the address it opened ("Accounting" of /wiki/Accounting): a part of its label
    that later checks and links name on their own, without the rest of the label. "" when the click opened no address
    that says it."""
    state = step.get("state") or {}
    before, after = (str((state.get(k) or {}).get("url") or "") for k in ("before", "after"))
    if not after or after == before:
        return ""
    words = _spoken(urlsplit(after).path.rstrip("/").rsplit("/", 1)[-1])
    return words if len(words) >= 3 and _names(click_text_label(step), words) else ""


def _spoken(text: Any) -> str:
    """An address or selector as words: decoded, separators as spaces, no regex escapes, lower case."""
    return _words(re.sub(r"[_+\-]", " ", unquote(str(text or "")).replace("\\", ""))).lower()


def _names(text: Any, words: str) -> bool:
    return bool(re.search(r"(?<!\w)" + re.escape(_spoken(words)) + r"(?!\w)", _spoken(text)))


def _drop_item_echoes(steps: list[Any], words: str, token: str = "") -> None:
    """After the clicked item became "another one every run", nothing from that click on may still name the recorded
    one: a check for it fails on any other item, and a link to it opens the wrong one. With ``token`` the words are the
    input itself (the typed title), so a text check follows it instead of going. A step keeps at least one way to be
    found. ``steps`` starts at the clicked step."""
    clicked = steps[0] if steps else None
    for step in walk_steps(steps):
        validation = step.get("validation") if isinstance(step.get("validation"), dict) else {}
        if isinstance(validation.get("assertions"), list):
            kept_checks = []
            for a in validation["assertions"]:
                kind, target = a.get("type"), str(a.get("target") or "")
                if token and kind == "text_present":
                    target = _sub_ci(target, words, token)
                    a = {**a, "target": target}
                # Optional fixed words were read off the recorded item's own page: another item shows other words.
                page_words = kind == "text_present" and a.get("required") is False and "{{" not in target
                if kind == "url_changed" or not (page_words or _names(target, words)):   # url_changed: the address before
                    kept_checks.append(a)
            validation["assertions"] = kept_checks
        success = validation.get("success_conditions")
        if isinstance(success, dict):
            for key in ("expected_text_tokens", "control_text"):
                if isinstance(success.get(key), list):
                    success[key] = [t for t in success[key] if not _names(t, words)]
        bundle = step.get("identity_bundle") if isinstance(step.get("identity_bundle"), dict) else {}
        signals = [s for s in bundle.get("signals") or [] if isinstance(s, dict)]
        kept = [s for s in signals if not _names(s.get("selector"), words)]
        if not kept:
            continue
        fp = bundle.get("fingerprint") if isinstance(bundle.get("fingerprint"), dict) else {}
        for field in _FINGERPRINT_TEXT_FIELDS:
            if _names(fp.get(field), words):
                fp[field], bundle["stable_hash"] = "", ""
        bundle["signals"] = kept
        step["compiled_selectors"] = [c for c in step.get("compiled_selectors") or [] if not _names(c, words)]
        target = step.get("target")
        if isinstance(target, dict):
            if _names(target.get("primary_selector"), words):
                target["primary_selector"] = str(kept[0].get("selector") or "").replace("internal:", "", 1)
            if _names(target.get("css"), words):
                target["css"] = ""
            # The clicked item's own "where it sat" fallback is the first suggestion, whatever was asked for.
            target["fallback_selectors"] = [
                s for s in target.get("fallback_selectors") or []
                if not _names(s, words) and not (step is clicked and str(s).startswith(("/", "xpath=")))]


def bind_titled_pick(document: dict[str, Any], step_index: int, input_name: str, title: str,
                     container: str) -> dict[str, Any]:
    """The picked item's title is exactly what was typed to find it, so that one input picks it: the one title under
    ``container`` that reads the typed words (runtime/app/resolution/rows.js::entityRoots). ``container`` comes from
    compiler/first_row.py::titled_pick. Only on the person's "different every time"; never a step that cannot be undone."""
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    step = steps[step_index] if 0 <= step_index < len(steps) else None
    token = "{{%s}}" % input_name
    if not isinstance(step, dict) or cannot_be_undone(step) or not PLACEHOLDER_RE.fullmatch(token):
        raise ValueError("no_titled_pick")
    label, slug = click_text_label(step), item_words(step)
    bundle = step.get("identity_bundle") or {}
    was = bundle.get("fingerprint") or {}
    step["entity_binding"] = {"container_selector": container, "identifier": token, "source": "input", "match": "reads",
                              "self_target": True, "confirmed": True}
    step["identity_bundle"] = {
        **bundle, "stable_hash": "", "compat_fingerprint": "", "guid_like_attrs": [],
        "fingerprint": {k: was[k] for k in ("role", "tag") if was.get(k)},
        "signals": [{"engine": "css-structural", "selector": ":scope", "durability": 0.4,
                     "orthogonality_class": "structural", "unique_at_compile": True, "source": "compiler"}]}
    step["target"] = {"primary_selector": ":scope", "fallback_selectors": [], "css": ":scope",
                      **{k: v for k, v in (step.get("target") or {}).items() if k in ("role", "type")}}
    step["compiled_selectors"], step["name_pattern"], step["video_context"] = [], "", None
    if isinstance(step.get("recovery"), dict):
        step["recovery"] = {**step["recovery"], "anchors": []}
    step["semantic_description"] = f"Open the result titled with the {input_name.replace('_', ' ')}"
    _drop_item_echoes(steps[step_index:], title, token)
    if slug and slug != _spoken(title):
        _drop_item_echoes(steps[step_index:], slug)
    _scrub_recorded_echoes(doc, label, token)
    _invalidate_compile_report(doc)
    doc, _ = reconcile_inputs_with_step_values(doc)
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def parameterize_click_text(
    document: dict[str, Any], literal: str, name: str, *, default: str = ""
) -> tuple[dict[str, Any], int]:
    """Turn the visible text of a clicked item ("download file X from a list") into a run input.

    The only edit outside the compiler that writes ``identity_bundle`` / ``compiled_selectors``, and
    only as literal substitution of one label by ``{{name}}`` -- see ``_templated_click_step``. A click
    inside a row scope (``entity_binding``) is left to ``parameterize_literal``. Returns (new_document,
    steps changed); raises ValueError("literal_not_found") when no click carried that label safely."""
    literal = _words(literal)
    if not literal:
        raise ValueError("literal_must_be_nonempty")
    token = "{{%s}}" % name
    if not PLACEHOLDER_RE.fullmatch(token):
        raise ValueError("invalid_input_name")
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    changed = 0
    items: list[tuple[int, str]] = []   # (step, what the address it opened calls the item)
    for i, step in enumerate(steps):
        if not isinstance(step, dict) or step.get("optional_hint") or step.get("entity_binding"):
            continue
        act = step.get("action")
        if str(act.get("action") if isinstance(act, dict) else act or "").lower() not in ("click", "dblclick", "right_click"):
            continue
        new = _templated_click_step(step, literal, token)
        if new is not None:
            steps[i] = _address_step(step, literal, token) or new
            items.append((i, item_words(step)))
            changed += 1
    if not changed:
        raise ValueError("literal_not_found")
    _template_assertion_targets(steps, literal, token)
    for i, words in items:
        if words:
            _drop_item_echoes(steps[i:], words)
    _scrub_recorded_echoes(doc, literal, token)
    doc, _ = reconcile_inputs_with_step_values(doc)
    if default:
        for row in doc.get("inputs") or []:
            if isinstance(row, dict) and str(row.get("id") or "").lower() == name.lower() and not row.get("default"):
                row["default"] = default
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc, changed


def set_date_offset(document: dict[str, Any], step_index: int, days: int) -> dict[str, Any]:
    """Make a ``date_pick`` step relative: the date is worked out at run time as today plus ``days``
    (``handler_hints.date_picker.date_offset_days``, honoured by runtime/app/handlers.js) instead of
    replaying the recorded one. The step stops taking an input, so it is unbound and its value cleared;
    the caller drops the now-unused input. Raises ValueError for any other step."""
    if isinstance(days, bool) or not isinstance(days, int) or abs(days) > 3660:
        raise ValueError("date_offset_invalid")
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    if not 0 <= step_index < len(steps) or not isinstance(steps[step_index], dict):
        raise ValueError("step_index_out_of_range")
    step = steps[step_index]
    act = step.get("action")
    if str(act.get("action") if isinstance(act, dict) else act or "").lower() != "date_pick":
        raise ValueError("not_a_date_step")
    hints = dict(step.get("handler_hints") or {})
    hints["date_picker"] = {**(hints.get("date_picker") or {}), "date_offset_days": days}
    step["handler_hints"] = hints
    step["value"] = ""
    step["input_binding"] = None
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc


def parameterize_literal(
    document: dict[str, Any], literal: str, name: str, *, default: str = ""
) -> tuple[dict[str, Any], int]:
    """Turn one recorded value that isn't typed text into a run input: "this changes each run".

    Rewrites the literal to ``{{name}}`` in exactly the two places the runtime re-reads at every
    run: a navigate step's ``url`` and an entity-bound step's ``entity_binding.identifier`` (the
    row it must act on). It never touches ``target``, ``identity_bundle`` or any selector, and it
    is the same rewrite ``apply_for_each_loop_suggestion`` already applies to a loop body. The
    input is declared by ``reconcile_inputs_with_step_values`` with the recorded value as its
    default, so a run that omits it still behaves as recorded. Returns (new_document, places
    changed); raises ValueError("literal_not_found") when nothing matched.
    """
    literal = (literal or "").strip()
    if not literal:
        raise ValueError("literal_must_be_nonempty")
    token = "{{%s}}" % name
    if not PLACEHOLDER_RE.fullmatch(token):
        raise ValueError("invalid_input_name")
    doc = copy.deepcopy(document)
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    needle = literal.lower()
    changed = 0
    for step in steps:
        if not isinstance(step, dict):
            continue
        act = step.get("action")
        act = str(act.get("action") if isinstance(act, dict) else act or "").lower()
        if act == "navigate" and step.get("url"):
            templated = replace_url_literal(str(step["url"]), literal, token)
            if templated is not None:
                step["url"] = templated
                changed += 1
        eb = step.get("entity_binding")
        if isinstance(eb, dict) and eb.get("identifier") and "{{" not in str(eb["identifier"]):
            ident = str(eb["identifier"]).lower().strip()
            if needle in ident or ident in needle:
                # Only the literal part becomes the input ("Invoice #{{invoice}}"): the runtime matches a cell whole.
                templated = template_identifier(str(eb["identifier"]).strip(), literal, name) if needle in ident else token
                eb["identifier"] = templated if "{{" in templated else token
                eb["source"] = "input"
                changed += 1
    if not changed:
        raise ValueError("literal_not_found")
    _template_assertion_targets(steps, literal, token)
    _scrub_recorded_echoes(doc, literal, token)
    doc, _ = reconcile_inputs_with_step_values(doc)
    if default:
        for row in doc.get("inputs") or []:
            if isinstance(row, dict) and str(row.get("id") or "").lower() == name.lower() and not row.get("default"):
                row["default"] = default
    meta = dict(doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    doc["meta"] = meta
    return doc, changed


def replace_string_literals_in_skill_document(
    document: dict[str, Any], find: str, replace: str
) -> tuple[dict[str, Any], int]:
    """Replace a literal substring inside every step's `value` field (the recorded user-typed
    content) — never selectors, URLs, identity_bundle signals, or meta, which a blind
    substring replace previously corrupted (audit finding C1). Returns (new_document,
    match_count) so callers can surface a no-op or a large blast radius to the user."""
    if not isinstance(find, str) or not find:
        raise ValueError("find_must_be_nonempty")
    if not isinstance(replace, str):
        raise ValueError("replace_with_must_be_string")
    new_doc = dict(document)
    skills = [dict(s) for s in (new_doc.get("skills") or [])]
    match_count = 0
    if skills:
        block = dict(skills[0])
        steps = list(block.get("steps") or [])
        new_steps = []
        for step in steps:
            if isinstance(step, dict):
                step, count = _replace_in_step(step, find, replace)
                match_count += count
            new_steps.append(step)
        block["steps"] = new_steps
        skills[0] = block
    new_doc["skills"] = skills
    meta = dict(new_doc.get("meta") or {})
    meta["version"] = int(meta.get("version", 1)) + 1
    new_doc["meta"] = meta
    return new_doc, match_count
