"""Turns what a person did by hand in a run (runtime/app/runs/handover_recorder.js) into steps, the way a recording becomes
steps: the same recorder code reads the reports, the same compiler builds the identity and selectors, and no model is
ever asked (owner, 2026-12-26). The raw reports are deleted as soon as they are read.
"""

from __future__ import annotations

import json
import re
import tempfile
import uuid
from pathlib import Path
from typing import Any

from conxa_core import learned_steps as shape

_MAX_KEEP = 50


def write_bridge(data_dir: Path) -> Path | None:
    """The recorder's page script, for the engine to use in a hand-over. None when it cannot be written."""
    from conxa_compile.recorder.frame_utils import _load_bridge_script

    path = data_dir / "recorder_bridge.js"
    try:
        script = _load_bridge_script()
        if not path.is_file() or path.read_text(encoding="utf-8") != script:
            data_dir.mkdir(parents=True, exist_ok=True)
            path.write_text(script, encoding="utf-8")
    except OSError:
        return None
    return path


class _NoModel:
    """A run never asks an AI, and neither does learning from one."""

    def route_text(self, *_args: Any, **_kwargs: Any) -> None:
        raise RuntimeError("no model is used for steps learned in a run")

    route_vision = route_text


class _Handle:
    def __init__(self, facts: dict[str, Any]) -> None:
        self._facts = facts

    def evaluate(self, script: str) -> Any:
        return self._facts["rect"] if "getBoundingClientRect" in script else self._facts["attrs"]


class _Frame:
    """One recorded frame, answering what frame_utils asks a live one."""

    def __init__(self, facts: dict[str, Any] | None, parent: "_Frame | None") -> None:
        self.url, self.parent_frame, self._facts = (facts or {}).get("url", ""), parent, facts

    def frame_element(self) -> _Handle:
        return _Handle(self._facts or {})


class _Page:
    def __init__(self, url: str) -> None:
        self.url = url

    def is_closed(self) -> bool:
        return False


def build(seen: dict[str, Any]) -> dict[str, Any] | None:
    """The entry for one hand-over, or None when any part of it did not become a plain step."""
    from conxa_compile.compiler.build import compile_skill_package
    from conxa_compile.pipeline.run import run_pipeline
    from conxa_compile.recorder.session import RecordingSession
    from conxa_compile.packaging.skill_package_builder_saved_skill import _saved_step_to_execution_step
    from conxa_core.llm import llm_scope

    rows = [r for r in seen.get("events") or [] if isinstance(r, dict) and isinstance(r.get("payload"), dict)]
    if not any(r["payload"].get("action") for r in rows):
        return None
    with tempfile.TemporaryDirectory() as tmp:
        session = RecordingSession(session_id=f"learned-{uuid.uuid4().hex[:12]}", data_root=Path(tmp))
        session._video_session_start_wall_ms = int(seen.get("started_at") or 1)
        page = _Page(str(seen.get("url") or ""))
        session._page = page
        for row in rows:
            frame = _Frame(None, None)
            for facts in row.get("frames") or []:
                frame = _Frame(facts, frame)
            # The person's one answer to the popup is kept, as pressed: not a question with every button as an option.
            payload = {k: v for k, v in row["payload"].items() if k not in ("branch_hint", "optionality")}
            if isinstance(payload.get("dialog_context"), dict):
                payload["dialog_context"] = {**payload["dialog_context"], "buttons": []}
            session._consume_payload_sync(payload, page, frame if frame.parent_frame else None)
        if session._login_drops:   # signing in is never part of a workflow
            return None
        with llm_scope(_NoModel()):
            package = compile_skill_package(run_pipeline(session.snapshot_events()), skill_id="learned", source_session_id=session.session_id,
                                            title="learned", version=1, segment=True)
    saved = [s for s in ((package.model_dump(mode="json")["skills"] or [{}])[0].get("steps") or [])]
    steps: list[dict[str, Any]] = []
    words: dict[str, str] = {}
    for one in saved:
        step = _saved_step_to_execution_step(one)
        if step is None:
            return None
        if step["type"] in ("navigate", "url_check", "check_url"):
            continue   # where a press led, not something done
        # The compiler makes typed text an input of the workflow; here it is what the person typed, again.
        if isinstance(step.get("value"), str) and re.fullmatch(r"\{\{\w+\}\}", step["value"]):
            typed = _typed(session, one)
            if typed is None:
                return None
            if words.setdefault(step["value"], typed) != typed:
                return None   # one name for two different texts
        if step.get("destructive") and not seen.get("sent"):
            return None   # the compiler doubts it can be undone, and the person was not asked that
        if seen.get("sent") and step["type"] in ("click", "press_key", "dblclick"):
            step["destructive"] = True   # it sent something: never done twice, never guessed at
        steps.append({k: v for k, v in step.items() if k in shape.STEP_KEYS})
    steps = _with_words(steps, words)   # everywhere: the check after typing and a row picked by it name the input too
    if "{{" in json.dumps(steps):
        return None
    try:
        return {**shape.clean({**seen, "id": uuid.uuid4().hex, "steps": steps}), "version": seen.get("version")}
    except ValueError:
        return None


def _with_words(node: Any, words: dict[str, str]) -> Any:
    if isinstance(node, dict):
        return {k: _with_words(v, words) for k, v in node.items()}
    if isinstance(node, list):
        return [_with_words(v, words) for v in node]
    if isinstance(node, str) and "{{" in node:
        for name, typed in words.items():
            node = node.replace(name, typed)
    return node


def _typed(session: Any, saved: dict[str, Any]) -> str | None:
    number = str(saved.get("source_event") or "")
    for event in session.snapshot_events():
        if number and str((event.get("extras") or {}).get("sequence")) == number:
            value = (event.get("action") or {}).get("value")
            return value if isinstance(value, str) else None
    return None


def take_pending(data_dir: Path) -> list[dict[str, Any]]:
    """Turn every saved hand-over into steps kept on this computer. Returns the new entries, each with its workflow (``entry`` None: it could not be kept).
    Never raises: what cannot be read is dropped, and the person is asked again next time."""
    made = []
    for file in sorted((data_dir / "learned").glob("*/*.pending/*.json")):
        try:
            seen = json.loads(file.read_text(encoding="utf-8"))
            entry = build(seen)
        except Exception:  # noqa: BLE001
            seen, entry = {}, None
        finally:
            file.unlink(missing_ok=True)
        if entry is None:
            made.append({"workspace_id": seen.get("workspace_id"), "skill": seen.get("skill"), "entry": None})   # the person is told
            continue
        kept = file.parent.with_suffix(".json")
        try:
            have = json.loads(kept.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            have = []
        same = lambda e, exact=(entry["signature"] or {}).get("exact"), step_key=entry["step_key"]: (   # noqa: E731
            (e.get("signature") or {}).get("exact") == exact if exact else not e.get("signature") and e.get("step_key") == step_key)
        rest = [e for e in have if isinstance(e, dict) and e.get("version") == entry["version"] and not same(e)]
        tmp = kept.with_suffix(".tmp")
        tmp.write_text(json.dumps([entry, *rest][:_MAX_KEEP], ensure_ascii=False), encoding="utf-8")
        tmp.replace(kept)
        made.append({"workspace_id": seen.get("workspace_id"), "skill": seen.get("skill"), "entry": entry})
    return made
