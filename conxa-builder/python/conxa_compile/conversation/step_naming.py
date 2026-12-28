"""How a step, page or value is named in plain words, and the question shape the other modules fill."""

from __future__ import annotations

import os
import re
from typing import Any

from conxa_compile.compiler.action_semantics import MIN_JUDGEMENT_CONFIDENCE
from conxa_compile.compiler.identity_bundle import _OPTION_CONTENT_TAGS
from conxa_compile.display_text import clean_name
from conxa_core.config import settings
from conxa_core.models.prose_binding import readable as _readable


def _action_name(step: dict[str, Any]) -> str:
    a = step.get("action")
    return str(a if isinstance(a, str) else (a or {}).get("action") or "").lower()


_LABEL_FIELDS = ("inner_text", "aria_label", "title", "alt", "placeholder", "value_label", "label_text")
_LABELLED_VERBS = {
    "click": "Click", "dblclick": "Double-click", "right_click": "Right-click", "hover": "Hover over",
    "fill": "Type into", "type": "Type into", "select": "Choose in", "select_option": "Choose in",
    "set_checkbox": "Tick", "set_radio": "Choose", "extract": "Read",
}
_PLAIN_ACTIONS = {
    "scroll": "Scroll the page", "upload_intent": "Choose the file to upload", "upload": "Upload a file",
    "tab_switch": "Switch to another tab", "tab_open": "A new tab opens", "handover": "A person takes over",
    "dialog_accept": "Answer the pop-up message with OK", "dialog_dismiss": "Answer the pop-up message with Cancel",
}


def _action_title(step: dict[str, Any]) -> str:
    """This one action in words, built in code from what was recorded: the verb plus the label the
    item showed (``Click “New”``), or the page opened. Never a selector. "" when nothing fits."""
    act = _action_name(step)
    if act in _PLAIN_ACTIONS:
        return _PLAIN_ACTIONS[act]
    if act == "agent_span":
        from conxa_compile.editor.patch_gate import is_confirm_only_span

        # Only the confirm-only question asks a person; any other span is the agent working (WF-13).
        return "A person confirms before the next step" if is_confirm_only_span(step) else "The AI agent does a part on its own"
    if act in ("navigate", "goto"):
        url = re.sub(r"^\w+://(www\.)?", "", str(step.get("url") or "")).split("?")[0].rstrip("/")
        return f"Go to {url[:60]}" if url else ""
    if act in _LABELLED_VERBS:
        fp = (step.get("identity_bundle") or {}).get("fingerprint") or {}
        # A dropdown's inner text is its whole option list ("12345 12456 …"), not its name.
        fields = _LABEL_FIELDS[1:] if {str(fp.get("tag") or "").lower(), str(fp.get("role") or "").lower()} & _OPTION_CONTENT_TAGS \
            else _LABEL_FIELDS
        label = clean_name(next((fp.get(f) for f in fields if str(fp.get(f) or "").strip()), "")).rstrip(" :")
        return f"{_LABELLED_VERBS[act]} {_quoted(label)}" if label else ""
    return ""


# An input that is a file, not words: never asked about as a value.
_FILE_INPUT = re.compile(r"file_path|recorded_file(_\d+)?")


def _recorded_files(event: dict[str, Any], session_id: str) -> tuple[str, list[str]]:
    """What a recorded file pick can be sent again by, and the files' names. The page tells names only, so the first part
    is "" unless Studio's own picker noted on this computer where the files are. It is a reference to that note, never the
    path: the question and the workflow go to other computers (PG-20)."""
    from conxa_compile.compiler.upload_binding import is_recorded_file_metadata, recorded_file_values, upload_recorded_filenames

    value = str((event.get("action") or {}).get("value") or "")
    pick = (event.get("extras") or {}).get("file_pick")
    pick_id = str(pick.get("pick_id") or "") if isinstance(pick, dict) else ""
    ref = f"{session_id}/{pick_id}"
    here = bool(recorded_file_values([{"id": "file", "recorded_file": ref}], settings.data_dir))
    names = upload_recorded_filenames(value)
    if not names and value and not is_recorded_file_metadata(value) and value != "[]":
        names = [os.path.basename(value.replace("\\", "/"))]
    return (ref if here else ""), names


def step_name(step: dict[str, Any]) -> str:
    """What a person would call this step: never a number, never a selector. One action, one name:
    a step nothing described is named from its own action, not from the steps around it."""
    own = str(step.get("semantic_description") or "").strip()
    if not own or own == str(step.get("intent") or "").strip():     # the bare intent token is not a description
        own = _action_title(step)
    hints = step.get("handler_hints") if isinstance(step.get("handler_hints"), dict) else {}
    times = int(hints.get("repeat_count") or 1)
    suffix = f" ({times} times)" if times >= 3 else ""   # a click kept as "do this N times" says so
    for text in (own, str(step.get("intent") or "").strip()):
        if text:
            text = _readable(re.sub(r"^Step \d+:\s*", "", text))
            if "_" in text and " " not in text:
                text = text.replace("_", " ")
            if len(text) > 80:   # cut at a word, and say so, never mid-word with an open bracket (BUG-16)
                text = text[:80].rsplit(" ", 1)[0].rstrip(" ,(“\"") + "…"
            return text[:1].upper() + text[1:] + suffix
    return _action_name(step).replace("_", " ").capitalize() or "This step"


def _humanize(binding: str) -> str:
    words = [w for w in binding.split("_") if w]
    half = len(words) // 2
    if half and len(words) == half * 2 and words[:half] == words[half:]:
        words = words[:half]  # an item named by its owner and itself ("markdown_it_markdown_it") reads once
    return " ".join(words).capitalize()


def _address_from_pattern(pattern: str) -> str:
    """A compiled address pattern (generalize_url_pattern) the way a person reads an address:
    ``^https://shop\\.test/users/[^/?#]+`` -> ``shop.test/users/…``."""
    text = re.sub(r"\[\^[^\]]*\][+*]", "…", pattern.strip().lstrip("^").rstrip("$"))
    text = re.sub(r"^https?://", "", text.replace("\\", ""))
    return _readable(text).strip()


# Buttons whose only job is to close something that may not be there next time. Used only to decide whether to ASK
# (owner, 2026-12-10); the person's answer decides, nothing is made optional on these words alone.
_DISMISS_CLICK = re.compile(
    r"^((close|dismiss|hide)\b[\w ,'’-]{0,30}|not now|no,? thanks|maybe later|remind me later|got it|skip|later|x|×|✕"
    r"|(accept|allow|agree to|reject|decline)( all)?( optional)?( cookies?)?|(accept |allow )?only (necessary|essential)( cookies?)?"
    r"|(necessary|essential) only)[ .!]*$", re.IGNORECASE)   # a cookie or notice banner reads this way too (BUG-06)


def _judged_closes_notice(step: dict[str, Any]) -> bool:
    """The second opinion read this click as closing a tour, welcome notice or banner that may show only once, and a
    step that can be undone (owner, 2026-12-17). A suggestion to ask, nothing more: only the person's answer makes it
    optional, and a step that cannot be undone, or that a person called so, is never asked about."""
    semantic = (step.get("signals") or {}).get("semantic")
    judgement = semantic.get("effect_judgement") if isinstance(semantic, dict) else None
    if not isinstance(judgement, dict) or judgement.get("kind") != "closes_notice" or judgement.get("reversible") is not True:
        return False
    try:
        confident = float(judgement.get("confidence")) >= MIN_JUDGEMENT_CONFIDENCE
    except (TypeError, ValueError):
        confident = False
    return confident and judgement.get("person") != "irreversible" and not _is_irreversible(step)


def is_dismiss_click(step: dict[str, Any]) -> bool:
    """A plain click that closes something a later run may not see: its own label reads as "close this", or the second
    opinion judged it a one-time tour or notice (both only decide whether to ASK)."""
    if _action_name(step) not in ("click", "dblclick") or step.get("branch"):
        return False
    match = re.match(r"^Click “(.+)”$", _action_title(step))
    return bool(match and _DISMISS_CLICK.match(match.group(1).strip())) or _judged_closes_notice(step)


def _doubted(step: dict[str, Any]) -> bool:
    """The second opinion doubts this click belongs in every run (owner, 2026-12-26). Only ever a reason to ask."""
    semantic = (step.get("signals") or {}).get("semantic")
    return isinstance(semantic, dict) and semantic.get("maybe_not_every_time") is True and step.get("consequence") != "irreversible"


def page_name(step: dict[str, Any]) -> str:
    """Where a step (or a timeline row) happens, as a person reads an address: no scheme, no query."""
    # A built step keeps the page it was done on in its signals; only one that opens a page has an address of its own (PG-44).
    url = str(step.get("url") or ((step.get("signals") or {}).get("context") or {}).get("page_url") or "")
    return re.sub(r"^https?://(www\.)?", "", url.split("?")[0].split("#")[0]).rstrip("/")[:80] if url.startswith("http") else ""


_FINISHES_A_PANEL = re.compile(r"^(done|ok|apply|save|create|confirm|select|set)\b", re.I)


def is_own_panel(steps: list[dict[str, Any]], i: int) -> bool:
    """Step ``i`` finishes a panel the person's own earlier click opened (a date picker's Done, a form's Create): it is
    not a popup that may or may not show up (T-UX-29, T-UX-37). Only for buttons that finish something: a "No thanks"
    on a banner that happened to appear after a click is still asked about."""
    match = re.match(r"^Click “(.+)”", _action_title(steps[i]))
    if not (match and _FINISHES_A_PANEL.match(match.group(1).strip())):
        return False
    return any(str((s.get("signals") or {}).get("post_condition_effect") or "") == "dialog_opened"
               for s in steps[max(0, i - 8):i])


def _quoted(text: str) -> str:
    """``“text”`` for a person, without doubling the quotes when ``readable`` already added them
    (a target that is only a ``{{token}}`` comes back already quoted)."""
    shown = _readable(text)[:60].strip()
    return shown if shown.startswith("“") and shown.endswith("”") and shown.count("“") == 1 else f"“{shown}”"


def _steps(doc: dict[str, Any]) -> list[dict[str, Any]]:
    block = ((doc.get("skills") or [{}])[0]) or {}
    return [s for s in block.get("steps") or [] if isinstance(s, dict)]


def _question(kind: str, qid: str, title: str, body: str, choices: list[dict[str, Any]], *, multi: bool = False,
              step_keys_: list[str] | None = None, **extra: Any) -> dict[str, Any]:
    return {
        "id": qid, "kind": kind, "title": title, "body": body, "choices": choices, "multi": multi,
        "step_keys": step_keys_ or [], "status": "open", "answer": None, "receipt": "", **extra,
    }


def _is_irreversible(step: dict[str, Any]) -> bool:
    bundle = step.get("identity_bundle") if isinstance(step.get("identity_bundle"), dict) else {}
    return step.get("consequence") == "irreversible" or bool(step.get("destructive")) or bool(bundle.get("destructive"))
