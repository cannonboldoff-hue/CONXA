"""Read-a-value steps: what each one is called and which column or field it reads."""

from __future__ import annotations

import json
import re
from typing import Any

from conxa_compile.compiler.build_common import _step_action_name
from conxa_compile.compiler.content_free_identity import (
    address_names_value, repeated_names, strip_value_from_identity,
)
from conxa_core.models.skill_spec import SkillStep, ValidationBlock


# Words that name a part of a page, never what was read from it.
_STRUCTURAL_NAMES = frozenset({"header", "footer", "section", "main", "content", "container", "panel", "region", "div", "body",
                               "nav", "article", "aside", "wrapper", "page", "table", "list", "row", "cell", "column"})


def _extract_label(ev: dict[str, Any], target: dict[str, Any]) -> str:
    """What a captured value is called: the element's label, then the nearest words ("Total"), then the heading of its
    section as a last resort (a heading names the page, not the value: BUILD-117 (11)). Its own text is the value
    itself when it holds a digit ("Rs. 400"), so that never names it; a label-like text ("Order total") may."""
    for field in ("aria_label", "label_text", "placeholder", "name"):
        if str(target.get(field) or "").strip():
            return str(target[field])
    column = str((ev.get("extras") or {}).get("column_header") or "").strip()
    if column:
        return column   # a table cell is named for its column ("Email"), its own text is the data, never page furniture (BUG-19)
    own = str(target.get("inner_text") or "").strip()
    if own and not re.search(r"\d", own):
        return own
    for anchor in ev.get("anchors") or []:
        text = str((anchor or {}).get("element") or "").strip() if isinstance(anchor, dict) else ""
        # A landmark's whole text (a menu bar read as one line) names nothing: only a short label may name the value.
        if text and not re.search(r"\d", text) and len(text.split()) <= 3 and "navigation" not in text.lower():
            return text
    # A whole paragraph or forecast read under a heading is not "the heading": it named a 7-day forecast "Washington dc" (UX-37).
    if len(own) > 60:
        return "text"
    heading = _section_name(ev.get("extras") or {})
    # A heading that is also the page's title names the page ("New York NY"), not what was read on it (T-UX-01).
    if heading and heading.lower() in str((ev.get("page") or {}).get("title") or "").lower():
        return "result"
    return heading


def _section_name(extras: dict[str, Any]) -> str:
    """The section heading a value sits under, "" for the heading of a menu ("Repository navigation"): it is the page's
    own furniture and names nothing that was read (MD-10)."""
    heading = str(extras.get("section_heading") or "").strip()
    return "" if "navigation" in heading.lower() else heading


# Names that say nothing about what was read.
_EMPTY_NAMES = frozenset({"", "value", "result", "text", "extracted_value"})


def _record_words(events: list[dict[str, Any]]) -> list[str]:
    """What the person typed or clicked: a record's own words (a customer's name), which never find or name a read."""
    said = (str((e.get("action") or {}).get("value") or "") if str((e.get("action") or {}).get("action") or "") == "type"
            else str((e.get("target") or {}).get("inner_text") or "") if "click" in str((e.get("action") or {}).get("action") or "")
            else "" for e in events)
    return [w for w in (" ".join(t.lower().split()) for t in said) if len(w) >= 3]


def _field_words(ev: dict[str, Any], target: dict[str, Any]) -> list[str]:
    """Words that name the field itself and not the record on it: the section's heading (unless it is the page's own
    title) and the element's class names, which are the site's code ("issueNumberText")."""
    heading = _section_name(ev.get("extras") or {})
    if heading.lower() in str((ev.get("page") or {}).get("title") or "").lower():
        heading = ""
    said = " ".join([heading, *(str(c) for c in target.get("classes") or [])])
    return sorted({w.lower() for w in re.findall(r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])", said)})


def _name_reads_from_intent(steps: list[SkillStep], events: list[dict[str, Any]]) -> None:
    """A read nothing on the page names takes the name the second opinion gave the step: "read_issue_number" shows as
    "issue_number" (MD-10). Meaning only, never how the value is found. Only words that name the field are taken
    (``_field_words``): the model may write a record's own name ("read_john_smith_phone"). A name another step already
    uses is left alone."""
    taken = {str(s.value) for s in steps if _step_action_name(s) == "extract"} | {
        str(s.input_binding) for s in steps if s.input_binding}
    used = json.dumps([s.model_dump(mode="json") for s in steps])
    data = [f"_{re.sub(r'[^a-z0-9]+', '_', w).strip('_')}_" for w in _record_words(events)]
    for step in steps:
        field_words = (step.signals or {}).get("read_name_words")   # set only on a read nothing on the page names
        if _step_action_name(step) != "extract" or field_words is None:
            continue
        named = re.fullmatch(r"read_([a-z_]{3,40})", str(step.intent or ""))   # no digits: those would be the data
        name = named.group(1).strip("_") if named else ""
        if (name in _EMPTY_NAMES or name in _STRUCTURAL_NAMES or name in taken or "{{%s}}" % step.value in used
                or not set(name.split("_")) <= set(field_words) or any(w in f"_{name}_" for w in data)):
            continue
        taken.add(name)
        step.value = name


def _finish_extract_steps(steps: list[SkillStep], events: list[dict[str, Any]]) -> None:
    """Turn each recorded ``extract`` event's step into a read-a-value step.

    The target (identity bundle, selectors) was built exactly as for a click -- nothing about how
    the element is found is special. What this adds is meaning, all of it from the recording and
    never from a model: the output name (the recorder's suggestion, made unique), what to read
    (``extras.extract``: text, an input's value, or an attribute) and no assertions, since the
    step has no effect on the page to verify."""
    # A run's input and a value it reads back must never share a name: the read would count as "produced by the run" and
    # the input would never be declared (BUG-32: a date field read back as "date" left a date step with no input).
    inputs: set[str] = {str(s.input_binding) for s in steps
                        if s.input_binding and (s.action if isinstance(s.action, str) else str((s.action or {}).get("action") or "")) != "extract"}
    taken = set(inputs)
    typed = [t for e in events if str((e.get("action") or {}).get("action") or "") == "type"
             if len(t := " ".join(str((e.get("action") or {}).get("value") or "").lower().split())) >= 3]
    record_words = _record_words(events)
    for step, ev in zip(steps, events):
        act = step.action if isinstance(step.action, str) else str((step.action or {}).get("action") or "")
        if act != "extract":
            continue
        extras = ev.get("extras") if isinstance(ev.get("extras"), dict) else {}
        raw = extras.get("extract") if isinstance(extras.get("extract"), dict) else {}
        source = str(raw.get("source") or "text")
        spec: dict[str, Any] = {"source": source if source in ("text", "value", "attribute") else "text"}
        if spec["source"] == "attribute" and raw.get("attribute"):
            spec["attribute"] = str(raw["attribute"])
        if raw.get("pattern"):
            spec["pattern"] = str(raw["pattern"])[:200]
        rows = raw.get("shape") == "rows"   # a whole table or list, not one value
        if rows:
            spec = {"source": "text", "shape": "rows", "max_rows": 50}
            if isinstance(raw.get("recorded_rows"), int) and raw["recorded_rows"] > 0:
                spec["recorded_rows"] = raw["recorded_rows"]   # the count at the pick; a run that reads fewer is flagged (EZ-51)
            # Link-buttons the person pressed while picking the list (Read, Borrow): the read keeps those columns (EZ-53).
            marked = [str(t)[:60] for t in (raw.get("button_classes") or []) if isinstance(t, str) and t.strip()][:4]
            if marked:
                spec["button_classes"] = marked
        target = ev.get("target") if isinstance(ev.get("target"), dict) else {}
        column = str(extras.get("column_header") or "").strip()
        eb = step.entity_binding
        # The words beside the value ("stars", "Phone number") find it and name it when nothing else does: its own
        # words are the data and the rest is a place on the page (MD-12, MD-14). Never a row's step, never typed words.
        caption = " ".join(str(raw.get("caption") or "").split())[:40]
        if (caption and not rows and spec["source"] == "text" and not column and not (eb and eb.container_selector)
                and not any(w in caption.lower() for w in record_words) and _found_only_by_place_or_value(step, target)):
            spec["caption"] = caption
        labelled = any(str(target.get(f) or "").strip() for f in ("aria_label", "label_text", "placeholder", "name"))
        wanted = str((ev.get("action") or {}).get("value") or "") or (
            _list_label(raw) or "table" if rows
            else caption if spec.get("caption") and not labelled else _extract_label(ev, target))
        read_words = " ".join(str(target.get("inner_text") or "").lower().split())
        if not rows and any(t in read_words for t in typed) and not (target.get("aria_label") or extras.get("column_header")):
            wanted = "result"   # the words read are what was searched for: the data, never the value's name (UX-37)
        if wanted.strip().lower() in _STRUCTURAL_NAMES:
            # "Header" names a part of the page, not the value (UX-23): the section's own heading does, else a plain word.
            wanted = _section_name(extras) or ("table" if rows else "value")
        weak = not rows and not labelled and not column and not spec.get("caption") and (
            wanted.strip().lower() in _EMPTY_NAMES or wanted.strip() == str(extras.get("section_heading") or "").strip())
        base = re.sub(r"[^a-z0-9]+", "_", wanted.lower()).strip("_")[:40].strip("_")
        base = re.sub(r"^[0-9_]+", "", base) or "extracted_value"
        words = [w for w in base.split("_") if w]
        half = len(words) // 2
        if half and len(words) == half * 2 and words[:half] == words[half:]:
            base = "_".join(words[:half])   # a name that is its owner and itself ("markdown_it_markdown_it") reads once (BUG-04)
        if base in inputs:
            base = f"{base}_shown"   # "date_shown" reads as what it is; "date_2" read as a second date (UX-58)
        name, n = base, 2
        while name in taken:
            name = f"{base}_{n}"
            n += 1
        taken.add(name)
        if column and not rows and eb is not None and eb.identifier and eb.container_selector:
            spec["column"] = column[:60]   # the row is found by its words; the cell is the one under this column header (BUG-20)
        if not rows and spec["source"] != "attribute" and _looks_numeric(str(target.get("inner_text") or "")):
            spec["expect"] = "number"   # checked at run time: a different line of words is never returned (BUG-014)
        own = str(target.get("inner_text") or "").strip()
        # A bold line or a column title is a heading too, whatever its tag (the forecast page's is a <b>, BUG-03).
        title_tags = ("h1", "h2", "h3", "h4", "h5", "h6", "b", "strong", "th", "caption", "legend", "dt")
        heading = str(target.get("tag") or "").lower() in title_tags or str(target.get("role") or "").lower() == "heading"
        if weak:
            step.signals["read_name_words"] = _field_words(ev, target)
        if rows:
            step.signals["extract_hint"] = {"rows": True, "label": _list_label(raw)[:60]}
        elif heading or (0 < len(own) < 12 and not re.search(r"\d", own)):
            # Only a heading or a word or two was read: ask whether the table or list under it was meant (BUG-03).
            step.signals["extract_hint"] = {"short": True}
        elif step.entity_binding is not None and step.entity_binding.container_selector:
            # One item out of a repeated list (a search result): ask whether the whole list was meant (BUG-04).
            step.signals["extract_hint"] = {"list_item": True}
        step.value = name
        step.input_binding = None
        step.extract = spec
        if spec["source"] == "text":
            strip_value_from_identity(step, target)   # the words are the data, never the way to find the element
        step.validation = ValidationBlock()


def _keep_read_names_off_inputs(steps: list[SkillStep]) -> None:
    """A value a step reads back never takes the name of an input. ``_finish_extract_steps`` checks this before the date
    picker and the typed boxes are bound, so a date field read back as "date" was named like the date that was picked, the
    run counted the input as made by the run, and no date was ever asked for (BUG-32)."""
    inputs = {str(s.input_binding) for s in steps if s.input_binding and _step_action_name(s) != "extract"}
    taken = inputs | {str(s.value) for s in steps if _step_action_name(s) == "extract"}
    for step in steps:
        if _step_action_name(step) != "extract" or str(step.value) not in inputs:
            continue
        base = f"{step.value}_shown"   # "date_shown" reads as what it is; "date_2" read as a second date (UX-58)
        step.value, n = base, 2
        while step.value in taken:
            step.value, n = f"{base}_{n}", n + 1
        taken.add(step.value)


def _unpin_searched_reads(steps: list[SkillStep], literals: Any) -> None:
    """A result read after a search is never found by the recorded result's words (BUG-43). A new build keeps no input
    default, so the editor's own unpinning, which works from defaults, never ran on it: here the typed words are known."""
    from conxa_compile.editor.input_mutations import _unpin_reads

    literals = list(literals)
    for i, step in enumerate(steps):
        if _step_action_name(step) != "extract":
            continue
        doc = step.model_dump()
        if any([_unpin_reads([doc], literal) for literal in literals]):
            steps[i] = SkillStep.model_validate(doc)


def _found_only_by_place_or_value(step: SkillStep, target: dict[str, Any]) -> bool:
    """True when every way the step finds its element counts along the page or names the value itself: neither finds
    the same field on another record."""
    own = target.get("inner_text")
    names = repeated_names(step.identity_bundle.fingerprint, own)
    return all(s.engine in ("xpath", "relational") or address_names_value(s.selector, own, names)
               for s in step.identity_bundle.signals)


def _list_label(raw: dict[str, Any]) -> str:
    """What a captured table or list is called. A heading that opens with a count ("370k results") names the list by what
    follows it ("results"): the count is this page's, and cut at its digits it read "K results" (EZ-56). Only a number
    that reads as a count goes: "2024 filings" and "10 largest clients" keep theirs."""
    label = str(raw.get("label") or "").strip()
    count = r"^(?:\d[\d.,]*\s*[kKmM]\+?|\d[\d.,]*\+|\d{1,3}(?:,\d{2,3})+|\d+(?=\s+(?:results?|items?|rows?|records?|matches|entries)\b))\s+(?=\D)"
    return re.sub(count, "", label, flags=re.I) or label


def _looks_numeric(text: str) -> bool:
    """Digits with at most a short unit or currency word beside them (mirrors step_utils.js::looksNumeric)."""
    return bool(re.search(r"\d", text)) and len(re.sub(r"[\d\s.,:%+\-/()₹$€£]", "", text)) <= 4
