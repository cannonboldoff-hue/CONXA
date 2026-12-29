"""The builder bucket: every app's saved sign-in in one file per computer, so Google signed in once serves every app."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "conxa-builder" / "python"))

from conxa_compile.sign_in import builder_bucket as bb  # noqa: E402
from conxa_compile.sign_in import shared_google as sg  # noqa: E402
from conxa_compile.sign_in.saved_session import read_state, write_state  # noqa: E402
from conxa_core.config import settings  # noqa: E402
from conxa_core.storage.group_store import (  # noqa: E402
    add_app, builder_bucket_path, create_group, get_group, set_group_app_auth,
)


@pytest.fixture(autouse=True)
def _data(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")


def _cookie(name, domain, value="v"):
    return {"name": name, "domain": domain, "path": "/", "value": value}


def test_a_finished_sign_in_is_added_to_the_bucket_and_the_rest_stays():
    write_state(builder_bucket_path(), {"cookies": [_cookie("SID", ".google.com")], "origins": []})
    pending = Path(settings.data_dir) / "p.json"
    write_state(pending, {"cookies": [_cookie("sess", "gst.example")], "origins": []})
    bb.merge_into_bucket(pending)
    assert [c["name"] for c in read_state(builder_bucket_path())["cookies"]] == ["sess", "SID"]
    assert not pending.exists()


def test_a_bucket_that_cannot_be_opened_is_never_overwritten():
    from conxa_compile.sign_in import saved_session

    if not saved_session._can_lock():
        pytest.skip("only a computer that locks saved sign-ins reads one as unreadable")
    bucket = builder_bucket_path()
    bucket.write_text(__import__("json").dumps({saved_session.MARK: 1, "dpapi": "AAAA"}), encoding="utf-8")  # made elsewhere
    before = bucket.read_text(encoding="utf-8")
    pending = Path(settings.data_dir) / "p.json"
    pending.write_text('{"cookies": [], "origins": []}', encoding="utf-8")
    with pytest.raises(ValueError):
        bb.merge_into_bucket(pending)
    assert bucket.read_text(encoding="utf-8") == before


def test_only_google_is_seeded_into_another_apps_sign_in():
    assert bb.google_seed() is None
    write_state(builder_bucket_path(), {"cookies": [_cookie("SID", ".google.com"), _cookie("sess", "gst.example")], "origins": []})
    seed = bb.google_seed()
    assert [c["name"] for c in seed["cookies"]] == ["SID"]


def test_google_in_one_group_counts_for_every_group_without_copying_a_file():
    a, b = create_group("Tax"), create_group("Audit")
    sg.ensure_google(a.id)
    sg.ensure_google(b.id)
    write_state(builder_bucket_path(), {"cookies": [_cookie("SID", ".google.com")], "origins": []})
    set_group_app_auth(a.id, "google", str(builder_bucket_path()))
    sg.share_google(a.id)
    g = next(x for x in get_group(b.id).apps if x.id == "google")
    assert g.captured_at and g.storage_state_path == str(builder_bucket_path())
    assert not list((Path(settings.data_dir) / "groups").glob("*/auth/google.json"))


def test_old_per_app_files_are_merged_into_the_bucket_once_and_removed():
    group = create_group("Sales")
    group = add_app(group.id, "GST", "https://gst.example/login", "https://gst.example/home")
    app_id = group.apps[0].id
    old = Path(settings.data_dir) / "groups" / group.id / "auth" / f"{app_id}.json"
    old.parent.mkdir(parents=True, exist_ok=True)
    write_state(old, {"cookies": [_cookie("sess", "gst.example")], "origins": []})
    set_group_app_auth(group.id, app_id, str(old))

    assert bb.migrate_group_sign_ins() == 1
    assert [c["name"] for c in read_state(builder_bucket_path())["cookies"]] == ["sess"]
    assert get_group(group.id).apps[0].storage_state_path == str(builder_bucket_path())
    assert not old.exists()
    assert bb.migrate_group_sign_ins() == 0, "a second start moves nothing"
