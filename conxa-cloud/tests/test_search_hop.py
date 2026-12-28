"""A Google search that only led to the site is not a step; the clicked result's address is the first one."""

from __future__ import annotations

import json

from conxa_compile.compiler.build_prepare import prepare_compile_events
from conxa_compile.policy.bundle import get_policy_bundle
from conxa_compile.search_hop import is_search_page

GOOGLE = "https://www.google.com/"
RESULTS = "https://www.google.com/search?q=github"


def _nav(seq, from_url, to_url, cause="action"):
    return {"action": {"action": "manual_navigate", "value": json.dumps({"from_url": from_url, "to_url": to_url, "cause": cause})},
            "page": {"url": to_url, "title": ""}, "extras": {"sequence": seq}, "target": {}, "timing": {"timestamp": seq}}


def _act(seq, action, page_url, value=""):
    return {"action": {"action": action, "value": value}, "page": {"url": page_url, "title": ""},
            "extras": {"sequence": seq}, "target": {"name": "q"}, "timing": {"timestamp": seq}}


def _run(events):
    ledger: list[dict] = []
    return prepare_compile_events(events, get_policy_bundle().data, ledger), ledger


def test_only_the_search_pages_count():
    assert is_search_page(GOOGLE) and is_search_page(RESULTS) and is_search_page("https://www.google.co.in/search?q=x")
    assert not is_search_page("https://accounts.google.com/signin") and not is_search_page("https://github.com/")


def test_search_then_result_click_leaves_one_open_address_step():
    events = [
        _act(1, "type", GOOGLE, "github"),
        _nav(2, GOOGLE, RESULTS),
        _nav(3, RESULTS, "https://github.com/"),
        _act(4, "click", "https://github.com/"),
    ]
    kept, ledger = _run(events)
    navs = [json.loads(e["action"]["value"]) for e in kept if e["action"]["action"] == "manual_navigate"]
    assert [n["to_url"] for n in navs] == ["https://github.com/"]
    assert {r["sequence"] for r in ledger if r["pass"] == "search_hop"} == {1, 2}


def test_the_click_that_carries_its_landing_address_becomes_the_open_step():
    """As the recorder writes it: no navigation event, the click holds where it went."""
    click = _act(4, "click", RESULTS)
    click["post_condition"] = {"url_delta": {"before": RESULTS, "after": "https://github.com/"}}
    events = [_nav(1, GOOGLE, GOOGLE + "?zx=1"), _act(2, "type", GOOGLE, "github"), _act(3, "keyboard_shortcut", RESULTS), click]
    kept, ledger = _run(events)
    assert [(e["action"]["action"], json.loads(e["action"]["value"])["to_url"]) for e in kept] == [("manual_navigate", "https://github.com/")]
    assert {r["sequence"] for r in ledger if r["pass"] == "search_hop"} == {1, 2, 3}


def test_a_typed_address_is_left_alone():
    events = [_nav(1, "about:blank", "https://github.com/", cause="user"), _act(2, "click", "https://github.com/")]
    kept, ledger = _run(events)
    assert len(kept) == 2 and not [r for r in ledger if r["pass"] == "search_hop"]


def test_a_search_with_no_result_click_drops_nothing():
    events = [_act(1, "type", GOOGLE, "github"), _nav(2, GOOGLE, RESULTS)]
    _kept, ledger = _run(events)
    assert not [r for r in ledger if r["pass"] == "search_hop"]


def _on_tab(ev, tab_id="tab_0", opened_by="initial", opener=None, url=""):
    return {**ev, "tab": {"id": tab_id, "index": int(tab_id[-1]), "opened_by": opened_by, "opener_tab": opener,
                          "url": url or ev["page"]["url"]}}


SEARCHED = [_on_tab(_act(1, "type", GOOGLE, "wikipedia")), _on_tab(_act(2, "click", RESULTS))]


def _hop(*after):
    from conxa_compile.search_hop import drop_search_hop

    return drop_search_hop([*SEARCHED, *after])


def test_a_result_click_with_no_landing_uses_the_page_of_the_next_action():
    """The recorder saved nowhere for the click (wiki check, 2026-12-27): the next action was on the site."""
    kept, ledger = _run([*SEARCHED, _on_tab(_act(3, "type", "https://www.wikipedia.org/", "accounting"))])
    assert [e["action"]["action"] for e in kept] == ["manual_navigate", "type"]
    assert json.loads(kept[0]["action"]["value"])["to_url"] == "https://www.wikipedia.org/"
    assert {r["sequence"] for r in ledger if r["pass"] == "search_hop"} == {1}


def test_a_next_action_inside_a_frame_gives_the_tabs_address():
    ev = _on_tab(_act(3, "click", "https://cookies.example/"), url="https://www.wikipedia.org/")
    kept = _hop({**ev, "frame": {"chain": [{"url": "https://cookies.example/"}]}})
    assert json.loads(kept[0]["action"]["value"])["to_url"] == "https://www.wikipedia.org/"


def test_a_result_opened_in_its_own_tab_is_opened_by_the_run():
    kept, _ = _run([*SEARCHED, _on_tab(_act(3, "click", "https://github.com/"), "tab_1", "site", "tab_0")])
    assert [(e["action"]["action"], e["tab"]["id"], e["tab"]["opened_by"]) for e in kept] == [
        ("manual_navigate", "tab_1", "user"), ("click", "tab_1", "user")]


def test_a_landing_that_cannot_be_known_drops_nothing():
    site = _act(3, "click", "https://github.com/")
    own_tab = _on_tab(site, "tab_1", "site", "tab_0")
    for after in ([], [_on_tab(site, "tab_1", "user")], [_on_tab(site, "tab_2", "site", "tab_1")],
                  [own_tab, _on_tab(_act(4, "click", RESULTS))], [_on_tab(_act(3, "click", "about:blank"))]):
        assert _hop(*after) == [*SEARCHED, *after]
