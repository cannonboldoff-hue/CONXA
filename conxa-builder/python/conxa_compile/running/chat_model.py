"""What a chat message asks for, worked out on this computer: a small bundled model (``small_model/``) finds the
workflow's name and the values, and code reads everything else (when, how many, a question about past runs).
Nothing here reaches the network. The answer has the shape ``run_chat.read`` checks field by field.
"""

from __future__ import annotations

import re
import threading
from pathlib import Path
from typing import Any

# Imported by backend.py on the main thread: loading these from a request thread while stdin is being read can hang.
from conxa_compile.running import run_chat
from conxa_compile.running.small_model.conxa_extract import ConxaExtractor
from conxa_compile.running.small_model.conxa_match import STOP, _t, other_action, toks

_FOLDER = Path(__file__).parent / "small_model"
_THREADS = 2   # an ordinary laptop stays usable while it thinks
_lock = threading.Lock()
_model: ConxaExtractor | None = None


def _loaded() -> ConxaExtractor:
    global _model
    with _lock:
        if _model is None:
            _model = ConxaExtractor(str(_FOLDER), threads=_THREADS)
        return _model


# ── when ─────────────────────────────────────────────────────────────────────

_DAY_NAMES = ("sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday")
_DAY = r"(?:sun|mon|tues|wednes|thurs|fri|satur)days?"
_TIME = (r"(?:(?:at|by|around)\s+(?P<h1>\d{1,2})(?:[:.](?P<m1>\d{2}))?|(?P<h2>\d{1,2})[:.](?P<m2>\d{2})|(?P<h3>\d{1,2})(?=\s*(?:[ap]\.?m\b|baje\b)))"
         r"\s*(?P<half>[ap])?(?:\.?m\b\.?)?(?:\s*(?:o'?clock|baje)\b)?|\b(?:at\s+)?(?P<word>noon|midnight)\b")
_LATE = re.compile(r"\b(?:evening|night|tonight|nightly|afternoon|shaam|raat)\b", re.I)
_REPEATS = re.compile(
    rf"\b(?:schedule|hourly|daily|nightly|weekly|monthly|roz|har din|(?:every|each)\s+(?:single\s+)?(?:\d+\s+)?(?:other\s+)?"
    rf"(?:day|weekday|working day|week|month|hour|minute|morning|afternoon|evening|night|year|{_DAY})s?)\b", re.I)
# The whole phrase a repeating timetable is said in, so its "Monday at 8" is never taken for a value.
_REPEAT_PHRASE = re.compile(
    rf"\bon the \d{{1,2}}(?:st|nd|rd|th)?\s+of\s+(?=every|each)|{_REPEATS.pattern}(?:(?:\s*,\s*|\s+and\s+|\s+on\s+|\s+)(?:{_DAY}|the\s+\d{{1,2}}(?:st|nd|rd|th)\b))*"
    rf"(?:\s+(?:in the\s+)?(?:morning|afternoon|evening|night|subah|shaam|raat))?(?:\s+{re.sub(r'[?]P<[a-z0-9]+>', '', _TIME)})?"
    r"(?:\s*\bin the (?:morning|afternoon|evening)\b|\s*\bat night\b)?", re.I)
_ONCE = re.compile(rf"\b(?:today|tonight|tomorrow|aaj|kal|on {_DAY})\b", re.I)


def _clock(text: str) -> tuple[int, int] | None:
    found = re.search(_TIME, text, re.I)
    if not found:
        return None
    if found["word"]:
        return (12, 0) if found["word"].lower() == "noon" else (0, 0)
    hour = int(found["h1"] or found["h2"] or found["h3"])
    minute = int(found["m1"] or found["m2"] or 0)
    half = (found["half"] or "").lower()
    if hour < 12 and (half == "p" or (not half and _LATE.search(text))):
        hour += 12
    elif hour == 12 and half == "a":
        hour = 0
    return (hour, minute) if hour < 24 and minute < 60 else None


def cron_of(text: str) -> str:
    """The timetable ``text`` says, or "" when part of it is not said (the guided schedule then asks for it).
    "Today" and "tomorrow" come back as every day: ``run_chat.once_if_asked`` puts the date in."""
    whole_text = text.lower()
    # The days come from the words that say the timetable, so "Monday report, every day at 9" is every day.
    low = re.sub(r"\bschedule\b", " ", " ".join(m.group() for m in _REPEAT_PHRASE.finditer(whole_text))).strip() or whole_text
    if step := re.search(r"\bevery\s+(\d+)\s+(minute|hour)s?\b", low):
        count, unit = int(step[1]), step[2]
        # Only a step that divides evenly is really "every N": 45 minutes in cron is :00 and :45.
        whole = 60 if unit == "minute" else 24
        return (f"*/{count} * * * *" if unit == "minute" else f"0 */{count} * * *") if 0 < count < whole and whole % count == 0 else ""
    if re.search(r"\b(?:hourly|every hour)\b", low):
        return "0 * * * *"
    clock = _clock(low) or _clock(whole_text)
    if clock is None or re.search(r"\b(?:other|year)\b|\b(?:every|each)\s+\d", low):
        return ""
    at = f"{clock[1]} {clock[0]}"
    if re.search(r"\bweekdays?\b|\bworking days?\b", low):
        return f"{at} * * 1-5"
    days = [str(n) for n, name in enumerate(_DAY_NAMES) if re.search(rf"\b{name}s?\b", low)]
    if days:
        return f"{at} * * {','.join(days)}" if _REPEATS.search(low) else ""
    if re.search(r"\b(?:monthly|(?:every|each) month)\b", low):
        day = re.search(r"\b(\d{1,2})(?:st|nd|rd|th)\b", low)
        return f"{at} {int(day[1])} * *" if day else ""
    if re.search(r"\b(?:every|each)\s+(?:day|morning|afternoon|evening|night)|\b(?:daily|nightly|roz|har din|today|tonight|tomorrow|aaj|kal)\b", low):
        return f"{at} * * *"
    return ""


# ── which workflow, with what ────────────────────────────────────────────────

def _labels(flow: dict[str, Any]) -> dict[str, str]:
    """What each input is called to the model -> its real name. A password is never given to the model: code reads it (``_passwords``)."""
    out: dict[str, str] = {}
    for field in flow.get("inputs") or []:
        if not field.get("sensitive"):
            plain = field["name"].replace("_", " ")
            label = str(field.get("label") or plain).strip().lower()
            out[plain if label in out else label] = field["name"]
    return out


PASSWORD_WORDS = r"(?:password|passwd|pwd|passcode|pin)"
# What may follow a password for it to be read: the end, a comma, or the next part of the request.
_AFTER = r"(?=[,;.]?\s*$|[,;]\s|\s+(?:and|for|with|user|username|on|then|to|please|starting|from|password|passwd|pwd|passcode|pin)\b)"
_NOT_A_PASSWORD = {"my", "the", "is", "usual", "same", "for", "of", "to", "and", "with", "field", "reset", "change", "policy", "expired"}


def _passwords(message: str, flow: dict[str, Any]) -> tuple[dict[str, str], str]:
    """The passwords ``message`` says plainly ("password Hunter@2", "pin: 4411"), exactly as typed, and the message with
    them blanked out. A model cuts them short and makes them up, so code reads them; anything unclear is left for the form.
    A word of letters only is read just when it is quoted or follows ":" or "=": "password please" is not a password."""
    secret = [f for f in flow.get("inputs") or [] if f.get("sensitive")]
    name = str(flow.get("name") or "")
    found: dict[str, str] = {}
    for field in secret:
        words = {str(field.get("label") or "").strip(), field["name"].replace("_", " "), field["name"]} - {""}
        keys = "|".join(re.escape(w) for w in sorted(words, key=len, reverse=True))
        if len(secret) == 1:   # with two, "password" alone does not say which
            # "pin" is also a postal code: it means the secret only when the secret field is called that.
            keys += "|password|passwd|pwd" + "".join(
                f"|{w}" for w in ("pin", "passcode") if any(re.search(rf"(?i)\b{w}\b", x.replace("_", " ")) for x in words))
        looked = re.sub(re.escape(name), lambda m: " " * len(m.group()), message, flags=re.I) if name else message
        hits = []   # (match, value)
        for m in re.finditer(rf"""(?<!\w)(?i:{keys})(?!\w)\s*(?:(?i:is)\s+|([:=])\s*)?(?:"([^"]+)"|'([^']+)'|(\S+?){_AFTER})""", looked):
            mark, double, single, bare = m.groups()
            if double or single or (bare.lower() not in _NOT_A_PASSWORD and (mark or not bare.isalpha())):
                hits.append((m, double or single or bare))
        if len({value for _, value in hits}) == 1:
            found[field["name"]] = hits[0][1]
            for m, _ in hits:
                message = message[:m.start()] + " " * (m.end() - m.start()) + message[m.end():]
    return found, message


def fill(message: str, flow: dict[str, Any], taken: str = "") -> dict[str, str]:
    """The values for ``flow`` that ``message`` says, exactly as typed. ``taken``: words that name the workflow."""
    said, message = _passwords(message, flow)
    labels = _labels(flow)
    if not labels:
        return said
    at = message.lower().find(taken.lower()) if taken else -1
    found = _loaded().extract(message, list(labels), (at, at + len(taken)) if at >= 0 else None)
    return {**{labels[label]: value for label, value in found.items() if value.strip()}, **said}


def columns(headers: list[str], row: dict[str, str], fields: list[dict[str, Any]]) -> dict[str, str]:
    """The model's guess at which column fills each field, from one row. Only ever a suggestion the person confirms: it
    is often confidently wrong, above all when the file has no column for a field. Unsure fields are left out."""
    text, spans = "", []
    for header in headers[:30]:
        value = (row.get(header) or "").strip()[:80]
        text += f"{', ' if text else ''}{header}: {value}"
        spans.append((len(text) - len(value), len(text), header))
    labels = {str(f.get("label") or f["name"]).replace("_", " "): f["name"] for f in fields}
    if not text or not labels:
        return {}
    got = {}
    for label, found in _loaded().candidates(text, list(labels)).items():
        best: dict[str, float] = {}
        for score, start, end in found:
            for first, last, header in spans:
                if first <= start and end <= last:
                    best[header] = max(best.get(header, 0.0), score)
        top = sorted(best.items(), key=lambda pair: -pair[1])[:2]
        if top and top[0][1] >= .5 and (len(top) == 1 or top[0][1] - top[1][1] >= .15):
            got[labels[label]] = top[0][0]
    # Two fields claiming one column: not sure of either.
    return {name: column for name, column in got.items() if list(got.values()).count(column) == 1}


def _all_accounted_for(message: str, flow: dict[str, Any], inputs: dict[str, str]) -> bool:
    """True when every word is the workflow's name, a value, an input's name or a filler. "Don't run X", "delete X" and
    a value the model dropped all leave a word over, and then the person presses Run themselves."""
    rest = message.lower()
    for value in sorted(inputs.values(), key=len, reverse=True):
        rest = rest.replace(value.lower(), " ", 1)
    known = toks(flow["name"]) + [w for label in _labels(flow) for w in toks(label)]
    for field in flow.get("inputs") or []:
        if field.get("sensitive") and field["name"] in inputs:
            known += toks(f"{field.get('label') or ''} {field['name']} password passwd pwd passcode pin")
    return all(word in STOP or word in run_chat._FILLER or any(_t(word, k) >= .9 for k in known)
               for word in re.findall(r"\w+", rest))


def _pick(message: str, workflows: list[dict[str, Any]], said: str | None = None) -> dict[str, Any] | None:
    """The one workflow ``message`` asks for, with its values, or None. ``sure``: nothing about it was a guess.
    ``said`` is the message without its timetable, where the values are; the name is found best in the whole sentence."""
    said = message if said is None else said
    names = [w["name"] for w in workflows]
    got = _loaded().run(message, {name: [] for name in names})
    if not got["workflow"] or names.count(got["workflow"]) != 1:   # two with one name: the person says which
        return None
    index = names.index(got["workflow"])
    flow = workflows[index]
    if other_action(got["mention"] or message, flow["name"]) and run_chat.match_name(message, workflows, running=True) != index:
        return None
    inputs = fill(said, flow, got["mention"])
    # "Create repo X" with six "create repo" workflows fits each of them: only a name said in full settles that.
    sure = "closest_other" not in got and _all_accounted_for(said, flow, inputs) and (
        run_chat.match_name(message, workflows, running=True) == index
        or not any(_all_accounted_for(said, other, inputs) for other in workflows if other is not flow))
    return {"workflow": index + 1, "inputs": inputs, "sure": sure}


_ASKS_LIST = re.compile(r"\b(?:show|list|see|view|what|which|display|my)\b.*\bworkflows?\b|\bwhat (?:all )?can (?:i|you|conxa)\b|\bwhat do you do\b", re.I)
_ASKS_CHANGE = re.compile(r"\b(?:delete|remove|edit|change|create|make|record|stop|cancel)\b", re.I)
_ASKS_STATUS = re.compile(
    r"^\W*(?:did|has|have|was|were|is|are|how did|how was|how were|how are|how is)\b.*\b(?:run|runs|ran|work|worked|working|finish|finished|done|fail|failed|go|going|went|complete|completed)\b"
    r"|\b(?:last|recent|latest|past|earlier|previous) runs?\b|\brun (?:history|status)\b", re.I)


def answer(message: str, workflows: list[dict[str, Any]]) -> dict[str, Any]:
    """One tool choice for ``message``. ``sure`` False on a run means "Auto approve" leaves it for the person."""
    if _ASKS_STATUS.search(message):
        return {"tool": "status"}
    # "Every Monday at 8" is cut out before values are looked for; "Monday" alone may be one.
    repeat = _REPEATS.search(_without_names(message, workflows))
    said = _REPEAT_PHRASE.sub(" ", message) if repeat else message
    parts = [p for p in run_chat._SEQUENCE_SPLIT.split(said) if p and p.strip()]
    picks = [_pick(p, workflows) for p in parts] if len(parts) > 1 else []
    if sum(p is not None for p in picks) > 1:
        # A line with a step nobody recognised, or on a timetable, is not offered with that part missing.
        if None in picks or repeat or len(picks) > run_chat.MAX_QUEUE:
            return {"tool": "help"}
        return {"tool": "run_many", "runs": picks}
    pick = _pick(message, workflows, said)
    if pick is None:
        listed = _ASKS_LIST.search(message) and not _ASKS_CHANGE.search(message)
        return {"tool": "list" if listed else "help"}
    if repeat:
        return {"tool": "schedule", **pick, "cron": cron_of(_without_names(message, workflows))}
    # A day and time that no input took is when to run it.
    rest = _without_names(said, workflows)
    for value in pick["inputs"].values():
        rest = rest.replace(value, " ", 1)
    if _clock(rest) or (_ONCE.search(rest) and re.search(r"\b(?:tomorrow|kal|on)\b", rest, re.I)):
        return {"tool": "schedule", **pick, "cron": cron_of(rest)}
    return {"tool": "run", **pick}


def _without_names(message: str, workflows: list[dict[str, Any]]) -> str:
    """``message`` without any workflow name said in full: "Daily report" is a name, not a timetable."""
    for name in sorted((w["name"] for w in workflows), key=len, reverse=True):
        message = re.sub(rf"(?<!\w){re.escape(name)}(?!\w)", " ", message, count=1, flags=re.I)
    return message
