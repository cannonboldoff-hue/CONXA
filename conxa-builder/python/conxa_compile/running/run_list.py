"""Run one workflow once per row of a spreadsheet, on this computer.

Code reads the file, applies the column match and keeps the journal; a model only ever proposes which
column fills which field. A row is written down before it runs, so closing Conxa can never run it twice.
"""

from __future__ import annotations

import csv
import datetime as dt
import functools
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any, Callable

from conxa_compile.running import list_clean
from conxa_compile.running.run_files import FOLDER_LISTS, VERSION_COLUMN, version

MAX_ROWS = 2000
_MAX_BYTES = 10 * 1024 * 1024
_SAMPLE_ROWS = 3
_FAILURES_IN_A_ROW = 3
# A failure that every later row would meet too: the website is down or slow, the sign-in is gone, this person
# may not do it. The list stops at once instead of after three rows.
_WHOLE_LIST_FAULTS = {"fault:network", "fault:auth_expired", "fault:no_permission", "fault:rate_limited"}
_SECRET_HEADER = re.compile(r"pass|pwd|secret|token|pin\b|mpin|cvv|otp|credential|log ?in.?key|api.?key", re.I)


class ListError(ValueError):
    """Something about the file the person can put right; the message is for them."""


def _cell(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, dt.datetime) and value.time() == dt.time():
        value = value.date()
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def _raw_rows(path: Path) -> list[list[str]]:
    if path.stat().st_size > _MAX_BYTES:
        raise ListError("That file is too large. Split it into smaller lists.")
    if path.suffix.lower() in (".xlsx", ".xlsm"):
        import openpyxl

        book = openpyxl.load_workbook(path, read_only=True, data_only=True)
        try:
            return [[_cell(v) for v in row] for row in book.worksheets[0].iter_rows(values_only=True)]
        finally:
            book.close()
    if path.suffix.lower() not in (".csv", ".tsv", ".txt"):
        raise ListError("Choose a CSV or Excel (.xlsx) file.")
    data = path.read_bytes()
    if data[:2] in (b"\xff\xfe", b"\xfe\xff"):
        text = data.decode("utf-16")
    else:
        try:
            text = data.decode("utf-8-sig")
        except UnicodeDecodeError:
            text = data.decode("cp1252", errors="replace")
    if "\x00" in text:   # cp1252 accepts any bytes
        raise ListError("That file is not a text list Conxa can read. Save it from Excel as “CSV UTF-8”.")
    first = text.split("\n", 1)[0]
    delimiter = max((",", ";", "\t"), key=first.count)
    return [[_cell(v) for v in row] for row in csv.reader(text.splitlines(keepends=True), delimiter=delimiter)]


def line_numbers(path: Path) -> list[int]:
    """The spreadsheet's own row number of each data row (empty lines are skipped but still counted, T-UX-15)."""
    return [n for n, r in enumerate(_raw_rows(Path(path)), 1) if any(r)][1:]


def read_table(path: Path) -> tuple[list[str], list[dict[str, str]]]:
    try:
        raw = _raw_rows(Path(path))
    except ListError:
        raise
    except Exception as exc:  # a missing, locked or damaged file
        raise ListError("That file could not be read. Is it open somewhere else, or damaged?") from exc
    raw = [r for r in raw if any(r)]
    if len(raw) < 2:
        raise ListError("The file needs a row of column names and at least one row under it.")
    names, body = raw[0], raw[1:]
    extra = next((n for n, r in enumerate(body, 2) if any(r[len(names):])), None)
    if extra is not None:
        raise ListError(f"Row {extra} has more values than there are column names. A value with a comma in it "
                        "(like 4,85,000) needs quotes around it, or save the file from Excel as CSV.")
    keep = [i for i, name in enumerate(names) if name or any(i < len(r) and r[i] for r in body)]
    headers = [names[i] for i in keep]
    if "" in headers or len(set(headers)) != len(headers):
        raise ListError("Every column needs its own name in the first row.")
    if len(body) > MAX_ROWS:
        raise ListError(f"A list can have at most {MAX_ROWS} rows.")
    return headers, [{names[i]: (r[i] if i < len(r) else "") for i in keep} for r in body]


def heads_up(path: Path, rows: list[dict[str, str]], match: dict[str, str]) -> list[str]:
    """What the file holds that the person might not expect, in plain words: empty lines that were left out, and rows
    that say the same thing (each still runs; nothing is dropped without being said, UX-33)."""
    notes: list[str] = []
    try:
        blank = sum(1 for r in _raw_rows(Path(path))[1:] if not any(r))
    except Exception:  # noqa: BLE001 -- the notes are a courtesy; the list screen reports a bad file
        blank = 0
    if blank:
        notes.append(f"{blank} empty {'line was' if blank == 1 else 'lines were'} left out.")
    columns = [c for c in dict.fromkeys(match.values()) if c]
    seen: dict[tuple[str, ...], list[int]] = {}
    lines = line_numbers(path) if blank else range(2, len(rows) + 2)
    for n, row in zip(lines, rows):
        seen.setdefault(tuple(row.get(c, "").strip().lower() for c in columns), []).append(n)
    for group in (g for g in seen.values() if len(g) > 1 and columns):
        notes.append(f"Rows {', '.join(map(str, group[:-1]))} and {group[-1]} say the same thing. Each one will run. "
                     "Leave one out if that is not what you want.")
    return notes[:5]


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]", "", text.lower())


def guess(headers: list[str], inputs: list[dict[str, Any]]) -> dict[str, str]:
    """Columns whose name is the field's own name or label. No model needed."""
    by_name = {_norm(h): h for h in headers}
    out = {}
    for field in inputs:
        for candidate in (field["name"], field.get("label") or ""):
            if _norm(candidate) in by_name:
                out[field["name"]] = by_name[_norm(candidate)]
                break
    return out


def match_payload(headers: list[str], rows: list[dict[str, str]], inputs: list[dict[str, Any]]) -> dict[str, Any]:
    guessed = guess(headers, inputs)
    secret = {guessed.get(f["name"]) for f in inputs if f.get("sensitive")} | {h for h in headers if _SECRET_HEADER.search(h)}
    told = {
        "fields": [{"name": f["name"], "label": f.get("label") or f["name"]} for f in inputs],
        "columns": headers,
        "sample_rows": [{h: ("(hidden)" if h in secret else r[h][:80]) for h in headers} for r in rows[:_SAMPLE_ROWS]],
    }
    return {"user_text": json.dumps(told, ensure_ascii=False)}


def read_match(reply: Any, headers: list[str], inputs: list[dict[str, Any]]) -> dict[str, str]:
    if not isinstance(reply, dict):
        return {}
    names = {f["name"] for f in inputs}
    return {k: v for k, v in reply.items() if k in names and isinstance(v, str) and v in headers}


def values(row: dict[str, str], match: dict[str, str], readings: dict[str, dict[str, str]] | None = None,
           fields: dict[str, dict[str, Any]] | None = None, override: dict[str, str] | None = None) -> dict[str, str]:
    """What each field is given. The cell is tidied first (``list_clean.tidy``: spaces, the case of a PAN, Excel's
    ".0"); a field with a confirmed reading is then turned into one plain form (a date as YYYY-MM-DD, a number
    as 1234.56); a value that does not fit its reading is a ``ListError`` (see ``check``). ``override`` is what the
    person typed in place of a cell; it goes through the same steps."""
    out = {}
    override = override or {}
    for name in [*match, *(k for k in override if k not in match)]:
        raw = override[name] if name in override else row.get(match.get(name) or "")
        cell = list_clean.tidy(raw or "", (fields or {}).get(name))
        if cell:
            out[name] = normalize(cell, readings[name]) if readings and name in readings else cell
    return out


def field_defs(inputs: list[dict[str, Any]] | None) -> dict[str, dict[str, Any]]:
    """The few things about each field that tidying and checking need; kept in the journal so a run resumed later
    (or a scheduled one) treats every row the same way."""
    keep = ("name", "label", "format", "pattern", "sensitive", "file")
    return {f["name"]: {k: f[k] for k in keep if f.get(k)} for f in inputs or []}


def check(rows: list[dict[str, str]], match: dict[str, str], inputs: list[dict[str, Any]],
          readings: dict[str, dict[str, str]] | None = None, skip: Any = (),
          overrides: dict[str, dict[str, str]] | None = None) -> list[dict[str, Any]]:
    """Every row that cannot run as it is, with why: a needed value is missing, or one does not fit its field
    (``invalid``), or a date or number cannot be read (``unreadable``). Rows the person left out are not checked."""
    needed = [f for f in inputs if not f.get("optional")]
    labels = {f["name"]: str(f.get("label") or f["name"]).replace("_", " ") for f in inputs}   # plain words (T-UX-53)
    fields = field_defs(inputs)
    problems = []
    for n, row in enumerate(rows, 1):
        if n in skip:
            continue
        try:
            have = values(row, match, readings, fields, (overrides or {}).get(str(n)))
        except ListError as exc:
            problems.append({"row": n, "missing": [], "unreadable": str(exc)})
            continue
        missing = [labels[f["name"]] for f in needed if f["name"] not in have]
        invalid = [{"field": name, "label": labels.get(name, name), "value": value[:30], "reason": why}
                   for name, value in have.items() if (why := list_clean.problem(value, fields.get(name)))]
        if missing or invalid:
            problems.append({"row": n, "missing": missing, **({"invalid": invalid} if invalid else {})})
    return problems


def tidied(rows: list[dict[str, str]], match: dict[str, str], inputs: list[dict[str, Any]]) -> dict[str, Any]:
    """What tidying changed, so the person can see it: a count and a few examples. A secret column is never shown."""
    fields = field_defs(inputs)
    labels = {f["name"]: f.get("label") or f["name"] for f in inputs}
    count, examples = 0, []
    for n, row in enumerate(rows, 1):
        for name, column in match.items():
            before = row.get(column) or ""
            after = list_clean.tidy(before, fields.get(name))
            if after != before and not (fields.get(name) or {}).get("sensitive"):
                count += 1
                if len(examples) < 5:
                    examples.append({"row": n, "label": labels.get(name, name), "from": before[:40], "to": after[:40]})
    return {"cells": count, "examples": examples}


# ── dates and numbers: the same text can mean two things, so a person confirms how this file writes them ──

_DATE = re.compile(r"^\s*(\d{1,4})[/.\-\s](\d{1,2})[/.\-\s](\d{1,4})\s*$")
_ORDERS = ("DMY", "MDY", "YMD")
_NUMBER = re.compile(r"^\s*[-+]?\d[\d.,\s']*\s*$")
_CURRENCY = re.compile(r"^\s*(?:rs\.?|inr|₹|\$|€|£)\s*|\s*(?:rs\.?|inr|₹|\$|€|£)\s*$", re.I)


def _grouped(thousands: str) -> str:
    """1,234,567 or the Indian 12,34,567: a thousands mark only where a group of digits ends."""
    t = re.escape(thousands)
    return rf"\d{{1,3}}(?:{t}\d{{3}})+|\d{{1,2}}(?:{t}\d{{2}})*{t}\d{{3}}"


def normalize(value: str, reading: dict[str, str]) -> str:
    """One cell read the way ``reading`` says: ``{"kind": "date", "order": "DMY"}`` becomes YYYY-MM-DD and
    ``{"kind": "number", "decimal": ",", "thousands": "."}`` becomes 1234.56. Anything that does not fit is refused."""
    if reading.get("kind") == "date":
        m = _DATE.match(value)
        order = reading.get("order")
        if not m or order not in _ORDERS:
            raise ListError(f"“{value[:30]}” is not a date written {order or 'as expected'}.")
        parts = dict(zip(order, (int(g) for g in m.groups()), strict=True))
        year = parts["Y"] + 2000 if parts["Y"] < 100 else parts["Y"]
        try:
            return dt.date(year, parts["M"], parts["D"]).isoformat()
        except ValueError:
            raise ListError(f"“{value[:30]}” is not a real date.") from None
    if reading.get("kind") == "number":
        decimal, thousands = reading.get("decimal", "."), reading.get("thousands", "")
        text = _CURRENCY.sub("", value).strip()
        if not _NUMBER.match(text) or (thousands and thousands == decimal):
            raise ListError(f"“{value[:30]}” is not a number.")
        if thousands != " ":
            text = text.replace(" ", "")
        sign = text[0] if text[:1] in "+-" else ""
        whole, point, frac = text[len(sign):].partition(decimal)
        grouped = thousands and re.fullmatch(_grouped(thousands), whole)
        if not (re.fullmatch(r"\d+", whole) or grouped) or (point and not re.fullmatch(r"\d+", frac)):
            raise ListError(f"“{value[:30]}” is not a number written this way.")
        return sign + (whole.replace(thousands, "") if thousands else whole) + ("." + frac if point else "")
    return value


def infer_reading(column: list[str]) -> dict[str, str] | None:
    """What the code can tell for certain from a whole column; None when the writing could mean two things."""
    cells = [c.strip() for c in column if c and c.strip()]
    if not cells:
        return None
    dates = [_DATE.match(c) for c in cells]
    if all(dates):
        firsts, seconds = [int(m.group(1)) for m in dates], [int(m.group(2)) for m in dates]  # type: ignore[union-attr]
        if all(len(m.group(1)) == 4 for m in dates):  # type: ignore[union-attr]
            return {"kind": "date", "order": "YMD"}
        if any(f > 12 for f in firsts) and all(s <= 12 for s in seconds):
            return {"kind": "date", "order": "DMY"}
        if any(s > 12 for s in seconds) and all(f <= 12 for f in firsts):
            return {"kind": "date", "order": "MDY"}
        return None
    cells = [_CURRENCY.sub("", c) for c in cells]
    if all(_NUMBER.match(c) for c in cells) and any(re.search(r"[.,]", c) for c in cells):
        for decimal, thousands in ((".", ","), (",", ".")):
            ok = [re.fullmatch(rf"[-+]?(?:{_grouped(thousands)}|\d+)(\{decimal}\d+)?", c) for c in cells]
            has_both = any(thousands in c for c in cells) and any(decimal in c for c in cells)
            if all(ok) and has_both:
                return {"kind": "number", "decimal": decimal, "thousands": thousands}
        return None
    return None


def readings_payload(headers: list[str], rows: list[dict[str, str]], match: dict[str, str],
                     inputs: list[dict[str, Any]], skip: set[str] = frozenset()) -> dict[str, Any] | None:
    """What the model is asked about dates and numbers, or None when no matched column looks like either. The
    same limit as the column match: names, and three rows of what is not secret."""
    hidden = {h for h in headers if _SECRET_HEADER.search(h)} | {match.get(f["name"]) for f in inputs if f.get("sensitive")}
    asked = []
    for field in inputs:
        column = match.get(field["name"])
        if field["name"] in skip:
            continue
        cells = [r.get(column, "") for r in rows[:50]] if column else []
        bare = [_CURRENCY.sub("", c) for c in cells if c]
        if column and column not in hidden and any(_DATE.match(c) or (_NUMBER.match(c) and re.search(r"[.,]", c)) for c in bare):
            asked.append({"field": field["name"], "label": field.get("label") or field["name"],
                          "examples": [c[:30] for c in cells if c][:_SAMPLE_ROWS]})
    return {"user_text": json.dumps({"fields": asked}, ensure_ascii=False)} if asked else None


def read_readings(reply: Any, inputs: list[dict[str, Any]]) -> dict[str, dict[str, str]]:
    """The model's answer, kept only where it is exactly one of the readings code knows."""
    names = {f["name"] for f in inputs}
    out: dict[str, dict[str, str]] = {}
    for field, r in (reply.items() if isinstance(reply, dict) else []):
        if field not in names or not isinstance(r, dict):
            continue
        if r.get("kind") == "date" and r.get("order") in _ORDERS:
            out[field] = {"kind": "date", "order": r["order"]}
        elif r.get("kind") == "number" and r.get("decimal") in (".", ",") and r.get("thousands", "") in (".", ",", "", " ", "'"):
            out[field] = {"kind": "number", "decimal": r["decimal"], "thousands": r.get("thousands", "")}
    return out


def guess_readings(rows: list[dict[str, str]], match: dict[str, str],
                   inputs: list[dict[str, Any]] | None = None) -> dict[str, dict[str, str]]:
    """The readings code can be certain of, with no model. A date column that could be read both ways is read in the
    order the workflow was recorded in (``date_order`` on the input), never in an earlier file's (owner, 2026-12-13)."""
    recorded = {f["name"]: f["date_order"] for f in inputs or [] if f.get("date_order")}
    out = {}
    for field, column in match.items():
        cells = [r.get(column, "") for r in rows]
        found = infer_reading(cells)
        if not found and field in recorded and any(cells) and all(_DATE.match(c) for c in cells if c.strip()):
            found = {"kind": "date", "order": recorded[field]}
        if found:
            out[field] = found
    return out


def unclear(rows: list[dict[str, str]], match: dict[str, str], inputs: list[dict[str, Any]],
            readings: dict[str, Any]) -> dict[str, str]:
    """Fields whose whole column is dates ("date") or numbers with marks ("number") that code cannot read for sure. Such a cell
    is typed as it is written unless the person says how to read it."""
    secret = {f["name"] for f in inputs if f.get("sensitive")}
    out: dict[str, str] = {}
    for field, column in match.items():
        cells = [_CURRENCY.sub("", r.get(column, "")) for r in rows if r.get(column, "").strip()]
        if field in readings or field in secret or not cells:
            continue
        if all(_DATE.match(c) for c in cells):
            out[field] = "date"
        elif all(_NUMBER.match(c) for c in cells) and any(re.search(r"[.,]", c) for c in cells):
            out[field] = "number"
    return out


def _write(path: Path, text: str, encoding: str = "utf-8") -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding=encoding, newline="")
    os.replace(tmp, path)


def _safe_cell(text: str) -> str:
    """Words from a web page or from the list itself must not be run as a formula when the results are opened."""
    if re.fullmatch(r"[-+][\d.,]+", text):
        return text   # a plain signed number
    return "'" + text if text[:1] in ("=", "+", "-", "@", "\t", "\r") else text


class Batch:
    """One list being worked through. ``journal`` holds the state of each row that has been started."""

    def __init__(self, journal: Path, data: dict[str, Any]) -> None:
        self.journal, self.data = journal, data
        self.id = journal.stem

    @classmethod
    def load(cls, root: Path, batch_id: str) -> "Batch":
        if not re.fullmatch(r"[0-9a-f]{16}", batch_id or ""):
            raise ListError("That list is not known on this computer.")
        journal = root / f"{batch_id}.json"
        try:
            return cls(journal, json.loads(journal.read_text(encoding="utf-8")))
        except (OSError, ValueError) as exc:
            raise ListError("That list is not known on this computer.") from exc

    def _rows(self) -> tuple[list[str], list[dict[str, str]]]:
        path = Path(self.data["path"])
        if _sha(path) != self.data["file_sha"]:
            raise ListError("The file changed since this list started. Open it again.")
        return read_table(path)

    def set_choices(self, skip: Any, overrides: dict[str, dict[str, str]] | None) -> None:
        """The rows the person left out and the values they typed in. A row that has started keeps what it ran
        with; a row left out earlier and not now is put back."""
        state = self.data["rows"]
        for n, got in list(state.items()):
            if got["state"] == "skipped" and int(n) not in skip:
                del state[n]
        for n in skip:
            state.setdefault(str(n), {"state": "skipped", "details": "Left out by you."})
        self.data["overrides"] = {n: v for n, v in (overrides or {}).items() if n not in state}

    def mark_before(self, rows: list[dict[str, str]]) -> None:
        """A file another folder list already started is left out. Kept apart from "left out by you", which a new
        check of the list may take back."""
        before = tried(self.journal.parent, self.data["workspace_id"], self.data["skill"], but=self.journal)
        for n, row in enumerate(rows, 1):
            if str(n) not in self.data["rows"] and frozenset(row.items()) in before:
                self.data["rows"][str(n)] = {"state": "before", "details": "Already run before."}

    def _save(self) -> None:
        self.journal.parent.mkdir(parents=True, exist_ok=True)
        _write(self.journal, json.dumps(self.data))

    def summary(self) -> dict[str, Any]:
        rows = self.data["rows"]
        states = [r["state"] for r in rows.values()]
        return {
            "batch_id": self.id, "total": self.data["total"], "done": states.count("done"),
            "failed": states.count("failed"), "skipped": states.count("skipped"), "remaining": self.data["total"] - len(rows),
            # Folder lists only: not run because another list had sent the file, or because it changed since.
            "before": states.count("before"), "changed": states.count("changed"),
            # Started and never finished: Conxa closed under it. It may or may not have happened.
            "failed_rows": sorted(self._line(int(n)) for n, r in rows.items() if r["state"] == "failed"),
            "unknown": sorted(self._line(int(n)) for n, r in rows.items() if r["state"] == "started"),
            "results_path": self.data.get("results_path", ""),
            # The "confirm before" questions of the steps that were checked: what the one yes is about.
            "confirm_goals": self.data.get("confirm_goals", []),
        }

    def _line(self, number: int) -> int:
        """The row number a person sees in their spreadsheet."""
        lines = self.data.get("lines") or []
        return lines[number - 1] if 0 < number <= len(lines) else number + 1

    def step(self, run: Callable[[dict[str, str]], dict[str, Any]]) -> dict[str, Any]:
        """Run the next row. ``stopped`` says why the list should not go on, or is None."""
        headers, rows = self._rows()
        state = self.data["rows"]
        if Path(self.data["path"]).parent.name == FOLDER_LISTS:
            self.mark_before(rows)   # another list may have run since this one was checked
            for n, row in enumerate(rows, 1):   # a file changed since it was attached is not the one agreed to
                if str(n) in state:
                    continue
                file = Path(row[headers[0]])
                try:
                    changed = version(file) != row.get(VERSION_COLUMN)
                except OSError as exc:
                    # A drive or folder that dropped is not a changed file: nothing is written off, the list just waits.
                    if not (isinstance(exc, FileNotFoundError) and file.parent.is_dir()):
                        self._save()
                        return {**self.summary(), "row": None, "ok": False, "stopped": f"Stopped before {file.name}: Conxa cannot "
                                "reach the folder. Check the folder or drive, then continue."}
                    changed = True
                if not changed:
                    break
                state[str(n)] = {"state": "changed", "details": "Changed or removed after you attached the folder. Attach it again."}
        number = next((n for n in range(1, len(rows) + 1) if str(n) not in state), None)
        if number is None:
            self._write_results(headers, rows)
            self._save()
            return {**self.summary(), "row": None, "ok": True, "stopped": None}
        state[str(number)] = {"state": "started"}
        self._save()   # before the run: whatever happens next, this row is not run again
        result = run(values(rows[number - 1], self.data["match"], self.data.get("readings"), self.data.get("fields"),
                         self.data.get("overrides", {}).get(str(number))))
        if result.get("kind") == "workflow_changed" and result.get("not_started"):
            # Nothing ran for this row, so it is not spent: checking the list again carries on from it (PG-35).
            del state[str(number)]
            self._save()
            return {**self.summary(), "row": None, "ok": False,
                    "stopped": f"Stopped before row {self._line(number)}: this workflow changed. Check the list again."}
        ok = bool(result.get("ok"))
        # "sign_in" is a sign-in that was waited for and never finished: the next row would only wait for it again (MD-13).
        signed_out = result.get("signed_out") or result.get("kind") == "sign_in"
        told = self.data.pop("told_sign_in", False)   # an unattended list alerts once per lost sign-in (MD-20)
        if signed_out:
            names = ", ".join(result.get("apps") or []) or "the website"
            closed = bool(result.get("launch_failed"))   # the sign-in window never opened: not the person's to finish
            need = f"Stopped at row {self._line(number)}: " + (f"Conxa could not open the window to sign in to {names}."
                                                              if closed else f"you need to sign in to {names}.")
            self.data["told_sign_in"] = True
            # ``not_started`` is the engine saying it looked at the sign-in before the first step and ran none, so
            # the row is not spent (MD-20). Without that word the row may have run, and stays written down.
            if result.get("not_started"):
                del state[str(number)]
                self._write_results(headers, rows)
                self._save()
                return {**self.summary(), "row": None, "ok": False, "told_before": told,
                        "stopped": f"{need} Nothing was done for this row" + (
                            ". Close Conxa, open it again and continue; if it happens again, tell your admin." if closed
                            else ", and the list carries on from it once you are signed in.")}
        said = _details(result)
        needs_choice = result.get("kind") in ("ambiguous", "element_changed", "dropdown_needs_choice")
        if "ask" in result:
            said = "A website asked a question. Run this one by itself to answer it."
        elif needs_choice:
            said = "It needs your choice. Run this one by itself to choose."
        state[str(number)] = {"state": "done" if ok else "failed", "details": said}
        self.data["failures_in_a_row"] = 0 if ok else self.data.get("failures_in_a_row", 0) + 1
        stopped = None
        if signed_out:
            stopped = (f"{need} Sign in, then continue. "
                       f"Row {self._line(number)} will not be tried again, so run it by itself if it is still needed.")
        elif "ask" in result:
            stopped = f"Stopped at row {self._line(number)}: the website asked a question. Run that row by itself, then continue."
        elif needs_choice:
            stopped = f"Stopped at row {self._line(number)}: it needs your choice. Run that row by itself, then continue."
        elif not ok and result.get("kind") in _WHOLE_LIST_FAULTS:
            stopped = (f"Stopped at row {self._line(number)}: the website is not answering or not letting this through. "
                       "Check it, then continue; the rows already done will not run again.")
        elif self.data["failures_in_a_row"] >= _FAILURES_IN_A_ROW:
            stopped = f"Stopped: {_FAILURES_IN_A_ROW} rows in a row did not finish. Something may be wrong for all of them."
            self.data["failures_in_a_row"] = 0
        self._write_results(headers, rows)
        self._save()
        return {**self.summary(), "row": number, "ok": ok, "stopped": stopped}

    def _write_results(self, headers: list[str], rows: list[dict[str, str]]) -> None:
        words = {"done": "finished", "failed": "did not finish", "started": "not known: check by hand",
                 "skipped": "left out by you", "before": "already run before", "changed": "not run: the file changed"}
        lines: list[str] = []

        class _Out:
            write = staticmethod(lines.append)

        source = Path(self.data["path"])
        folder = source.parent.name == FOLDER_LISTS
        if folder:   # the file's size and date are Conxa's own bookkeeping
            headers = [h for h in headers if h != VERSION_COLUMN]
        # A results file gets passed around: no password in it.
        secret = {self.data["match"].get(name) for name, f in (self.data.get("fields") or {}).items() if f.get("sensitive")}
        headers = [h for h in headers if h not in secret]
        out = csv.writer(_Out())
        out.writerow([*(_safe_cell(h) for h in headers), "Conxa result", "Conxa details"])
        for n, row in enumerate(rows, 1):
            got = self.data["rows"].get(str(n), {})
            out.writerow([*(_safe_cell(row[h]) for h in headers), words.get(got.get("state"), "not run"), _safe_cell(got.get("details", ""))])
        beside = Path(self.data["results_dir"]) if self.data.get("results_dir") else source.parent
        stem = source.stem.rsplit(" ", 1)[0] if folder else source.stem   # without the code in a folder list's name
        name = f"{stem} - results.csv"
        if self.data.get("results_dir"):
            # A shared folder (Downloads): take a free name once, then keep rewriting that one.
            name, n = self.data.get("results_name") or name, 1
            while not self.data.get("results_name") and (beside / name).exists():
                n += 1
                name = f"{stem} - results ({n}).csv"
        written = []
        for target in (beside / name, self.journal.with_suffix(".csv")):   # the person's copy, then Conxa's own
            try:
                target.parent.mkdir(parents=True, exist_ok=True)
                _write(target, "".join(lines), "utf-8-sig")
            except OSError:
                continue   # the folder is read-only, or the old results are open in Excel
            written.append(target)
        if written:
            self.data["results_path"] = str(written[0])
            if written[0].parent == beside:
                self.data["results_name"] = written[0].name


def _details(result: dict[str, Any]) -> str:
    """What the results file says about one row: the values it read, or in plain words why it did not finish."""
    from conxa_compile.running.computer_runtime import outputs_from_message

    message = str(result.get("message") or "")
    if result.get("ok"):
        got = [f"{name.replace('_', ' ')}: {value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)}"
               for name, value in outputs_from_message(message).items() if not name.startswith("confirmed")]
        if got:
            return "; ".join(got)[:2000]
    elif result.get("reason"):
        return str(result["reason"])[:500]
    return message.strip().split("\n", 1)[0][:500]


def _sha(path: Path) -> str:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError as exc:
        raise ListError("The file is no longer there.") from exc


@functools.lru_cache(maxsize=256)
def _folder_table(path: str) -> tuple[list[str], list[dict[str, str]]]:
    """A folder list is never written over (its name carries its content), so one reading of it is enough."""
    return read_table(Path(path))


def _started(data: dict[str, Any]) -> list[tuple[dict[str, str], str]]:
    """The rows of one journal whose file may have been sent, with how each ended."""
    rows = _folder_table(data["path"])[1]
    got = [(rows[int(n) - 1], r["state"]) for n, r in data["rows"].items() if r["state"] in ("started", "done", "failed")]
    return got + [(row, state) for row, state in data.get("earlier", [])]


def tried(root: Path, workspace_id: str, skill: str, but: Path | None = None) -> dict[frozenset[tuple[str, str]], str]:
    """Every row of a folder list this workflow has started before, finished or not: a file that may have been sent
    is never sent again by attaching its folder another time."""
    out: dict[frozenset[tuple[str, str]], str] = {}
    for journal in root.glob("*.json") if root.is_dir() else []:
        if journal == but:
            continue
        try:
            data = json.loads(journal.read_text(encoding="utf-8"))
            if (data["workspace_id"], data["skill"]) != (workspace_id, skill) or Path(data["path"]).parent.name != FOLDER_LISTS:
                continue
            for row, state in _started(data):
                if out.get(frozenset(row.items())) != "done":
                    out[frozenset(row.items())] = state
        except (ListError, OSError, ValueError, KeyError, TypeError, IndexError):
            continue
    return out


def cut_off(root: Path) -> list[str]:
    """One line for each list Conxa was closed in the middle of, said once (T-BUG-51, T-UX-14): what finished and which
    row to check by hand. Call only when no list can be running (at start)."""
    lines = []
    for journal in sorted(root.glob("*.json")) if root.is_dir() else []:
        try:
            batch = Batch.load(root, journal.stem)
            summary = batch.summary()
        except (ListError, OSError, ValueError, KeyError, TypeError):
            continue
        if not summary["unknown"] or batch.data.get("told_cut_off") == summary["unknown"]:
            continue
        batch.data["told_cut_off"] = summary["unknown"]
        batch._save()
        done = sum(1 for row in batch.data["rows"].values() if row.get("state") == "done")
        rows = ", ".join(map(str, summary["unknown"]))
        lines.append(f"A list was cut off when Conxa closed. {done} finished. Check row {rows} in the app by hand: it may or may not have run.")
    return lines


def open_batch(root: Path, path: Path, workspace_id: str, skill: str, match: dict[str, str], *,
               restart: bool = False, readings: dict[str, dict[str, str]] | None = None,
               inputs: list[dict[str, Any]] | None = None, skip: Any = (),
               overrides: dict[str, dict[str, str]] | None = None, results_dir: Path | None = None,
               steps_sha: str | None = None, confirm_goals: Any = ()) -> Batch:
    """The same file, workflow, match and readings is the same list: reopening it carries on where it was.
    ``inputs`` (the workflow's fields) is not part of that identity: a list already started keeps the tidying
    it began with. ``steps_sha`` and ``confirm_goals`` are the workflow as it was just checked, so each check renews them."""
    path = Path(path)
    sha = _sha(path)
    readings = readings or {}
    key = json.dumps([sha, workspace_id, skill, sorted(match.items()), sorted((k, sorted(v.items())) for k, v in readings.items())])
    journal = root / f"{hashlib.sha256(key.encode()).hexdigest()[:16]}.json"
    folder = path.parent.name == FOLDER_LISTS
    earlier: list[tuple[dict[str, str], str]] = []
    if folder and restart and journal.is_file():   # starting over must not forget what was already sent
        earlier = _started(Batch.load(root, journal.stem).data)
    if journal.is_file() and not restart:
        batch = Batch.load(root, journal.stem)
        batch.data["path"] = str(path)
        # A file that was not there last time is looked at again: ``step`` checks it just before it would run.
        batch.data["rows"] = {n: r for n, r in batch.data["rows"].items() if r["state"] != "changed"}
    else:
        headers, rows = read_table(path)
        batch = Batch(journal, {"path": str(path), "file_sha": sha, "workspace_id": workspace_id, "skill": skill,
                                "match": match, "readings": readings, "fields": field_defs(inputs), "lines": line_numbers(path),
                                "total": len(rows), "rows": {}})
        if folder:   # a person knows these rows by their file's name, not by a row number
            batch.data.update(lines=[Path(row[headers[0]]).name for row in rows], earlier=earlier)
    if results_dir:
        batch.data["results_dir"] = str(results_dir)   # else beside the list (the watched-folder schedule moves it with the list)
    batch.data.update(steps_sha=steps_sha, confirm_goals=list(confirm_goals))
    batch.set_choices(set(skip), overrides)
    if folder:
        batch.mark_before(read_table(path)[1])
    batch._save()
    return batch
