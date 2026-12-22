"""group_auth_status must derive readiness from stored fields alone — no
browser probe on the read path. See FIX.md: a probe used to run on every
Group Page open and could wedge the whole backend."""

from __future__ import annotations

import os
import sys
import time
from types import SimpleNamespace

import pytest

_PY_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python")
sys.path.insert(0, os.path.abspath(_PY_DIR))

from conxa_core.models.workflow import GroupApp  # noqa: E402
from handlers.groups import GroupsMixin, _CommandError, _detect_warning, group_auth_status  # noqa: E402


def _group(*apps: GroupApp) -> SimpleNamespace:
    return SimpleNamespace(id="grp", apps=list(apps))


def test_missing_app_has_no_captured_at() -> None:
    group = _group(GroupApp(id="a", name="A", login_url="https://x.test/login"))

    status = group_auth_status(group)

    assert status["apps"][0]["state"] == "missing"
    assert status["ready"] is False
    assert status["first_missing_app_id"] == "a"


def test_captured_app_with_no_error_is_ready() -> None:
    group = _group(
        GroupApp(id="a", name="A", login_url="https://x.test/login", captured_at=1.0, storage_state_path="s.json")
    )

    status = group_auth_status(group)

    assert status["apps"][0]["state"] == "ready"
    assert status["ready"] is True
    assert status["apps_authenticated"] == 1


def test_captured_app_with_last_error_is_expired() -> None:
    """This is how the recording gate's bounded probe (check_group_sessions_sync,
    called from cmd_start_recording) now surfaces a stale session — by writing
    last_error — rather than group_auth_status launching its own browser."""
    group = _group(
        GroupApp(
            id="a",
            name="A",
            login_url="https://x.test/login",
            captured_at=1.0,
            storage_state_path="s.json",
            last_error="Session expired — sign in again.",
        )
    )

    status = group_auth_status(group)

    assert status["apps"][0]["state"] == "expired"
    assert status["ready"] is False
    assert status["first_missing_app_id"] == "a"


def test_ready_app_with_no_checked_at_is_unverified() -> None:
    """A session file existing (state == "ready") is not the same claim as "a probe
    recently confirmed it works" — see group_auth_status's docstring. Never probed
    since capture must read as unverified, not silently trusted."""
    group = _group(
        GroupApp(id="a", name="A", login_url="https://x.test/login", captured_at=1.0, storage_state_path="s.json")
    )

    status = group_auth_status(group)

    assert status["apps"][0]["state"] == "ready"
    assert status["apps"][0]["verified"] is False


def test_ready_app_with_fresh_checked_at_is_verified() -> None:
    group = _group(
        GroupApp(
            id="a", name="A", login_url="https://x.test/login",
            captured_at=1.0, storage_state_path="s.json", checked_at=time.time(),
        )
    )

    status = group_auth_status(group)

    assert status["apps"][0]["verified"] is True


def test_an_old_check_answer_stays_until_the_next_check() -> None:
    group = _group(
        GroupApp(
            id="a", name="A", login_url="https://x.test/login",
            captured_at=1.0, storage_state_path="s.json", checked_at=time.time() - 3600,
        )
    )

    status = group_auth_status(group)

    assert status["apps"][0]["verified"] is True


def test_detect_warning_is_empty_when_the_login_reached_success_url() -> None:
    assert _detect_warning("https://drive.google.com/{}", True, False) == ""


def test_detect_warning_names_success_url_when_login_was_closed_by_hand() -> None:
    warning = _detect_warning("https://drive.google.com/{}", False, False)

    assert "https://drive.google.com/{}" in warning


def test_detect_warning_flags_a_missing_success_url() -> None:
    assert "can't check this sign-in by itself" in _detect_warning("", False, False)
    assert "can't check this sign-in by itself" in _detect_warning("", True, False)


def test_detect_warning_is_empty_when_a_definition_was_learned() -> None:
    """A learned auth definition detects sign-in on its own — nothing to warn about, no matter
    what success_url says or whether the login self-detected it (P0: Application Authentication
    Recording)."""
    assert _detect_warning("", False, True) == ""
    assert _detect_warning("https://drive.google.com/{}", False, True) == ""


def test_detect_warning_is_surfaced_but_never_changes_state() -> None:
    group = _group(
        GroupApp(id="a", name="A", login_url="https://x.test/login", captured_at=1.0,
                 storage_state_path="s.json", detect_warning="heads up")
    )

    app = group_auth_status(group)["apps"][0]

    assert app["detect_warning"] == "heads up"
    assert app["state"] == "ready"  # advisory only: the saved session is still valid


def test_ready_app_without_a_recent_probe_is_not_counted_verified() -> None:
    """A saved session file is "ready" but only a live probe makes it "verified" — the count the
    UI uses to decide whether anything may show green."""
    import time

    from conxa_core.models.workflow import GroupApp, WorkflowGroup

    now = time.time()
    def _app(i, checked_at):
        return GroupApp(id=i, name=i, login_url="https://x.test/login", captured_at=now, storage_state_path="s.json", checked_at=checked_at)

    group = WorkflowGroup(id="g", slug="g", name="G", apps=[_app("a", now), _app("b", None)])
    status = group_auth_status(group)
    assert status["apps_authenticated"] == 2
    assert status["apps_verified"] == 1


def test_the_no_success_url_warning_is_worked_out_when_read_and_goes_when_an_address_is_set() -> None:
    from handlers.groups import _learned_success_url

    stale = GroupApp(id="a", name="A", login_url="https://x.test/login", captured_at=1.0, detect_warning="No success URL is set, so ...")
    assert "No success URL" in group_auth_status(_group(stale))["apps"][0]["detect_warning"]
    fixed = GroupApp(id="a", name="A", login_url="https://x.test/login", captured_at=1.0, success_url="https://x.test/app",
                     detect_warning="")
    assert group_auth_status(_group(fixed))["apps"][0]["detect_warning"] == ""
    # nothing stored at all, no address, no learned definition: still said (derived, not remembered)
    bare = GroupApp(id="a", name="A", login_url="https://x.test/login", captured_at=1.0)
    assert "can't check this sign-in by itself" in group_auth_status(_group(bare))["apps"][0]["detect_warning"]
    assert _learned_success_url("https://x.test/app", bare) == "https://x.test/app"


def test_a_learned_success_url_is_never_the_sign_in_page_or_another_site() -> None:
    from handlers.groups import _learned_success_url

    app = GroupApp(id="a", name="A", login_url="https://x.test/login", captured_at=1.0)
    assert _learned_success_url("https://x.test/login", app) == ""
    assert _learned_success_url("https://x.test/users/sign_in", app) == ""
    assert _learned_success_url("https://evil.test/app", app) == ""
    assert _learned_success_url("javascript:alert(1)", app) == ""
    # a sign-in or code step named inside one segment is not the signed-in page either
    assert _learned_success_url("https://x.test/x_snc_sso_auth.do", app) == ""
    assert _learned_success_url("https://x.test/account/mfa-verify", app) == ""
    assert _learned_success_url("https://x.test/authors", app) == "https://x.test/authors"


def test_a_learned_success_url_on_another_host_needs_the_sign_in_to_have_led_there() -> None:
    from handlers.groups import _learned_success_url

    app = GroupApp(id="a", name="A", login_url="https://login.example.com/", captured_at=1.0)
    landed = "https://org1.app.example.net/lightning/page/home?x=1"
    assert _learned_success_url(landed, app) == ""  # no journey given ("Save anyway"): same site only
    assert _learned_success_url(landed, app, ["login.example.com", "org1.app.example.net"]) == \
        "https://org1.app.example.net/lightning/page/home"
    assert _learned_success_url(landed, app, ["org1.app.example.net"]) == ""  # never went through the login page
    assert _learned_success_url("https://org1.app.example.net/login", app,
                                ["login.example.com", "org1.app.example.net"]) == ""
    set_already = GroupApp(id="a", name="A", login_url="https://x.test/login", success_url="https://x.test/home")
    assert _learned_success_url("https://x.test/app", set_already) == ""


@pytest.mark.parametrize("cloud_status, shared", [("approved", True), ("", False)])
def test_only_a_group_on_this_computer_alone_lets_an_application_be_removed(monkeypatch, cloud_status, shared) -> None:
    """MD-08: the cloud refuses the removal from a shared group, so the next sync brought the application back."""
    from conxa_core.storage import group_store

    group = SimpleNamespace(id="grp", apps=[], cloud_status=cloud_status, model_dump=lambda **_: {})
    removed: list[str] = []
    monkeypatch.setattr(group_store, "get_group", lambda _gid: group)
    monkeypatch.setattr(group_store, "remove_app", lambda _gid, app_id: removed.append(app_id) or group)

    assert group_auth_status(group)["shared"] is shared
    if shared:
        with pytest.raises(_CommandError, match="only your admin"):
            GroupsMixin().cmd_remove_group_app({"group_id": "grp", "app_id": "a"}, "r")
        assert removed == []
    else:
        GroupsMixin().cmd_remove_group_app({"group_id": "grp", "app_id": "a"}, "r")
        assert removed == ["a"]

