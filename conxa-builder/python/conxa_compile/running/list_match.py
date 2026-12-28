"""Match a list's columns to a workflow's fields when the names are not exactly the same. Code only, no model.

Each pair of (field, column) gets a score from what the column is called and, for fields with a known shape
(PAN, GSTIN, email), from what is inside it. A score of 0.9 or more is "high"; anything lower is a guess that the
screen marks "please check". A secret field is matched by name only: its column is never read.
"""

from __future__ import annotations

import difflib
import re
from typing import Any

from conxa_compile.running import list_clean, run_list

HIGH = 0.9
_FLOOR = 0.6
_SNIFFED = ("pan", "gstin", "email")   # shapes sure enough to name a column by what is in it
_SAMPLE = 50

# Names that mean the same thing in the lists these offices keep. A group never mixes two different things
# (an invoice date and a due date are not here).
_GROUPS = [
    {"pan", "pannumber", "panno", "panid", "permanentaccountnumber"},
    {"gstin", "gstn", "gstno", "gstnumber", "gstinno", "gstinnumber", "gstregistrationnumber"},
    {"tan", "tannumber", "tanno"},
    {"email", "emailid", "emailaddress", "mail", "mailid"},
    {"phone", "phoneno", "phonenumber", "mobile", "mobileno", "mobilenumber", "contact", "contactno", "contactnumber", "telephone", "tel"},
    {"name", "clientname", "assessee", "assesseename", "nameofassessee", "party", "partyname", "customer", "customername", "taxpayername"},
    {"amount", "total", "totalamount", "value", "grandtotal", "invoiceamount", "amountpaid", "payable", "amountpayable"},
    {"invoice", "invoiceno", "invoicenumber", "billno", "billnumber", "bill"},
    {"dob", "dateofbirth", "birthdate"},
    {"address", "addr", "addressline", "fulladdress"},
    {"pincode", "pin", "postalcode", "zip", "zipcode"},
    {"note", "notes", "remark", "remarks", "comment", "comments", "narration"},
]


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def _tokens(text: str) -> set[str]:
    text = re.sub(r"([a-z])([A-Z])", r"\1 \2", text)
    return set(re.findall(r"[a-z0-9]+", text.lower()))


def _names(field: dict[str, Any]) -> list[str]:
    return [n for n in (field["name"], field.get("label") or "") if n]


def _name_score(field: dict[str, Any], header: str) -> float:
    h, ht = _norm(header), _tokens(header)
    best = 0.0
    for name in _names(field):
        n, nt = _norm(name), _tokens(name)
        if not n or not h:
            continue
        if n == h:
            return 1.0
        if any(n in g and h in g for g in _GROUPS):
            best = max(best, 0.9)
        if len(n) >= 3 and len(h) >= 3 and (n in h or h in n):
            best = max(best, 0.7)
        if nt and ht:
            overlap = len(nt & ht) / len(nt | ht)
            if overlap >= 0.5:
                best = max(best, 0.6 + 0.2 * overlap)
        ratio = difflib.SequenceMatcher(None, n, h).ratio()
        if ratio >= 0.8:
            best = max(best, 0.85 * ratio)
    return best


def _fit(field: dict[str, Any], cells: list[str]) -> float:
    """The share of this column's cells that look like what the field holds, 0 when that cannot be told."""
    kind = list_clean.kind_of(field)
    if kind not in _SNIFFED:
        return 0.0
    cells = [list_clean.tidy(c, field) for c in cells if c and c.strip()][:_SAMPLE]
    if not cells:
        return 0.0
    return sum(list_clean.problem(c, field) is None for c in cells) / len(cells)


def suggest(headers: list[str], rows: list[dict[str, str]], inputs: list[dict[str, Any]],
            taken: dict[str, str] | None = None) -> dict[str, dict[str, Any]]:
    """For each field not already in ``taken``: ``{"column", "score", "how", "level"}``, where ``how`` is "name" (the
    same name, or a known synonym), "similar" (nearly the name) or "values" (what is inside fits), and ``level``
    is "high" or "check". One column serves one field. A field with no column that scores high enough is left out."""
    taken = taken or {}
    scored = []
    for field in inputs:
        if field["name"] in taken:
            continue
        for h in headers:
            by_name = _name_score(field, h)
            fit = 0.0 if field.get("sensitive") else _fit(field, [r.get(h, "") for r in rows])
            by_values = 0.85 * fit if fit >= 0.8 else 0.0
            score = min(0.95, max(by_name, by_values) + (0.1 if by_name >= 0.6 and by_values else 0.0))
            if by_name == 1.0:
                score = 1.0
            if score >= _FLOOR:
                how = "name" if by_name >= HIGH else "similar" if by_name >= by_values else "values"
                scored.append((score, field["name"], h, how))
    out: dict[str, dict[str, Any]] = {}
    used: set[str] = set(taken.values())
    for score, name, header, how in sorted(scored, key=lambda t: -t[0]):
        if name not in out and header not in used:
            out[name] = {"column": header, "score": round(score, 2), "how": how, "level": "high" if score >= HIGH else "check"}
            used.add(header)
    return out


def warnings(rows: list[dict[str, str]], match: dict[str, str], inputs: list[dict[str, Any]]) -> dict[str, str]:
    """Fields whose chosen column does not look like what the field holds, in plain words, keyed by field name.
    Advice only: the person may know better. Only shapes that are certain (PAN, GSTIN, email) are judged."""
    out = {}
    for field in inputs:
        column = match.get(field["name"])
        if not column or field.get("sensitive") or list_clean.kind_of(field) not in _SNIFFED:
            continue
        cells = [r.get(column, "") for r in rows if (r.get(column) or "").strip()]
        if cells and _fit(field, cells) < 0.5:
            label = field.get("label") or field["name"].replace("_", " ")
            out[field["name"]] = f"Most of what is in “{column}” does not look like a {label}."
    return out


def code_match(headers: list[str], rows: list[dict[str, str]], inputs: list[dict[str, Any]],
               saved: dict[str, Any] | None = None) -> tuple[dict[str, str], dict[str, str], bool]:
    """Everything code can match with no model: ``(match, how, same_file)``. In order: what the person chose
    before (for every column still in the file), the same names, then synonyms, close names and contents.
    ``how`` per field is "saved", "name" (sure), "similar" or "values" (a guess the person should look at).
    The same file as last time keeps exactly what the person chose, "Not in the list" included."""
    saved = saved or {}
    same_file = saved.get("headers") == headers
    match = run_list.read_match(saved.get("match"), headers, inputs)
    how = dict.fromkeys(match, "saved")
    if not same_file:
        for name, column in run_list.guess(headers, inputs).items():
            if name not in match and column not in match.values():
                match[name], how[name] = column, "name"
        for name, got in suggest(headers, rows, inputs, taken=match).items():
            match[name], how[name] = got["column"], "name" if got["level"] == "high" else got["how"]
    return match, how, same_file
