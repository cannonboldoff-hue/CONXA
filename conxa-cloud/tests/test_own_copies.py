"""An author can run what they approved before the admin releases it."""

import json
from types import SimpleNamespace

from conxa_compile import computer_runtime as cr
from conxa_compile import own_copies


def _pack(root, slug, version):
    skill = root / "g1" / slug
    skill.mkdir(parents=True)
    (skill / "manifest.json").write_text(json.dumps({"name": slug, "version": version}), encoding="utf-8")
    (skill / "execution.json").write_text("[]", encoding="utf-8")
    (root / "pack.json").write_text(json.dumps(
        {"skills": [slug], "skill_groups": {slug: "g1"}, "sync_endpoint": "https://built", "groups": [{"id": "g1"}]}),
        encoding="utf-8")


def test_the_approved_copy_is_installed_in_the_companys_own_pack(tmp_path, monkeypatch):
    monkeypatch.setattr(cr, "home", lambda: tmp_path / "computer")
    for slug in ("one", "two"):
        _pack(tmp_path / slug, slug, "1")
    assert own_copies.save(SimpleNamespace(slug="one"), tmp_path / "one") == ""  # never signed in: nowhere to put it

    pack = tmp_path / "computer" / ".conxa" / "skill-packs" / "org_1" / "pack.json"
    pack.parent.mkdir(parents=True)
    pack.write_text(json.dumps({"sync_endpoint": "https://cloud", "skills": []}), encoding="utf-8")
    for slug in ("one", "two"):
        assert own_copies.save(SimpleNamespace(slug=slug), tmp_path / slug) == "org_1"

    listed = cr.installed_workflows(tmp_path / "computer" / ".conxa")
    assert [(f["workspace_id"], f["skill"]) for f in listed] == [("org_1", "one"), ("org_1", "two")]
    saved = json.loads(pack.read_text(encoding="utf-8"))
    assert saved["sync_endpoint"] == "https://cloud" and saved["own"] == {"one": "0", "two": "0"}

    own_copies.forget("two")  # deleting a workflow that was never released takes its copy
    assert [f["skill"] for f in cr.installed_workflows(tmp_path / "computer" / ".conxa")] == ["one"]
