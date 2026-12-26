"""Practice demos: stored model answers are handed back only when the recording matches the demo's (BUILD-118)."""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from conxa_compile.practice import replay
from services.llm_proxy_client import LLMProxyClient

START = "https://www.conxa.in/practice/helpdesk/inbox"


def _ev(seq: int, action: str, text: str, value: str = "", path: str = "/practice/helpdesk/inbox", **extra) -> dict:
    return {"action": {"action": action, "value": value, "timestamp": 1000 + seq * 7}, "target": {"inner_text": text},
            "page": {"url": f"https://www.conxa.in{path}?x={seq}"}, "extras": {"sequence": seq}, **extra}


RUN = [_ev(1, "select", "Newest first", "oldest"), _ev(2, "click", "Open"), _ev(3, "click", "Look up customer")]


# A request as the timeline call builds it: rows named by their place in time order.
def _rows(order: str) -> dict:
    click = {"ref": "?", "action": "click", "target": "Look up customer", "seen": {"x": "video words"}}
    nav = {"ref": "?", "action": "manual_navigate", "url": "/practice/helpdesk/tickets/T3"}
    rows = [{"ref": "?", "action": "select", "target": "Sort", "value": "oldest"}, {"ref": "?", "action": "click", "target": "Open"}]
    rows += [click, nav] if order == "click_first" else [nav, click]
    return {"input": {"rows": [{**r, "ref": f"r{i}"} for i, r in enumerate(rows, start=1)],
                      "candidates": [{"ref": "click:3" if order == "click_first" else "click:4", "kind": "value", "rows": ["r3"]}]}}


def _reply(row: str, cand: str) -> dict:
    return {"decided": [{"row": row}], "values": [{"ref": cand, "row": row}], "goal": "Look up the customer."}


@pytest.fixture()
def demo(tmp_path, monkeypatch):
    """A saved recording plus a bundle for it, in throwaway folders."""
    from conxa_core.config import settings

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(replay, "REPLAYS_DIR", tmp_path / "replays")
    (tmp_path / "replays").mkdir()
    (tmp_path / "sessions" / "s1").mkdir(parents=True)

    def save(events):
        (tmp_path / "sessions" / "s1" / "events.jsonl").write_text("\n".join(json.dumps(e) for e in events), encoding="utf-8")

    save(RUN)
    old = _rows("click_first")
    bundle = {"demo": "support", "fingerprint": replay.fingerprint(RUN), "phases": {"compile": {
        "workflow_review": [{"frame": [], "reply": {"goal": "stored"}}],
        "timeline_understanding": [{"frame": replay.frame(old), "reply": _reply("r3", "click:3")}]}}}
    (tmp_path / "replays" / "support.json").write_text(json.dumps(bundle), encoding="utf-8")
    monkeypatch.delenv("CONXA_PRACTICE_CAPTURE", raising=False)
    yield SimpleNamespace(save=save, workflow=SimpleNamespace(target_url=START, protected_url=""), dir=tmp_path)
    replay.begin(None, "", "compile")   # clear the slot for the next test


def test_demo_for_matches_the_four_start_pages_only():
    assert replay.demo_for("https://www.conxa.in/practice/crm/contacts/new") == "onboarding"
    assert replay.demo_for(START + "/") == "support"
    assert replay.demo_for("https://example.com/orders") is None
    assert replay.demo_for(None) is None


def test_fingerprint_ignores_time_numbering_and_noise_but_not_what_was_done():
    base = replay.fingerprint(RUN)
    later = [{**e, "action": {**e["action"], "timestamp": 99}} for e in RUN]
    renumbered = [{**e, "extras": {"sequence": e["extras"]["sequence"] + 1}} for e in RUN]   # a page-load event came first
    noisy = [*RUN, {"action": {"action": "scroll"}, "extras": {"sequence": 4}}, {**_ev(5, "click", "x"), "origin": "script"}]
    assert replay.fingerprint(later) == base and replay.fingerprint(renumbered) == base and replay.fingerprint(noisy) == base
    assert replay.fingerprint([_ev(1, "select", "Newest first", "newest"), *RUN[1:]]) != base      # other value
    assert replay.fingerprint([RUN[0], RUN[2], RUN[1]]) != base                                    # other order


def test_matching_recording_is_answered_from_the_bundle_in_order(demo):
    replay.begin(demo.workflow, "s1", "compile")
    assert replay.serving()
    assert replay.take("workflow_review", {}) == {"goal": "stored"}
    assert replay.take("workflow_review", {}) is None                # used up: the model is asked
    assert replay.take("studio_chat_reply", {}) is None              # chat is never stored


def test_the_same_numbering_is_returned_as_stored(demo):
    replay.begin(demo.workflow, "s1", "compile")
    assert replay.take("timeline_understanding", _rows("click_first")) == _reply("r3", "click:3")


def test_a_swapped_order_is_renumbered_to_this_recording(demo):
    replay.begin(demo.workflow, "s1", "compile")
    # Here the page-load event came first: the click is row 4 and event 4, not row 3 and event 3.
    assert replay.take("timeline_understanding", _rows("nav_first")) == _reply("r4", "click:4")


def _with_pause(request: dict) -> dict:
    """The same request after a long pause: an observation row first, every later row one place down."""
    rows = [{"ref": "r1", "kind": "observation", "type": "idle_wait", "seconds": 9}]
    rows += [{**r, "ref": f"r{i}"} for i, r in enumerate(request["input"]["rows"], start=2)]
    return {"input": {**request["input"], "rows": rows,
                      "candidates": [{**c, "rows": [f"r{int(c['rows'][0][1:]) + 1}"]} for c in request["input"]["candidates"]]}}


def test_a_pause_that_only_one_recording_has_does_not_stop_the_match(demo):
    path = demo.dir / "replays" / "support.json"
    bundle = json.loads(path.read_text(encoding="utf-8"))
    bundle["phases"]["compile"]["timeline_understanding"][0]["frame"] = replay.frame(_with_pause(_rows("click_first")))
    bundle["phases"]["compile"]["timeline_understanding"][0]["reply"] = _reply("r4", "click:3")      # stored with the pause: click is row 4
    path.write_text(json.dumps(bundle), encoding="utf-8")
    replay.begin(demo.workflow, "s1", "compile")
    assert replay.take("timeline_understanding", _rows("click_first")) == _reply("r3", "click:3")    # this one had no pause: row 3


def test_a_stored_answer_that_leans_on_a_pause_that_is_gone_goes_to_the_model(demo):
    path = demo.dir / "replays" / "support.json"
    bundle = json.loads(path.read_text(encoding="utf-8"))
    bundle["phases"]["compile"]["timeline_understanding"][0]["frame"] = replay.frame(_with_pause(_rows("click_first")))
    # An entry about the pause itself is dropped; one that points at it from a field that matters stops the match.
    bundle["phases"]["compile"]["timeline_understanding"][0]["reply"] = {**_reply("r4", "click:3"), "summary": [{"row": "r1", "text": "paused"}, {"row": "r4", "text": "looked up"}]}
    path.write_text(json.dumps(bundle), encoding="utf-8")
    replay.begin(demo.workflow, "s1", "compile")
    assert replay.take("timeline_understanding", _rows("click_first")) == {**_reply("r3", "click:3"), "summary": [{"row": "r3", "text": "looked up"}]}
    bundle["phases"]["compile"]["timeline_understanding"][0]["reply"] = {"goal": "x", "focus": "r1"}   # leans on the pause itself
    path.write_text(json.dumps(bundle), encoding="utf-8")
    replay.begin(demo.workflow, "s1", "compile")
    assert replay.take("timeline_understanding", _rows("click_first")) is None


def test_what_cannot_be_lined_up_goes_to_the_model(demo):
    replay.begin(demo.workflow, "s1", "compile")
    extra = _rows("click_first")
    extra["input"]["rows"].append({"ref": "r5", "action": "click", "target": "Something new"})
    assert replay.take("timeline_understanding", extra) is None            # a row the stored request never had
    replay.begin(demo.workflow, "s1", "compile")
    assert replay.take("timeline_understanding", {"input": {"rows": []}}) is None


def test_an_id_inside_a_sentence_is_never_trusted(demo):
    path = demo.dir / "replays" / "support.json"
    bundle = json.loads(path.read_text(encoding="utf-8"))
    bundle["phases"]["compile"]["timeline_understanding"][0]["reply"]["goal"] = "Row r3 is the one to ask about."
    path.write_text(json.dumps(bundle), encoding="utf-8")
    replay.begin(demo.workflow, "s1", "compile")
    assert replay.take("timeline_understanding", _rows("nav_first")) is None


def test_other_phase_other_recording_or_other_workflow_gets_nothing(demo):
    replay.begin(demo.workflow, "s1", "understand")                  # bundle has no replies for this phase
    assert replay.take("workflow_review", {}) is None
    demo.save([RUN[0], _ev(3, "click", "Open")])                      # the person did something different
    replay.begin(demo.workflow, "s1", "compile")
    assert not replay.serving() and replay.take("workflow_review", {}) is None
    demo.save(RUN)
    replay.begin(SimpleNamespace(target_url="https://example.com/x", protected_url=""), "s1", "compile")
    assert not replay.serving()


def test_the_proxy_client_skips_the_cloud_when_answered_and_asks_it_otherwise(demo, monkeypatch):
    client = LLMProxyClient("https://cloud.example", lambda: "t")
    asked: list[str] = []
    monkeypatch.setattr(client, "_post", lambda kind, task, *a, **k: asked.append(task) or {"from": "model"})
    replay.begin(demo.workflow, "s1", "compile")
    assert client.route_text("workflow_review", {}, 1000) == {"goal": "stored"} and asked == []
    assert client.route_text("workflow_review", {}, 1000) == {"from": "model"} and asked == ["workflow_review"]
    assert client.route_text("studio_chat_reply", {}, 1000) == {"from": "model"}


def test_capture_mode_saves_the_models_replies_with_their_ids_per_phase(demo, monkeypatch):
    monkeypatch.setenv("CONXA_PRACTICE_CAPTURE", "1")
    client = LLMProxyClient("https://cloud.example", lambda: "t")
    monkeypatch.setattr(client, "_post", lambda kind, task, *a, **k: {"task": task})
    replay.begin(demo.workflow, "s1", "compile")
    request = _rows("click_first")
    assert client.route_text("timeline_understanding", request, 1000) == {"task": "timeline_understanding"}   # the model answers
    client.route_text("studio_chat_reply", {}, 1000)
    saved = json.loads((demo.dir / "sessions" / "s1" / replay.CAPTURE_FILE).read_text(encoding="utf-8"))
    assert saved["demo"] == "support" and saved["fingerprint"] == replay.fingerprint(RUN)
    assert saved["phases"]["compile"] == {"timeline_understanding": [{"frame": replay.frame(request), "reply": {"task": "timeline_understanding"}}]}


def test_guide_cookie_is_short_lived_and_replaces_an_old_one():
    state = replay.with_guide_cookie({"cookies": [{"name": "practice_guide", "value": "old"}, {"name": "a"}], "origins": []}, START, "support")
    guide = [c for c in state["cookies"] if c["name"] == "practice_guide"]
    assert len(guide) == 1 and guide[0]["value"] == "support" and guide[0]["domain"] == "www.conxa.in"
    assert guide[0]["secure"] is True and guide[0]["httpOnly"] is False and guide[0]["expires"] > 0
    assert {"name": "a"} in state["cookies"]


@pytest.mark.parametrize("path", sorted(replay.REPLAYS_DIR.glob("*.json")), ids=lambda p: p.stem)
def test_shipped_bundle_is_whole(path):
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["demo"] == path.stem and path.stem in replay.DEMO_START_PATHS.values()
    assert data["fingerprint"] and set(data["phases"]) >= {"understand", "compile"}
    # The two answers the build cannot do without. Wording tasks (recap, question copy) fall back to the code's own text.
    assert data["phases"]["understand"].get("timeline_understanding")
    assert data["phases"]["compile"].get("workflow_review")


def test_every_demo_has_a_shipped_bundle():
    assert {p.stem for p in replay.REPLAYS_DIR.glob("*.json")} == set(replay.DEMO_START_PATHS.values())


def test_a_loose_match_ignores_extra_clicks_on_a_drop_down_and_repeated_date_picks_but_not_a_different_choice():
    base = [_ev(1, "click", "Sort"), _ev(2, "select", "Sort", "oldest"), _ev(3, "click", "Open")]
    twice = [_ev(0, "click", "Sort"), *base]
    dates = [_ev(4, "date_pick", "First day"), _ev(5, "date_pick", "First day"), _ev(6, "type", "First day", "2026-12-07")]
    assert replay.fingerprint(base) != replay.fingerprint(twice)
    assert replay.fingerprint(base, loose=True) == replay.fingerprint(twice, loose=True)
    assert replay.fingerprint([*base, *dates], loose=True) == replay.fingerprint([*base, dates[0], *dates], loose=True)
    other = [_ev(1, "click", "Sort"), _ev(2, "select", "Sort", "newest"), _ev(3, "click", "Open")]
    assert replay.fingerprint(base, loose=True) != replay.fingerprint(other, loose=True)


def test_a_bundle_with_a_loose_fingerprint_serves_a_loosely_matching_recording(demo):
    path = demo.dir / "replays" / "support.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    twice = [_ev(0, "click", "Newest first"), *RUN]
    data["fingerprint_loose"] = replay.fingerprint(RUN, loose=True)
    path.write_text(json.dumps(data), encoding="utf-8")
    demo.save(twice)
    replay.begin(demo.workflow, "s1", "compile")
    assert replay.serving()


def test_a_loose_match_ignores_a_double_click_on_a_drop_down_and_a_click_into_a_date_box():
    def box(n, action, label, value=""):
        return {**_ev(n, action, "", value), "semantic": {"input_type": "date"}, "target": {"label_text": label}}

    run = [_ev(1, "select", "Sort", "oldest"), box(2, "date_pick", "First day", "2026-12-07"),
           box(3, "date_pick", "Last day", "2026-12-08")]
    by_hand = [_ev(0, "dblclick", "Sort"), run[0], box(4, "click", "First day"), run[1], box(5, "click", "Last day"), run[2]]
    assert replay.fingerprint(run, loose=True) == replay.fingerprint(by_hand, loose=True)
    assert replay.fingerprint(run, loose=True) != replay.fingerprint([run[0], run[2]], loose=True)


def test_only_a_practice_test_is_filled_with_new_values():
    from types import SimpleNamespace

    practice = SimpleNamespace(target_url="https://www.conxa.in/practice/helpdesk/inbox")
    assert replay.test_values(practice)["handled_by"] == "Omar Haddad"
    assert replay.test_values(SimpleNamespace(target_url="https://app.example.com/inbox")) == {}
