"""Chat for people who run workflows: a small fixed menu the model picks from, and code checks.

The model is told workflow names, input names, whether recent runs finished, and what the person typed.
It is never given anything a run read or returned. Every reply the person sees is written by code.
"""

from __future__ import annotations

import json
import re
import time
from typing import Any

_MAX_MESSAGE = 1000
MAX_QUEUE = 5   # "run A, then B, then C": more than this in one message is a list, not a line of work
_DAYS = ("Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

# The reply's exact shape, for a model that passed the schema test. read() still checks every field.
SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "tool": {"type": "string", "enum": ["list", "status", "run", "run_many", "schedule", "help"]},
        "runs": {"type": "array", "items": {"type": "object"}},
        "workflow": {"type": "integer"},
        "inputs": {"type": "object"},
        "cron": {"type": "string"},
    },
    "required": ["tool"],
}


def payload(message: str, workflows: list[dict[str, Any]], runs: list[dict[str, Any]]) -> dict[str, Any]:
    """Everything the model is sent. Built field by field: a run's reply or a typed form value cannot slip in."""
    told = {
        "workflows": [
            {"workflow": n, "name": w["name"], "inputs": [i["name"] for i in w.get("inputs") or []]}
            for n, w in enumerate(workflows, 1)
        ],
        "recent_runs": [
            {"name": r.get("name"), "finished": bool(r.get("ok")),
             "when": time.strftime("%Y-%m-%d %H:%M", time.localtime(float(r.get("at") or 0)))}
            for r in runs[:5]
        ],
        "message": message[:_MAX_MESSAGE],
    }
    return {"user_text": json.dumps(told, ensure_ascii=False)}


def when(cron: str) -> str:
    parts = cron.split()
    if len(parts) == 5 and parts[0].isdigit() and parts[1].isdigit() and parts[3] == "*":
        at = f"{int(parts[1]):02d}:{int(parts[0]):02d}"
        day, weekday = parts[2], parts[4]
        if day == "*" and weekday == "*":
            return f"every day at {at}"
        if day == "*" and weekday.isdigit() and int(weekday) < len(_DAYS):
            return f"every {_DAYS[int(weekday)]} at {at}"
        if day.isdigit() and weekday == "*":
            return f"on day {int(day)} of every month at {at}"
    return f"on the schedule {cron}"


# minute, hour, day of month, month, day of week: the same grammar as runtime/app/cron_lite.js.
_CRON_RANGES = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 7))
_CRON_PART = re.compile(r"(?:\*|([0-9]+)(?:-([0-9]+))?)(?:/([0-9]+))?")


def _cron_field(field: str, low: int, high: int) -> bool:
    for part in field.split(","):
        found = _CRON_PART.fullmatch(part)
        if not found:
            return False
        first, last, step = found.groups()
        if step is not None and int(step) < 1:
            return False
        if first is not None:
            end = int(last) if last is not None else (high if step is not None else int(first))
            if not low <= int(first) <= end <= high:
                return False
    return True


def _cron_values(field: str, low: int, high: int) -> set[int]:
    """Every number a checked field names (``*`` is all of them)."""
    out: set[int] = set()
    for part in field.split(","):
        first, last, step = _CRON_PART.fullmatch(part).groups()
        start = int(first) if first is not None else low
        end = (int(last) if last is not None else high if step is not None or first is None else start)
        out.update(range(start, end + 1, int(step) if step is not None else 1))
    return out


_DAYS_IN_MONTH = (31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)


def valid_cron(cron: Any) -> bool:
    if not isinstance(cron, str) or len(cron) > 64 or len(cron.split()) != 5:
        return False
    fields = cron.split()
    if not all(_cron_field(field, low, high) for field, (low, high) in zip(fields, _CRON_RANGES)):
        return False
    # A date that never comes ("31 February") would be offered as a schedule that never runs.
    # A weekday set makes cron run on those weekdays as well, so only the all-weekdays form is checked.
    if fields[4] == "*":
        days, months = _cron_values(fields[2], 1, 31), _cron_values(fields[3], 1, 12)
        return any(day <= _DAYS_IN_MONTH[month - 1] for month in months for day in days)
    return True


# "every name in this file" and "every date in the sheet" are lists, not timetables (UX-65).
_SCHEDULE_WORDS = re.compile(
    r"\b(schedule|every(?! (?:row|name|line|entry|item|record|person|one)\b)(?! \w+ (?:in|from) (?:this|the|that|my|these) (?:file|list|sheet|spreadsheet|csv)\b)|daily|weekly|monthly|nightly|hourly|each day|tomorrow)\b")


def _words(text: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", str(text).lower()))


def match_name(message: str, workflows: list[dict[str, Any]]) -> int | None:
    """The one workflow whose whole name is in the message (its place in the list), for the turn the model gave no
    usable answer to. Code only: a name said exactly is not left to the model's mood (BUG-22). A message about a
    schedule is never read as a run, and a name that sits inside a longer name that is also said does not count."""
    said = f" {_words(message)} "
    if _SCHEDULE_WORDS.search(said):
        return None
    names = [_words(w.get("name") or "") for w in workflows]
    hits = [i for i, n in enumerate(names) if n and f" {n} " in said]
    hits = [i for i in hits if not any(j != i and names[i] in names[j] for j in hits)]
    return hits[0] if len(hits) == 1 else None


def _pick(entry: Any, workflows: list[dict[str, Any]]) -> dict[str, Any] | None:
    """One workflow the model named, as the form shows it, or None when it is not exactly on the menu."""
    if not isinstance(entry, dict):
        return None
    number = entry.get("workflow")
    if type(number) is not int or not 1 <= number <= len(workflows):
        return None
    flow = workflows[number - 1]
    given = entry.get("inputs") if isinstance(entry.get("inputs"), dict) else {}
    fields = flow.get("inputs") or []
    # A password never comes from chat: it would have been sent to the model. The form asks for it.
    values = {
        i["name"]: str(given[i["name"]])
        for i in fields
        if not i.get("sensitive") and isinstance(given.get(i["name"]), (str, int, float)) and str(given[i["name"]]).strip()
    }
    return {
        "workspace_id": flow["workspace_id"], "skill": flow["skill"], "name": flow["name"],
        "inputs": values, "missing": [i["name"] for i in fields if not i.get("optional") and i["name"] not in values],
    }


# "run A, then B": the words that put one request after another. A comma or "and" alone does not (a list of names).
_SEQUENCE_SPLIT = re.compile(r"\b(?:and then|then|after that|afterwards|next)\b|[;\n]|,\s*(?=run\b)", re.IGNORECASE)


def sequence(message: str, workflows: list[dict[str, Any]]) -> list[int]:
    """The workflows (their place in the list) a message asks for one after another, in the order said, when at least two
    parts of it each name one whole workflow: the same workflow twice is two runs (BUG-46). Code only, so a weak model
    that kept only the first is not trusted; an empty list when the message is not a line of work."""
    if _SCHEDULE_WORDS.search(f" {_words(message)} "):
        return []
    found = [i for part in _SEQUENCE_SPLIT.split(message) if part and part.strip()
             if (i := match_name(part, workflows)) is not None]
    return found[:MAX_QUEUE] if len(found) >= 2 else []


# A value the model took that the person's own words go on after: `name X, "more" words`. Chat never runs that by itself.
_VALUE_CONTINUES = re.compile(
    r"^\s*[,;]\s*(?!(?:and then|then|after that|afterwards|next|run|please|thanks|thank you)\b)[\"\u201c'\u2018]?\w", re.IGNORECASE)


def cut_values(message: str, inputs: dict[str, str]) -> list[str]:
    """The inputs whose value is followed, in the person's message, by a comma and more words that do not start another
    request: the model may have kept only the front of what was meant (BUG-48). Names only; the person looks at the value."""
    text = str(message or "")
    low = text.lower()
    out = []
    for name, value in inputs.items():
        v = str(value).strip().lower()
        at = low.find(v) if len(v) >= 2 else -1
        if at >= 0 and _VALUE_CONTINUES.match(text[at + len(v):]):
            out.append(name)
    return out


def read(reply: Any, workflows: list[dict[str, Any]]) -> dict[str, Any]:
    """The model's pick, or ``{"tool": "help"}`` for anything that is not exactly on the menu."""
    help_ = {"tool": "help"}
    if not isinstance(reply, dict):
        return help_
    tool = reply.get("tool")
    if tool in ("list", "status"):
        return {"tool": tool}
    if tool == "run_many":
        entries = reply.get("runs")
        picks = [_pick(e, workflows) for e in entries[:MAX_QUEUE]] if isinstance(entries, list) else []
        if not picks or any(p is None for p in picks):
            return help_
        return {"tool": "run_many", "runs": picks} if len(picks) > 1 else {"tool": "run", **picks[0]}
    if tool not in ("run", "schedule"):
        return help_
    picked = _pick(reply, workflows)
    if picked is None:
        return help_
    picked = {"tool": tool, **picked}
    if tool == "schedule":
        cron = reply.get("cron")
        if not valid_cron(cron):
            return help_
        picked.update(cron=cron, when=when(cron))
    return picked
