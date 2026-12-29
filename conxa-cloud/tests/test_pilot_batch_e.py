"""PG-44, PG-47, PG-49, PG-52 (docs/testing/22-PILOT-GATE-RESULTS.md): what the person reads while a run waits for them."""

from __future__ import annotations

import json
import threading
import time

from conxa_compile.running import computer_runtime as cr
from conxa_compile.conversation import harness
from conxa_compile.plain_log import PlainLog
from handlers import test_flow
from handlers.protocol import _CommandError
from handlers.my_workflows import MyWorkflowsMixin

from tests.test_test_flow import _cards, env  # noqa: F401  (env is a fixture)


def _text(value: str, meta: dict | None = None) -> dict:
    return {"content": [{"type": "text", "text": value}], **({"_meta": meta} if meta else {})}


def test_a_popup_handed_over_says_so_on_the_steps_own_line_and_the_line_comes_back():
    log = PlainLog()
    click = {"phase": "step_4_click_start", "step": 4, "label": "Preview"}
    log.add(click)
    row = log.add({"phase": "step_4_handover_start", "step": 4, "waiting": "popup"})[-1]
    assert (row["state"], row["text"]) == ("needs_you", "Waiting for you: do your part in the window on the right, then press Done there.")
    row = log.add(click)[-1]
    assert (row["state"], row["text"], len(log.rows)) == ("running", "Preview", 1)


def _waits(handover: dict) -> list[dict]:
    lines: list[dict] = []
    from handlers import my_workflows
    keep, my_workflows._emit_event = my_workflows._emit_event, lambda rid, **f: lines.append(f["line"])
    try:
        active: dict = {}
        replies = iter([_text("Execution paused at step 5 for a hand-over (run_id: r_7)", {"conxa/handover": handover}),
                        _text(json.dumps({"state": "completed", "summary": "Done."}))])
        out = cr.run_workflow(lambda *_: next(replies), "w", "s", {}, on_wait=MyWorkflowsMixin._wait_note(active, "log1", "rid"))
    finally:
        my_workflows._emit_event = keep
    assert out["ok"] and active["run_id"] == "r_7"   # Stop can still find the run
    return lines


def test_only_a_sign_in_wait_says_sign_in():
    assert _waits({"waiting": "popup"}) == [] and _waits({"waiting": "page"}) == []
    assert "sign in to" in _waits({"waiting": "sign_in"})[0]["text"]
    assert "sign in to" in _waits({"message": "x"})[0]["text"]   # an older engine does not say what it waits for


def test_a_test_says_the_page_is_the_persons_while_it_waits(env):  # noqa: F811
    b, wf, _out = env
    seen = []

    def fake(payload, rid):
        hook = payload["_phase_hook"]
        click = {"phase": "step_0_click_start", "step": 0, "step_total": 2, "intent": "open_new_invoice", "destructive": False}
        for entry in (click, {"phase": "step_0_handover_start", "step": 0, "waiting": "popup"}, click):
            hook(entry)
            seen.append(dict(_cards(wf.id, "test_run")[0]))
        raise _CommandError("workflow_test_failed", "stop here")

    b.cmd_test_workflow = fake
    b._tf_run_test(wf.id, {}, guard=True, show_browser=False, attempt=1, auto=False)
    assert [c.get("waiting_you") for c in seen] == [False, True, False]
    assert [len(c["rows"]) for c in seen] == [1, 1, 1] and seen[1]["step_total"] == 2


def test_only_a_popup_is_called_a_popup(env):  # noqa: F811
    b, wf, _out = env
    said = []
    for reason in ("agent_decides", "element_changed", "pick_tied", "step_missing"):
        def fake(payload, rid, reason=reason):
            payload["_fork_hook"]({"title": "Is this the right one?", "choices": [], "step_index": 1, "reason": reason})
            return {"status": "stopped_at_guard", "stopped_intent": "x", "stopped_at": 1, "declined": True}

        b.cmd_test_workflow = fake
        keep, harness.log_event = harness.log_event, lambda thread, text, **k: said.append(text)
        try:
            t = threading.Thread(target=lambda: b._tf_run_test(wf.id, {}, guard=True, show_browser=False, attempt=1, auto=False), daemon=True)
            t.start()
            deadline = time.time() + 5
            while time.time() < deadline and not test_flow._waiters:
                time.sleep(0.02)
            b.cmd_flow_test_decision({"workflow_id": wf.id, "decision": "end_here"}, "r")
            t.join(5)
        finally:
            harness.log_event = keep
    paused = [s for s in said if s.startswith("Paused")]
    assert ["popup" in s for s in paused] == [True, False, False, False]


def test_a_row_about_a_step_names_the_page_it_was_done_on():
    from conxa_compile.conversation.shared_cards import one_card
    from conxa_compile.conversation.step_naming import page_name

    built = {"action": "click", "signals": {"context": {"page_url": "https://www.app.test/orders/new?id=7#x"}}}
    assert page_name(built) == "app.test/orders/new"
    assert page_name({"url": "https://other.test/"}) == "other.test" and page_name({}) == ""
    card = one_card([{"id": f"confirm:{n}", "kind": "confirm", "title": "x", "step_name": n, "page": page_name(built), "choices": []} for n in ("Submit", "Delete")])
    assert [c["detail"] for c in card["choices"]] == ["app.test/orders/new"] * 2
