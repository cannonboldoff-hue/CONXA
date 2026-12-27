"""What may travel between Build Studio and the cloud: one allowlist, used by both sides.

A sync "bundle" is one workflow, one group's settings, or one person's private files. Anything
not named here is refused: raw video, screenshots, saved sign-ins and downloads can never be
uploaded, whatever a client sends.
"""

from __future__ import annotations

import re

# Files of one workflow. "session/" files come from its recording folder.
SESSION_FILES = (
    "events.jsonl", "understanding.json", "hints.json", "environment.json", "requests.json",
    "second_opinion.json", "videos.json", "model_ledger.jsonl", "decisions.json",
    "video_observations.json", "merged_timeline.json",
)
WORKFLOW_DIR_FILES = ("thread.jsonl", "clarify.json", "clarify_events.jsonl", "pre_questions.json", "model_ledger.jsonl")

_ID = r"[A-Za-z0-9_\-]{1,128}"
_PATTERNS = {
    "workflow": re.compile(
        r"^(workflow\.json|skill\.json"
        r"|session/(" + "|".join(map(re.escape, SESSION_FILES)) + r")"
        r"|dir/(" + "|".join(map(re.escape, WORKFLOW_DIR_FILES)) + r"|thread_v\d{1,4}\.jsonl))$"   # older chat versions
    ),
    "group": re.compile(r"^group\.json$"),
    "private": re.compile(r"^(answer_memory\.json|cache/" + _ID + r"\.json)$")  # chat history never leaves the computer,
}
_BUNDLE = re.compile(r"^(workflow|group|private):(" + _ID + r")$")
_SHA = re.compile(r"^[0-9a-f]{64}$")

MAX_FILE_BYTES = 8 * 1024 * 1024
MAX_BUNDLE_FILES = 400


def parse_bundle_id(bundle_id: str) -> tuple[str, str] | None:
    """``("workflow", "<id>")`` or None."""
    match = _BUNDLE.match(str(bundle_id or ""))
    return (match.group(1), match.group(2)) if match else None


def allowed_path(kind: str, path: str) -> bool:
    pattern = _PATTERNS.get(kind)
    return bool(pattern and pattern.match(str(path or "")))


def is_sha256(value: str) -> bool:
    return bool(_SHA.match(str(value or "")))
