"""Stored model answers for the guided practice demos (BUILD-79).

Every person who does a practice demo does the same fixed steps (the practice site's guide blocks every other
click), so watching, understanding, compiling and question wording would ask the model the same thing each time.
Instead the answers are stored once in ``replays/<demo>.json`` and handed back, at no model cost, when this
recording matches the demo's recording exactly. Any difference means the normal path runs: nothing is ever
guessed. Nothing here changes what a step is; it only replaces the model's reply with the one it gave before.

Two entry points start a replay (``begin``): the understanding pass (phase ``understand``) and the compile
(phase ``compile``). Each phase has its own queue of replies per task, in call order. One slot, one workflow at
a time: Studio runs one compile at a time, and every ``begin`` clears the slot first.
"""

from __future__ import annotations

import copy
import hashlib
import json
import logging
import os
import re
import threading
import time
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

log = logging.getLogger(__name__)

# The practice demos' first page. Same table as the tour's script (renderer lib/tourScripts.ts startPath).
DEMO_START_PATHS = {
    "/practice/crm/contacts/new": "onboarding",
    "/practice/helpdesk/inbox": "support",
    "/practice/billing/orders": "billing",
    "/practice/people/leave/new": "leave",
}
REPLAYS_DIR = Path(__file__).with_name("replays")
CAPTURE_FILE = "practice_capture.json"
# What a person does to the page. Hovers, scrolls and the page's own events never decide a match.
_PERSON_ACTIONS = frozenset({"click", "dblclick", "right_click", "type", "select", "select_option",
                             "set_checkbox", "set_radio", "date_pick"})
# What a person types into the chat differs every time, so those replies are never stored or served.
_NEVER_STORED = ("chat_", "studio_chat", "thread_", "copilot")

# What a step or row is called inside a request and a reply: r4 (timeline row), rec4 (step), click:3 / control:5
# (a value to ask about), confirm:rec9 (a question). The number is the recorder's event number or time order, which
# shifts by chance between two identical recordings (the page-load event lands before or after the next click).
_ID_FULL = re.compile(r"(?:[a-z_]+:)?(?:rec|r)\d+|[a-z_]+:\d+")
_ID_ANY = re.compile(r"(?<![A-Za-z0-9_])(?:(?:[a-z_]+:)?(?:rec|r)\d+|[a-z_]+:\d+)(?![A-Za-z0-9_])")
# Fields that say where or how a step was seen, not what it is: they differ with the video, the page order and the
# person's pace, so they never decide which stored step is which.
_NOT_IDENTITY = frozenset({"seen", "summary", "video", "said", "seconds", "t_ms", "segment", "causes", "tab", "tab_id",
                           "peers", "buttons", "dialog", "post_condition_effect", "low_confidence",
                           "has_required_assertion", "has_optional_hint", "index", "url", "title"})

_lock = threading.Lock()
_cur: dict[str, Any] = {}


class _Unmatched(Exception):
    """The stored answer cannot be lined up with this recording's request: the model is asked instead."""


def _blank(o: Any) -> Any:
    if isinstance(o, dict):
        return {k: _blank(v) for k, v in o.items() if k not in _NOT_IDENTITY}
    if isinstance(o, list):
        return [_blank(v) for v in o]
    return "#" if isinstance(o, str) and _ID_FULL.fullmatch(o) else o


def frame(payload: Any) -> list[list[Any]]:
    """``[[what it is, its id, comes-and-goes], ...]`` for every object in a request that carries an id of its own,
    in order. "What it is" is the object without its ids and without the fields in ``_NOT_IDENTITY``.
    "Comes and goes" is 1 for an observation row (a long pause, something seen off the page): it depends on the
    person's pace and on the video, so it may be there in one recording and not in the next."""
    out: list[list[Any]] = []

    def walk(o: Any) -> None:
        if isinstance(o, dict):
            mine = [v for v in o.values() if isinstance(v, str) and _ID_FULL.fullmatch(v)]
            if mine:
                sig = hashlib.sha1(json.dumps(_blank(o), sort_keys=True, ensure_ascii=False, default=str).encode("utf-8")).hexdigest()[:16]
                out.extend([sig, v, int(o.get("kind") == "observation")] for v in mine)
            for v in o.values():
                walk(v)
        elif isinstance(o, list):
            for v in o:
                walk(v)

    walk(payload)
    return out


def _all_ids(o: Any) -> set[str]:
    if isinstance(o, dict):
        found: set[str] = set()
        for k, v in o.items():
            if isinstance(k, str) and _ID_FULL.fullmatch(k):
                found.add(k)
            found |= _all_ids(v)
        return found
    if isinstance(o, list):
        return {i for v in o for i in _all_ids(v)}
    return {o} if isinstance(o, str) and _ID_FULL.fullmatch(o) else set()


def _renumber(old: list[list[Any]], new: list[list[Any]]) -> tuple[dict[str, str], set[str]]:
    """Old id -> new id: the n-th stored object of a kind is the n-th object of that kind in this request. Raises
    when the two requests do not hold the same objects. Observation rows may be missing from either side; a stored
    answer that names one that is gone fails later, in ``_apply``."""
    olds: dict[str, list[str]] = {}
    news: dict[str, list[str]] = {}
    loose: set[str] = set()
    for sig, i, *rest in old:
        olds.setdefault(sig, []).append(i)
        if rest and rest[0]:
            loose.add(sig)
    for sig, i, *rest in new:
        news.setdefault(sig, []).append(i)
        if rest and rest[0]:
            loose.add(sig)
    for sig in olds.keys() | news.keys():
        if sig not in loose and len(olds.get(sig, [])) != len(news.get(sig, [])):
            raise _Unmatched("different objects")
    mapping: dict[str, str] = {}
    gone: set[str] = set()
    for sig, ids in olds.items():
        here = news.get(sig, [])
        for o, n in zip(ids, here):
            if mapping.setdefault(o, n) != n:
                raise _Unmatched("one id, two places")
        gone.update(ids[len(here):])      # only ever observation rows: the check above lets nothing else differ
    return mapping, gone


def _about_a_gone_row(o: Any, gone: set[str]) -> bool:
    return isinstance(o, dict) and any(isinstance(v, str) and v in gone for v in o.values())


def _apply(o: Any, mapping: dict[str, str], gone: frozenset[str] | set[str] = frozenset()) -> Any:
    """``o`` with every id renumbered. A list entry that is about a pause or an off-page row this recording does not
    have is left out (it described something that did not happen here); an id anywhere else that has no new home
    raises."""
    if isinstance(o, dict):
        return {_apply(k, mapping) if isinstance(k, str) else k: _apply(v, mapping, gone) for k, v in o.items()}
    if isinstance(o, list):
        return [_apply(v, mapping, gone) for v in o if not _about_a_gone_row(v, gone)]
    if isinstance(o, str):
        if _ID_FULL.fullmatch(o):
            if o not in mapping:
                raise _Unmatched("id not in the stored request")
            return mapping[o]
        if _ID_ANY.search(o):
            raise _Unmatched("id inside a sentence")   # not renumbered, so not trusted
    return o


def demo_for(url: str | None) -> str | None:
    """The demo a workflow's starting page belongs to, or None. A workflow that merely starts on a practice
    page but is recorded differently never replays: ``begin`` also needs the recording to match."""
    path = urlparse(str(url or "")).path.rstrip("/")
    return DEMO_START_PATHS.get(path)


# What a practice test fills in instead of the recording, so the person watches the workflow do a new case (the practice
# guide locks the form, so they cannot type one). Left as recorded: the product and deal stage (the recorded total is
# part of a check), the sort order, the manager view and the billing order ticks (they decide which rows are used).
TEST_VALUES = {
    "onboarding": {"full_name": "Sam Patel", "email": "sam@example.com", "company": "Globex Ltd"},
    "support": {"handled_by": "Omar Haddad", "priority": "Low", "topic": "Account",
                "ready_made_reply": "Fixed, please check"},
    "leave": {"type_of_leave": "Annual", "first_day": "2026-12-14", "last_day": "2026-12-15"},
}


def test_values(workflow: Any) -> dict[str, str]:
    """``{input id: value}`` for a practice demo's test form; empty for every real workflow."""
    url = getattr(workflow, "protected_url", None) or getattr(workflow, "target_url", None)
    return TEST_VALUES.get(demo_for(url) or "", {})


def is_demo(workflow: Any) -> bool:
    """A workflow that starts on a practice page is a practice demo: the practice company is only a lesson."""
    return demo_for(getattr(workflow, "protected_url", None) or getattr(workflow, "target_url", None)) is not None


def capturing() -> bool:
    """Our own bundle-building run (``CONXA_PRACTICE_CAPTURE=1``): the only time a demo may ask the model."""
    return os.environ.get("CONXA_PRACTICE_CAPTURE") == "1"


def model_blocked(workflow: Any) -> bool:
    """True for a practice demo outside a capture run: no model, no video, no cloud call, no credit, whatever
    happens. A reply missing from the stored answers is then answered by the code's own default."""
    return is_demo(workflow) and not capturing()


def with_guide_cookie(state: dict[str, Any], url: str, demo: str) -> dict[str, Any]:
    """The browser's starting sign-in state plus a short-lived cookie that switches on the practice site's
    step-by-step guide for this recording only. The page deletes it as soon as it reads it, so it never reaches
    a saved sign-in, a test run or any build output; the expiry is only a backstop."""
    host = urlparse(str(url or "")).hostname
    if not host:
        return state
    cookie = {"name": "practice_guide", "value": demo, "domain": host, "path": "/", "expires": time.time() + 600,
              "httpOnly": False, "secure": str(url).lower().startswith("https:"), "sameSite": "Lax"}
    kept = [c for c in state.get("cookies") or [] if c.get("name") != "practice_guide"]
    return {**state, "cookies": [*kept, cookie]}


PRACTICE_STATE_KEY = "practice:state:v1"   # the practice site's fake data in the browser (app/practice/_data/store.ts)


def without_guide_cookie(state: dict[str, Any]) -> dict[str, Any]:
    """``state`` with the guide's cookie and the practice site's fake data removed, so neither is ever saved into a
    sign-in. A test run then starts from fresh practice data, like the recording did."""
    origins = [{**o, "localStorage": [i for i in o.get("localStorage") or [] if i.get("name") != PRACTICE_STATE_KEY]}
               for o in state.get("origins") or []]
    return {**state, "origins": origins,
            "cookies": [c for c in state.get("cookies") or [] if c.get("name") != "practice_guide"]}


def fingerprint(events: list[dict[str, Any]], *, loose: bool = False) -> str:
    """A hash of what the person did, in order: action, element text, typed value, page path. No times and no event
    numbers, so two people who did the same thing get the same hash however the recorder happened to number it
    (stored answers are renumbered to fit, see ``take``).

    ``loose`` also ignores how a drop-down or a date box happened to be operated: clicks on either beside the choice
    made in it (a person may open it once, twice or by double-click) and the several picks a date box reports are one
    choice. Date boxes have no text of their own, so their caption keeps the first day apart from the last."""
    rows: list[list[Any]] = []
    for ev in events:
        action = ev.get("action") if isinstance(ev.get("action"), dict) else {}
        name = str(action.get("action") or "").strip().lower()
        extras = ev.get("extras") if isinstance(ev.get("extras"), dict) else {}
        if name not in _PERSON_ACTIONS or (ev.get("origin") or extras.get("origin")) == "script":
            continue
        sem = ev.get("semantic") if isinstance(ev.get("semantic"), dict) else {}
        target = ev.get("target") if isinstance(ev.get("target"), dict) else {}
        text = str(sem.get("normalized_text") or target.get("inner_text") or "").strip().lower()[:40]
        path = urlparse(str((ev.get("page") or {}).get("url") or "")).path
        if loose and sem.get("input_type") == "date":
            text = text or str(target.get("label_text") or "").strip().lower()[:40]
        row = [name, text, str(action.get("value") or ""), path]
        # Typing in one box can arrive in pieces: only the last piece counts.
        if rows and name == "type" and rows[-1][0:2] == row[0:2] and rows[-1][3] == path:
            rows[-1] = row
        else:
            rows.append(row)
    if loose:
        picked = {r[1] for r in rows if r[0] in ("select", "select_option", "date_pick") and r[1]}
        rows = [r for r in rows if not (r[0] in ("click", "dblclick") and r[1] in picked)]
        merged: list[list[Any]] = []
        for r in rows:
            if merged and r[0] == "date_pick" and merged[-1][0] == "date_pick" and merged[-1][1] == r[1] and merged[-1][3] == r[3]:
                merged[-1] = r
            else:
                merged.append(r)
        rows = merged
    return hashlib.sha256(json.dumps(rows, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def _bundle(demo: str) -> dict[str, Any] | None:
    path = REPLAYS_DIR / f"{demo}.json"
    if not path.is_file():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    return data if isinstance(data, dict) else None


def begin(workflow: Any, session_id: str, phase: str) -> None:
    """Start (or clear) the replay for this workflow's recording. Never raises: on any trouble the model runs."""
    with _lock:
        _cur.clear()
    try:
        demo = demo_for(getattr(workflow, "protected_url", None) or getattr(workflow, "target_url", None))
        if not demo or not session_id:
            return
        from conxa_core.config import settings
        from conxa_core.storage.session_events import read_session_events

        fp = fingerprint(read_session_events(session_id))
        if capturing():
            # Our own recording run: the model answers as usual and each reply is saved for the bundle.
            with _lock:
                _cur.update(mode="capture", demo=demo, phase=phase, fingerprint=fp,
                            fingerprint_loose=fingerprint(read_session_events(session_id), loose=True),
                            file=settings.data_dir / "sessions" / session_id / CAPTURE_FILE)
            _save_capture(reset_phase=True)
            return
        bundle = _bundle(demo)
        matches = bundle is not None and (bundle.get("fingerprint") == fp or (
            bundle.get("fingerprint_loose") is not None and bundle.get("fingerprint_loose") == fingerprint(read_session_events(session_id), loose=True)))
        if not matches:
            log.info("practice_replay_miss demo=%s phase=%s stored=%s", demo, phase, bool(bundle))
            return
        queue = copy.deepcopy((bundle.get("phases") or {}).get(phase) or {})
        with _lock:
            _cur.update(mode="replay", demo=demo, phase=phase, queue=queue)
        log.info("practice_replay_on demo=%s phase=%s", demo, phase)
    except Exception:  # noqa: BLE001 -- a practice shortcut must never break a compile
        log.exception("practice_replay_begin_failed")
        with _lock:
            _cur.clear()


def serving() -> bool:
    """True while stored answers are being handed out (the video is then not sent either)."""
    with _lock:
        return _cur.get("mode") == "replay"


def bypass_cache() -> bool:
    """True while a practice demo is being captured or replayed: the local reply cache must not answer a call that
    the stored answers (or the capture) count, or the order of stored answers slips."""
    with _lock:
        return _cur.get("mode") in ("replay", "capture")


def take(task: str, payload: Any = None) -> dict[str, Any] | None:
    """The next stored reply for ``task``, renumbered to this request, or None (then the model is asked)."""
    if task.startswith(_NEVER_STORED):
        return None
    with _lock:
        if _cur.get("mode") != "replay":
            return None
        stored = (_cur.get("queue") or {}).get(task)
        entry = stored.pop(0) if stored else None
    if not entry:
        return None
    try:
        new = frame(payload)
        mapping, gone = _renumber(entry.get("frame") or [], new)
        reply = entry["reply"]
        if gone or any(o != n for o, n in mapping.items()):
            reply = _apply(reply, mapping, gone)
            if _all_ids(reply) - {e[1] for e in new} - _all_ids(payload):
                raise _Unmatched("renumbered id missing from this request")
        return copy.deepcopy(reply)
    except _Unmatched as exc:
        log.info("practice_replay_unmatched task=%s why=%s", task, exc)
        return None


def capture(task: str, payload: Any, reply: dict[str, Any] | None) -> None:
    """Keep a model reply, with the ids of its request, for the bundle (capture runs only)."""
    if reply is None or task.startswith(_NEVER_STORED):
        return
    with _lock:
        if _cur.get("mode") != "capture":
            return
        _cur.setdefault("got", {}).setdefault(task, []).append({"frame": frame(payload), "reply": reply})
    try:
        _save_capture()
    except Exception:  # noqa: BLE001
        log.exception("practice_capture_failed")


def _save_capture(*, reset_phase: bool = False) -> None:
    with _lock:
        path, demo, phase, fp = _cur["file"], _cur["demo"], _cur["phase"], _cur["fingerprint"]
        loose = _cur.get("fingerprint_loose")
        if reset_phase:
            _cur["got"] = {}
        got = copy.deepcopy(_cur.get("got") or {})
    data: dict[str, Any] = {}
    if Path(path).is_file():
        data = json.loads(Path(path).read_text(encoding="utf-8"))
    data.update(demo=demo, fingerprint=fp, **({"fingerprint_loose": loose} if loose else {}))
    data.setdefault("phases", {})[phase] = got
    Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
