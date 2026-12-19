"""EZ-71: a person's "cannot be undone" answer must not stop chat from switching it back to "can be undone"."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "conxa-builder" / "python"))

from conxa_compile.compiler.step_key import step_keys  # noqa: E402
from conxa_compile.editor.copilot_proposals import gate_proposals  # noqa: E402


def _doc(person: str | None, irreversible: bool) -> dict:
    judgement = {"reversible": True, "confidence": 0.9, **({"person": person} if person else {})}
    step = {"step_id": "a1", "action": {"action": "click"}, "intent": "Click Delete this repository",
            "consequence": "irreversible" if irreversible else "reversible",
            "target": {"primary_selector": "#x", "fallback_selectors": []},
            "identity_bundle": {"signals": [], "destructive": irreversible},
            "signals": {"semantic": {"effect_judgement": judgement}}, "validation": {"assertions": []}}
    return {"meta": {"id": "s71"}, "inputs": [], "skills": [{"steps": [step]}]}


def _offered(doc: dict, to: str) -> list:
    key = step_keys(doc["skills"][0]["steps"])[0]
    return gate_proposals(doc, [{"step_key": key, "field": "consequence", "patch": to, "why": "x"}])


@pytest.mark.parametrize("person", [None, "irreversible"])
def test_chat_can_switch_back_to_can_be_undone(person):
    assert [p["patch"] for p in _offered(_doc(person, True), "reversible")] == [{"consequence": "reversible"}]


def test_chat_can_still_mark_a_step_cannot_be_undone():
    assert [p["patch"] for p in _offered(_doc("reversible", False), "irreversible")] == [{"consequence": "irreversible"}]


def test_the_card_applies_and_the_new_answer_is_kept(tmp_path, monkeypatch):
    from tests.test_popup_option_answer_ez70 import _backend
    from conxa_core.storage.json_store import read_skill, write_skill

    b = _backend(tmp_path, monkeypatch)
    write_skill("s71", _doc("irreversible", True))
    key = step_keys(read_skill("s71")["skills"][0]["steps"])[0]
    b.cmd_accept_copilot_proposal({"skill_id": "s71", "step_key": key, "patch": {"consequence": "reversible"}}, "r")
    step = read_skill("s71")["skills"][0]["steps"][0]
    assert step["consequence"] == "reversible"
    assert step["signals"]["semantic"]["effect_judgement"]["person"] == "reversible"
    assert step["identity_bundle"]["destructive"] is False
