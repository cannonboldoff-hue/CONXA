"""Run one workflow once per row of a spreadsheet, on this computer.

Code reads the file, applies the column match and keeps the journal; a model only ever proposes which
column fills which field. A row is written down before it runs, so closing Conxa can never run it twice.
"""

from __future__ import annotations

import csv
import datetime as dt
import hashlib
import json
import os
import re
from pathlib import Path
from typing import Any, Callable

MAX_ROWS = 2000
_MAX_BYTES = 10 * 1024 * 1024
_SAMPLE_ROWS = 3
_FAILURES_IN_A_ROW = 3
_SECRET_HEADER = re.compile(r"pass|secret|token|pin\b|cvv|otp", re.I)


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
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252", errors="replace")
    first = text.split("\n", 1)[0]
    delimiter = max((",", ";", "\t"), key=first.count)
    return [[_cell(v) for v in row] for row in csv.reader(text.splitlines(keepends=True), delimiter=delimiter)]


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
    keep = [i for i, name in enumerate(names) if name or any(i < len(r) and r[i] for r in body)]
    headers = [names[i] for i in keep]
    if "" in headers or len(set(headers)) != len(headers):
        raise ListError("Every column needs its own name in the first row.")
    if len(body) > MAX_ROWS:
        raise ListError(f"A list can have at most {MAX_ROWS} rows.")
    return headers, [{names[i]: (r[i] if i < len(r) else "") for i in keep} for r in body]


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


def values(row: dict[str, str], match: dict[str, str]) -> dict[str, str]:
    return {name: row[column] for name, column in match.items() if row.get(column)}


def check(rows: list[dict[str, str]], match: dict[str, str], inputs: list[dict[str, Any]]) -> list[dict[str, Any]]:
    needed = [f for f in inputs if not f.get("optional")]
    problems = []
    for n, row in enumerate(rows, 1):
        have = values(row, match)
        missing = [f.get("label") or f["name"] for f in needed if f["name"] not in have]
        if missing:
            problems.append({"row": n, "missing": missing})
    return problems


def _write(path: Path, text: str, encoding: str = "utf-8") -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding=encoding, newline="")
    os.replace(tmp, path)


def _safe_cell(text: str) -> str:
    """Words from a web page must not be run as a formula when the results are opened."""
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

    def _save(self) -> None:
        self.journal.parent.mkdir(parents=True, exist_ok=True)
        _write(self.journal, json.dumps(self.data))

    def summary(self) -> dict[str, Any]:
        rows = self.data["rows"]
        states = [r["state"] for r in rows.values()]
        return {
            "batch_id": self.id, "total": self.data["total"], "done": states.count("done"),
            "failed": states.count("failed"), "remaining": self.data["total"] - len(rows),
            # Started and never finished: Conxa closed under it. It may or may not have happened.
            "unknown": sorted(int(n) for n, r in rows.items() if r["state"] == "started"),
            "results_path": self.data.get("results_path", ""),
        }

    def step(self, run: Callable[[dict[str, str]], dict[str, Any]]) -> dict[str, Any]:
        """Run the next row. ``stopped`` says why the list should not go on, or is None."""
        headers, rows = self._rows()
        state = self.data["rows"]
        number = next((n for n in range(1, len(rows) + 1) if str(n) not in state), None)
        if number is None:
            return {**self.summary(), "row": None, "ok": True, "stopped": None}
        state[str(number)] = {"state": "started"}
        self._save()   # before the run: whatever happens next, this row is not run again
        result = run(values(rows[number - 1], self.data["match"]))
        ok = bool(result.get("ok"))
        said = str(result.get("message") or "").strip().split("\n", 1)[0][:500]
        if "ask" in result:
            said = "A website asked a question. Run this one by itself to answer it."
        state[str(number)] = {"state": "done" if ok else "failed", "details": said}
        self.data["failures_in_a_row"] = 0 if ok else self.data.get("failures_in_a_row", 0) + 1
        stopped = None
        if result.get("signed_out"):
            stopped = f"Stopped at row {number}: the website sign-in ran out. Sign in, then continue."
        elif "ask" in result:
            stopped = f"Stopped at row {number}: the website asked a question. Run that row by itself, then continue."
        elif self.data["failures_in_a_row"] >= _FAILURES_IN_A_ROW:
            stopped = f"Stopped: {_FAILURES_IN_A_ROW} rows in a row did not finish. Something may be wrong for all of them."
            self.data["failures_in_a_row"] = 0
        self._write_results(headers, rows)
        self._save()
        return {**self.summary(), "row": number, "ok": ok, "stopped": stopped}

    def _write_results(self, headers: list[str], rows: list[dict[str, str]]) -> None:
        words = {"done": "finished", "failed": "did not finish", "started": "not known: check by hand"}
        lines: list[str] = []

        class _Out:
            write = staticmethod(lines.append)

        out = csv.writer(_Out())
        out.writerow([*headers, "Conxa result", "Conxa details"])
        for n, row in enumerate(rows, 1):
            got = self.data["rows"].get(str(n), {})
            out.writerow([*(row[h] for h in headers), words.get(got.get("state"), "not run"), _safe_cell(got.get("details", ""))])
        source = Path(self.data["path"])
        for target in (source.with_name(f"{source.stem} - results.csv"), self.journal.with_suffix(".csv")):
            try:
                _write(target, "".join(lines), "utf-8-sig")
            except OSError:
                continue   # the folder is read-only, or the old results are open in Excel
            self.data["results_path"] = str(target)
            return


def _sha(path: Path) -> str:
    try:
        return hashlib.sha256(path.read_bytes()).hexdigest()
    except OSError as exc:
        raise ListError("The file is no longer there.") from exc


def open_batch(root: Path, path: Path, workspace_id: str, skill: str, match: dict[str, str], *,
               restart: bool = False) -> Batch:
    """The same file, workflow and match is the same list: reopening it carries on where it was."""
    path = Path(path)
    sha = _sha(path)
    key = json.dumps([sha, workspace_id, skill, sorted(match.items())])
    journal = root / f"{hashlib.sha256(key.encode()).hexdigest()[:16]}.json"
    if journal.is_file() and not restart:
        batch = Batch.load(root, journal.stem)
        batch.data["path"] = str(path)
    else:
        _headers, rows = read_table(path)
        batch = Batch(journal, {"path": str(path), "file_sha": sha, "workspace_id": workspace_id, "skill": skill,
                                "match": match, "total": len(rows), "rows": {}})
    batch._save()
    return batch
