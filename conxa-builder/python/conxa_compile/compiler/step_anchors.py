"""Anchor candidate selection, step cleanup/ordering, and selector ranking.

Split out of the former compiler/v3.py (a versioned filename with no v1/v2
siblings — retired). This half of that module builds semantic anchor
candidates, cleans/reorders/sanitizes a step list, ranks and finalizes
selector/vision-anchor choices.
"""

from __future__ import annotations

import json
import re
from typing import Any

from conxa_compile.compiler.action_semantics import action_name, is_editable_target, looks_like_submit
from conxa_compile.compiler.navigation_effects import _timestamp
from conxa_compile.compiler.selector_filters import is_dynamic_id, selector_passes_filters
from conxa_compile.compiler.selector_score import ordered_selector_strings, rank_labeled_selector_candidates
from conxa_compile.editor.action_registry import MARKER_ACTIONS
from conxa_compile.policy.bundle import get_policy_bundle

Step = dict[str, Any]

# Every action that commits a field's value in one gesture. A recorded click/focus immediately
# preceding one of these on the SAME target is prep noise, not a separate user intent — mirrors
# bridge.js's own _VALUE_SET_ACTIONS list (kept in sync by hand; bridge.js additionally includes
# "fill", which the recorder itself never emits but a hand-authored/legacy event might).
_VALUE_SET_ACTIONS = frozenset({
    "type", "fill", "select", "select_option", "set_checkbox", "set_radio", "date_pick",
    "upload", "upload_intent",
})


def _generic_anchors(policy: dict[str, Any] | None = None) -> set[str]:
    data = policy or get_policy_bundle().data
    sec = data.get("anchors") if isinstance(data.get("anchors"), dict) else {}
    raw = sec.get("generic_skip") or ["header", "h1", "h2", "h3", "title", "page"]
    return {str(x).strip().lower() for x in raw}


def _anchors_section(policy: dict[str, Any] | None) -> dict[str, Any]:
    pol = policy or get_policy_bundle().data
    sec = pol.get("anchors")
    return sec if isinstance(sec, dict) else {}


def _semantic_anchor_config(policy: dict[str, Any] | None) -> dict[str, Any]:
    sec = _anchors_section(policy)
    raw = sec.get("semantic_anchors")
    return raw if isinstance(raw, dict) else {}


def _default_phrase_stopwords() -> set[str]:
    return {
        "submit",
        "cancel",
        "close",
        "ok",
        "next",
        "continue",
        "button",
        "input",
        "click",
        "loading",
        "save",
        "reset",
        "apply",
        "search",
    }


def _phrase_is_discriminative(phrase: str, sem_cfg: dict[str, Any], generic: set[str]) -> bool:
    p = " ".join(str(phrase).lower().split()).strip()
    if len(p) < int(sem_cfg.get("min_phrase_len", 3)):
        return False
    if p in generic:
        return False
    stops = _default_phrase_stopwords() | {str(x).lower() for x in (sem_cfg.get("phrase_stopwords") or []) if x}
    if p in stops:
        return False
    min_chars = int(sem_cfg.get("min_unlisted_phrase_chars", 6))
    if len(p) >= min_chars:
        return True
    if " " in p and len(p.replace(" ", "")) >= int(sem_cfg.get("min_multiword_body_chars", 4)):
        return True
    if any(ch in p for ch in "#.[]:@/"):
        return True
    return False


def semantic_context_anchor_candidates(
    context: dict[str, Any],
    semantic: dict[str, Any] | None,
    target: dict[str, Any] | None,
    policy: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Short, deterministic relational phrases from DOM context + target (not generic buckets)."""
    sem_cfg = _semantic_anchor_config(policy)
    if not bool(sem_cfg.get("enabled", True)):
        return []
    pol = policy or get_policy_bundle().data
    generic = _generic_anchors(pol)
    max_len = int(sem_cfg.get("max_phrase_len", 56))
    out: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()

    def _add(element: str, relation: str) -> None:
        el = " ".join(str(element).lower().split()).strip()[:max_len]
        rel = str(relation or "near").strip().lower()
        if rel not in {"inside", "above", "below", "near"}:
            rel = "near"
        if not _phrase_is_discriminative(el, sem_cfg, generic):
            return
        key = (el, rel)
        if key in seen:
            return
        seen.add(key)
        out.append({"element": el, "relation": rel})

    ctx = context if isinstance(context, dict) else {}
    tgt = target if isinstance(target, dict) else {}
    sem = semantic if isinstance(semantic, dict) else {}

    parent = str(ctx.get("parent") or "").strip()
    if parent:
        _add(parent, "inside")

    fc = str(ctx.get("form_context") or "").strip()
    if fc and fc.lower() != parent.lower():
        _add(fc, "near")

    for key in ("aria_label", "placeholder", "name"):
        raw = str(tgt.get(key) or "").strip()
        if raw:
            _add(raw, "near")

    inner = str(tgt.get("inner_text") or "").strip()
    if inner:
        _add(inner[:max_len], "near")

    norm = str(sem.get("normalized_text") or "").strip()
    if norm and norm.lower() != inner.lower():
        _add(norm[:max_len], "near")

    sib_max = int(sem_cfg.get("max_sibling_anchor_candidates", 2))
    for sib in (ctx.get("siblings") or [])[: max(0, sib_max)]:
        sx = str(sib).strip()
        if sx and len(sx) <= max_len + 20:
            _add(sx[:max_len], "near")

    return out


def semantic_anchor_phrase_kept(element: str, policy: dict[str, Any] | None = None) -> bool:
    """True when element is an allowlisted unlisted semantic phrase (for recovery / policy filters)."""
    pol = policy or get_policy_bundle().data
    sem_cfg = _semantic_anchor_config(pol)
    if not bool(sem_cfg.get("allow_unlisted_phrases", True)):
        return False
    return _phrase_is_discriminative(str(element or ""), sem_cfg, _generic_anchors(pol))


def _frame_signature(step: Step) -> str:
    """Stable per-frame identity so steps in different iframes never share a target key.

    HubSpot-style micro-frontends routinely embed multiple iframes whose fields carry
    identical (often empty) name/id/aria/css signals — without this, _target_key()
    treats "the first empty <input>" in every frame as the same target, and the merge
    logic below silently collapses distinct steps recorded in different iframes.
    """
    frame = step.get("frame") or {}
    chain = frame.get("chain") if isinstance(frame, dict) else None
    if not isinstance(chain, list):
        return ""
    return ">".join(
        str(level.get("url_pattern") or level.get("url") or "")
        for level in chain
        if isinstance(level, dict)
    )


def _tab_signature(step: Step) -> str:
    """Stable per-tab identity — the multi-tab twin of _frame_signature. Two steps recorded on
    different tabs must never share a target key even if every DOM signal happens to match
    (e.g. two tabs on the same site with identical layout)."""
    tab = step.get("tab") or {}
    return str(tab.get("id") or "tab_0") if isinstance(tab, dict) else "tab_0"


def _target_key(step: Step) -> str:
    target = step.get("target") or {}
    selectors = step.get("selectors") or {}
    return "|".join(
        [
            _tab_signature(step),
            _frame_signature(step),
            str(selectors.get("aria") or ""),
            str(selectors.get("text_based") or ""),
            str(selectors.get("css") or ""),
            str(target.get("name") or ""),
            str(target.get("id") or ""),
            str(target.get("tag") or ""),
            str(target.get("placeholder") or ""),
        ]
    )


def _same_node(a: Step, b: Step) -> bool:
    """Both steps acted on the same DOM node (the recorder's ``element_ref``), however the page changed it between them.
    A press that turns a search box into a combobox leaves two different descriptions of one box: the click describes
    what a replay meets first, the typing what it meets after that click. They stay two steps, and no extra focus built
    from the later description is put in front of the typing."""
    ea, eb = a.get("extras") or {}, b.get("extras") or {}
    ra, rb = ea.get("element_ref"), eb.get("element_ref")
    # Or the page swapped the clicked text box for a new one the person then typed into (``stands_in_for``).
    same = bool(ra) and (ra == rb or ra == eb.get("stands_in_for")) or bool(rb) and rb == ea.get("stands_in_for")
    return same and _tab_signature(a) == _tab_signature(b) and _frame_signature(a) == _frame_signature(b)


def _event_value(step: Step) -> str:
    action = step.get("action") or {}
    if isinstance(action, dict):
        return str(action.get("value") or "")
    return ""


def _normalize_prep_click_to_focus(step: Step, policy: dict[str, Any]) -> Step:
    """Clicks on editable fields that are not submit behave like focus acquisition (optional via policy)."""
    wf = policy.get("workflow") if isinstance(policy.get("workflow"), dict) else {}
    if not bool(wf.get("normalize_editable_click_to_focus", True)):
        return step
    if action_name(step).lower() != "click":
        return step
    if looks_like_submit(step, policy):
        return step
    if not is_editable_target(step):
        return step
    out = dict(step)
    ap = dict(out.get("action") or {})
    ap["action"] = "focus"
    out["action"] = ap
    return out


def _navigation_detected(prev_submit: Step, current: Step) -> bool:
    prev_url = str((prev_submit.get("page") or {}).get("url") or "")
    current_url = str((current.get("page") or {}).get("url") or "")
    if prev_url and current_url and prev_url != current_url:
        return True
    state_change = current.get("state_change") or {}
    before = str(state_change.get("before") or "")
    after = str(state_change.get("after") or "")
    return bool(before and after and before != after)


def _native_list_echo(step: Step) -> bool:
    """Typing or an arrow/Enter/Escape press on a native <select>. Its ``select`` event already holds the pick; older
    recordings also carry these echoes, and replayed they move the choice again (WF-3 Leg B)."""
    if str((step.get("target") or {}).get("tag") or "").lower() != "select":
        return False
    action = action_name(step)
    if action == "type":
        return True
    if action != "keyboard_shortcut":
        return False
    try:
        key = json.loads(_event_value(step) or "{}")
    except ValueError:
        return False
    mods = key.get("modifiers") if isinstance(key, dict) and isinstance(key.get("modifiers"), dict) else {}
    return isinstance(key, dict) and key.get("key") != "Tab" and not any(mods.get(m) for m in ("ctrl", "alt", "meta"))


_TEXT_EDIT_KEYS = frozenset({"a", "c", "v", "x", "z", "y"})


def _text_edit_shortcut(step: Step, steps: list[Step]) -> bool:
    """Select-all, copy, cut, paste, undo or redo inside a text box. The box's own typing event already holds what these
    left in it (a paste arrives as typing of the pasted text), and replay fills that value. Replayed, the keys add
    nothing, or worse: Ctrl+V pastes whatever is on the clipboard of the computer running it (WF-8: the replay typed a
    literal "v", and "A" after the company name). A rich-text editor (contenteditable, which the recorder marks as a
    text box with no tag of its own) counts only when its own typing was recorded too (BUILD-110 (3))."""
    if action_name(step) != "keyboard_shortcut" or str((step.get("target") or {}).get("tag") or "").lower() == "select":
        return False
    if not is_editable_target(step):
        rich = str((step.get("semantic") or {}).get("input_type") or "").lower() == "text"
        if not rich or not any(action_name(s) == "type" and _same_node(step, s) for s in steps):
            return False
    try:
        key = json.loads(_event_value(step) or "{}")
    except ValueError:
        return False
    mods = key.get("modifiers") if isinstance(key, dict) and isinstance(key.get("modifiers"), dict) else {}
    return (isinstance(key, dict) and str(key.get("key") or "").lower() in _TEXT_EDIT_KEYS
            and bool(mods.get("ctrl") or mods.get("meta")) and not mods.get("alt"))


def _paste_shortcut(step: Step) -> bool:
    """Ctrl/Cmd+V or Shift+Insert, on any element. Replayed it types whatever is on the clipboard of the computer running
    it into the website (T-BUG-17: E2-3's target was a shadow-host wrapper, not an input, so the text-box rule kept it).
    The pasted words are already recorded as the box's own typing."""
    if action_name(step) != "keyboard_shortcut":
        return False
    try:
        key = json.loads(_event_value(step) or "{}")
    except ValueError:
        return False
    mods = key.get("modifiers") if isinstance(key, dict) and isinstance(key.get("modifiers"), dict) else {}
    name = str(key.get("key") or "").lower() if isinstance(key, dict) else ""
    if name == "insert" and mods.get("shift"):
        return True
    return name == "v" and bool(mods.get("ctrl") or mods.get("meta")) and not mods.get("alt")


def _bare_url(step: Step, key: str) -> str:
    return str((step.get(key) or {}).get("url") or "").split("#", 1)[0]


def _typing_flushed_at_unload(steps: list[Step]) -> list[Step]:
    """Put typing the page sent only as it unloaded back before the press that unloaded it.

    The recorder holds typing for a moment before sending it. Press Enter or click Search within that moment and the
    page leaves first: the typing arrives last, after the press (recordings made before bridge.js flushed it first).
    Replayed in that order the press submits the old text and the typing lands on the next page (WF-4 Leg D: typed
    "Automation", replay searched "Au"), or the text is typed twice (WF-4 Leg C). Such typing is the last thing its page
    sent, and the tab had already moved on when it arrived. It moves back past exactly one press, never past a click
    on its own box (that click came first). shortcut: old recordings only; delete once none are left to recompile."""
    out = list(steps)
    last_of_doc: dict[str, int] = {}
    for i, s in enumerate(out):
        bridge = (s.get("extras") or {}).get("bridge")
        if bridge:
            last_of_doc[bridge] = i
    for i in range(1, len(out)):
        step, prev = out[i], out[i - 1]
        bridge = (step.get("extras") or {}).get("bridge")
        if action_name(step) != "type" or not bridge or last_of_doc.get(bridge) != i:
            continue
        # In a frame, `page.url` is the frame's own address and never the tab's: that tells nothing about leaving.
        if (prev.get("extras") or {}).get("bridge") != bridge or _frame_signature(step) \
                or _bare_url(step, "page") == _bare_url(step, "tab"):
            continue
        press = action_name(prev)
        enter = press == "keyboard_shortcut" and '"Enter"' in _event_value(prev)
        if enter or (press == "click" and not _same_node(prev, step)):
            out[i - 1], out[i] = step, prev
    return out


_BRIDGE_ECHO_MS = 50


def _bridge_echo(prev: Step, step: Step) -> bool:
    """The same action on the same target reported by two recorder bridges living in one page, a few ms apart: one
    physical act, not two (a person cannot act twice that fast, and one bridge never reports one act twice). Before
    2026-11-17 a download link made the page look bridgeless and a second bridge was installed beside the first (WF-5
    Part B: "Go to the upload page" compiled twice and the copy failed the test). Caller checks action and target.
    shortcut: old recordings only; delete once none are left to recompile."""
    ba, bb = (prev.get("extras") or {}).get("bridge"), (step.get("extras") or {}).get("bridge")
    if not ba or not bb or ba == bb or _bare_url(prev, "page") != _bare_url(step, "page"):
        return False
    ta, tb = _timestamp(prev), _timestamp(step)
    return ta is not None and tb is not None and abs(tb - ta) * 1000 <= _BRIDGE_ECHO_MS


def _merge_echo(prev: Step, step: Step) -> Step:
    """Keep the first report; take from the echo only what the first lacks (its after-effect may have arrived on the
    echo alone)."""
    return {**prev, **{k: v for k, v in step.items() if v and not prev.get(k)}}


def _truncate_after_terminal_submit(policy: dict[str, Any]) -> bool:
    wf = policy.get("workflow") if isinstance(policy.get("workflow"), dict) else {}
    return bool(wf.get("truncate_after_terminal_submit", False))


def _moves_between_boxes(step: Step) -> bool:
    """Filling another box of the same form, or clicking into one: nothing here could have saved an earlier value. A
    box's name (its ``label``) counts: clicking it only puts the cursor in the box (HubSpot, 2026-12-19, where a typo
    fixed after such a click was taken for a second contact)."""
    action = action_name(step)
    if action in {"click", "focus"} and str((step.get("target") or {}).get("tag") or "").lower() == "label":
        return True
    return action in {"click", "focus", *_VALUE_SET_ACTIONS} and is_editable_target(step)


def clean_steps(steps: list[Step], policy: dict[str, Any] | None = None) -> list[Step]:
    """Strict step cleanup for recorded workflows."""
    pol = policy or get_policy_bundle().data
    if not steps:
        return []
    cleaned: list[Step | None] = []
    last_type_index: dict[str, int] = {}
    pending_submit: Step | None = None
    use_submit_truncate = _truncate_after_terminal_submit(pol)
    for raw in _typing_flushed_at_unload(steps):
        if _native_list_echo(raw) or _paste_shortcut(raw) or _text_edit_shortcut(raw, steps):
            continue
        step = dict(raw)
        step = _normalize_prep_click_to_focus(step, pol)
        action = action_name(step)
        key = _target_key(step)

        # Optional legacy: drop anything after terminal submit unless navigation signal appears.
        if use_submit_truncate and pending_submit is not None:
            if _navigation_detected(pending_submit, step):
                pending_submit = None
            else:
                continue

        # Remove duplicate consecutive action.
        if cleaned and cleaned[-1] is not None:
            prev = cleaned[-1]
            prev_action = action_name(prev or {})
            prev_key = _target_key(prev or {})
            if action == prev_action and key == prev_key and prev is not None:
                if _bridge_echo(prev, step):
                    cleaned[-1] = _merge_echo(prev, step)
                    continue
                # Navigation actions carry no element key (empty target), so the generic
                # same-action-same-key test above matches ANY two consecutive ones. Two real
                # consecutive Backs — or two address-bar edits to different URLs — must never
                # collapse into one replayed step.
                # Markers (dialog_accept/dialog_dismiss, download_observed, tab_open, ...) carry
                # no element target, so `key` is the same empty value for every one of them —
                # two REAL, distinct marker events (e.g. confirm's answer followed by prompt's)
                # would otherwise always look like one duplicated action and lose the second.
                # Unlike browser_back/forward/manual_navigate above, a marker's `value` also
                # differs event to event, so there is no same-key-different-content case this
                # would wrongly preserve.
                if action in {"browser_back", "browser_forward", "manual_navigate"} or action in MARKER_ACTIONS:
                    cleaned.append(step)
                    continue
                # Each scroll the pipeline kept moved the page somewhere new (pipeline.run drops ones that moved nothing
                # or landed where the last one did), and its distance is its own. Keeping only the first made the
                # replay scroll 114 of the 914 px recorded, so a list that loads more as you scroll never loaded what
                # later steps need (WF-2 Segment G). Kept apart, not summed: such a list loads at each pause.
                if action == "scroll":
                    cleaned.append(step)
                    continue
                refs = ((prev.get("extras") or {}).get("element_ref"), (step.get("extras") or {}).get("element_ref"))
                other_element = all(refs) and not _same_node(prev, step)
                cleared = action == "type" and _event_value(step) == "" and _event_value(prev) != ""
                # Enter, then Escape, in the same box are two different presses, not one press twice (EZ-55: the Escape
                # that closes a label list was folded into the Enter before it and the Create click was then covered).
                other_press = action == "keyboard_shortcut" and _event_value(step) != _event_value(prev)
                if other_element or cleared or other_press:
                    # Two rows' "Delete" icons, two "Add to cart" buttons, billing and shipping "Name" boxes: same
                    # description, different elements, both acted on. Emptying a box you typed in is its own step too.
                    cleaned.append(step)
                    if action == "type":
                        last_type_index[key] = len(cleaned) - 1
                    continue
                if action == "click":
                    # The recorder emits one event per physical click (verified: one click, one event), so identical
                    # consecutive clicks are repeated on purpose. Three or more are kept as a count on the first one;
                    # two stay folded as before (a double-click arrives as two clicks and a dblclick, and counting
                    # them would click four times). shortcut: no count for exactly two, revisit if a real "twice" shows up.
                    extras = dict(prev.get("extras") or {})
                    folded = list(extras.get("repeat_sequences") or []) + [(step.get("extras") or {}).get("sequence")]
                    extras["repeat_sequences"] = [s for s in folded if s is not None]
                    extras["repeat_count"] = len(folded) + 1
                    cleaned[-1] = {**prev, "extras": extras}
                    continue
                if action == "select":
                    cleaned[-1] = step  # picked again in the same list: the last pick is the one that stands
                    continue
                if action == "type" and _event_value(step) not in {None, ""}:
                    cleaned[-1] = step  # the box's final value stands, with its own event as the step's source
                continue

        # Merge noisy click/focus + the field's real value-setting action. An upload_intent
        # (or an already-normalized upload) on a file input supersedes the picker-invoking click
        # exactly the way `type` supersedes a text field's prep click — replay must never see
        # that click, since clicking a file input reopens an OS dialog nothing can drive. Same
        # reasoning for select/set_checkbox/set_radio/date_pick: the prep click/focus that opens a
        # dropdown or lands on a radio option is not a distinct user intent once the committing
        # "change" event exists — without this widening (originally `{"type", "upload",
        # "upload_intent"}` only), a recorded radio pick compiled into two steps: a phantom
        # `focus`/`click` PLUS the real `set_radio`.
        #
        # Uploads look back past intervening steps: Drive (and similar) programmatically
        # activate a hidden <input type=file> when the user clicks a menu item, so the
        # recorder emits click(file), click(menu), upload_intent(file). The file click is
        # still prep noise even though it is not cleaned[-1]. Other value-set actions stay
        # immediate-predecessor only — looking through a later click on a different control
        # would drop a real open-the-dropdown gesture.
        if action in {"upload", "upload_intent"}:
            for i in range(len(cleaned) - 1, -1, -1):
                prev = cleaned[i]
                if (
                    prev is not None
                    and action_name(prev) in {"click", "focus"}
                    and _target_key(prev) == key
                ):
                    cleaned.pop(i)
                    for k, idx in list(last_type_index.items()):
                        if idx > i:
                            last_type_index[k] = idx - 1
                        elif idx == i:
                            last_type_index.pop(k, None)
        elif action == "dblclick" and cleaned and cleaned[-1] is not None and action_name(cleaned[-1]) in {"click", "focus"} \
                and (_target_key(cleaned[-1]) == key or _same_node(cleaned[-1], step)) \
                and int((cleaned[-1].get("extras") or {}).get("repeat_count") or 1) <= 2:
            # A double-click arrives as two clicks and then the dblclick; the dblclick is the act. Kept, the folded click
            # replayed as a stray single click before it, or not, as the second opinion happened to judge (WF-8 8.6).
            # shortcut: three or more clicks before a dblclick stay as they are; split the count if that ever shows up.
            cleaned.pop()
        elif action in _VALUE_SET_ACTIONS and cleaned and cleaned[-1] is not None:
            prev = cleaned[-1]
            if prev is not None and action_name(prev) in {"click", "focus"} and _target_key(prev) == key:
                cleaned.pop()

        # Later type on same field: merge value into the earlier step (preserve chronology).
        if action == "type" and key in last_type_index:
            old_idx = last_type_index[key]
            if 0 <= old_idx < len(cleaned) and cleaned[old_idx] is not None:
                old_step = cleaned[old_idx]
                # A correction is the SAME box typed in again. A new box that looks the same (a fresh copy of a form
                # the person fills once per record, WF-3 Leg A) is a new entry: merging it overwrote record 1's value
                # with record 2's and dropped records 2-5's typing. The recorder's element token tells them apart.
                refs = ((old_step.get("extras") or {}).get("element_ref"), (step.get("extras") or {}).get("element_ref"))
                another_box = all(refs) and not _same_node(old_step, step)
                # A correction merges back only while nothing in between could have used the first value: moving
                # between boxes of one form is fine, but a button click or a page change in between (five records
                # added, then the search typed again) makes the later typing its own moment; merging moved it back
                # to the start of the workflow.
                in_between = [s for s in cleaned[old_idx + 1:] if s is not None]
                still_there = all(_target_key(s) == key or _moves_between_boxes(s) for s in in_between)
                cleared = _event_value(step) == "" and _event_value(old_step) != ""
                if action_name(old_step) == "type" and _target_key(old_step) == key and not another_box and still_there and not cleared:
                    # The later event replaces the earlier one in its place, not only its value: everything after
                    # the compile looks a step's recording up by its source event (the value a test fills in, the
                    # "typed but left out" check), and the earlier event still held the typed-over text (WF-8:
                    # "Final Corp" typed over "Wrong Name", the test ran with "Wrong Name").
                    if _event_value(step) not in {None, ""}:
                        cleaned[old_idx] = step
                    last_type_index[key] = old_idx
                    continue

        cleaned.append(step)
        if action == "type":
            last_type_index[key] = len(cleaned) - 1

        if use_submit_truncate and action == "click" and looks_like_submit(step, pol):
            pending_submit = step

    cleaned = [s for s in cleaned if s is not None]
    # Drop redundant post-entry clicks on the same editable target (focus already implied by typing).
    deduped: list[Step] = []
    for step in cleaned:
        prev_action = action_name(deduped[-1]).lower() if deduped else ""
        cur_action = action_name(step).lower()
        if deduped and cur_action in {"click", "focus"} and not looks_like_submit(step, pol):
            prev = deduped[-1]
            if (
                is_editable_target(step)
                and prev_action in _VALUE_SET_ACTIONS
                and _target_key(prev) == _target_key(step)
            ):
                continue
        deduped.append(step)
    cleaned = deduped

    # Optional legacy: remove trailing type steps after terminal submit if no navigation happened.
    if use_submit_truncate and pending_submit is not None:
        out: list[Step] = []
        for s in cleaned:
            out.append(s)
            if s is pending_submit:
                break
        return out
    return cleaned


def _synthetic_focus_before_type(type_step: Step) -> Step:
    """Minimal focus acquisition for the same target as a type (recording order preserved)."""
    out = dict(type_step)
    ap = dict(out.get("action") or {})
    ap["action"] = "focus"
    ap.pop("value", None)
    out["action"] = ap
    return out


def _same_target_focus_prereq(prev: Step | None, step: Step, policy: dict[str, Any]) -> bool:
    """True when the previous step already focuses/clicks the same field (non-submit)."""
    if prev is None:
        return False
    if _target_key(prev) != _target_key(step) and not _same_node(prev, step):
        return False
    pa = action_name(prev).lower()
    if pa == "focus":
        return True
    if pa == "click" and not looks_like_submit(prev, policy):
        return True
    return False


def sanitize_steps_preserving_order(steps: list[Step], policy: dict[str, Any] | None = None) -> list[Step]:
    """Keep compile order aligned with recording; insert focus only when type lacks same-target prep."""
    if not steps:
        return []
    pol = policy or get_policy_bundle().data
    wf = pol.get("workflow") if isinstance(pol.get("workflow"), dict) else {}
    insert_focus = bool(wf.get("synthetic_focus_before_type", True))
    out: list[Step] = []
    for step in steps:
        st = dict(step)
        action = action_name(st).lower()
        if insert_focus and action == "type" and is_editable_target(st):
            prev = out[-1] if out else None
            if not _same_target_focus_prereq(prev, st, pol):
                out.append(_synthetic_focus_before_type(st))
        out.append(st)
    return out


def fix_step_order(steps: list[Step], policy: dict[str, Any] | None = None) -> list[Step]:
    """Preserve recorded step order; only minimal focus-before-type inserts (no cross-field reorder)."""
    return sanitize_steps_preserving_order(steps, policy)


def rank_selectors(selectors: dict[str, Any], policy: dict[str, Any] | None = None) -> list[str]:
    pol = policy or get_policy_bundle().data
    return ordered_selector_strings(
        {
            "aria": selectors.get("aria"),
            "name": selectors.get("name"),
            "text_based": selectors.get("text_based"),
            "role": selectors.get("role"),
            "css": selectors.get("css"),
            "xpath": selectors.get("xpath"),
        },
        pol,
    )


def generate_stable_selector(element: dict[str, Any], policy: dict[str, Any] | None = None) -> dict[str, Any]:
    """Build stable selector set: policy-scored candidates (not a fixed name-before-css order)."""
    pol = policy or get_policy_bundle().data
    selectors = element.get("selectors") or {}
    target = element.get("target") or {}

    name = str(target.get("name") or "").strip()
    input_type = str((element.get("semantic") or {}).get("input_type") or target.get("type") or "").strip().lower()
    aria_label = str(target.get("aria_label") or "").strip()
    placeholder = str(target.get("placeholder") or "").strip()
    label_text = str(target.get("label_text") or "").strip()
    text_based = str(selectors.get("text_based") or "").strip()
    css = str(selectors.get("css") or "").strip()
    raw_id = str(target.get("id") or "").strip()
    id_selector = f"#{raw_id}" if raw_id else ""
    tag_hint = str(target.get("tag") or "input").strip() or "input"

    def _escape_attr(value: str) -> str:
        return value.replace("\\", "\\\\").replace('"', '\\"')

    rows: list[tuple[str, str]] = []
    if name:
        rows.append(("name", f'input[name="{_escape_attr(name)}"]'))
    if aria_label:
        rows.append(("aria", f'[aria-label="{_escape_attr(aria_label)}"]'))
    if label_text:
        escaped_label = _escape_attr(label_text)
        rows.append(("label", f'label:has-text("{escaped_label}") + {tag_hint}'))
        rows.append(("label", f'label:has-text("{escaped_label}") ~ {tag_hint}'))
    if placeholder:
        rows.append(("css", f'[placeholder="{_escape_attr(placeholder)}"]'))
    if input_type:
        rows.append(("css", f'input[type="{_escape_attr(input_type)}"]'))
    if text_based and selector_passes_filters(text_based):
        rows.append(("text_based", text_based))
    if css and not is_dynamic_id(css) and selector_passes_filters(css):
        rows.append(("css", css))
    if id_selector and not is_dynamic_id(id_selector) and selector_passes_filters(id_selector):
        rows.append(("css", id_selector))

    unique = rank_labeled_selector_candidates(rows, pol)

    if not unique:
        fallback_name = str(target.get("tag") or "input").strip() or "input"
        unique = [fallback_name]
    return {
        "primary_selector": unique[0],
        "fallback_selectors": unique[1:],
    }


def _vision_anchor_config(policy: dict[str, Any] | None) -> dict[str, Any]:
    pol = policy or get_policy_bundle().data
    sec = pol.get("anchors") if isinstance(pol.get("anchors"), dict) else {}
    raw = sec.get("vision")
    return raw if isinstance(raw, dict) else {}


_REL_ALLOWED_VISION_SECONDARY = frozenset({"inside", "above", "below", "near"})


def finalize_vision_anchors(
    primary_phrase: str,
    secondary_raw: list[dict[str, Any]] | None,
    policy: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Post-process Vision LLM output only: sanitize, dedupe, cap count. No DOM imports."""
    pol = policy or get_policy_bundle().data
    cfg = _vision_anchor_config(pol)
    max_total = max(1, min(8, int(cfg.get("max_total_anchors", 4))))
    max_len = int(cfg.get("max_phrase_len", 96))
    min_chars = max(1, int(cfg.get("min_primary_chars", 4)))
    generic_extra = [str(x).strip().lower() for x in (cfg.get("cleanup_generic_terms") or []) if str(x).strip()]
    generic = _generic_anchors(pol) | set(generic_extra)

    def _scrub_phrase(text: str) -> str:
        t = " ".join(str(text).lower().split()).strip()[:max_len]
        if not t:
            return ""
        parts = []
        for w in t.replace(":", " ").split():
            wl = w.strip().lower()
            if wl in generic or not wl:
                continue
            parts.append(wl)
        return " ".join(parts).strip()[:max_len]

    primary = _scrub_phrase(primary_phrase)
    if len(primary) < min_chars:
        return []

    out: list[dict[str, Any]] = [{"element": primary, "relation": "target"}]
    seen: set[tuple[str, str]] = {(primary, "target")}

    for raw in secondary_raw or []:
        if not isinstance(raw, dict):
            continue
        if len(out) >= max_total:
            break
        el = _scrub_phrase(str(raw.get("element") or ""))
        rel = str(raw.get("relation") or "near").strip().lower()
        if rel not in _REL_ALLOWED_VISION_SECONDARY:
            rel = "near"
        if not el or len(el) < min_chars:
            continue
        if el == primary:
            continue
        key = (el, rel)
        if key in seen:
            continue
        seen.add(key)
        out.append({"element": el, "relation": rel})

    return out[:max_total]


_KNOWN_FRAME_LABELS = ("before_far", "before_near", "at", "after_near", "after_far")


def finalize_vision_frameset(
    chosen_frame: str | None,
    anchor_sentence: str | None,
    policy: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Post-process anchor_vision_frameset LLM output: validate chosen_frame,
    scrub/cap the sentence, and derive short keyword phrases from it for
    consumers that need short strings (recovery.json's short-anchor list).
    No DOM imports — pure string processing.
    """
    pol = policy or get_policy_bundle().data
    cfg = _vision_anchor_config(pol)
    max_sentence_len = int(cfg.get("max_sentence_len", 220))
    min_chars = max(1, int(cfg.get("min_primary_chars", 4)))

    frame = str(chosen_frame or "").strip()
    if frame not in _KNOWN_FRAME_LABELS:
        frame = "before_near"  # safe default: the deterministic pre-action frame

    sentence = " ".join(str(anchor_sentence or "").split()).strip()[:max_sentence_len]
    if len(sentence) < min_chars:
        return {"chosen_frame": frame, "anchor_sentence": "", "anchor_phrases": []}

    return {"chosen_frame": frame, "anchor_sentence": sentence, "anchor_phrases": _extract_short_phrases(sentence, cfg, pol)}


def _extract_short_phrases(sentence: str, cfg: dict[str, Any], policy: dict[str, Any]) -> list[str]:
    """Deterministic phrase extraction: split the sentence on stopwords/punctuation,
    keep the surviving word-runs (up to 4 words) as short candidate anchors. Reuses
    finalize_vision_anchors's generic-term vocabulary so the two paths never drift
    on what counts as "generic"."""
    max_total = max(1, min(8, int(cfg.get("max_total_anchors", 4))))
    max_len = int(cfg.get("max_phrase_len", 96))
    generic_extra = [str(x).strip().lower() for x in (cfg.get("cleanup_generic_terms") or []) if str(x).strip()]
    generic = _generic_anchors(policy) | set(generic_extra) | _default_phrase_stopwords()

    words = re.findall(r"[a-z0-9][a-z0-9'-]*", sentence.lower())
    runs: list[list[str]] = []
    current: list[str] = []
    for w in words:
        if w in generic or len(w) < 2:
            if current:
                runs.append(current)
                current = []
            continue
        current.append(w)
        if len(current) == 4:  # cap run length so phrases stay short/discriminative
            runs.append(current)
            current = []
    if current:
        runs.append(current)

    seen: set[str] = set()
    out: list[str] = []
    for run in runs:
        phrase = " ".join(run)[:max_len].strip()
        if not phrase or phrase in seen:
            continue
        seen.add(phrase)
        out.append(phrase)
        if len(out) >= max_total:
            break
    return out


def clean_anchors(
    anchors: list[dict[str, Any]],
    context: dict[str, Any],
    policy: dict[str, Any] | None = None,
    *,
    target: dict[str, Any] | None = None,
    semantic: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    pol = policy or get_policy_bundle().data
    sec = _anchors_section(pol)
    allowed = {str(x).strip().lower() for x in (sec.get("allowed_elements") or [])}
    generic = _generic_anchors(pol)
    sem_cfg = _semantic_anchor_config(pol)
    allow_unlisted = bool(sem_cfg.get("allow_unlisted_phrases", True))
    allow_sibling_fallback = bool(sem_cfg.get("allow_sibling_input_fallback", True))
    out: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()

    def _push(element: str, relation: str, *, bypass_allowlist: bool = False) -> None:
        el = str(element or "").strip().lower()
        rel = str(relation or "inside").strip().lower()
        if rel not in {"inside", "above", "below", "near", "target"}:
            rel = "inside"
        if not el or el in generic:
            return
        if not bypass_allowlist:
            if allowed and el not in allowed:
                return
        elif allow_unlisted:
            if allowed and el not in allowed and not _phrase_is_discriminative(el, sem_cfg, generic):
                return
        else:
            if allowed and el not in allowed:
                return
        key = (el, rel)
        if key in seen:
            return
        seen.add(key)
        out.append({"element": el, "relation": rel})

    for raw in anchors or []:
        if (raw or {}).get("ephemeral"):
            continue
        _push((raw or {}).get("element") or "", (raw or {}).get("relation") or "inside")

    tgt = target if isinstance(target, dict) else {}
    sem = semantic if isinstance(semantic, dict) else {}
    for cand in semantic_context_anchor_candidates(context, sem, tgt, pol):
        _push(str(cand.get("element") or ""), str(cand.get("relation") or "near"), bypass_allowlist=True)

    if not out:
        parent = str(context.get("parent") or "").strip().lower()
        siblings = " ".join(str(s).strip().lower() for s in (context.get("siblings") or []))
        blob = f"{parent} {siblings}".strip()
        if blob:
            for element in sorted(allowed):
                if element in {"input", "sibling_input"}:
                    continue
                if element in blob:
                    _push(element, "inside")
            if any(k in blob for k in ("label", "placeholder", "for=")):
                _push("label", "near")

    if not out and context.get("siblings") and allow_sibling_fallback:
        _push("sibling_input", "near")
    return out


