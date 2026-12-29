"""A question that nobody answers leaves a line in the history instead of vanishing."""

from __future__ import annotations

import time

from conxa_compile.running import computer_runtime as cr


def _entry(**extra):
    return {"at": time.time(), "workspace_id": "w", "skill": "pay", "name": "Pay", "ok": False, "message": "m",
            "duration_ms": 1, **extra}


def test_a_waiting_question_is_replaced_by_how_the_run_ended(tmp_path):
    cr.record_run(tmp_path, _entry(waiting=True, message="Waiting for your answer: Replace?"))
    assert [r["message"] for r in cr.waiting_history(tmp_path)] == ["Waiting for your answer: Replace?"]
    cr.record_run(tmp_path, _entry(ok=True, message="Done."))
    assert [r["message"] for r in cr.waiting_history(tmp_path)] == ["Done."]


def test_a_question_nobody_answered_in_time_reads_as_unanswered(tmp_path):
    cr.record_run(tmp_path, _entry(waiting=True, at=time.time() - 16 * 60, message="Waiting for your answer: Replace?"))
    only = cr.waiting_history(tmp_path)[0]
    assert (only["waiting"], only["ok"], only["kind"]) == (False, False, "unanswered")
    assert "Nobody answered" in only["message"]


def test_another_workflows_question_is_left_alone(tmp_path):
    cr.record_run(tmp_path, _entry(waiting=True, skill="other"))
    cr.record_run(tmp_path, _entry(ok=True, message="Done."))
    assert sorted(r["skill"] for r in cr.waiting_history(tmp_path)) == ["other", "pay"]
