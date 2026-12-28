"""An element whose words are the data is never found by those words (BUILD-101 (7), plan W-D).

A captured value ("Rs. 400", the first result's price) is read off an element whose text IS the value. Left in the
element's identity (its fingerprint text, a `text=` or role-name address, the hash name), the words that change on every
run decide whether the element is found: a different search and the step cannot find its own element. Here those words
are taken out of the identity, so the element is found by where it sits and by what is around it (its label, its
section's heading, its address in the page, its role); the words are only read afterwards.

Pure, no model. Never leaves a step with no way to be found: an address that does not name the words is kept, and when
every address names them the step keeps them all (a recording whose only handle is its text is better than none).
"""

from __future__ import annotations

import re
from typing import Any

from conxa_compile.compiler.stable_hash import compute_stable_hash


def _norm(text: Any) -> str:
    return " ".join(str(text or "").lower().split())


def is_value_text(text: Any) -> bool:
    """Text with a digit in it is a value ("Rs. 400"); one without is a label ("Order total") and a label is a fine way to
    find an element: it is the same line build_reads.py::_extract_label draws between naming a capture and not naming it."""
    words = _norm(text)
    return len(words) >= 2 and bool(re.search(r"\d", words))


# The names a person or a screen reader is given; the form-field `name` is the site's own key and is not one of them.
_VISIBLE_NAMES = ("aria_label", "title", "alt", "label_text", "placeholder", "value_label")
# Tags that resolver.js compares as a role (its ROLE_ALIASES).
_COMPARED_TAGS = frozenset({"input", "textarea", "select", "a", "button", "img"})
_NUMBER_RE = re.compile(r"\d+(?:[.,'’]\d+|\s\d{3}(?!\d))*")


def _numbers(text: Any) -> set[str]:
    """The numbers in a text, however they are written: "5,914", "5 914" and "5914.00" are all 5914."""
    out = set()
    for number in _NUMBER_RE.findall(str(text or "")):
        cents = re.search(r"[.,](\d{1,2})$", number)
        whole = re.sub(r"\D", "", number[:cents.start()] if cents else number)
        part = cents.group(1).rstrip("0") if cents else ""
        out.add(f"{whole}.{part}" if part else whole)
    return out


def repeats_value(name: Any, value: Any) -> bool:
    """True when a name says the value read, in the same or other words: "5914 Indian rupees" for "₹5,914" (MD-43). The
    numbers decide, so no list of currencies or units is needed; "Total for order 77" does not repeat "₹5,914"."""
    numbers = _numbers(value)
    return bool(numbers) and numbers <= _numbers(name)


def repeated_names(fp: Any, value: Any) -> set[str]:
    """Every visible name in the fingerprint that repeats the value read, normalized."""
    return {_norm(getattr(fp, f)) for f in _VISIBLE_NAMES if repeats_value(getattr(fp, f), value)}


def address_names_value(address: Any, value: Any, names: set[str]) -> bool:
    """True when an address finds the element by the value read: it holds the value's own words, or quotes a whole name
    that repeats it (``[name="5914 Indian rupees"]``). A name is never looked for inside a class: "5" is not "tier-5"."""
    said, words = _norm(address), _norm(value)
    return bool(words and words in said) or any(f"{q}{name}{q}" in said for name in names for q in "\"'")


def _shows_value(text: Any, value: Any, names: set[str]) -> bool:
    """True when words beside the element (a heading, a caption) show the value read. A small number is often there by
    chance ("Top 10 gainers", "Step 3"), so it takes the value's own words ("3 days"), or numbers of three digits or more
    or with decimals ("Order 1234")."""
    said, words = _norm(text), _norm(value)
    if said == words or said in names:
        return True
    if not repeats_value(said, words):
        return False
    numbers = _numbers(words)
    if any("." in n for n in numbers) or sum(len(n) for n in numbers) >= 3:
        return True
    return bool(re.search(r"[^\d\s.,]", words)
                and re.search(rf"(?<!\w){re.escape(words)}(?!\w|[.,]\d)", said))


def _has_own_evidence(fp: Any) -> bool:
    """True when the run can score the element by something other than what is around it (resolver.js::scoreCandidate).
    A role that is only the tag ("span") is never compared there (``comparableRole``)."""
    role = fp.role.lower()
    return bool(fp.data_testid or fp.element_id or fp.name or fp.inner_text or fp.aria_label or fp.title or fp.alt
                or (role and (role != fp.tag.lower() or role in _COMPARED_TAGS)))


def strip_input_words(step: Any, literals: Any) -> None:
    """Take a heading or nearby words that hold a value the run is given ("Deal for Maria Lopez") out of the identity:
    another run shows other words there, and the step would then score against its own element. The element's own words
    are not touched, and the words around it stay when they are all it can be found by."""
    bundle = getattr(step, "identity_bundle", None)
    values = [v for v in (_norm(x) for x in literals) if len(v) >= 3]
    if bundle is None or not values:
        return

    def holds(text: Any) -> bool:
        said = _norm(text)
        return any(re.search(rf"(?<!\w){re.escape(v)}(?!\w)", said) for v in values)

    fp = bundle.fingerprint
    if _has_own_evidence(fp) and holds(fp.section_heading):
        fp.section_heading = ""
    anchors = [a for a in fp.anchor_phrases if not holds(a)]
    if anchors or fp.section_heading or _has_own_evidence(fp):
        fp.anchor_phrases = anchors


def strip_value_from_identity(step: Any, target: dict[str, Any]) -> bool:
    """Remove the element's own text (``target["inner_text"]``, as recorded) from ``step``'s identity bundle: its
    fingerprint words, any name that repeats the value, words beside it that show it, every address that finds it by
    them, the recovery hint words and the hash name. Returns True when anything changed."""
    words = _norm(target.get("inner_text"))
    bundle = getattr(step, "identity_bundle", None)
    if bundle is None or not is_value_text(words):
        return False
    changed = False
    fp = bundle.fingerprint
    names = repeated_names(fp, words)
    for field in ("inner_text", "name", "title", "alt", "value_label"):
        if words in _norm(getattr(fp, field, "")):
            setattr(fp, field, "")
            changed = True
    for field in _VISIBLE_NAMES:
        if repeats_value(getattr(fp, field), words):
            setattr(fp, field, "")
            changed = True
    # Words beside it that show the value: a search would prefer whatever element shows the old value today. The last
    # thing the element can be recognised by stays; the words around it are not counted on when deciding on the heading.
    if _has_own_evidence(fp) and _shows_value(fp.section_heading, words, names):
        fp.section_heading = ""
    anchors = [a for a in fp.anchor_phrases if not _shows_value(a, words, names)]
    if anchors or fp.section_heading or _has_own_evidence(fp):
        fp.anchor_phrases = anchors
    recovery = getattr(step, "recovery", None)
    if recovery is not None:
        recovery.anchors = [a for a in recovery.anchors if a.get("relation") == "target_sentence"
                            or not _shows_value(a.get("element") or a.get("text"), words, names)]

    def says(text: Any) -> bool:
        return address_names_value(text, words, names)

    kept = [sig for sig in bundle.signals if not says(sig.selector)]
    if kept and len(kept) != len(bundle.signals):
        bundle.signals = kept
        changed = True
    # The step's own recorded address and fallbacks name the words too: "First published in 1965" kept in the primary
    # address made every other search fail to find the read (BUG-43).
    step_target = getattr(step, "target", None)
    if kept and isinstance(step_target, dict):
        if says(step_target.get("primary_selector")):
            step_target["primary_selector"] = kept[0].selector.replace("internal:", "", 1)
            changed = True
        fallbacks = step_target.get("fallback_selectors")
        if isinstance(fallbacks, list) and any(says(f) for f in fallbacks):
            step_target["fallback_selectors"] = [f for f in fallbacks if not says(f)]
            changed = True
    if changed:
        # The same input the recorder's hash had, minus the words (compiler/build_identity.py::_build_identity_bundle).
        bundle.stable_hash = compute_stable_hash({
            "tag": str(target.get("tag") or ""), "parent_tag": "", "aria_label": fp.aria_label,
            "name": str(target.get("name") or ""), "inner_text": "", "value_label": fp.value_label,
            "attributes": target.get("attributes") or {},
        })
    return changed
