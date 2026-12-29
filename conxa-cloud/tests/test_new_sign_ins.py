"""A sign-in during a recording to an app the group lacks is caught before any AI call."""

from types import SimpleNamespace

from conxa_compile.sign_in.new_sign_ins import new_sign_ins

APPS = [SimpleNamespace(login_url="https://app.crm.example/login"), SimpleNamespace(login_url="https://accounts.google.com/")]


def test_only_unlisted_sites_are_reported_once():
    drops = [
        {"pass": "login_page", "url": "https://login.crm.example/signin"},      # same site as a listed app
        {"pass": "login_page", "url": "https://accounts.google.com/v3/signin"},  # Google is always there
        {"pass": "login_page", "url": "https://www.tally.example/login"},
        {"pass": "login_page", "url": "https://www.tally.example/login/2"},
    ]
    assert new_sign_ins(drops, APPS) == [{"name": "tally.example", "login_url": "https://www.tally.example/login"}]


def test_one_site_on_two_hosts_is_one_app():
    drops = [{"url": "https://app.hubspot.com/login"}, {"url": "https://app-na2.hubspot.com/login"}]
    assert new_sign_ins(drops, APPS) == [{"name": "app.hubspot.com", "login_url": "https://app.hubspot.com/login"}]


def test_nothing_when_no_sign_in_happened():
    assert new_sign_ins([], APPS) == []
