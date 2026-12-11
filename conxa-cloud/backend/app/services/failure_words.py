"""The three plain sentences on a fix card: what broke, why, and how it was fixed. Templates only, no AI.

Only a failure kind, a step number and a step name built by ``conxa_core.step_words`` go in; nothing a run read."""

from __future__ import annotations

import json
from typing import Any

from conxa_core.step_words import step_title

from app.api.skillpack_storage import read_release_snapshot

WORDS: dict[str, tuple[str, str]] = {
    "element_moved": ("The button or field could not be found on the page.", "The website moved or renamed it. This is a change on their side, not on yours."),
    "popup": ("A message box appeared that the workflow did not expect.", "The website showed a new message or question."),
    "sign_in": ("The saved sign-in had run out.", "Websites end sign-ins after a while. The workflow itself is fine."),
    "wrong_tab": ("The page it needed was not open.", "The website opened or closed a tab differently from before."),
    "slow_or_unreachable": ("The page took too long to load.", "The website was slow or did not answer."),
    "layout": ("The page looked different from when it was taught.", "The website changed how this page is laid out."),
    "unconfirmed": ("Conxa could not confirm the step worked.", "The page did not show its usual sign that the step finished."),
    "input": ("A value given for this run did not fit.", "The value did not match what the website expected."),
    "ambiguous": ("More than one item on the page matched.", "The website now shows several similar items."),
    "not_found": ("Something the workflow looks for was not on the page.", "The website removed or renamed it."),
    "file_not_downloaded": ("The file did not download.", "The website did not send the file as it did before."),
    "unanswered": ("A question was not answered in time.", "The run waited for a person and nobody answered."),
    "human_check": ("The website asked to prove a person is there.", "Websites sometimes ask this. A person has to do it."),
    "stopped_safely": ("Conxa stopped the run to stay safe.", "A safety rule ended the run instead of guessing."),
    "stopped_by_person": ("Someone stopped the run.", "A person chose to stop it."),
    "website_fault": ("The website showed an error.", "The website had a problem on its side."),
    "unknown": ("The step could not finish.", "Conxa could not tell why."),
}


def step_name(slug: str, skill_slug: str, version: str, index: int) -> str:
    try:
        files = read_release_snapshot(slug, skill_slug, version)
        path = next(p for p in files if p.endswith("execution.json"))
        doc = json.loads(files[path].decode("utf-8"))
        steps = doc.get("steps") if isinstance(doc, dict) else doc
        return step_title(steps[index])
    except (StopIteration, ValueError, IndexError, KeyError, TypeError, AttributeError, UnicodeDecodeError):
        return "A step"


def sentences(slug: str, skill_slug: str, row: dict[str, Any], person: str) -> dict[str, str]:
    fix = row.get("ai_fix") or {}
    first, last = int(fix.get("first_step") or 0), int(fix.get("last_step") or 0)
    base = str(fix.get("base_version") or "")
    failure = fix.get("failure")
    if isinstance(failure, dict):
        index = int(failure.get("step_index") or 0)
        what, why = WORDS.get(str(failure.get("type") or ""), WORDS["unknown"])
        broke = f"Step {index + 1}, “{step_name(slug, skill_slug, base, index)}”, stopped. {what}"
    else:
        broke = f"Step {first + 1}, “{step_name(slug, skill_slug, base, first)}”, needed a repair."
        why = "This fix was sent before Conxa recorded why runs stop."
    span = f"step {first + 1}" if first == last else f"steps {first + 1} to {last + 1}"
    changed = last - first + 1
    how = f"An AI finished the run for {person}, with their OK, and repaired {span}. It changed {changed} step{'s' if changed != 1 else ''}."
    return {"what_broke": broke, "why": why, "how_fixed": how}
