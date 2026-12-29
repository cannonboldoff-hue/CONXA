"""Sign-ins done while recording: the new app's own cookies are sliced out and kept; nothing else is."""

from __future__ import annotations

from pathlib import Path

from conxa_compile.sign_in.recorded_sign_ins import slice_state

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
    from conxa_compile.sign_in import recorded_sign_ins as rs
    from conxa_compile.sign_in.saved_session import read_state, write_state

    calls: dict = {}
    merged = tmp_path / "merged.json"
    write_state(merged, STATE)
    monkeypatch.setattr("conxa_core.storage.group_store.group_auth_dir", lambda gid: tmp_path)
    monkeypatch.setattr("conxa_compile.sign_in.builder_bucket.merge_into_bucket", lambda p: (calls.setdefault("slice", str(read_state(p))), tmp_path / "bucket.json")[1])
    monkeypatch.setattr("conxa_core.storage.group_store.set_group_app_auth", lambda g, a, p: calls.setdefault("auth", (g, a, p)))
    monkeypatch.setattr("conxa_core.storage.group_store.set_group_app_auth_definition", lambda g, a, d: calls.setdefault("definition", d))
    monkeypatch.setattr("conxa_core.storage.group_store.set_group_app_person_confirmed", lambda g, a: calls.setdefault("confirmed", a))

    rs.save_sign_ins("g1", [{"app_id": "github-com", "host": "github.com", "definition": None}], merged)

    assert "user_session" in calls["slice"] and "SID" not in calls["slice"]
    assert calls["auth"][:2] == ("g1", "github-com") and calls["confirmed"] == "github-com" and "definition" not in calls


def test_a_group_app_with_no_sign_in_is_connected_not_added_again(tmp_path: Path, monkeypatch):
    from conxa_compile.sign_in.recorded_sign_ins import add_and_learn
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


def test_recording_also_learns_from_the_signed_in_page(tmp_path: Path, monkeypatch):
    from conxa_compile.sign_in.recorded_sign_ins import add_and_learn
    from conxa_core.config import settings
    from conxa_core.storage.group_store import create_group

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    group = create_group("Sales", workspace_id="wrk_local")
    tried: list = []

    class Sess:
        browser_open = True

        def learn_auth(self, login_url, existing, success_url):
            tried.append(success_url)
            return {"probe_url": success_url}, ""

    learned = add_and_learn(group.id, [{"url": "https://app.hubspot.com/login"}], Sess(), run=lambda r: r,
                            signed_in_page=lambda app: "https://app.hubspot.com/contacts")

    assert tried == ["https://app.hubspot.com/contacts"]
    assert learned[0]["success_url"] == "https://app.hubspot.com/contacts"


def test_the_signed_in_page_may_be_on_a_second_address_of_the_same_site(tmp_path: Path, monkeypatch):
    from conxa_core.config import settings
    from conxa_core.storage.group_store import create_group
    from handlers.workflow_flow import WorkflowFlowMixin

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    group = create_group("Sales", workspace_id="wrk_local")
    tried: list = []

    class Sess:
        browser_open = True
        current_url = "https://app-na2.hubspot.com/contacts/1?x=2"
        _login_sites = [{"url": "https://app.hubspot.com/login"}]

        def learn_auth(self, login_url, existing, success_url):
            tried.append(success_url)
            return {"probe_url": success_url}, ""

    backend = type("B", (), {"_loop": type("L", (), {"run": staticmethod(lambda r: r)})()})()
    WorkflowFlowMixin._flow_add_recorded_sign_ins(backend, type("W", (), {"group_id": group.id})(), Sess())

    assert tried == ["https://app-na2.hubspot.com/contacts/1"]


def test_a_connected_app_with_no_check_learns_one_from_a_recording_without_a_new_sign_in(tmp_path: Path, monkeypatch):
    from conxa_compile.sign_in.recorded_sign_ins import add_and_learn
    from conxa_core.config import settings
    from conxa_core.storage.group_store import add_app, create_group, set_group_app_auth

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    group = create_group("Sales", workspace_id="wrk_local")
    app = add_app(group.id, "HubSpot", "https://app.hubspot.com/login").apps[-1]
    set_group_app_auth(group.id, app.id, str(tmp_path / "bucket.json"))

    def sess(answer):
        return type("S", (), {"browser_open": True, "current_url": "https://app-na2.hubspot.com/contacts",
                              "learn_auth": lambda self, *a: answer})()

    learned = add_and_learn(group.id, [], sess(({"probe_url": "p"}, "")), run=lambda r: r)
    assert [(i["app_id"], i["existing"]) for i in learned] == [(app.id, True)]
    # Nothing learned: a sign-in that works is left exactly as it was.
    assert add_and_learn(group.id, [], sess((None, "no difference")), run=lambda r: r) == []


def _group_with(tmp_path: Path, monkeypatch, *apps: tuple[str, str]):
    from conxa_core.config import settings
    from conxa_core.storage.group_store import add_app, create_group, set_group_app_auth

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    group = create_group("Sales", workspace_id="wrk_local")
    ids = []
    for name, url in apps:
        ids.append(add_app(group.id, name, url).apps[-1].id)
        set_group_app_auth(group.id, ids[-1], str(tmp_path / "bucket.json"))
    return group.id, ids


def test_the_first_page_after_signing_in_is_remembered_per_website():
    from conxa_compile.recorder.session import RecordingSession

    seen = type("S", (), {"current_url": "", "signed_in_pages": {}, "_login_urls": set()})()
    for url in ("https://www.hubspot.com/pricing", "https://app.hubspot.com/login",
                "https://app-na2.hubspot.com/home", "https://github.com/dashboard",
                "https://app-na2.hubspot.com/contacts/48213/record/0-1/7",
                "https://app.hubspot.com/login"):  # a tab left on the sign-in page, seen again
        RecordingSession._remember_current_url(seen, url)

    assert seen.signed_in_pages == {"hubspot.com": "https://app-na2.hubspot.com/home",
                                    "github.com": "https://github.com/dashboard"}


def test_two_websites_in_one_recording_each_learn_from_their_own_page(tmp_path: Path, monkeypatch):
    from handlers.workflow_flow import WorkflowFlowMixin

    group_id, _ = _group_with(tmp_path, monkeypatch, ("HubSpot", "https://app.hubspot.com/login"),
                              ("GitHub", "https://github.com/login"), ("Jira", "https://jira.test/login"))
    tried: list = []

    class Sess:
        browser_open = True
        current_url = "https://github.com/settings"
        signed_in_pages = {"hubspot.com": "https://app-na2.hubspot.com/home", "github.com": "https://github.com/dashboard"}

        def learn_auth(self, login_url, existing, success_url):
            tried.append(success_url)
            return {"probe_url": success_url}, ""

    backend = type("B", (), {"_loop": type("L", (), {"run": staticmethod(lambda r: r)})()})()
    WorkflowFlowMixin._flow_add_recorded_sign_ins(backend, type("W", (), {"group_id": group_id})(), Sess())

    # Jira was never visited, so it is left alone.
    assert tried == ["https://app-na2.hubspot.com/home", "https://github.com/dashboard"]


def test_a_site_that_could_not_be_learned_waits_for_the_next_sign_in(tmp_path: Path, monkeypatch):
    from conxa_compile.sign_in.recorded_sign_ins import add_and_learn
    from conxa_core.storage.group_store import get_group

    group_id, _ = _group_with(tmp_path, monkeypatch, ("HubSpot", "https://app.hubspot.com/login"))
    tried: list = []

    class Sess:
        browser_open = True
        current_url = "https://app.hubspot.com/home"

        def learn_auth(self, *a):
            tried.append(1)
            return None, "looks the same signed in and out"

    add_and_learn(group_id, [], Sess(), run=lambda r: r)
    add_and_learn(group_id, [], Sess(), run=lambda r: r)
    assert len(tried) == 1 and get_group(group_id).apps[0].learn_note == "looks the same signed in and out"
    add_and_learn(group_id, [{"url": "https://app.hubspot.com/login"}], Sess(), run=lambda r: r)
    assert len(tried) == 2


def test_a_learned_check_is_kept_when_the_recording_holds_no_cookies_for_the_site(tmp_path: Path, monkeypatch):
    from conxa_compile.sign_in import recorded_sign_ins as rs
    from conxa_compile.sign_in.saved_session import write_state
    from conxa_core.storage.group_store import get_group

    group_id, (app_id,) = _group_with(tmp_path, monkeypatch, ("HubSpot", "https://app.hubspot.com/login"))
    merged = tmp_path / "merged.json"
    write_state(merged, STATE)  # nothing for hubspot.com
    before = get_group(group_id).apps[0].captured_at

    rs.save_sign_ins(group_id, [{"app_id": app_id, "host": "app.hubspot.com", "definition": {"probe_url": "p"},
                                 "signed_in": False, "success_url": "https://app.hubspot.com/home"}], merged)

    app = get_group(group_id).apps[0]
    assert app.auth_definition == {"probe_url": "p"} and app.success_url == "https://app.hubspot.com/home"
    assert app.captured_at == before  # not signed in this time: its saved sign-in is left alone


def test_only_apps_signed_in_during_the_recording_are_named(tmp_path: Path, monkeypatch):
    from handlers.workflow_flow import WorkflowFlowMixin

    said: list = []
    monkeypatch.setattr("conxa_compile.sign_in.recorded_sign_ins.save_sign_ins", lambda *a: None)
    backend = type("B", (), {"_flow_say": lambda self, wf, text, sink: said.append(text)})()
    workflow = type("W", (), {"id": "w1", "group_id": "g1"})()
    item = {"app_id": "a", "definition": {"probe_url": "p"}, "existing": True}

    WorkflowFlowMixin._flow_save_recorded_sign_ins(backend, workflow, [{**item, "host": "github.com", "signed_in": False}], None)
    assert said == []
    WorkflowFlowMixin._flow_save_recorded_sign_ins(backend, workflow, [
        {**item, "host": "github.com", "signed_in": False}, {**item, "host": "app.hubspot.com", "signed_in": True}], None)
    assert len(said) == 1 and "hubspot.com" in said[0] and "github" not in said[0]
