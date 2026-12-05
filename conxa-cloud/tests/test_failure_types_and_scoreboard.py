"""Every failure gets a kind, and the nightly test set is scored without flattering itself."""

from __future__ import annotations

from app.services.failure_types import kind_of
from conxa_compile import scoreboard


def test_every_failure_code_gets_a_kind_and_new_ones_say_unknown():
    assert [kind_of(c) for c in ("selector_missing", "fork_decision_needed", "auth_failure", "tab_not_found",
                                 "timeout", "fault_http_error", "couldnt_confirm", "bad_input", "never_seen", "")] == [
        "element_moved", "popup", "sign_in", "wrong_tab", "slow_or_unreachable", "website_fault", "unconfirmed",
        "input", "unknown", "unknown"]


def test_a_run_that_said_done_and_did_the_wrong_thing_is_counted_apart():
    cases = [{"rung": "easy", "skill": "a", "expect": "Total 42"}, {"rung": "easy", "skill": "b", "expect": "ok"},
             {"rung": "medium-easy", "skill": "c"}]
    replies = {"a": {"ok": True, "message": "Done. Total 41"}, "b": {"ok": False, "message": "stopped"},
               "c": {"ok": True, "message": "Done."}}

    rows = [scoreboard.judge(c, replies[c["skill"]]) for c in cases]
    assert [r["verdict"] for r in rows] == ["wrong", "stopped", "success"]
    assert scoreboard.tally(rows) == {
        "easy": {"runs": 2, "success_rate": 0.0, "wrong": 1, "stopped": 1, "over_memory": 0},
        "medium-easy": {"runs": 1, "success_rate": 1.0, "wrong": 0, "stopped": 0, "over_memory": 0},
    }


def test_a_workflow_that_cannot_even_start_is_a_stop_not_a_crash(tmp_path):
    def boom(case):
        raise RuntimeError("no engine")

    rows = scoreboard.run([{"rung": "easy", "skill": "a"}], boom, tmp_path / "scores.jsonl")
    assert rows[0]["verdict"] == "stopped" and (tmp_path / "scores.jsonl").read_text(encoding="utf-8").count("\n") == 1


def test_a_runs_memory_is_the_whole_family_of_programs_it_started():
    table = [(1, 0, 100), (2, 1, 200), (3, 2, 300), (4, 0, 9999)]  # (pid, parent, kilobytes)
    assert scoreboard.family_kb(table, 1) == 600


def test_a_run_over_the_memory_limit_is_counted(tmp_path):
    rows = scoreboard.run([{"rung": "easy", "skill": "a"}], lambda c: {"ok": True, "message": "Done."},
                          tmp_path / "s.jsonl", memory=lambda: 1500)
    assert rows[0]["peak_mb"] == 1500 and scoreboard.tally(rows)["easy"]["over_memory"] == 1
