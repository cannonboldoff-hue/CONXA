"""A picked item that "changes every time": nothing later may still name the recorded one, and when the item's title is
exactly what was typed into the search box, that one input picks it (Wiki Cheeck, 2026-12-28)."""

import json

from conxa_compile.compiler.first_row import titled_pick
from conxa_compile.editor.workflow_mutations import bind_titled_pick, parameterize_click_text

LABEL = "Accounting Recording economic information"
HOME = "https://www.wikipedia.org/"
ARTICLE = "https://en.wikipedia.org/wiki/Accounting"
TALK = "https://en.wikipedia.org/wiki/Talk:Accounting"


def _assert(kind, target, required=True):
    return {"type": kind, "target": target, "required": required}


def _doc():
    pick = {
        "action": "click", "intent": "interact_article_title", "tab": {"id": "tab_0"},
        "state": {"before": {"url": HOME}, "after": {"url": ARTICLE}},
        "target": {"primary_selector": f'role=link[name="{LABEL}"]', "css": f'a[href="{ARTICLE}"]',
                   "fallback_selectors": ["/html[1]/body[1]/div[1]/a[1]"]},
        "identity_bundle": {"signals": [{"engine": "role", "selector": f'internal:role=link[name="{LABEL}"]'}],
                            "fingerprint": {"role": "link", "tag": "a", "inner_text": LABEL}},
        "validation": {"assertions": [_assert("url_changed", HOME),
                                      _assert("url_pattern", r"^https://en\.wikipedia\.org/wiki/Accounting")],
                       "success_conditions": {"expected_text_tokens": ["Log in"]}},
    }
    talk = {
        "action": "click", "intent": "interact_talk", "tab": {"id": "tab_0"},
        "state": {"before": {"url": ARTICLE}, "after": {"url": TALK}},
        "target": {"primary_selector": 'a[href="/wiki/Talk:Accounting"]', "css": "#ca-talk > a",
                   "fallback_selectors": ['text="Talk"']},
        "identity_bundle": {"signals": [{"engine": "attr", "selector": 'a[href="/wiki/Talk:Accounting"]'},
                                        {"engine": "text_based", "selector": 'internal:text="Talk"'}],
                            "fingerprint": {"role": "link", "tag": "a", "inner_text": "Talk"}},
        "validation": {"assertions": [_assert("text_present", "Talk:Accounting"),
                                      _assert("url_pattern", r"^https://en\.wikipedia\.org/wiki/Talk:Accounting", False),
                                      _assert("text_present", "Semi-protected edit request", False)],
                       "success_conditions": {"expected_text_tokens": ["Talk:Accounting", "Edit source"]}},
    }
    return {"meta": {"version": 1}, "inputs": [{"id": "search_wikipedia", "type": "text"}], "skills": [{"steps": [pick, talk]}]}


def _what_runs(step):
    """Everything a run reads to find the element or judge the result."""
    validation = step.get("validation") or {}
    return json.dumps([step.get("target"), (step.get("identity_bundle") or {}).get("signals"), step.get("compiled_selectors"),
                       [a for a in validation.get("assertions") or [] if a["type"] != "url_changed"],
                       (validation.get("success_conditions") or {}).get("expected_text_tokens")])


def test_nothing_later_names_the_recorded_item():
    doc, _ = parameterize_click_text(_doc(), LABEL, "article_title", default=LABEL)
    pick, talk = doc["skills"][0]["steps"]
    assert "Accounting" not in _what_runs(pick) + _what_runs(talk)
    assert pick["target"]["primary_selector"] == 'role=link[name="{{article_title}}"]'
    assert pick["target"]["fallback_selectors"] == []          # the first suggestion is never the fallback
    assert talk["target"]["primary_selector"] == 'text="Talk"'
    assert [s["selector"] for s in talk["identity_bundle"]["signals"]] == ['internal:text="Talk"']
    assert talk["validation"]["success_conditions"]["expected_text_tokens"] == ["Edit source"]
    assert not [a for a in talk["validation"]["assertions"] if a["type"] == "text_present"]   # nothing from the recorded page


def test_a_title_that_was_typed_needs_no_second_input():
    doc = bind_titled_pick(_doc(), 0, "search_wikipedia", "Accounting", "#s > a.suggestion-link h3")
    pick, talk = doc["skills"][0]["steps"]
    eb = pick["entity_binding"]
    assert (eb["identifier"], eb["match"], eb["self_target"], eb["confirmed"]) == ("{{search_wikipedia}}", "reads", True, True)
    assert [i["id"] for i in doc["inputs"]] == ["search_wikipedia"]
    assert "Accounting" not in _what_runs(pick) + _what_runs(talk)
    assert [(a["type"], a["target"]) for a in talk["validation"]["assertions"]] == [("text_present", "Talk:{{search_wikipedia}}")]


def _page(*titles):
    rows = "".join(f'<a class="suggestion-link{" active" if i == 0 else ""}" href="/{i}"><h3><em>{t.split()[0]}</em>{t[len(t.split()[0]):]}</h3><p>About {i}</p></a>'
                   for i, t in enumerate(titles))
    return f"<html><body><div id='s'>{rows}</div></body></html>"


def _click(nth=1):
    return {"target": {"tag": "a", "role": "link"}, "selectors": {"xpath": f"/html[1]/body[1]/div[1]/a[{nth}]"}}


def test_the_row_whose_title_was_typed_is_found():
    assert titled_pick(_click(), "accounting", _page("Accounting", "Accounting scandal")) == "#s > a.suggestion-link h3"


def test_no_title_part_or_two_rows_with_it_keeps_two_inputs():
    assert titled_pick(_click(), "Account", _page("Accounting", "Accounting scandal")) is None   # typed part of a title
    assert titled_pick(_click(), "Accounting", _page("Accounting", "Accounting")) is None        # twins
    assert titled_pick(_click(), "Accounting", _page("Accounting")) is None                      # no list to pick from


def test_picking_different_every_time_uses_the_search_box_input(monkeypatch):
    """The command the answer runs: the typed step's input picks the titled row, and no second input appears."""
    from handlers import workflow_editor

    doc = _doc()
    typed = {"action": "type", "value": "{{search_wikipedia}}", "tab": {"id": "tab_0"}, "source_event": 6}
    doc["meta"]["source_session_id"] = "sess"
    doc["skills"][0]["steps"][0]["source_event"] = 7
    doc["skills"][0]["steps"].insert(0, typed)
    events = {6: {"action": {"action": "type", "value": "Accounting"}},
              7: {**_click(), "snapshot": {"dom_hash": "h"}}}
    monkeypatch.setattr(workflow_editor, "_source_event", lambda step, _doc: events.get(step.get("source_event")))
    monkeypatch.setattr(workflow_editor, "_saved_page", lambda _doc, _ev: _page("Accounting", "Accounting scandal"))
    out = workflow_editor._titled_pick_doc(doc, LABEL)
    assert out["skills"][0]["steps"][1]["entity_binding"]["identifier"] == "{{search_wikipedia}}"
    assert [i["id"] for i in out["inputs"]] == ["search_wikipedia"]
    assert workflow_editor._titled_pick_doc(doc, "Talk") is None


def test_the_description_stops_naming_the_recorded_item(monkeypatch):
    from conxa_compile.conversation import decisions
    from conxa_core.storage import session_events
    from handlers import understand_flow

    monkeypatch.setattr(decisions, "load", lambda _d: [{"values": [{"name": "article_title", "kind": "click", "literal": LABEL}]}])
    monkeypatch.setattr(session_events, "read_session_events",
                        lambda _s: [{"action": {"action": "type", "value": "Accounting"}}])
    assert understand_flow.name_chosen("Find the Accounting article on Wikipedia.", "sess") \
        == "Find the chosen article on Wikipedia."


def test_nothing_is_assumed_about_the_search_the_workflow_leaves_out(monkeypatch):
    from conxa_compile import search_hop
    from conxa_core.storage import session_events
    from handlers.understand_flow import UnderstandFlowMixin

    events = [{"extras": {"sequence": n}} for n in (1, 2, 3, 4)]
    monkeypatch.setattr(session_events, "read_session_events", lambda _s: events)
    monkeypatch.setattr(search_hop, "drop_search_hop", lambda e: e[2:])
    und = {"decided": [{"row": "r1", "text": "You start from Google."}, {"row": "r7", "text": "Talk tab."}]}
    merged = [{"row_ref": "r1"}, {"row_ref": "r3", "event_id": 3}, {"row_ref": "r7", "event_id": 4}]
    UnderstandFlowMixin._leave_out_search("sess", merged, und)
    assert [d["row"] for d in und["decided"]] == ["r7"]
