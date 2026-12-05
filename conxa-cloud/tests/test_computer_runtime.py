"""This computer's own copy of the signed-in person's workflows (conxa_compile/computer_runtime.py)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from conxa_compile import computer_runtime as cr

GRANT = {
    "workspace_id": "org_acme",
    "email": "ria@acme.test",
    "token": "cxa_abc",
    "sync_endpoint": "https://x/api/v1/workflows/v2/org_acme/skill-packs/delta",
    "tracking": {"enabled": True, "tracking_token": "t"},
}


def _skill(conxa_dir: Path, slug: str) -> None:
    current = conxa_dir / "skill-packs" / "org_acme" / "_default" / slug / "current"
    current.mkdir(parents=True)
    (current / "manifest.json").write_text(json.dumps({"name": slug.title(), "description": "d"}), encoding="utf-8")
    (current / "inputs.json").write_text(json.dumps({"inputs": [{"name": "client", "required": True}]}), encoding="utf-8")


def test_sign_in_writes_a_pack_without_a_company_token_and_keeps_installed_skills(tmp_path):
    pack_path = tmp_path / "c" / "skill-packs" / "org_acme" / "pack.json"
    pack_path.parent.mkdir(parents=True)
    pack_path.write_text(json.dumps({"skills": ["quote"], "sync_token": "old", "last_synced": "now"}), encoding="utf-8")

    cr.write_sign_in(tmp_path / "c", tmp_path / "d", GRANT)

    pack = json.loads(pack_path.read_text(encoding="utf-8"))
    assert pack["sync_endpoint"] == GRANT["sync_endpoint"] and pack["tracking"] == GRANT["tracking"]
    assert pack["skills"] == ["quote"]
    assert "sync_token" not in pack and "last_synced" not in pack
    token = json.loads((tmp_path / "d" / "identity" / "agent_org_acme.json").read_text(encoding="utf-8"))
    assert token == {"token": "cxa_abc", "email": "ria@acme.test"}


def test_a_workspace_name_cannot_escape_the_runtime_folder(tmp_path):
    with pytest.raises(ValueError):
        cr.write_sign_in(tmp_path / "c", tmp_path / "d", {**GRANT, "workspace_id": "../evil"})


def test_only_skills_the_pack_lists_are_shown_with_their_inputs(tmp_path):
    cr.write_sign_in(tmp_path, tmp_path / "d", GRANT)
    _skill(tmp_path, "quote")
    _skill(tmp_path, "gone")  # still on disk after its access was taken away
    pack_path = tmp_path / "skill-packs" / "org_acme" / "pack.json"
    pack = json.loads(pack_path.read_text(encoding="utf-8"))
    pack["skills"] = ["quote"]
    pack_path.write_text(json.dumps(pack), encoding="utf-8")

    assert cr.installed_workflows(tmp_path) == [
        {"workspace_id": "org_acme", "skill": "quote", "name": "Quote", "description": "d",
         "inputs": [{"name": "client", "required": True}]}
    ]


def _text(text: str, **extra):
    return {"content": [{"type": "text", "text": text}], **extra}


def test_a_run_waiting_for_sign_in_is_followed_until_it_ends():
    answers = [
        _text("Authentication required", _meta={"conxa/awaiting_auth": {"run_id": "r_1"}}),
        _text(json.dumps({"state": "awaiting_auth", "run_id": "r_1"})),
        _text(json.dumps({"state": "completed", "run_id": "r_1", "summary": "Done. 3 steps"})),
    ]
    calls = []

    def call(tool, args):
        calls.append(tool)
        return answers.pop(0)

    assert cr.run_workflow(call, "org_acme", "quote", {}) == {"ok": True, "message": "Done. 3 steps"}
    assert calls == ["execute_skill", "get_execution_status", "get_execution_status"]


def test_a_failed_run_says_so():
    result = cr.run_workflow(lambda *_: _text("Step 2 failed"), "org_acme", "quote", {})
    assert result == {"ok": False, "message": "Step 2 failed"}
