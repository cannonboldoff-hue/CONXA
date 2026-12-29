"""Pilot rehearsal, batch B (docs/testing/22-PILOT-GATE-RESULTS.md): questions, inputs and "Always the first row"."""

from __future__ import annotations

import copy
import json
import re

import pytest

from conxa_compile.compiler import first_row
from conxa_compile.compiler.step_key import step_keys
from conxa_compile.compiler.upload_binding import PICKED_FILES, remember_picked_paths
from conxa_compile.conversation import answering, clarify, page_evidence, replay
from conxa_compile.conversation import timeline_understanding as tu
from conxa_compile.editor.copilot_proposals import gate_structural_proposals
from conxa_compile.editor.parameterize import bind_first_row
from conxa_compile.editor.input_mutations import inputs_a_run_needs
from conxa_core.config import settings
from conxa_core.studio_sync_files import allowed_path


def _doc(*steps, inputs=()):
    return {"meta": {"version": 1}, "inputs": [{"id": i, "type": "text"} for i in inputs],
            "skills": [{"steps": [{"step_id": f"rec{n}", "source_event": n + 1, "intent": f"s{n}", **s} for n, s in enumerate(steps)]}]}


# ── PG-10 / PG-20 / PG-21: what a run asks for ───────────────────────────────────────────────

def test_an_input_only_ordinary_words_mention_is_not_asked_for():
    doc = _doc({"action": "click", "value": None, "url": "https://x.test/corporate-announcements.html"},
               {"action": "type", "value": "{{security_name}}"}, inputs=("announcement", "security_name"))
    assert [i["id"] for i in inputs_a_run_needs(doc)] == ["security_name"]


def test_an_upload_that_only_knows_the_files_name_still_asks_for_the_file():
    meta = json.dumps([{"name": "a.txt", "size": 3, "type": "text/plain"}])
    doc = _doc({"action": "upload", "value": meta}, inputs=("file_path",))
    assert [i["id"] for i in inputs_a_run_needs(doc)] == ["file_path"]


def test_chat_cannot_add_an_input_no_step_uses():
    doc = _doc({"action": "click", "value": None})
    add = {"op": "update_inputs", "inputs": [{"id": "file_path", "type": "text"}], "why": "x", "evidence_refs": ["x"]}
    assert gate_structural_proposals(doc, [add]) == []
    doc["skills"][0]["steps"][0]["value"] = "{{file_path}}"
    assert len(gate_structural_proposals(doc, [add])) == 1


def _upload_question(extras, session="none"):
    meta = json.dumps([{"name": "a.txt", "size": 3, "type": "text/plain"}])
    event = {"action": {"action": "upload", "value": meta}, "extras": extras}
    doc = _doc({"action": "upload", "input_binding": "file_path", "value": "{{file_path}}"}, inputs=("file_path",))
    doc["meta"]["source_session_id"] = session
    return doc, next(q for q in clarify.generate_questions(doc, source_lookup=lambda _s: event) if q["kind"] == "upload")


def test_always_the_same_file_is_offered_only_when_its_place_is_known(tmp_path, monkeypatch):
    _, q = _upload_question({})
    assert [c["id"] for c in q["choices"]] == ["input"] and "record this again" in q["body"]
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    folder = tmp_path / "sessions" / "picked"
    folder.mkdir(parents=True, exist_ok=True)
    (tmp_path / "docs").mkdir()
    file = tmp_path / "docs" / "a.txt"
    file.write_text("x", encoding="utf-8")
    remember_picked_paths(folder, [str(tmp_path / "docs" / "gone.txt")])
    pick = remember_picked_paths(folder, [str(file)])
    doc, q = _upload_question({"file_pick": {"pick_id": pick}}, "picked")
    assert [c["id"] for c in q["choices"]] == ["input", "fixed"] and "“a.txt”" in q["title"]
    ops = answering.plan_answer(q, {"choice": "fixed"}, doc)[0]
    assert ops[0]["op"] == "send_recorded_file" and ops[0]["recorded_file"] == f"picked/{pick}"
    assert "docs" not in json.dumps([q, ops]) and not allowed_path("workflow", f"session/{PICKED_FILES}")   # the path never syncs
    assert [c["id"] for c in _upload_question({"file_pick": {"pick_id": "1"}}, "picked")[1]["choices"]] == ["input"]   # file gone


def test_the_path_is_in_neither_the_workflow_nor_the_package_and_only_this_computer_fills_it(tmp_path, monkeypatch):
    from conxa_compile.running import computer_runtime as cr
    from conxa_compile.compiler.upload_binding import recorded_file_values
    from conxa_compile.editor.input_mutations import merge_skill_inputs, recorded_file_input
    from conxa_compile.packaging.skill_package_builder_saved_skill import _merge_saved_inputs_with_execution_placeholders

    here, other = tmp_path / "here", tmp_path / "other"
    file = tmp_path / "private" / "a.txt"
    folder = here / "sessions" / "ses_1"
    for d in (file.parent, folder, other):
        d.mkdir(parents=True)
    file.write_text("x", encoding="utf-8")
    ref = f"ses_1/{remember_picked_paths(folder, [str(file)])}"
    doc = _doc({"action": "upload", "value": "{{file_path}}", "input_binding": "file_path"}, inputs=("file_path",))
    name, inputs = recorded_file_input(doc, ref, "File to send (a.txt)")
    doc = merge_skill_inputs(doc, inputs, None)
    doc["skills"][0]["steps"][0].update(value="{{%s}}" % name, input_binding=name)
    needed = inputs_a_run_needs(doc)
    assert [i["id"] for i in needed] == [name] and "private" not in json.dumps(doc)
    # The variables screen sends the row back without the reference: it is kept.
    again = merge_skill_inputs(doc, [{"id": name, "type": "text", "label": "New name"}], None)
    assert again["inputs"][0]["recorded_file"] == ref

    # The package: the reference only.
    packed = _merge_saved_inputs_with_execution_placeholders(needed, [{"type": "upload", "value": "{{%s}}" % name}])
    assert packed[0]["recorded_file"] == ref and "private" not in json.dumps(packed)
    pack = tmp_path / "c" / "skill-packs" / "org"
    current = pack / "_default" / "send" / "current"
    current.mkdir(parents=True)
    (pack / "pack.json").write_text(json.dumps({"skills": ["send"]}), encoding="utf-8")
    (current / "manifest.json").write_text(json.dumps({"name": "Send"}), encoding="utf-8")
    (current / "inputs.json").write_text(json.dumps({"inputs": packed}), encoding="utf-8")
    sent = []
    monkeypatch.setattr("conxa_compile.packaging.runtime_tool.call_runtime_tool", lambda _d, tool, args, **_k: sent.append(args["inputs"]) or {})
    call = cr.call_tool(tmp_path / "c", tmp_path / "d")
    run = {"skill": "send", "workspace_id": "org", "inputs": {name: ""}}

    monkeypatch.setattr(settings, "data_dir", other)                      # another computer is asked for the file
    assert [i["name"] for i in cr.installed_workflows(tmp_path / "c")[0]["inputs"]] == [name]
    call("execute_skill", run)
    monkeypatch.setattr(settings, "data_dir", here)                       # this one has it: not asked, filled in for the run
    assert cr.installed_workflows(tmp_path / "c")[0]["inputs"] == []
    call("execute_skill", run)
    call("create_schedule", {"slug": "send", "workspace_id": "org", "cron": "0 9 * * *", "inputs": {}})
    assert sent == [{name: ""}, {name: str(file)}, {name: str(file)}]

    for bad in ("../ses_1/1", "ses_1/../1", "C:/x/1", "", None):          # a package cannot point anywhere else
        assert recorded_file_values([{"name": "x", "recorded_file": bad}], here) == {}
    file.unlink()                                                        # moved or deleted: asked for again
    assert recorded_file_values(packed, here) == {}


# ── PG-07 / PG-23 / PG-24 / PG-26: the questions ─────────────────────────────────────────────

def test_a_date_ticked_as_different_every_time_is_not_offered_always_the_same_one():
    q = {"kind": "relative_date", "binding": "from_date", "choices": [{"id": i} for i in ("relative", "fixed_date", "fixed_input")]}
    values = {"kind": "values", "status": "answered", "answer": {"selected": ["from_date"]}}
    assert [c["id"] for c in clarify.without_refused_choice(q, [values, q])] == ["relative", "fixed_input"]
    for other in ({**values, "answer": {"selected": ["to_date"]}}, {**values, "status": "open"}):
        assert len(clarify.without_refused_choice(q, [other, q])) == 3


def test_whether_a_popup_always_shows_is_asked_before_who_approves_closing_it():
    assert clarify._PRIORITY["popup"] < clarify._PRIORITY["confirm"]


def test_text_typed_in_a_search_that_was_closed_is_not_ticked():
    box = {"identity_bundle": {"fingerprint": {"role": "combobox", "inner_text": ""}}}
    typed = {"action": "type", "value": "{{search}}", "input_binding": "search", **box}
    closed = _doc(typed, {"action": "keyboard_shortcut", "value": "Escape", **box}, inputs=("search",))["skills"][0]["steps"]
    picked = _doc(typed, {"action": "click", **box}, inputs=("search",))["skills"][0]["steps"]
    assert clarify._search_given_up(closed, 0) and not clarify._search_given_up(picked, 0)


def test_what_is_asked_after_the_build_is_not_said_to_stay_as_recorded():
    from handlers.understand_flow import limits_sentence

    said = limits_sentence({"candidates": {"typed": 3, "click": 1}, "left_out": ["Item 7"]})
    assert "1 more thing" in said and "I’ll ask about 3 more things you typed or chose" in said
    assert "stay" not in limits_sentence({"candidates": {"control": 2}, "left_out": []})


def test_the_button_pressed_while_recording_is_the_first_option():
    row = {"dialog_buttons": ["Discard", "Save", "Cancel"], "target": "Save"}
    assert tu._fork_choices(row, [])[0]["id"] == "btn:Save"


def test_words_seen_as_a_list_option_before_it_was_picked_prove_nothing(monkeypatch):
    import conxa_core.storage.session_events as se
    import conxa_core.storage.snapshots as sn

    acts = [("click", "Open", "a"), ("click", "Status", "b"), ("select_option", "Escalated", "b"), ("click", "Save", "b")]
    events = [{"action": {"action": a, "value": t}, "target": {"inner_text": t}, "page": {"url": "https://x.test/"},
               "extras": {"sequence": n + 1}, "snapshot": {"dom_hash": h}} for n, (a, t, h) in enumerate(acts)]
    monkeypatch.setattr(se, "read_session_events", lambda _s: events)
    monkeypatch.setattr(sn, "read_dom_snapshot", lambda _s, h: {"a": "<p>Case</p>", "b": "<p>Case</p><li>Escalated</li><b>Case saved</b>"}[h])
    doc = _doc(*[{"action": a} for a, _t, _h in acts])
    doc["meta"]["source_session_id"] = "s1"
    assert page_evidence.step_where_words_appear(doc, "escalated") == page_evidence.ALREADY_SHOWN
    assert page_evidence.step_where_words_appear(doc, "case saved") != page_evidence.ALREADY_SHOWN


def test_what_was_really_picked_stands_beside_the_summary():
    from handlers.understand_flow import UnderstandFlowMixin

    row = {"kind": "event", "action": "click"}
    merged = [{**row, "row_ref": "r1", "role": "button", "target": "Add a line item"},
              {**row, "row_ref": "r2", "role": "option", "target": "example.com"},
              {**row, "row_ref": "r3", "role": "option", "target": "example.com"},
              {**row, "row_ref": "r4", "action": "select_option", "value": "2", "control": {"recorded": "High"}},
              {**row, "row_ref": "r5", "action": "select_option", "value": "{{REDACTED}}"}]
    picked = tu.recorded_picks(merged)
    assert picked == [{"row": "r2", "text": "example.com"}, {"row": "r4", "text": "High"}]
    said = UnderstandFlowMixin._understood_message({"short_summary": "You picked a line item.", "picked": picked}, False, False)
    assert "You picked a line item.\n\nWhat the recording shows you picked from a list: “example.com”, “High”." in said
    assert "picked from" not in UnderstandFlowMixin._understood_message({"short_summary": "x"}, False, False)


def test_a_press_the_second_question_could_not_place_is_asked_once_more(monkeypatch):
    from conxa_compile.llm import openapi_client

    asked = []

    def call(task, payload, *a, **k):
        refs = [p["ref"] for p in payload["input"]["presses"]]
        asked.append(refs)
        return {"answers": [{"ref": "0", "changes": "yes"}] if len(asked) == 1 else [{"ref": "1", "changes": "no"}]}

    monkeypatch.setattr(openapi_client, "call_llm", call)
    out = openapi_client.check_step_effects([{"ref": "0"}, {"ref": "1"}])
    assert asked == [["0", "1"], ["1"]] and out["0"]["changes"] == "yes" and out["1"]["changes"] == "no"


@pytest.mark.parametrize("first, asks_again", [
    ([("0", "yes"), ("0", "no"), ("1", "no")], False),       # the two answers disagree
    ([("0", "no"), ("Save", "yes")], False),                 # a "yes" under a name that fits no press
    ([("0", "no"), ("Save", "unsure")], False),
    ([("0", "no"), ("Save", "no")], True), ([("0", "no"), ("0", "no")], True), ([("0", "no")], True),
])
def test_only_answers_that_all_said_no_are_asked_again(monkeypatch, first, asks_again):
    from conxa_compile.llm import openapi_client

    calls = []

    def call(task, payload, *a, **k):
        calls.append([p["ref"] for p in payload["input"]["presses"]])
        return {"answers": [{"ref": r, "changes": c} for r, c in (first if len(calls) == 1 else [(r, "no") for r in calls[-1]])]}

    monkeypatch.setattr(openapi_client, "call_llm", call)
    out = openapi_client.check_step_effects([{"ref": "0"}, {"ref": "1"}])
    assert (len(calls) == 2) is asks_again
    assert (out.get("0", {}).get("changes") == "no" and out.get("1", {}).get("changes") == "no") is asks_again


# ── PG-22: the recorded option, when the typed text stays as recorded ────────────────────────

def test_a_fixed_text_and_a_known_option_are_found_by_the_options_own_words():
    from conxa_compile.packaging.skill_package_builder_saved_skill import _follow_typed_pick

    def built(typed):
        steps = [{"action": "type", "value": typed},
                 {"action": "click", "handler_hints": {"suggestion_after_typed": True},
                  "identity_bundle": {"fingerprint": {"inner_text": "QA-Pilot Lead QA- Pilot Co"}}}]
        _follow_typed_pick(steps)
        return steps[1]["handler_hints"]

    assert built("QA-Pilot").get("suggestion_text") == "" and built("QA-Pilot")["suggestion_after_typed"] is False
    assert built("Other")["suggestion_text"] == "Other"          # the option does not hold it: as before


# ── PG-09 / PG-17: "Always the first row" ────────────────────────────────────────────────────

CLICK = {"action": {"action": "click"}, "target": {"tag": "td"}}
BSE = "<html><body><table>" + "".join(
    f"<tbody><tr><td>Co</td><td>{n}</td><td><a href='/{n}.pdf'>PDF</a></td></tr><tr><td>{n} text</td></tr></tbody>" for n in "abc") + "</table></body></html>"
MAIL = ("<html><body><div class='hid' style='display:none'><table><tbody>" + "<tr role='row'><td>x</td><td>y</td></tr>" * 3 + "</tbody></table></div>"
        "<div id='results'><table><tbody>{}</tbody></table></div></body></html>")


def _at(xpath, **target):
    return {**CLICK, "target": {**CLICK["target"], **target}, "selectors": {"xpath": xpath}}


def test_the_list_is_read_off_the_recorded_page():
    third = _at("/html[1]/body[1]/table[1]/tbody[3]/tr[1]/td[3]/a[1]")
    assert first_row.find(third, BSE) == {"container_selector": "table > tbody:visible",
                                          "target": ":scope > tr:nth-of-type(1) > td:nth-of-type(3) > a:nth-of-type(1)",
                                          "like": {"label": "PDF", "cells": 0}}
    # A search that found one mail is still a list when the page itself calls it a row, and its state is not in the address.
    one = MAIL.format("<tr role='row' class='unread'><td>me</td><td>Subject</td></tr>")
    found = first_row.find(_at("/html[1]/body[1]/div[2]/table[1]/tbody[1]/tr[1]/td[2]"), one)
    assert found and "unread" not in found["container_selector"] and found["target"] == ":scope > td:nth-of-type(2)"


@pytest.mark.parametrize("xpath, html, target", [
    ("/html[1]/body[1]/table[1]/tbody[1]/tr[1]/td[1]", "<html><body><table><tbody><tr><td>only</td></tr></tbody></table></body></html>", {}),   # no list
    ("/html[1]/body[1]/p[1]", "<html><body><p>a</p><p>b</p></body></html>", {}),                                              # not rows
    ("/html[1]/body[1]/ul[1]/li[2]", "<html><body><ul><li>a</li><li>b</li></ul></body></html>", {"role": "option"}),         # a suggestion
    ("//td", BSE, {}), ("/html[1]/body[1]/table[1]/tbody[9]", BSE, {}), ("", None, {}),                                       # no such place
])
def test_no_proven_list_no_offer(xpath, html, target):
    assert first_row.find(_at(xpath, **target), html) is None


def _rows(*rows, head=""):
    return f"<html><body><table>{head}<tbody>" + "".join(f"<tr>{r}</tr>" for r in rows) + "</tbody></table></body></html>"


def _acts(*names, tag="a"):
    return "<td>Item</td><td>" + "".join(f"<{tag}>{n}</{tag}>" for n in names) + "</td>"


def _press(row, tag="a"):
    return _at(f"/html[1]/body[1]/table[1]/tbody[1]/tr[{row}]/td[2]" + (f"/{tag}[1]" if tag else ""))


HEAD = "<thead><tr><th>a</th><th>b</th></tr></thead>"


@pytest.mark.parametrize("tag", ["a", "button"])
def test_a_first_row_with_another_button_at_that_spot_is_not_offered(tag):
    top_differs = _rows(_acts("Delete", tag=tag), _acts("View", "Delete", tag=tag), _acts("View", "Delete", tag=tag), head=HEAD)
    assert first_row.find(_press(2, tag), top_differs) is None
    assert first_row.find(_press(2, tag), _rows(_acts("Delete", tag=tag), _acts("View", "Delete", tag=tag), head=HEAD)) is None
    same = _rows(*[_acts("View", "Delete", tag=tag)] * 3)
    assert first_row.find(_press(2, tag), same)["like"] == {"label": "View", "cells": 2}
    # A button that only that row has, or that has no name, says nothing about the one on the top row.
    assert first_row.find(_press(2, "button"), _rows(_acts("Delete", tag="button"), _acts("View", tag="button"), head=HEAD)) is None
    assert first_row.find(_press(2, "button"), _rows(*[_acts("", tag="button")] * 2)) is None


def test_words_that_remove_or_send_are_followed_only_when_the_recorded_ones_did_too():
    assert first_row.find(_press(2), _rows(_acts("Delete"), _acts("Mail A"), head=HEAD)) is None
    assert "risky" not in first_row.find(_press(2), _rows(_acts("Mail B"), _acts("Mail A"), head=HEAD))["like"]
    assert first_row.find(_press(2), _rows(_acts("Send report B"), _acts("Send report A"), head=HEAD))["like"]["risky"] is True


def test_the_headings_are_never_the_first_row():
    mails = [f"<td>x{n}</td><td>Mail {n}</td>" for n in range(3)]
    plain = _rows("<td>From</td><td>Subject</td>", *mails)
    assert first_row.find(_press(3, None), plain) is None                 # ordinary cells: nothing says row 1 is not the headings
    assert first_row.find(_press(3, None), _rows("<th>From</th><th>Subject</th>", *mails)) is None
    assert first_row.find(_press(3, None), _rows(*mails, head=HEAD))["like"] == {"tag": "td", "role": "", "controls": 0, "cells": 2}
    assert first_row.find(_press(1, None), _rows(*mails))                 # the person clicked the top row: it is an item
    # Two mails with one subject: the next one on top has another, so its words are not what the first row must show.
    assert "label" not in first_row.find(_press(1, None), _rows(mails[0], mails[0]))["like"]
    assert first_row.find(_press(1, None), _rows(*["<td>x</td><td>View</td>"] * 3))["like"]["label"] == "View"


BINDING = {"container_selector": "table > tbody:visible", "target": ":scope > td:nth-of-type(2)",
           "like": {"tag": "td", "role": "", "controls": 0, "cells": 2}}


def _mail_step(**over):
    return {"action": "click", "semantic_description": "Open mail A",
            "identity_bundle": {"fingerprint": {"tag": "td", "role": "gridcell", "inner_text": "Mail A"},
                                "signals": [{"engine": "text", "selector": "text=Mail A", "durability": 0.7, "orthogonality_class": "visible-text"}]},
            "target": {"primary_selector": "text=Mail A"}, "compiled_selectors": ["text=Mail A"],
            "validation": {"assertions": [{"type": "text_present", "target": "Mail A"}]},
            "signals": {"semantic": {"effect_judgement": {"reversible": True, "confidence": 0.9}}}, **over}


def test_the_click_follows_the_row_on_top_and_forgets_the_recorded_item():
    doc = _doc(_mail_step())
    before = copy.deepcopy(doc)
    step = bind_first_row(doc, 0, BINDING)["skills"][0]["steps"][0]
    eb = step["entity_binding"]
    assert (eb["position"], eb["confirmed"], eb["spot"]) == (1, True, BINDING["target"]) and "Mail A" not in json.dumps(step)
    assert doc == before
    from conxa_core.models.skill_spec import EntityBinding
    saved = EntityBinding(**eb)
    assert saved.spot == BINDING["target"] and saved.spot_like == BINDING["like"]   # not lost when the workflow is saved
    with pytest.raises(ValueError):
        bind_first_row(doc, 0, {**BINDING, "like": None})


def _save(name, control, **over):
    step = {"action": "click", "identity_bundle": {"fingerprint": {"tag": "button", "role": "button", "aria_label": control}},
            "signals": {"semantic": {"effect_judgement": {"reversible": True, "confidence": 0.9}}}, **over}
    return [step, {"action": "download_observed", "value": json.dumps({"url": "https://x.test/f", "suggested_filename": name})}]


def _pattern(steps, row="Mail A Attachment: A.txt"):
    first = _mail_step()
    first["identity_bundle"]["fingerprint"]["inner_text"] = row
    return bind_first_row(_doc(first, *steps), 0, BINDING)["skills"][0]["steps"][1].get("name_pattern") or ""


def test_the_file_of_the_first_row_is_saved_whatever_it_is_called():
    """PG-32: "Download attachment A.txt" looked for the old mail's file on every other mail."""
    pattern = _pattern(_save("A.txt", "Download attachment A.txt"))
    assert re.match(pattern, "Download attachment QA report.pdf") and re.match(pattern, "Download attachment A.txt")
    assert not re.match(pattern, "Download attachment help")
    assert not re.match(pattern, "Preview attachment A.txt") and not re.match(pattern, "Delete attachment A.txt")
    # Not the row's own file, not named after the file, no words of its own, or a press that cannot be undone: as recorded.
    assert not _pattern(_save("form.pdf", "Download form.pdf"))
    assert not _pattern(_save("A.txt", "Download"))
    assert not _pattern(_save("A.txt", "A.txt"))
    assert not _pattern(_save("A.txt", "Download attachment A.txt",
                              signals={"semantic": {"effect_judgement": {"reversible": False, "confidence": 0.9}}}))
    # The file did not come straight from this press.
    save = _save("A.txt", "Download attachment A.txt")
    assert not _pattern([save[0], {"action": "click"}, save[1]])


def test_a_step_that_cannot_be_undone_never_follows_the_first_row():
    risky = _mail_step(signals={"semantic": {"effect_judgement": {"reversible": False, "confidence": 0.9}}})
    for doc in (_doc(risky), _doc({"action": "type", "value": "x"})):
        with pytest.raises(ValueError):
            bind_first_row(doc, 0, BINDING)


def test_a_built_click_judged_impossible_to_undo_never_becomes_an_address():
    from conxa_compile.editor.parameterize import _address_step

    def link(reversible):
        return {"action": "click", "identity_bundle": {"fingerprint": {"tag": "a", "role": "link"}},
                "state": {"before": {"url": "https://x.test/a"}, "after": {"url": "https://x.test/item/ACME"}},
                "signals": {"semantic": {"effect_judgement": {"reversible": reversible, "confidence": 0.9}}}}
    assert _address_step(link(True), "ACME", "{{item}}")
    assert _address_step(link(False), "ACME", "{{item}}") is None
    assert _address_step({**link(True), "consequence": "irreversible"}, "ACME", "{{item}}") is None


def test_the_answer_before_the_build_is_applied_after_it_or_asked_again():
    decision = {"qid": "value:click:1", "kind": "value", "event_ids": [1], "choice": "first_row", "first_row": BINDING}
    doc = _doc(_mail_step())
    planned = replay.plan([decision], doc, [], lambda _key: 1)
    ops = [op for g in planned["groups"] for op in g["ops"]]
    assert ops == [{"op": "bind_first_row", "step_key": step_keys(doc["skills"][0]["steps"])[0], "binding": BINDING}]


def test_the_open_question_offers_it_and_a_bound_row_settles_it():
    value = {"ref": "click:1", "literal": "Mail A", "event_ids": [1]}
    doc = _doc(_mail_step())
    keys = step_keys(doc["skills"][0]["steps"])
    q = clarify.not_variable_question(value, keys, doc, BINDING)
    assert [c["id"] for c in q["choices"]] == ["first_row", "fixed"] and "sorted" in q["choices"][0]["detail"]
    assert [c["id"] for c in clarify.not_variable_question(value, keys, doc)["choices"]] == ["fixed"]
    ops, receipt = answering.plan_answer(q, {"choice": "first_row"}, doc)
    assert ops[0]["op"] == "bind_first_row" and receipt == "Always the first row of the list"
    assert not clarify.not_variable_settled(q, doc)
    assert clarify.not_variable_settled(q, bind_first_row(doc, 0, BINDING))


def _named_after(title, lead="Download PDF for"):
    return f'<td>{title}</td><td><a aria-label="{lead} {title}" href="#"><i></i></a></td>'


def test_words_the_button_takes_from_its_row_are_the_items_own():
    """PG-39 (BSE): "Download ... for Change In The Office Of ... Transfer Agent" read as a button that transfers."""
    html = _rows(_named_after("Transfer of shares"), _named_after("Board meeting"), _named_after("Results"), head=HEAD)
    like = first_row.find(_press(2), html)["like"]
    assert like == {"tag": "a", "role": "", "controls": 1, "cells": 2, "lead": "Download PDF for"}
    # Recorded on the "Transfer" row: the item's word does not make every other button allowed.
    assert "risky" not in first_row.find(_press(1), html)["like"]
    # What the button itself says still counts, on either row.
    assert first_row.find(_press(2), _rows(_named_after("Board", "Delete"), _named_after("Results"), head=HEAD)) is None
    assert first_row.find(_press(1), _rows(_named_after("A", "Delete"), _named_after("B", "Delete"), head=HEAD))["like"]["risky"] is True
