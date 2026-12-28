"""EZ-18 / EZ-19 / EZ-20: "download the latest release file"."""

from __future__ import annotations

import pytest

from conxa_compile.compiler import build, build_follow, build_identity
from conxa_compile.compiler.action_semantics import file_version, judged_irreversible
from conxa_compile.compiler.patch import _sync_destructive_from_consequence
from conxa_compile.conversation import completion_checks
from conxa_compile.conversation import timeline_understanding as TU
from conxa_compile.policy.bundle import get_policy_bundle

NAME = "tool-16.0.0-x86_64.zip"


def test_the_download_click_keeps_its_can_be_undone_fact_on_the_built_step(tmp_path, monkeypatch):
    monkeypatch.setattr(build, "_load_step_snapshot", lambda _ev, _sid: ("", None))
    monkeypatch.setattr(build_identity, "_load_step_snapshot", lambda _ev, _sid: ("", None))
    ev = {"action": {"action": "click", "timestamp": "2026-12-14T00:00:00Z"}, "tab": {"id": "tab_0", "index": 0},
          "page": {"url": "https://x.test/releases/tag/16.0.0", "title": ""}, "selectors": {"text_based": f'text="{NAME}"'},
          "target": {"tag": "a", "inner_text": NAME}, "semantic": {"normalized_text": NAME},
          "extras": {"caused_download": True, "link_get": True}}
    step = build._build_step(ev, get_policy_bundle(), session_root=tmp_path, step_index=0)
    semantic = dict(step.signals["semantic"])
    semantic["effect_judgement"] = {"reversible": None, "confidence": 0.0}  # the model never judged it
    assert judged_irreversible({"semantic": semantic}) is False


def test_the_file_question_offers_a_newest_choice_that_needs_nothing_typed():
    merged = [{"row_ref": "r1", "event_id": 1, "action": "click", "target": NAME, "url": "https://x.test/r"}]
    cands = [{"ref": "click:1", "kind": "click", "event_ids": [1], "row_refs": ["r1"], "literal": NAME, "label": NAME,
              "recorded": NAME, "in_set": True}]
    raw = {"values": [{"ref": "click:1", "verdict": "varies", "name": "file", "literal": NAME}],
           "questions": [{"kind": "value", "ref": "click:1", "row": "r1", "prompt": "Which file?",
                          "choices": [{"id": "varies", "label": "The newest version"}]}]}
    question = TU.validate(raw, merged, cands)["questions"][0]
    assert [c["id"] for c in question["choices"]] == ["newest", "varies", "fixed"]


def test_newest_reads_the_version_out_of_a_file_name():
    from conxa_core.models.skill_spec import SkillStep

    click = SkillStep(action="click", intent="download", identity_bundle={"fingerprint": {"inner_text": NAME}})
    build_follow.follow_newest_version([click], [{"newest": [NAME]}])
    assert click.name_pattern


def test_a_download_is_not_asked_for_words_on_the_screen():
    click = {"action": "click", "video_context": {"screen_before": "a", "screen_after": "b"}, "validation": {}}
    assert completion_checks._unproven_end({"skills": [{"steps": [click]}]})
    assert completion_checks._unproven_end({"skills": [{"steps": [click, {"action": "download_observed"}]}]}) is None


def test_saying_a_step_can_be_undone_takes_effect():
    step = {"identity_bundle": {"destructive": True},
            "signals": {"semantic": {"effect_judgement": {"reversible": None, "confidence": 0.0}}},
            "validation": {"assertions": [{"type": "state_changed", "required": True}],
                           "effect": {"kind": "send", "checks": [
                               {"id": "c1", "rung": "completed", "role": "support", "source": "typed",
                                "probe": {"type": "new_text", "words": ["assets"]}},
                               {"id": "c2", "role": "veto", "probe": {"type": "failure_signal"}}]}}}
    step["consequence"] = "reversible"
    out = _sync_destructive_from_consequence(step, {"consequence": "reversible"})
    assert judged_irreversible({"semantic": out["signals"]["semantic"]}) is False
    assert out["identity_bundle"]["destructive"] is False
    assert out["validation"]["assertions"] == []
    assert out["validation"]["effect"] == step["validation"]["effect"]  # the person's typed check stays


def test_an_unknown_answer_about_undoing_is_refused():
    for value in ("", None, "Irreversible", "maybe"):
        with pytest.raises(ValueError):
            _sync_destructive_from_consequence({"consequence": value}, {"consequence": value})


def test_a_date_in_a_file_name_is_not_a_version():
    for name in ("report-14.12.2026.csv", "rates 2026.12.14.xlsx", "gst_14.12.26.pdf"):
        assert file_version(name) is None
    assert file_version("tool-14.12.2026-v2.1.0.zip") == "2.1.0"
    assert file_version(NAME) == "16.0.0"
