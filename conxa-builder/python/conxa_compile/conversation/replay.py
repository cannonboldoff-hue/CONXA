"""Replay the pre-compile decisions onto a freshly compiled workflow.

A decision was made about a recorded event, before any step existed. After the compile, each one
is matched to the compile-time question that asks the same thing about the step that event became
(through the step's source event), and turned into ops by the very same ``answering.plan_answer`` a
button press uses -- there is no second editing path. A decision that finds no matching step is
simply not applied, and the compile-time question stays to be asked (Q2).

Pure: it plans, the handler runs the ops (all-or-nothing per group) and records what was answered.
"""

from __future__ import annotations

from typing import Any, Callable

from conxa_compile.compiler.step_key import step_keys
from conxa_compile.conversation import answering, clarify, step_naming
from conxa_compile.editor.parameterize import click_text_label

# decision kind -> (compile-time question kind, pre-compile choice id -> compile-time choice id)
_MAP: dict[str, tuple[str, dict[str, str]]] = {
    "upload": ("upload", {"each_run": "input", "fixed_path": "fixed"}),
    "confirm_before": ("confirm", {"confirm": "yes", "no_confirm": "no"}),
    "popup_dismiss": ("popup", {"drop": "drop", "dismiss": "dismiss", "keep": "every"}),
}
_FORK_CHOICES = {"by_input", "ask_human", "stop"}     # a pre-compile "btn:<label>" is mapped to the compiled option below
# Pre-compile choices that ask the workflow to change (the others say "leave it as recorded").
_CHANGES = {"each_run", "confirm", "dismiss", "drop"}
# What an unapplied answer was about, in words a person recognises.
SUBJECT = {"upload": "the file", "confirm_before": "checking before a step", "popup_dismiss": "the popup", "value": "the fixed choice"}


def clarify_norm(text: Any) -> str:
    return " ".join(str(text or "").lower().split())


def plan(
    decisions: list[dict[str, Any]],
    doc: dict[str, Any],
    questions: list[dict[str, Any]],
    event_id_of_step_key: Callable[[str], Any],
    source_lookup: Callable[[dict[str, Any]], Any] | None = None,
) -> dict[str, Any]:
    """``{"groups": [...], "unapplied": [...]}``. A group is ``{"label", "ops", "receipt",
    "qid" (the compile-time question it answers, or None), "answer", "value" (a chosen value)}``.
    ``unapplied`` lists every upload / confirm / popup answer that asked for a change but matched nothing
    in the built workflow (``{"kind", "choice"}``): such an answer is never dropped without the person
    being told. (A popup decision that matches nothing is asked again after the compile, so it isn't listed.)"""
    groups: list[dict[str, Any]] = []
    unapplied: list[dict[str, Any]] = []
    steps = ((doc.get("skills") or [{}])[0] or {}).get("steps") or []
    keyed = list(zip(step_keys(steps), steps))

    def clicked_label(event_ids: set[Any]) -> str:
        """The visible label the compiled click steps for these recorded events are known by: the very
        text ``parameterize_click_text`` matches (the timeline's own label can differ from it)."""
        for key, step in keyed:
            if event_id_of_step_key(key) in event_ids:
                label = click_text_label(step)
                if label:
                    return label
        return ""

    def questions_for(kind: str, event_ids: set[Any]) -> list[dict[str, Any]]:
        out = []
        for q in questions:
            if q.get("kind") != kind or q.get("status") not in ("open", "queued"):
                continue
            if event_ids & {event_id_of_step_key(k) for k in q.get("step_keys") or []}:
                out.append(q)
        return out

    def behind(event_ids: set[Any]) -> list[dict[str, Any]]:
        """The confirm question about the button the asked press brought up ("Send quote" then "Yes, send it"):
        one act, so the person's answer covers it. Only that next step, and only a button the recording saw appear."""
        for (key, step), (next_key, after) in zip(keyed, keyed[1:]):
            if event_id_of_step_key(key) not in event_ids:
                continue
            brought = ((step.get("validation") or {}).get("success_conditions") or {}).get("control_text") or []
            words = clarify_norm(((after.get("signals") or {}).get("dom") or {}).get("inner_text"))
            if words and words in {clarify_norm(b) for b in brought}:
                return [q for q in questions if q.get("kind") == "confirm" and q.get("status") in ("open", "queued")
                        and next_key in (q.get("step_keys") or [])]
        return []

    name_of_literal: dict[str, str] = {}
    control_fixed: set[Any] = set()      # dropdown / radio / date events the person said are always this option
    # (event right after an "always this one" press, its words): the radio or option that press set.
    set_by_press: set[tuple[int, str]] = set()
    for d in decisions:
        if d.get("skipped"):
            continue
        kind = d.get("kind")
        events = {e for e in d.get("event_ids") or [] if e is not None}
        if kind == "value" and d.get("choice") == "first_row":
            # "value" makes the caller ask again (``not_variable``) when no step takes it: gone, or it cannot be undone.
            key = next((k for k, _s in keyed if event_id_of_step_key(k) in events), "")
            groups.append({"label": "Always the first row", "receipt": "", "qid": None, "answer": None,
                           "ops": [{"op": "bind_first_row", "step_key": key, "binding": d.get("first_row") or {}}],
                           "value": {"ref": str(d.get("qid") or "").partition(":")[2],
                                     "literal": clicked_label(events) or "the item you clicked", "event_ids": sorted(events)}})
        elif kind in ("value", "chosen_values"):
            for c in d.get("fixed_clicks") or []:
                ids = [e for e in c.get("event_ids") or [] if isinstance(e, int)]
                if ids:
                    set_by_press.add((max(ids) + 1, clarify_norm(c.get("literal"))))
            for v in d.get("values") or []:
                if v.get("kind") == "control":
                    control_fixed |= {e for e in v.get("event_ids") or [] if e is not None}
                    continue
                literal = (clicked_label({e for e in v.get("event_ids") or [] if e is not None})
                           if v.get("kind") == "click" else "") or v["literal"]
                # The same recorded text chosen twice (a file's name clicked, then in the address) is one input.
                name = name_of_literal.setdefault(literal.lower(), v["name"])
                item = {"ref": v["ref"], "name": name, "literal": literal, "kind": v.get("kind", "")}
                ops, receipt = answering.plan_answer({"kind": "chosen_values", "items": [item]}, {"selected": [v["ref"]]}, doc)
                groups.append({"label": v["name"], "ops": ops, "receipt": receipt, "qid": None, "answer": None, "value": v})
        elif kind in _MAP and d.get("choice") in _MAP[kind][1]:
            ck, cmap = _MAP[kind]
            answer = {"choice": cmap[d["choice"]]}
            matched = questions_for(ck, events) or (behind(events) if kind == "confirm_before" else [])
            # "Always this file" with a recording that never learned where the file is: the built question no longer offers
            # it, so the answer cannot be applied and that question stays to be asked (PG-20).
            held = [q for q in matched if q.get("choices") and answer["choice"] not in {c.get("id") for c in q["choices"]}]
            if held:
                for q in held:
                    q["held"] = True
                continue
            for q in matched:
                ops, receipt = answering.plan_answer(q, answer, doc)
                groups.append({"label": q["title"], "ops": ops, "receipt": receipt, "qid": q["id"], "answer": answer, "value": None})
            # "Check first" is the person's own request: it holds even when the built step was not judged irreversible
            # (a bin icon that only opens "Are you sure?" is reversible on its own), so no confirm question exists.
            # Asked before the step that event became, or the last one before it. WF-4 Leg A: it was dropped.
            numbered = [e for e in events if isinstance(e, int)]
            if not matched and kind == "confirm_before" and d["choice"] == "confirm" and numbered:
                own = [k for k, _s in keyed if event_id_of_step_key(k) in events]
                before = [k for k, _s in keyed if isinstance(event_id_of_step_key(k), int)
                          and event_id_of_step_key(k) <= min(numbered)]
                where = (own or before[-1:] or [None])[0]
                if where is not None:
                    step = dict(keyed)[where]
                    q = {"kind": "confirm", "step_keys": [where], "step_name": step_naming.step_name(step)}
                    ops, receipt = answering.plan_answer(q, answer, doc)
                    groups.append({"label": "Check first", "ops": ops, "receipt": receipt, "qid": None, "answer": answer, "value": None})
                    matched = [q]
            # "Leave it as recorded" changes nothing by design; only an answer that asked for a change is owed a report.
            if not matched and d["choice"] in _CHANGES:
                unapplied.append({"kind": kind, "choice": d["choice"]})
        elif kind == "fork" and str(d.get("choice") or "").startswith("btn:"):
            # "Always click <button>": matched to the compiled popup by its recorded event, then to that
            # popup's own option by the button label. No match is asked again after the compile.
            wanted = clarify_norm(str(d["choice"])[len("btn:"):])
            for q in questions_for("fork", events):
                option = next((c for c in q.get("choices") or [] if str(c.get("id", "")).startswith("option:")
                               and clarify_norm(c.get("label")) == wanted), None)
                if option is None:
                    continue
                answer = {"choice": option["id"]}
                ops, receipt = answering.plan_answer(q, answer, doc)
                groups.append({"label": q["title"], "ops": ops, "receipt": receipt, "qid": q["id"], "answer": answer, "value": None})
        elif kind == "fork" and d.get("choice") in _FORK_CHOICES:
            # Matched by the popup's own recorded event only. A popup that doesn't trace back to this event
            # is asked about after the compile: never guess which popup an answer was meant for.
            answer = {"choice": d["choice"]}
            for q in questions_for("fork", events):
                ops, receipt = answering.plan_answer(q, answer, doc)
                groups.append({"label": q["title"], "ops": ops, "receipt": receipt, "qid": q["id"], "answer": answer, "value": None})
    if control_fixed or set_by_press:
        # The compiler already made each of these an input, so "always this one" is the edit: pin it back to the
        # recorded option through the same `values` answer Q2 would have used (nothing else is un-ticked).
        asked = clarify.generate_questions(doc, kinds={"values"}, limit=None, source_lookup=source_lookup)
        values_q = next((q for q in asked if q["kind"] == "values"), None)
        recorded = (values_q or {}).get("recorded") or {}
        pinned = [c["id"] for c, key in zip((values_q or {}).get("choices") or [], (values_q or {}).get("step_keys") or [])
                  if event_id_of_step_key(key) in control_fixed
                  or (event_id_of_step_key(key), clarify_norm(recorded.get(c["id"]))) in set_by_press]
        if not pinned:
            if control_fixed:
                unapplied.append({"kind": "value", "choice": "fixed"})
        else:
            answer = {"selected": [c["id"] for c in values_q["choices"] if c["id"] not in pinned]}
            ops, receipt = answering.plan_answer(values_q, answer, doc)
            groups.append({"label": "Always the recorded choice", "ops": ops, "receipt": receipt, "qid": None, "answer": None, "value": None})
    # Left-out steps go last, the later one first: two steps with one address are told apart by their order.
    drops = [g for g in groups if any(o.get("op") == "delete_step" for o in g["ops"])]
    return {"groups": [g for g in groups if g not in drops] + drops[::-1], "unapplied": unapplied}
