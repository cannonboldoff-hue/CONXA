"""What goes into "Report this problem": one run's log as text the person reads, edits and only then sends.

Nothing here sends anything. What the run read off the page and what the person typed are left out; the person still
checks the rest, because the engine's own words can name something on the page."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

from conxa_core.redact import is_secret_input, scrub_urls

_LOG_BYTES = 12 * 1024 * 1024   # the engine starts a new file at 10 MB
_MAX_LINES = 400
_MAX_CHARS = 200_000


def engine_lines(log_dir: Path, run_id: str) -> list[str]:
    """The engine's own log lines for one run, oldest first."""
    out: list[str] = []
    for name in ("runtime.log.1", "runtime.log") if run_id else ():
        try:
            with (log_dir / name).open("rb") as handle:
                handle.seek(0, 2)
                handle.seek(max(0, handle.tell() - _LOG_BYTES))
                text = handle.read().decode("utf-8", "replace")
        except OSError:
            continue
        out += [line for line in text.splitlines() if f'"run_id":"{run_id}"' in line]
    return out[-_MAX_LINES:]


def _without_outputs(message: str) -> str:
    """The run's reply without the "Outputs" block: that is the customer's own data."""
    out: list[str] = []
    skipping = False
    for line in message.splitlines():
        if line == "Outputs:":
            skipping = True
            out.append("Outputs: (left out)")
        elif not (skipping and line.startswith("  ")):
            skipping = False
            out.append(line)
    return "\n".join(out)


def _hide_typed(text: str, inputs: dict[str, Any]) -> str:
    # Longest first, so a value inside another one does not leave half of it behind. A short ordinary value ("5") would
    # blank out half the log, so only a secret one is hidden at any length.
    for name, value in sorted(inputs.items(), key=lambda kv: -len(str(kv[1] or ""))):
        value = str(value or "").strip()
        if value and (len(value) >= 4 or is_secret_input(name)):
            text = re.sub(re.escape(value), lambda _m, n=name: f"[{n}]", text, flags=re.IGNORECASE)
    return text


def build(run: dict[str, Any], *, app_version: str, engine_version: str, log_dir: Path) -> str:
    message = str(run.get("message") or "")
    found = re.search(r"\(run_id:\s*([\w-]+)\)", message)
    run_id = found.group(1) if found else ""
    inputs = run.get("inputs") if isinstance(run.get("inputs"), dict) else {}
    steps = [str(s) for s in run.get("steps") or []]
    lines = engine_lines(log_dir, run_id)
    body = "\n".join([
        "Steps:", *(steps or ["(not kept for this run)"]), "",
        "What the run said:", _without_outputs(message) or "(nothing)", "",
        "Engine log:", *(lines or ["(no lines found for this run)"]),
    ])
    head = "\n".join([
        f"Workflow: {run.get('name') or run.get('skill') or ''} {run.get('version') or ''}".rstrip(),
        f"Ran at: {run.get('at') or '(unknown)'}",
        f"Result: {'finished' if run.get('ok') else 'did not finish'}",
        f"App version: {app_version or '(unknown)'}",
        f"Engine version: {engine_version or '(unknown)'}",
        f"Run: {run_id or '(unknown)'}",
    ])
    return f"{head}\n\n{scrub_urls(_hide_typed(body, inputs))}"[:_MAX_CHARS]
