"""EZ-70: a person's "can be undone" for a step inside a popup choice reaches the built step (chat said Applied, nothing changed)."""

from __future__ import annotations

import copy
import importlib.util
import os
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "conxa-builder" / "python"))

from conxa_compile.conversation.completion_checks import _must_be_proven  # noqa: E402
from conxa_compile.packaging.skill_package_builder_saved_skill import _saved_step_to_execution_step  # noqa: E402

PATH = "outcome_fork.states[0].options[1].steps[0]"
ASKED = {"id": "c1", "rung": "completed", "witness": "transport", "role": "support",
         "probe": {"type": "request_chain", "method": "mutating", "status": "2xx"}, "plain": "the app accepted the request"}
WORDS = {"id": "c2", "rung": "completed", "witness": "renderer", "role": "support", "confirmed": True,
         "probe": {"type": "new_text", "words": ["was successfully deleted"]}, "plain": "the app says it"}
VETO = {"id": "c3", "rung": "completed", "witness": "renderer", "role": "veto",
        "probe": {"type": "failure_signal", "scope": "new_since_baseline"}, "plain": "no error"}


def _click(intent: str, destructive: bool, checks: list | None = None) -> dict:
    return {"step_id": f"id_{intent}", "action": {"action": "click"}, "intent": intent, "consequence": "irreversible" if destructive else "reversible",
            "target": {"primary_selector": f"#{intent}", "fallback_selectors": []},
            "identity_bundle": {"signals": [], "destructive": destructive}, "signals": {},
            "validation": {"assertions": [{"type": "state_changed", "required": True}],
                           **({"effect": {"kind": "delete", "required_rung": "completed", "target_rung": "completed",
                                          "checks": checks}} if checks else {})}}


def _doc() -> dict:
    """GitHub's delete box: the opener, then a popup whose second choice ("I want to delete") only opens the next part."""
    fork = {"action": {"action": "outcome_fork"}, "intent": "popup", "outcome_fork": {"states": [{
        "id": "box", "policy": {"mode": "ask_human", "reviewed": True},
        "options": [{"id": "cancel", "label": "Cancel", "role": "dismiss", "steps": [_click("cancel", False)]},
                    {"id": "want", "label": "I want to delete this repository", "role": "consequential",
                     "steps": [_click("want_delete", True, [ASKED, WORDS, VETO]), _click("i_read", True, [ASKED])]}]}]}}
    return {"meta": {"id": "s70", "version": 1}, "inputs": [], "skills": [{"steps": [_click("open", False), fork]}]}


def _backend(tmp_path, monkeypatch):
    from conxa_core.config import settings

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    py_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python"))
    spec = importlib.util.spec_from_file_location("cbackend_ez70", os.path.join(py_dir, "backend.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.Backend()


def _option(doc: dict, n: int, k: int = 0) -> dict:
    return doc["skills"][0]["steps"][1]["outcome_fork"]["states"][0]["options"][n]["steps"][k]


def _exported(doc: dict, n: int, k: int = 0) -> dict:
    return _saved_step_to_execution_step(doc["skills"][0]["steps"][1])["states"][0]["options"][n]["steps"][k]


@pytest.fixture
def answered(tmp_path, monkeypatch):
    """The chat card's own route: accept a proposal that sets `consequence` on the option step."""
    from conxa_core.storage.json_store import read_skill, write_skill

    b = _backend(tmp_path, monkeypatch)
    write_skill("s70", _doc())
    assert _exported(read_skill("s70"), 1)["destructive"] is True  # from the button's words, nobody answered yet
    b.cmd_accept_copilot_proposal({"skill_id": "s70", "step_key": _step_key(read_skill("s70")), "path": PATH,
                                   "patch": {"consequence": "reversible"}}, "r")
    return read_skill("s70"), b


def _step_key(doc: dict) -> str:
    from conxa_compile.compiler.step_key import step_keys

    return step_keys(doc["skills"][0]["steps"])[1]


def test_the_persons_answer_on_a_popup_option_survives_the_chat_guard_and_wins(answered):
    doc, _ = answered
    step = _option(doc, 1)
    assert step["signals"]["semantic"]["effect_judgement"]["person"] == "reversible"
    assert step["identity_bundle"]["destructive"] is False
    assert "destructive" not in _exported(doc, 1)


def test_only_the_answered_option_step_changes(answered):
    doc, _ = answered
    assert _exported(doc, 1, 1)["destructive"] is True       # "I have read" was not answered: its word flag stays
    assert _option(doc, 1, 1)["signals"] == {} and _option(doc, 1, 1)["validation"]["effect"]["checks"] == [ASKED]
    assert "destructive" not in _exported(doc, 0)            # the Cancel option was never destructive
    policy = doc["skills"][0]["steps"][1]["outcome_fork"]["states"][0]["policy"]
    assert policy == {"mode": "ask_human", "reviewed": True}  # the popup's own policy is not the answer's to touch


def test_an_answered_option_step_drops_only_the_request_check_that_can_never_be_yes(answered):
    doc, _ = answered
    eff = _option(doc, 1)["validation"]["effect"]
    assert [c["id"] for c in eff["checks"]] == ["c2", "c3"]   # typed proof and "no error" stay
    assert eff["required_rung"] == "completed"
    assert [a["type"] for a in _option(doc, 1)["validation"]["assertions"]] == []  # the "page changes" stand-in goes too
    assert _exported(doc, 1)["validation"]["effect"]["checks"][0]["id"] == "c2"


def test_with_only_the_request_check_the_step_asks_for_no_more_than_it_ran(tmp_path, monkeypatch):
    from conxa_core.storage.json_store import read_skill, write_skill

    b = _backend(tmp_path, monkeypatch)
    write_skill("s70", _doc())
    b.cmd_patch_step({"skill_id": "s70", "step_index": 1, "path": "outcome_fork.states[0].options[1].steps[1]",
                      "patch": {"consequence": "reversible"}}, "r")
    eff = _option(read_skill("s70"), 1, 1)["validation"]["effect"]
    assert eff["checks"] == [] and eff["required_rung"] == "performed"


def test_cannot_be_undone_keeps_every_check_and_the_flag(tmp_path, monkeypatch):
    from conxa_core.storage.json_store import read_skill, write_skill

    b = _backend(tmp_path, monkeypatch)
    write_skill("s70", _doc())
    b.cmd_accept_copilot_proposal({"skill_id": "s70", "step_key": _step_key(read_skill("s70")), "path": PATH,
                                   "patch": {"consequence": "irreversible"}}, "r")
    doc = read_skill("s70")
    assert _option(doc, 1)["validation"]["effect"]["checks"] == [ASKED, WORDS, VETO]
    assert _exported(doc, 1)["destructive"] is True
    assert _option(doc, 1)["signals"]["semantic"]["effect_judgement"]["person"] == "irreversible"


def test_a_confirmed_request_check_is_the_persons_own_and_stays():
    from conxa_compile.compiler.patch import sync_derived_step_fields

    step = _click("want", True, [{**ASKED, "confirmed": True}])
    out = sync_derived_step_fields({**step, "consequence": "reversible"}, {"consequence": "reversible"})
    assert out["validation"]["effect"]["checks"][0]["confirmed"] is True


def test_the_chat_guard_still_restores_everything_else_in_the_address_keys():
    from handlers.copilot import _keep_address_keys

    before = _doc()
    after = copy.deepcopy(before)
    step = _option(after, 1)
    step["target"] = {"primary_selector": "#somewhere_else", "fallback_selectors": []}
    step["signals"] = {"semantic": {"effect_judgement": {"person": "reversible"}}, "dom": {"tag": "a"}}
    step["identity_bundle"]["destructive"] = False
    fixed = _keep_address_keys(before, after)
    assert fixed is not None
    kept = _option(fixed, 1)
    assert kept["target"]["primary_selector"] == "#want_delete"
    assert "dom" not in kept["signals"] and kept["signals"]["semantic"]["effect_judgement"]["person"] == "reversible"


def test_the_proof_gate_follows_the_persons_answer_for_a_top_level_step():
    from conxa_compile.compiler.patch import sync_derived_step_fields

    step = _click("want", True, [ASKED])
    assert _must_be_proven(step)
    out = sync_derived_step_fields({**step, "consequence": "reversible"}, {"consequence": "reversible"})
    assert not _must_be_proven(out)


def test_the_same_answer_on_a_step_that_was_flattened_out_of_the_popup(tmp_path, monkeypatch):
    """After "this popup is part of the flow" the option's steps are ordinary steps: the chat guard must keep the answer there too."""
    from conxa_core.storage.json_store import read_skill, write_skill

    b = _backend(tmp_path, monkeypatch)
    doc = _doc()
    doc["skills"][0]["steps"] = [_click("open", False), _click("want_delete", True, [ASKED, WORDS, VETO])]
    write_skill("s70", doc)
    b.cmd_accept_copilot_proposal({"skill_id": "s70", "step_key": _step_key(doc), "patch": {"consequence": "reversible"}}, "r")
    step = read_skill("s70")["skills"][0]["steps"][1]
    assert step["identity_bundle"]["destructive"] is False
    assert step["signals"]["semantic"]["effect_judgement"]["person"] == "reversible"
    assert [c["id"] for c in step["validation"]["effect"]["checks"]] == ["c2", "c3"]
    assert "destructive" not in _saved_step_to_execution_step(step)


def test_a_calibrated_request_check_has_answered_yes_and_stays():
    from conxa_compile.compiler.patch import sync_derived_step_fields

    step = _click("want", True, [{**ASKED, "calibrated": True, "calibration_basis": "passing test run"}])
    out = sync_derived_step_fields({**step, "consequence": "reversible"}, {"consequence": "reversible"})
    assert out["validation"]["effect"]["checks"][0]["calibrated"] is True
