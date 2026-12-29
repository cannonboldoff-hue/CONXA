"""Being added to a group: every app it uses is put to the person once; a new app later is put again."""

from __future__ import annotations

import json
from pathlib import Path

from conxa_compile.sign_in import group_sign_ins as gs


def _pack(root: Path, apps: list[dict]) -> None:
    d = root / "skill-packs" / "ws1"
    d.mkdir(parents=True)
    (d / "pack.json").write_text(json.dumps({"groups": [{"id": "g1", "slug": "ops", "name": "Ops", "apps": apps}]}), encoding="utf-8")


def test_the_group_is_found_by_its_folder_name_and_a_new_app_is_put_again(tmp_path: Path, monkeypatch):
    monkeypatch.setattr(gs, "_seen_path", lambda: tmp_path / "shell" / "seen.json")
    _pack(tmp_path, [{"id": "github", "name": "GitHub"}, {"id": "gmail", "name": "Gmail"}])
    group = gs.group_of(tmp_path, "ws1", "ops")
    assert group and group["name"] == "Ops"
    assert [a["name"] for a in gs.new_apps(group)] == ["GitHub", "Gmail"]
    gs.mark_seen(group)
    assert gs.new_apps(group) == []
    (tmp_path / "skill-packs" / "ws1" / "pack.json").write_text(json.dumps({"groups": [{"id": "g1", "slug": "ops", "name": "Ops", "apps": [
        {"id": "github", "name": "GitHub"}, {"id": "gmail", "name": "Gmail"}, {"id": "slack", "name": "Slack"}]}]}), encoding="utf-8")
    assert [a["name"] for a in gs.new_apps(gs.group_of(tmp_path, "ws1", "ops"))] == ["Slack"]


def test_an_unknown_group_gives_nothing(tmp_path: Path):
    assert gs.group_of(tmp_path, "ws1", "nope") is None
