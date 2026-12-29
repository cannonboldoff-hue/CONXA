"""Salesforce, 2026-12-28: the email, the password and an emailed code each on their own page, on addresses that do not
say "login", and an app on another website than its sign-in. All of it was kept as steps and the sign-in never saved."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from conxa_compile import before_task
from conxa_compile.sign_in.new_sign_ins import new_sign_ins
from conxa_core.config import settings
from conxa_core.storage.group_store import add_app, create_group, get_group
from handlers.workflow_flow import WorkflowFlowMixin

EMAIL, PASSWORD = "https://login.crm.example/", "https://login.crm.example/password"
CODE = "https://acme.my.crm.example/_ui/identity/verification/method/Finish/e?vflid=abc"
HOP = "https://acme.my.crm.example/secur/frontdoor.jsp?allp=1"
HOME, NEW = "https://acme.lightning.force.example/n/Welcome", "https://acme.lightning.force.example/o/Lead/new"


def ev(seq, action, url, *, box="", input_type="", value=None, tab="tab_0", extras=None):
    return {"action": {"action": action, "value": value}, "extras": {"sequence": seq, **(extras or {})}, "page": {"url": url},
            "tab": {"id": tab, "url": url, "opener_tab": None}, "target": {"name": box, "id": box},
            "semantic": {"input_type": input_type}}


def nav(seq, before, after, cause="action"):
    return ev(seq, "manual_navigate", after, value=json.dumps({"from_url": before, "to_url": after, "cause": cause}))


def signing_in(code_by="keyboard_shortcut"):
    return [ev(1, "type", EMAIL, box="identifier", input_type="email", value="kir"),
            ev(2, "click", EMAIL, box="identifier", input_type="email"),
            ev(3, "type", EMAIL, box="identifier", input_type="email", value="a@b.example"),
            nav(4, EMAIL, PASSWORD),
            ev(5, "type", PASSWORD, box="pw", input_type="password", value="***"),
            ev(6, "click", PASSWORD, box="show"),
            ev(7, "type", PASSWORD, box="pw", input_type="text", value="***"),
            ev(8, "keyboard_shortcut", PASSWORD),
            ev(9, "type", CODE, box="emc", input_type="text", value="123456"),
            ev(10, code_by, CODE, box="save"),
            nav(11, CODE, HOP), nav(12, HOP, HOME)]


TASK = [ev(20, "click", HOME, box="launcher"), ev(21, "type", NEW, box="lastName", value="Ada")]


@pytest.mark.parametrize("code_by", ["keyboard_shortcut", "click"])
def test_an_email_a_password_and_a_code_page_are_all_left_out(code_by):
    events = [*signing_in(code_by), *TASK]
    assert before_task.refusal(events, 20) == ""
    out = before_task.drop_before_task(events, 20)
    assert [e["extras"]["sequence"] for e in out] == [12, 20, 21]
    assert json.loads(out[0]["action"]["value"])["to_url"] == HOME


def test_a_code_box_the_page_marks_itself_counts_on_any_address():
    events = signing_in()
    events[8] = ev(9, "type", "https://acme.my.crm.example/step2", box="emc", value="1", extras={"private_box": True})
    assert before_task.refusal([*events, *TASK], 20) == ""


@pytest.mark.parametrize("before", [
    [*signing_in(), ev(13, "type", NEW, box="company", value="Acme")],                               # after signing in
    [ev(0, "type", NEW, box="company", value="Acme"), *signing_in()],                                # before it
    [ev(1, "type", CODE, box="emc", value="123456"), ev(2, "click", CODE)],                          # a code, no password
    [ev(1, "type", EMAIL, box="notes", input_type="text", value="x"), *signing_in()[4:]],            # not a sign-in name
    [ev(0, "type", EMAIL, box="company", value="x"), *signing_in()],                                 # a form, not one box
    [*signing_in()[:8], ev(9, "type", CODE, box="emc", value="1"), ev(10, "type", CODE, box="reason", value="x")],
])
def test_anything_else_typed_still_refuses_the_cut(before):
    assert before_task.refusal([*before, *TASK], 20) == "something was entered before it"


def test_the_sign_in_and_the_page_it_led_to_are_noticed_without_their_queries():
    assert before_task.signed_in_sites([*signing_in(), *TASK]) == [{"url": EMAIL, "landed": HOME}]
    # The person's own next move is not where signing in led; with no redirect recorded, their first action's page is.
    assert before_task.signed_in_sites([*signing_in(), nav(13, HOME, NEW, "user"), *TASK])[0]["landed"] == HOME
    assert before_task.signed_in_sites([*signing_in()[:10], *TASK])[0]["landed"] == HOME
    assert before_task.signed_in_sites(signing_in()[:9]) == []      # never got in
    assert before_task.signed_in_sites(TASK) == []


def test_two_boxes_without_a_name_are_not_one_box():
    code = [ev(9, "type", CODE, value="1"), ev(10, "type", CODE, value="Acme")]
    for e, css in zip(code, ("#a input", "#b input"), strict=True):
        e["selectors"] = {"css": css}
    assert before_task.refusal([*signing_in()[:8], *code, *TASK], 20) == "something was entered before it"


def test_a_code_like_page_reached_by_the_persons_own_click_is_their_work():
    """A tax site's own "/verify" page, opened from its home page after signing in, is not a sign-in step."""
    events = [*signing_in()[:8], nav(9, PASSWORD, HOME), ev(10, "click", HOME, box="verify"),
              ev(11, "type", "https://acme.lightning.force.example/verify", box="gstin", value="27AAA"), *TASK]
    assert before_task.refusal(events, 20) == "something was entered before it"


def test_where_signing_in_led_is_never_another_tab_or_the_next_site_they_typed():
    bank = "https://bank.example/home"
    other_tab = ev(13, "click", bank, box="pay", tab="tab_1")
    assert before_task.signed_in_sites([*signing_in(), other_tab, *TASK]) == [{"url": EMAIL, "landed": HOME}]
    assert before_task.signed_in_sites([*signing_in(), other_tab]) == []
    # They gave up on the code page and typed another site's address: signing in led nowhere.
    gave_up = [*signing_in()[:9], nav(10, CODE, bank, "user"), ev(11, "click", bank, box="pay")]
    assert before_task.signed_in_sites(gave_up) == []


def test_a_sign_in_in_a_popup_led_to_the_tab_that_opened_it():
    events = signing_in()
    for e in events:
        e["tab"].update(id="tab_1", opener_tab="tab_0")
    assert before_task.signed_in_sites([*events, *TASK]) == [{"url": EMAIL, "landed": HOME}]


def test_a_sign_in_on_another_website_is_one_app_at_the_page_it_led_to():
    found = [{"url": PASSWORD, "landed": HOME}, {"url": EMAIL + "login"}]
    assert new_sign_ins(found, []) == [{"name": "login.crm.example", "login_url": HOME}]
    for known in (HOME, EMAIL):
        assert new_sign_ins(found, [type("A", (), {"login_url": known})()]) == []


class _Sess:
    browser_open = True
    current_url = NEW

    def __init__(self):
        self._login_sites, self.tried = [], []
        self.signed_in_pages = {"crm.example": EMAIL, "force.example": HOME}

    def snapshot_events(self):
        return [*signing_in(), *TASK]

    def learn_auth(self, login_url, existing, success_url):
        self.tried.append((login_url, success_url))
        return {"probe_url": login_url}, ""


def _finish(tmp_path, monkeypatch, *apps):
    from conxa_compile.sign_in.saved_session import read_state, write_state

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    group = create_group("Operations", workspace_id="wrk_local")
    for name, url in apps:
        add_app(group.id, name, url)
    sess, kept, said = _Sess(), {}, []
    backend = type("B", (WorkflowFlowMixin,), {"_loop": type("L", (), {"run": staticmethod(lambda r: r)})(),
                                               "_flow_say": lambda self, w, text, sink: said.append(text)})()
    workflow = type("W", (), {"id": "w1", "group_id": group.id})()
    learned = backend._flow_add_recorded_sign_ins(workflow, sess)
    merged = tmp_path / "workflows" / "w1" / "merged_group_state.json"
    merged.parent.mkdir(parents=True)
    write_state(merged, {"cookies": [{"name": n, "domain": d, "path": "/", "value": "x"} for n, d in
                                     (("sid", ".my.crm.example"), ("app", ".force.example"), ("other", ".bank.example"))],
                         "origins": []})

    def bucket(pending):
        kept["names"] = [c["name"] for c in read_state(Path(pending))["cookies"]]
        return tmp_path / "bucket.json"

    monkeypatch.setattr("conxa_compile.sign_in.builder_bucket.merge_into_bucket", bucket)
    backend._flow_save_recorded_sign_ins(workflow, learned, None)
    return get_group(group.id), sess, kept["names"], said


def test_finishing_adds_the_app_and_keeps_the_cookies_of_both_websites(tmp_path, monkeypatch):
    group, sess, kept, said = _finish(tmp_path, monkeypatch)
    assert [(a.name, a.login_url, bool(a.captured_at)) for a in group.apps] == [("login.crm.example", HOME, True)]
    assert sess._login_sites == [{"url": EMAIL, "landed": HOME}]
    assert sess.tried[0][0] == HOME
    assert kept == ["sid", "app"]
    assert "crm.example" in said[0]


def test_an_app_the_group_lists_but_never_connected_gets_both_websites_too(tmp_path, monkeypatch):
    group, sess, kept, _said = _finish(tmp_path, monkeypatch, ("CRM", EMAIL))
    assert [(a.name, bool(a.captured_at)) for a in group.apps] == [("CRM", True)]
    assert sess.tried == [(EMAIL, HOME)]
    assert kept == ["sid", "app"]
