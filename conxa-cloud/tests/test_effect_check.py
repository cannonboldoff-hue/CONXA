"""Owner 2026-12-17: a second, narrow model question about presses that may change data. No word lists."""

from __future__ import annotations

from conxa_compile.compiler import second_opinion
from conxa_compile.compiler.effects import click_routes
from conxa_compile.llm import openapi_client
from conxa_core.models.skill_spec import SkillStep


def _press(reversible=True, facts=None, **extra) -> SkillStep:
    judged = {"reversible": reversible, "confidence": 0.9}
    return SkillStep(action={"action": "click"}, intent="x",
                     signals={"semantic": {"effect_judgement": judged}, "click_facts": facts or {}}, **extra)


def _judgement(signals):
    return signals["semantic"]["effect_judgement"]


def test_a_no_keeps_the_first_judgement_and_anything_else_means_cannot_be_undone(monkeypatch):
    for answer, expected in (("no", True), ("yes", False), ("unsure", False), (None, False)):
        replies = {} if answer is None else {"0": {"changes": answer}}
        monkeypatch.setattr(openapi_client, "check_step_effects", lambda items: replies)
        step = _press(facts={"form_method": "post"})
        second_opinion.check_effects([step])
        assert _judgement(step.signals)["reversible"] is expected, answer


def test_presses_inside_popup_options_are_judged_and_factless_or_answered_ones_are_not_asked(monkeypatch):
    seen = []
    monkeypatch.setattr(openapi_client, "check_step_effects",
                        lambda items: seen.extend(items) or {i["ref"]: {"changes": "no"} for i in items})
    inner = {"action": {"action": "click"}, "intent": "i_want_to_delete",
             "identity_bundle": {"fingerprint": {"inner_text": "I want to delete this repository"}}, "signals": {}}
    fork = _press(facts={}, outcome_fork={"states": [{"options": [{"id": "a", "steps": [inner]}]}]})
    answered = _press(facts={"form_method": "post"})
    _judgement(answered.signals)["person"] = "reversible"
    second_opinion.check_effects([fork, answered])
    assert [i["button"] for i in seen] == ["I want to delete this repository"]
    assert _judgement(inner["signals"])["reversible"] is True


def test_background_and_typed_addresses_are_not_told_to_the_model():
    events = [{"action": {"action": a, "timestamp": f"2026-01-01T00:00:{t:02d}Z", "value": v}}
              for a, t, v in (("type", 0, "acme"), ("click", 20, ""), ("click", 40, ""))]
    base = 1767225600000
    log = {"mutating": [{"t": base + s * 1000, "method": "POST", "route": r, "status": 200}
                        for s, r in ((21, "/project"), (21, "/beat"), (41, "/beat"), (21, "/find/acme"))]}
    assert click_routes(events, log) == {1: ["POST /project"]}


def test_a_get_form_that_sent_a_change_is_left_to_the_model():
    from conxa_compile.compiler.build import _only_changes_address

    assert _only_changes_address({"extras": {"form_method": "get"}}) is True
    assert _only_changes_address({"extras": {"form_method": "get", "sent_routes": ["POST /rest/issue"]}}) is False
    assert _only_changes_address({"extras": {"form_method": "post"}}) is False


def test_a_practice_demo_is_not_asked_the_second_question(monkeypatch):
    from conxa_compile.compiler.build_review import _is_practice
    from conxa_compile.practice import replay

    monkeypatch.delenv("CONXA_PRACTICE_CAPTURE", raising=False)
    path = next(iter(replay.DEMO_START_PATHS))
    assert _is_practice([f"http://host{path}"]) is True
    assert _is_practice(["https://github.com/a/b"]) is False
    monkeypatch.setenv("CONXA_PRACTICE_CAPTURE", "1")
    assert _is_practice([f"http://host{path}"]) is False


def test_a_practice_demo_test_run_reports_nothing(tmp_path, monkeypatch):
    import json

    from conxa_compile.practice import replay
    from handlers.workflows import _no_demo_tracking

    pack = tmp_path / "pack.json"
    pack.write_text(json.dumps({"tracking": {"enabled": True, "tracking_url": "u"}}))
    monkeypatch.setattr(replay, "is_demo", lambda w: w == "demo")
    _no_demo_tracking("real", pack)
    assert json.loads(pack.read_text())["tracking"]["enabled"] is True
    _no_demo_tracking("demo", pack)
    assert json.loads(pack.read_text())["tracking"] == {"enabled": False}


def test_the_model_is_told_which_panel_the_press_brought_up(monkeypatch):
    """PG-38: HubSpot's "Add" loads its new form with POSTs to addresses named "associations", so the second question
    called it a change. Said only of an embedded page no earlier step was in; the model still answers."""
    seen = []
    monkeypatch.setattr(openapi_client, "check_step_effects",
                        lambda items: seen.extend(items) or {i["ref"]: {"changes": "yes"} for i in items})

    def press(name, heading, frame="", tab="tab_0"):
        return _press(facts={"requests_sent": ["POST /api/associations/:id"]}, tab={"id": tab}, identity_bundle={
            "fingerprint": {"inner_text": name, "section_heading": heading},
            "frame_chain": [{"url_pattern": frame}] if frame else []})

    steps = [press("Add", "Deals (0)"), press("Create new", "Create Deal", "/deal/embed"),
             press("Create", "Create Deal", "/deal/embed"), press("Add", "Deals (1)"),
             press("Create new", "Create Deal", "/deal/embed"), press("Go", "Report", "/report", tab="tab_1")]
    second_opinion.check_effects(steps)
    assert [i.get("opened") for i in seen] == ["Create Deal", None, None, None, None, None]
    assert not any(_judgement(s.signals)["reversible"] for s in steps), "a yes still means it cannot be undone"
