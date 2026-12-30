"""Tidy and check the cells of a list before a workflow is given them. Code only, no model.

``tidy`` makes only changes that cannot alter what a value means (spaces, letter case of codes, separators,
Excel's ".0"). A value that could mean two things is never changed here: ``problem`` reports it instead and
a person decides. A secret field (a password) is never touched.
"""

from __future__ import annotations

import re
from typing import Any

# The Indian codes the first customers use, plus the two other things every list has.
_PAN = re.compile(r"[A-Z]{5}\d{4}[A-Z]")
_GSTIN = re.compile(r"\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]")
_EMAIL = re.compile(r"[^@\s]+@[^@\s]+\.[^@\s]+")
_INVISIBLE = dict.fromkeys(map(ord, "​‌‍⁠﻿­"), None)
_SPACES = dict.fromkeys(map(ord, "      "), " ")
_DOT_ZERO = re.compile(r"(\d+)\.0+")
_SHORT_FORM = re.compile(r"\d(\.\d+)?[eE]\+\d+")   # what Excel turns a long number into

_WORDS = (
    ("pan", {"pan"}), ("gstin", {"gstin", "gstn"}), ("email", {"email", "emailid", "mail"}),
    ("phone", {"phone", "mobile", "tel", "telephone", "whatsapp", "cell"}),
    ("id", {"id", "number", "no", "code", "account", "folio", "ref", "reference", "acknowledgement"}),
)


def kind_of(field: dict[str, Any] | None) -> str:
    """What a field holds, from its own definition: secret, date, pan, gstin, email, phone, id or text."""
    if not field:
        return "text"
    if field.get("sensitive"):
        return "secret"
    if field.get("file"):
        return "file"   # a path: changing one letter or space points at another file
    if str(field.get("format") or "").startswith("date"):
        return "date"
    words = set(re.findall(r"[a-z]+", f"{field.get('name') or ''} {field.get('label') or ''}".lower()))
    return next((kind for kind, names in _WORDS if words & names), "text")


def tidy(value: str, field: dict[str, Any] | None) -> str:
    """The cell with only meaning-safe changes made."""
    kind = kind_of(field)
    if kind in ("secret", "file"):
        return value
    text = " ".join(value.translate(_INVISIBLE).translate(_SPACES).split())
    if kind in ("pan", "gstin"):
        return re.sub(r"[\s\-_.]", "", text).upper()
    if kind == "email":
        return text.removeprefix("mailto:").replace(" ", "").lower()
    if kind == "phone":
        return re.sub(r"[\s\-.()]", "", text)
    if kind == "id" and _DOT_ZERO.fullmatch(text):
        return _DOT_ZERO.fullmatch(text).group(1)  # type: ignore[union-attr]
    return text


def problem(value: str, field: dict[str, Any] | None) -> str | None:
    """Why an already tidied, non-empty value cannot be used for this field, in plain words; None when it can."""
    kind = kind_of(field)
    if kind == "pan" and not _PAN.fullmatch(value):
        return "is not a PAN (five letters, four digits, one letter)"
    if kind == "gstin" and not _GSTIN.fullmatch(value):
        return "is not a GSTIN (15 characters)"
    if kind == "email" and not _EMAIL.fullmatch(value):
        return "is not an email address"
    if kind == "phone" and not 7 <= len(re.sub(r"\D", "", value)) <= 15:
        return "is not a phone number"
    if kind == "id" and _SHORT_FORM.fullmatch(value):
        return "was shortened by Excel (like 1.2E+11); format the column as Text and enter it again"
    pattern = (field or {}).get("pattern")
    if pattern and kind not in ("secret", "file"):
        try:
            if not re.search(str(pattern), value):
                return "is not in the form this field expects"
        except re.error:
            pass   # a pattern we cannot read is not a reason to stop a list
    return None
