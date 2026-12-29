"""The HubSpot "new contact" recording of 2026-12-19: sign-up and sign-in kept as steps, one sign-in asked about twice,
a contact's email named as the person's own, and video descriptions one step early."""

from __future__ import annotations

import json

from conxa_compile import before_task
from conxa_compile.compiler.input_binding import derive_input_binding, sign_in_entries
from conxa_compile.conversation import (
    answering, clarify, completion_checks, page_evidence, step_naming, workflow_summary,
)
from conxa_compile.conversation import timeline_understanding as TU
from conxa_compile.policy.bundle import get_policy_bundle
from conxa_compile.sign_in.new_sign_ins import new_sign_ins
from conxa_compile.sign_in.recorded_sign_ins import by_site, slice_state
from conxa_compile.video.merge import merge_timeline

SIGN_UP = "https://app.crm.example/signup/crm?step=existing_user"
HOME = "https://app-na2.crm.example/user-guide/1"


def ev(seq, action, url, *, value=None, input_type="", tab=None):
    return {"action": {"action": action, "value": value}, "extras": {"sequence": seq}, "page": {"url": url},
            "tab": tab or {"id": "tab_0", "url": url, "opener_tab": None}, "target": {"name": action},
            "semantic": {"input_type": input_type}}


def recording(*before):
    return [*before, ev(10, "click", HOME), ev(11, "type", "https://app-na2.crm.example/contacts", value="Ada")]


def test_the_sign_in_before_the_task_is_left_out_and_the_task_page_is_opened_instead():
    events = recording(ev(1, "click", "https://www.crm.example/"), ev(2, "click", SIGN_UP))
    out = before_task.drop_before_task(events, 10)
    assert [e["extras"]["sequence"] for e in out] == [2, 10, 11]
    assert out[0]["action"]["action"] == "manual_navigate"
    assert json.loads(out[0]["action"]["value"])["to_url"] == HOME
    assert events[1]["action"]["action"] == "click"          # the recording itself is not changed


def test_a_cut_that_would_lose_something_the_task_needs_is_refused():
    typed = recording(ev(1, "type", "https://app.crm.example/leads", value="Acme"), ev(2, "click", SIGN_UP))
    assert before_task.refusal(typed, 10) == "something was entered before it"
    signing_in = recording(ev(1, "type", SIGN_UP, value="a@b.io"), ev(2, "type", SIGN_UP, input_type="password"),
                           ev(3, "click", SIGN_UP))
    assert before_task.refusal(signing_in, 10) == ""
    landed = "https://app.crm.example/home?ticket=abc"
    handed = json.dumps({"from_url": "https://id.provider.example/authorize", "to_url": landed, "cause": "redirect"})
    one_time = [ev(1, "click", SIGN_UP), ev(2, "manual_navigate", landed, value=handed), ev(10, "click", landed)]
    assert before_task.refusal(one_time, 10) == "the start address came from another site and may only work once"
    wizard = "https://app.crm.example/onboarding?step=2"              # a query from its own site is an ordinary page
    own = json.dumps({"from_url": "https://app.crm.example/onboarding?step=1", "to_url": wizard, "cause": "action"})
    assert before_task.refusal([ev(1, "click", SIGN_UP), ev(2, "manual_navigate", wizard, value=own),
                                ev(10, "click", wizard)], 10) == ""
    popup = [ev(1, "click", SIGN_UP), ev(10, "click", HOME, tab={"id": "tab_1", "url": HOME, "opener_tab": "tab_0"})]
    assert before_task.refusal(popup, 10) == "the task would start in a popup"
    assert before_task.drop_before_task(typed, 10) == typed


def test_the_model_only_names_a_row_and_code_decides_whether_to_cut(tmp_path):
    events = recording(ev(2, "click", SIGN_UP))
    merged = [{"row_ref": "r1", "kind": "event", "event_id": 2}, {"row_ref": "r2", "kind": "event", "event_id": 10}]
    assert before_task.start_of(events, merged, "r2") == (10, 1)
    assert before_task.start_of(events, merged, "r1") is None            # nothing before it to leave out
    assert TU.validate({"goal": "g", "task_starts_at": "r99"}, merged, [])["task_starts_at"] == ""
    before_task.remember_start(tmp_path, 10)
    assert before_task.chosen_start(tmp_path) == 10
    before_task.remember_start(tmp_path, None)                          # watched again, no sign-in found
    assert before_task.chosen_start(tmp_path) is None


def test_one_product_on_two_hosts_is_one_sign_in():
    learned = [{"host": "app.crm.example", "app_id": "a"}, {"host": "app-na2.crm.example", "app_id": "b"}]
    assert list(by_site(learned)) == ["crm.example"]
    portals = [{"host": "services.gst.gov.in", "app_id": "a"}, {"host": "eportal.incometax.gov.in", "app_id": "b"}]
    assert list(by_site(portals)) == ["gst.gov.in", "incometax.gov.in"]   # two portals, never one "gov.in" question
    state = {"cookies": [{"domain": ".gst.gov.in"}, {"domain": "eportal.incometax.gov.in"}], "origins": []}
    assert slice_state(state, "services.gst.gov.in")["cookies"] == [{"domain": ".gst.gov.in"}]   # each keeps its own
    assert new_sign_ins([{"url": "https://eportal.incometax.gov.in/login"}],
                        [type("App", (), {"login_url": "https://services.gst.gov.in/login"})()]) != []


def test_a_contacts_email_is_not_the_persons_sign_in_email():
    """Decided by the password box, never by words in the address."""
    policy = get_policy_bundle().data

    def email(seq, url):
        return {**ev(seq, "type", url, value="w@x.io"), "target": {"label_text": "Email"}}

    def binding(e, events):
        return derive_input_binding({**e, "extras": {**e["extras"], "signing_in": e["extras"]["sequence"] in
                                                     sign_in_entries(events)}}, policy)

    home = "https://www.crm.example/"                                  # a sign-in form on a page named nothing
    same_page = [email(1, home), ev(2, "type", home, value="pw", input_type="password")]
    assert binding(same_page[0], same_page) == ("{{user_email}}", "user_email")
    first_email = [email(1, "https://id.crm.example/start"), ev(2, "click", "https://id.crm.example/start"),
                   ev(3, "type", "https://id.crm.example/password", value="pw", input_type="password")]
    assert binding(first_email[0], first_email) == ("{{user_email}}", "user_email")   # email, Next, password
    contact = [email(5, "https://app-na2.crm.example/login")]          # "login" in the address, but no password
    assert binding(contact[0], contact) == ("{{email}}", "email")
    elsewhere = [email(1, "https://app.crm.example/contacts"),          # then a password on another site
                 ev(2, "type", "https://id.other.example/", value="pw", input_type="password")]
    assert binding(elsewhere[0], elsewhere) == ("{{email}}", "email")


def test_the_proof_refusal_names_the_step_that_still_has_none(monkeypatch):
    steps = [{"action": {"action": "click"}}, {"action": {"action": "click"}}]
    monkeypatch.setattr(clarify, "irreversible_without_proof", lambda doc: ["a", "b"])
    monkeypatch.setattr(completion_checks, "irreversible_without_proof", lambda doc: ["a", "b"])
    monkeypatch.setattr(answering, "irreversible_without_proof", lambda doc: ["a", "b"])
    monkeypatch.setattr(completion_checks, "_proof_steps", lambda _s: [("a", steps[0]), ("b", steps[1])])
    monkeypatch.setattr(clarify, "step_name", lambda s: "Click Continue" if s is steps[0] else "Click Create")
    monkeypatch.setattr(step_naming, "step_name", lambda s: "Click Continue" if s is steps[0] else "Click Create")
    monkeypatch.setattr(completion_checks, "step_name", lambda s: "Click Continue" if s is steps[0] else "Click Create")
    monkeypatch.setattr(answering, "step_name", lambda s: "Click Continue" if s is steps[0] else "Click Create")
    monkeypatch.setattr(workflow_summary, "step_name", lambda s: "Click Continue" if s is steps[0] else "Click Create")
    question = {"needs_proof": True, "choices": [{"id": "effect:a"}, {"id": "effect:b"}]}
    missing = completion_checks.proof_still_missing(question, {"selected": ["effect:b"]}, {})
    assert missing == ["a"]
    said = completion_checks.proof_needed_sentence(question, missing, {})
    assert "Click Continue" in said and "Click Create" not in said and "tick its option" in said


def test_a_sliver_left_by_an_idle_cut_does_not_take_the_next_rows_click():
    splice = [{"kind": "piece", "tab_id": "tab_0", "out_start_ms": 0, "out_end_ms": 3500,
               "wall_start_ms": 0, "wall_end_ms": 3500},
              {"kind": "piece", "tab_id": "tab_0", "out_start_ms": 3500, "out_end_ms": 9000,
               "wall_start_ms": 10000, "wall_end_ms": 15500}]
    rows = [{"start_s": s, "end_s": e, "action_kind": "click", "visible_target": name, "outside_page": False}
            for s, e, name in ((0.0, 3.2, "first"), (3.2, 6.0, "second"))]   # "first" ends before the cut at 3.5 s
    rows[0]["end_s"], rows[1]["start_s"] = 3.8, 3.8                          # now 0.3 s of it spills past the cut
    timed = [{"ev": {"action": {"action": "click"}, "extras": {"sequence": n}}, "tab": "tab_0", "wall": wall}
             for n, wall in ((1, 1000), (2, 10800))]
    got = [r["segment"]["visible_target"] for r in merge_timeline(timed, rows, splice) if r["kind"] == "event"]
    assert got == ["first", "second"]


def test_words_seen_only_at_finish_go_on_the_press_that_sent_the_change(monkeypatch):
    """Create then Close, both copies taken too early: "Contact created" belongs to Create, the press that saved."""
    import conxa_core.storage.session_events as se
    import conxa_core.storage.snapshots as sn
    from conxa_compile.compiler.step_key import step_keys
    from conxa_compile.editor import workflow_mutations

    events = [{"action": {"action": a}, "extras": {"sequence": n}, "tab": {"id": "tab_0"}, "frame": {"chain": []},
               "page": {"url": HOME}, "snapshot": {"dom_hash": "form"}}
              for n, a in ((1, "click"), (2, "type"), (3, "click"), (4, "click"))]   # Save earlier, name, Create, Close
    steps = [{"action": {"action": e["action"]["action"]}, "intent": f"s{n}", "validation": {"assertions": []},
              "source_event": n} for n, e in enumerate(events, 1)]
    doc = {"meta": {"version": 3, "source_session_id": "s1"}, "skills": [{"steps": steps}], "inputs": []}
    monkeypatch.setattr(se, "read_session_events", lambda _s: events)
    monkeypatch.setattr(sn, "read_dom_snapshot", lambda _s, _h: "<p>New contact</p>")
    monkeypatch.setattr(page_evidence, "_final_page_text", lambda _s: "contact created")
    monkeypatch.setattr(workflow_mutations, "_sent_sequences", lambda _s: {1, 3})
    assert page_evidence.step_where_words_appear(doc, "Contact created") == step_keys(steps)[2]   # not Save, not Close
    monkeypatch.setattr(workflow_mutations, "_sent_sequences", lambda _s: set())            # no request log
    assert page_evidence.step_where_words_appear(doc, "Contact created") == step_keys(steps)[3]


def test_a_typo_fixed_after_clicking_another_boxs_name_is_one_entry():
    """Typed "WF@example.xom", clicked "First name", then fixed it: asked "You entered 2 items the same way"."""
    from conxa_compile.compiler.step_anchors import clean_steps

    def step(seq, action, tag, css, value=None):
        return {"action": {"action": action, "value": value}, "extras": {"sequence": seq, "element_ref": "t:" + css},
                "page": {"url": HOME}, "tab": {"id": "tab_0"}, "target": {"tag": tag}, "selectors": {"css": css}}

    out = clean_steps([step(1, "type", "input", "#email", "w@x.xom"), step(2, "click", "label", "label.first"),
                       step(3, "focus", "textarea", "#first"), step(4, "type", "input", "#email", "w@x.com"),
                       step(5, "type", "textarea", "#first", "W")])
    assert [s["action"]["value"] for s in out if s["action"]["action"] == "type"] == ["w@x.com", "W"]
