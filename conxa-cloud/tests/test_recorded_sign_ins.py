"""Sign-ins done while recording: the new app's own cookies are sliced out and kept; nothing else is."""

from __future__ import annotations

from pathlib import Path

from conxa_compile.recorded_sign_ins import slice_state

STATE = {
    "cookies": [
        {"name": "user_session", "domain": ".github.com", "path": "/", "value": "x"},
        {"name": "SID", "domain": ".google.com", "path": "/", "value": "y"},
    ],
    "origins": [
        {"origin": "https://github.com", "localStorage": [{"name": "a", "value": "1"}]},
        {"origin": "https://mail.google.com", "localStorage": []},
    ],
}


def test_only_the_sites_own_cookies_and_storage_are_kept():
    part = slice_state(STATE, "github.com")
    assert [c["name"] for c in part["cookies"]] == ["user_session"]
    assert [o["origin"] for o in part["origins"]] == ["https://github.com"]


def test_a_www_host_matches_its_dotted_cookie_domain():
    assert [c["name"] for c in slice_state(STATE, "www.github.com")["cookies"]] == ["user_session"]


def test_save_keeps_the_sliced_sign_in_and_marks_the_app(tmp_path: Path, monkeypatch):
    from conxa_compile import recorded_sign_ins as rs
    from conxa_compile.saved_session import read_state, write_state

    calls: dict = {}
    merged = tmp_path / "merged.json"
    write_state(merged, STATE)
    monkeypatch.setattr("conxa_core.storage.group_store.group_auth_dir", lambda gid: tmp_path)
    monkeypatch.setattr("conxa_compile.builder_bucket.merge_into_bucket", lambda p: (calls.setdefault("slice", str(read_state(p))), tmp_path / "bucket.json")[1])
    monkeypatch.setattr("conxa_core.storage.group_store.set_group_app_auth", lambda g, a, p: calls.setdefault("auth", (g, a, p)))
    monkeypatch.setattr("conxa_core.storage.group_store.set_group_app_auth_definition", lambda g, a, d: calls.setdefault("definition", d))
    monkeypatch.setattr("conxa_core.storage.group_store.set_group_app_person_confirmed", lambda g, a: calls.setdefault("confirmed", a))

    rs.save_sign_ins("g1", [{"app_id": "github-com", "host": "github.com", "definition": None}], merged)

    assert "user_session" in calls["slice"] and "SID" not in calls["slice"]
    assert calls["auth"][:2] == ("g1", "github-com") and calls["confirmed"] == "github-com" and "definition" not in calls


def test_a_group_app_with_no_sign_in_is_connected_not_added_again(tmp_path: Path, monkeypatch):
    from conxa_compile.recorded_sign_ins import add_and_learn
    from conxa_core.config import settings
    from conxa_core.storage.group_store import add_app, create_group, get_group, set_group_app_auth

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    group = create_group("Sales", workspace_id="wrk_local")
    add_app(group.id, "Google", "https://accounts.google.com/")
    add_app(group.id, "HubSpot", "https://app.hubspot.com/login")
    done = add_app(group.id, "Render", "https://render.test/login").apps[-1]
    set_group_app_auth(group.id, done.id, str(tmp_path / "bucket.json"))
    before = [a.id for a in get_group(group.id).apps]
    drops = [{"url": "https://accounts.google.com/signin"}, {"url": "https://app.hubspot.com/login/password"},
             {"url": "https://render.test/login"}]

    learned = add_and_learn(group.id, drops, type("S", (), {"browser_open": False})(), run=None)

    assert [(i["app_id"], i["existing"]) for i in learned] == [(before[1], True)]
    assert [a.id for a in get_group(group.id).apps] == before
