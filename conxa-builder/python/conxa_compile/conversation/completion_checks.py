"""How we can tell a workflow worked: the proof questions and the choices they offer."""

from __future__ import annotations

import re
from typing import Any

from conxa_compile.compiler.step_key import step_keys
from conxa_compile.conversation.page_evidence import (
    ALREADY_SHOWN, _can_hold_checks, _words_in, step_where_words_appear, typed_in_workflow, words_in_one_run,
)
from conxa_compile.conversation.step_naming import (
    _FILE_INPUT, _action_name, _address_from_pattern, _humanize, _is_irreversible, _question, _quoted, _steps,
    step_name,
)
from conxa_compile.editor.step_path import body_address


_ASSERTION_TYPES = {"text_present", "url_changed", "url_pattern", "state_changed"}


def _must_be_proven(step: dict[str, Any]) -> bool:
    """Whether a step needs an agreed check before Approve. What a model judged or the person answered beats the flag the
    button's words set at build time: a click judged to only open a box (GitHub's "Delete this repository") is not asked
    to prove "was deleted" (EZ-67). The step's own `consequence` (which already reads the judgement) still counts."""
    from conxa_compile.compiler.action_semantics import judged_irreversible
    from conxa_compile.editor.step_view import skill_step_for_destructive_check

    judged = judged_irreversible(skill_step_for_destructive_check(step))
    if judged is False and _action_name(step) != "outcome_fork" and step.get("consequence") != "irreversible" and not step.get("destructive"):
        return False
    return _is_irreversible(step)


def irreversible_without_proof(doc: dict[str, Any]) -> list[str]:
    """Keys of the steps that cannot be undone and whose completion check nobody has agreed to or tested.
    The "How can we tell it worked?" question cannot be assumed or deferred while this list is not empty, and
    publishing is blocked until it is (workflows.py::_require_proof_for_irreversible). Only a pack that carries
    completion checks at all is held to this: an older compile has nothing to confirm."""
    from conxa_compile.compiler.effects import has_real_proof

    steps = _steps(doc)
    if not any(isinstance((s.get("validation") or {}).get("effect"), dict) for s in steps):
        return []
    return [k for k, s in _proof_steps(steps)
            if _must_be_proven(s) and not has_real_proof((s.get("validation") or {}).get("effect"), strict=True)]


def _proof_steps(steps: list[dict[str, Any]]) -> list[tuple[str, dict[str, Any]]]:
    """(key, step) for every top-level step and for each step of a popup option that will run: the approved one (a
    consequential option only once the author approved it). An option nobody will pick is not something to prove (EZ-70c)."""
    out: list[tuple[str, dict[str, Any]]] = []
    for key, step in zip(step_keys(steps), steps):
        out.append((key, step))
        fork = step.get("outcome_fork") if isinstance(step.get("outcome_fork"), dict) else {}
        for s, state in enumerate(fork.get("states") or []):
            policy = (state.get("policy") or {}) if isinstance(state, dict) else {}
            if policy.get("mode") != "auto":
                continue
            for o, opt in enumerate(state.get("options") or []):
                if not isinstance(opt, dict) or opt.get("id") != policy.get("option_id"):
                    continue
                if opt.get("role") == "consequential" and not policy.get("author_approved"):
                    continue
                for j, child in enumerate(opt.get("steps") or []):
                    if isinstance(child, dict):
                        out.append((body_address(key, f"outcome_fork.states[{s}].options[{o}].steps[{j}]"), child))
    return out


def proof_question(doc: dict[str, Any]) -> dict[str, Any] | None:
    """The "How can we tell it worked?" question for the first step that cannot be undone and has no agreed check, asked
    when Approve is refused for that reason (T-BUG-01: it was refused and the question was never asked)."""
    unproven = irreversible_without_proof(doc)
    if not unproven:
        return None
    name = step_name(dict(_proof_steps(_steps(doc)))[unproven[0]])
    return _question(
        "done_when", "done_when", "How can we tell it worked?",
        f"Step \u201c{name}\u201d can\u2019t be undone.",
        [], multi=True, step_keys_=[unproven[0]], needs_proof=True,
    )


def proof_still_missing(question: dict[str, Any], answer: dict[str, Any], doc: dict[str, Any]) -> list[str]:
    """Whether an answer to a "How can we tell it worked?" question that must prove a step leaves a step that cannot be
    undone with no agreed check: nothing typed, and no ticked "this is how I know it worked" covering that step. A ticked
    web-address or "shows what you typed" option is only a test, never the agreed proof, so it is said at once instead of
    asking again at Approve (EZ-59)."""
    if not question.get("needs_proof") or answer.get("assume") or str(answer.get("custom_text") or "").strip():
        return []
    covered = {str(c)[len("effect:"):] for c in answer.get("selected") or [] if str(c).startswith("effect:")}
    return [k for k in irreversible_without_proof(doc) if k not in covered]


def proof_needed_sentence(question: dict[str, Any], missing: list[str], doc: dict[str, Any]) -> str:
    """Why the answer is not enough, naming each step that still has no agreed check and what gives it one. Said
    without names, a person who had ticked one step's option read it as that tick not counting (2026-12-19)."""
    steps = dict(_proof_steps(_steps(doc)))
    offered = {c.get("id") for c in question.get("choices") or []}
    names = ", ".join(f"\u201c{step_name(steps[k])[:60].rstrip(' .,;:')}\u201d" for k in missing if k in steps)
    tick = "tick its option, or " if all(f"effect:{k}" in offered for k in missing) else ""
    return (f"{names or 'One step'} can\u2019t be undone and nothing shows yet that it worked: {tick}type a few words you "
            "see on the screen once it has, like a heading or a message.")


def _entry_never_shown(doc: dict[str, Any], effect: dict[str, Any] | None, recorded: dict[str, Any] | None,
                       memo: dict[str, Any]) -> bool:
    """The step's "what you entered now shows up on the page" claim, when the recording itself shows the opposite: no
    saved page ever showed what was entered (a form that only says it was received), or it was already there before.
    Offered but never ticked for the person (EZ-27). False when there is no such claim or nothing to read."""
    if recorded is None:
        return False
    from conxa_compile.compiler.effects import _finish_checks

    claims = [c.get("probe") or {} for c in _finish_checks(effect) if (c.get("probe") or {}).get("type") == "row_with_identity"
              and (c.get("probe") or {}).get("delta", 1) > 0]
    if not claims:
        return False
    read = False
    for probe in claims:
        for key in probe.get("keys") or [probe.get("key")]:
            words = str(recorded.get(str(key or "").strip("{}")) or "")
            if not words:
                continue
            if step_where_words_appear(doc, words, memo=memo) not in ("", ALREADY_SHOWN):
                return False
            read = True
    return read


def _effect_choices(doc: dict[str, Any], recorded: dict[str, Any] | None = None,
                    memo: dict[str, Any] | None = None) -> tuple[list[dict[str, Any]], list[str]]:
    """One tickable "this is how I know it worked" per step that starts work, from the completion checks the
    compiler built out of the recording (Proof of Done). Ticking agrees to them; it never writes one."""
    from conxa_compile.compiler.effects import _finish_checks, person_sentence

    steps = _steps(doc)
    keys = step_keys(steps)
    choices: list[dict[str, Any]] = []
    used: list[str] = []
    for i, s in enumerate(steps):
        effect = (s.get("validation") or {}).get("effect")
        live = _finish_checks(effect)
        if not live or all(c.get("confirmed") for c in live):
            continue
        sentence = person_sentence(effect)
        if not sentence:
            continue
        unseen = _entry_never_shown(doc, effect, recorded, {} if memo is None else memo)
        choices.append({
            "id": f"effect:{keys[i]}",
            "label": f"After the step “{step_name(s)[:60].rstrip(' .,;:')}”, {sentence}",
            "detail": ("While you recorded, the screen never showed what you entered afterwards, so this may not be true here. "
                       "Tick it only if you saw it; otherwise type the words you do see below.") if unseen
            else "If this is not true afterwards, the run says it couldn\u2019t confirm it worked instead of saying it\u2019s done.",
            "selected": not unseen,
        })
        used.append(keys[i])
    return choices, used


def _ends_in_download(doc: dict[str, Any]) -> bool:
    """Whether the last step that acts and can hold checks is followed by the file it downloaded."""
    steps = _steps(doc)
    at = next((i for i in range(len(steps) - 1, -1, -1)
               if _action_name(steps[i]) != "navigate" and _can_hold_checks(steps[i])), None)
    # The tab the link opened to show or fetch the file may sit in between (PG-02).
    return at is not None and next((a for s in steps[at + 1:] if (a := _action_name(s)) not in ("tab_open", "popup")), "") == "download_observed"


def _unproven_end(doc: dict[str, Any]) -> str | None:
    """Key of the last step that acts and can hold checks, when nothing proves it (no required check, no completion
    checks) although the recording saw the screen change after it (video_context). Only decides WHETHER to ask: the
    check itself is the words the person types. None otherwise."""
    steps = _steps(doc)
    for key, s in reversed(list(zip(step_keys(steps), steps))):
        if _action_name(s) == "navigate" or not _can_hold_checks(s):
            continue
        validation = s.get("validation") or {}
        effect = validation.get("effect")
        # Only a check the runtime can count as "it finished" (words on the screen that were not there before,
        # proof.js::assertionRung) proves the end. "“Toggle Me” is on the page" is true before and after the click
        # alike, so a step carrying only that still ended "couldn't confirm" and the person was never asked (WF-2 J).
        proven = any(isinstance(a, dict) and a.get("required") and a.get("type") == "text_present"
                     for a in validation.get("assertions") or []) \
            or (isinstance(effect, dict) and effect.get("checks"))
        # A click that downloads a file is proven by the file: no words on screen are asked for.
        if _ends_in_download(doc):
            return None
        seen = s.get("video_context") if isinstance(s.get("video_context"), dict) else {}
        after = str(seen.get("screen_after") or "").strip()
        changed = bool(after) and after != str(seen.get("screen_before") or "").strip()
        return key if changed and not proven else None
    return None


def _before_typing(steps: list[dict[str, Any]], i: int, words: str) -> bool:
    """Whether step ``i`` runs before an input named in ``words`` is typed: the screen cannot show it yet (EZ-23)."""
    for iid in re.findall(r"\{\{(\w+)\}\}", words):
        at = next((n for n, s in enumerate(steps) if s.get("input_binding") == iid
                   or "{{" + iid + "}}" in str(s.get("value") or "")), None)
        if at is not None and i < at:
            return True
    return False


def _shown_after_step(doc: dict[str, Any], step: dict[str, Any], where: str, words: str, memo: dict[str, Any]) -> bool:
    """Whether ``words``, brought up by the step ``where``, are still on the saved page taken after ``step``. Words a box
    showed after an earlier press and that are gone once a later one closes it ("permanently remove" in GitHub's delete
    box) are not proof for that later step: the run would never see them (EZ-72, EZ-43). True when this step is the one
    that brought them up, or when there is no recording or saved page to read (the old offer stays)."""
    events, texts = memo.get("events"), memo.get("texts") or {}
    steps = _steps(doc)
    mine = next((k for k, s in zip(step_keys(steps), steps) if s is step), None)
    src = step.get("source_event")
    if not events or mine is None or mine == where or not isinstance(src, int):
        return True
    at = next((i for i, e in enumerate(events) if (e.get("extras") or {}).get("sequence") == src), None)
    page = next((h for e in events[at:] if (h := str((e.get("snapshot") or {}).get("dom_hash") or ""))), "") if at is not None else ""
    return not page or not texts.get(page) or _words_in(words) in texts[page]


def _offerable(doc: dict[str, Any], step: dict[str, Any], a: dict[str, Any], memo: dict[str, Any]) -> bool:
    """Whether a check the compiler wrote may be offered as "it worked". A web-address check on a step the recording saw
    stay on its address can only fail (BUILD-117 (1), the rule second_opinion.py now builds by; a workflow built before
    it still carries one). Fixed words are offered only when a saved page showed them after a step and not already
    before it (BUILD-117 (5): "delete", "remove", "permanently" were offered for a Delete step from a word list, never
    seen on the page). No recording to read keeps the offer."""
    if a.get("type") in ("url_changed", "url_pattern") and _action_name(step) != "navigate":
        before, after = (str(((step.get("state") or {}).get(k) or {}).get("url") or "").split("#", 1)[0] for k in ("before", "after"))
        if before and after and before == after:
            return False
        # The blank "new item" form's address: after a save the app is somewhere else (T-BUG-21).
        if re.search(r"/(new|create|add)/?(\?|$)", after):
            return False
    if a.get("type") == "text_present":
        words = str(a.get("target") or a.get("text") or a.get("value") or "")
        where = step_where_words_appear(doc, words, memo=memo) if words and "{{" not in words else None
        if where in ("", ALREADY_SHOWN):
            return False
        if where and not _shown_after_step(doc, step, where, words, memo):
            return False
        # Words the person typed earlier are their data: another run shows other words (T-BUG-21).
        typed = " ".join(str(s.get("value")) for s in _steps(doc)
                         if _action_name(s) in ("fill", "type") and "{{" not in str(s.get("value") or "{{")).lower()
        if words and "{{" not in words and re.search(rf"(?<!\w){re.escape(words.lower())}(?!\w)", typed):
            return False
    return True


def _done_when_choices(doc: dict[str, Any], recorded: dict[str, Any] | None = None) -> tuple[list[dict[str, Any]], list[str]]:
    """The tickable "it worked" checks for the doc as it stands now: assertions the compiler already
    wrote (not yet required) plus one "this input shows up" check per run input. Text comes from
    ``target`` first -- the field the runtime checks and a "changes each run" answer rewrites. ``recorded`` is what each
    input was when recorded: an input is offered only if its words were on a saved page at some step (an input whose
    words no page ever showed, or that were already there before, cannot prove anything)."""
    steps = _steps(doc)
    keys = step_keys(steps)
    checks: list[dict[str, Any]] = []
    memo: dict[str, Any] = {}  # the recording and its pages, read once for every check and input (BUILD-111 (7))
    for i in range(max(0, len(steps) - 3), len(steps)):
        if not _can_hold_checks(steps[i]):
            continue  # a scroll takes no check: offering one made every answer fail (EZ-22)
        assertions = (steps[i].get("validation") or {}).get("assertions") or []
        # A step that landed on another page (its landing is a url_pattern) was last seen on the page it left: words
        # from that moment are often a search box's suggestions, gone once it works. Offered, never ticked for the
        # person (WF-4 Leg C: ticked, they failed every run). An unticked check cannot fail a run.
        # A route change inside the same page is not a landing: those words are still on screen (BUILD-95 (4)).
        landed = (any(isinstance(a, dict) and a.get("type") == "url_pattern" for a in assertions)
                  and ((steps[i].get("state") or {}).get("after") or {}).get("document") != "same")
        for j, a in enumerate(assertions):
            if isinstance(a, dict) and a.get("type") in _ASSERTION_TYPES and not a.get("required") and _offerable(doc, steps[i], a, memo) \
                    and not _before_typing(steps, i, str(a.get("target") or "")):
                checks.append({"id": f"{keys[i]}#{j}", "step_key": keys[i], "assertion": a, "landed": landed})

    def describe(a: dict[str, Any]) -> str:
        t = a.get("type")
        if t == "text_present":
            words = str(a.get("target") or a.get("text") or a.get("value") or "")
            # The words are an input's name, not words a page shows: say what it checks (BUG-30).
            named = re.fullmatch(r"\s*\{\{(\w+)\}\}\s*", words)
            if named:
                return f"The screen shows what you typed for “{_humanize(named.group(1))}”"
            return f"You see the words {_quoted(words)} on the screen"
        if t == "url_changed":
            return "The web address at the top of the browser changes"
        if t == "url_pattern":
            # The compiled pattern lives in `target` (build.py); it used to be read from keys it never has: a blank label.
            shown = _address_from_pattern(str(a.get("target") or a.get("pattern") or a.get("value") or ""))
            return f"The web address looks like {shown[:60]}" if shown else "The web address at the top of the browser changes"
        return "The screen changes"

    def _one_run(a: dict[str, Any]) -> bool:
        words = str(a.get("target") or a.get("text") or a.get("value") or "")
        return not words or "{{" in words or words_in_one_run(doc, words, memo)

    choices = [{"id": c["id"], "label": describe(c["assertion"]), "detail": "",
                "selected": c["assertion"].get("type") == "text_present" and not c["landed"]
                            and c["assertion"].get("source") != "control" and _one_run(c["assertion"])} for c in checks]
    effect_choices, effect_keys = _effect_choices(doc, recorded, memo)
    # Offered only beside a real check, so an input-only workflow isn't pestered. A step's completion checks are one:
    # on an app that answers in the page alone (no request to watch), "what I typed shows up" is the proof left.
    if choices or effect_choices:
        referenced = " ".join(str(a.get("target") or "") for i, s in enumerate(steps)
                              for a in (s.get("validation") or {}).get("assertions") or []
                              if isinstance(a, dict) and not _before_typing(steps, i, str(a.get("target") or "")))
        for inp in doc.get("inputs") or []:
            iid = str(inp.get("id") or "") if isinstance(inp, dict) else ""
            if iid and not _FILE_INPUT.fullmatch(iid) and "{{" + iid + "}}" not in referenced and not any(
                    c["assertion"].get("type") == "text_present" and "{{" + iid + "}}" in str(c["assertion"].get("target") or "")
                    for c in checks):
                words = str((recorded or {}).get(iid) or "")
                if recorded is not None and not words:
                    continue  # words nobody saw typed cannot be proven on the screen; no recording given keeps the old offer
                where = step_where_words_appear(doc, words, memo=memo) if words else None
                if where == "" or where == ALREADY_SHOWN or typed_in_workflow(doc, words, skip=iid):
                    continue
                choices.append({"id": f"input:{iid}", "label": f"The screen shows what you typed for “{_humanize(iid)}”",
                                "detail": "Tick this only if the last screen shows it. A form that only says it was received will not.", "selected": False})
    return effect_choices + choices, sorted({c["step_key"] for c in checks} | set(effect_keys))
