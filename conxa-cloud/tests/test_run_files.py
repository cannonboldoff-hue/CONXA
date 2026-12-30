"""Files attached in a run chat: what code offers, what is read, and when a run may start by itself."""

import hashlib
import json

from conxa_compile.running import computer_runtime as cr
from conxa_compile.running import run_files

FLOW = {"inputs": [{"name": "pan"}, {"name": "returns"}, {"name": "password", "sensitive": True}], "file_inputs": ["returns"]}


def test_a_spreadsheet_is_a_list_few_files_are_read_and_many_are_only_paths():
    out, values = run_files.plan(["a.xlsx"], {**FLOW, "file_inputs": []}, {})
    assert out["list"] == "a.xlsx" and "read" not in out
    # a workflow that takes a file gets the spreadsheet as that file (owner, 2026-12-30)
    out, values = run_files.plan(["a.xlsx"], FLOW, {})
    assert "list" not in out and values["returns"] == "a.xlsx"
    out, values = run_files.plan(["a.pdf", "b.png"], FLOW, {})
    assert out["read"] and out["upload"] and json.loads(values["returns"]) == ["a.pdf", "b.png"]
    many = [f"{n}.pdf" for n in range(21)]
    out, values = run_files.plan(many, FLOW, {})
    assert "read" not in out and json.loads(values["returns"]) == many
    # two upload fields: no guessing which file goes where
    out, values = run_files.plan(["a.pdf"], {**FLOW, "file_inputs": ["returns", "pan"]}, {})
    assert "upload" not in out and values == {}


def test_only_the_fields_that_can_be_read_are_sent_and_files_that_disagree_fill_nothing(tmp_path):
    note = tmp_path / "note.txt"
    note.write_text("PAN ABCDE1234F", encoding="utf-8")
    sent = json.loads(run_files.payload(str(note), run_files.fields_to_read(FLOW))["user_text"])
    assert [f["name"] for f in sent["fields"]] == ["pan"] and "ABCDE1234F" in sent["file_text"]
    fields = [{"name": "pan"}]
    assert run_files.merge([{"pan": "A", "extra": "x"}, None], fields) == {"pan": "A"}
    assert run_files.merge([{"pan": "A"}, {"pan": "B"}], fields) == {}


def test_a_run_may_start_by_itself_only_when_every_step_is_known_to_be_undoable(tmp_path):
    path = tmp_path / "execution.json"
    assert cr._step_facts(path)["ask_first"]   # cannot be read: ask
    path.write_text(json.dumps([{"type": "click"}, {"type": "upload", "value": "{{returns}}"}]), encoding="utf-8")
    assert cr._step_facts(path) == {"file_inputs": ["returns"], "ask_first": False, "date_orders": {}, "confirm_goals": [],
                                    "steps_sha": hashlib.sha256(path.read_bytes()).hexdigest()}
    for step in ({"type": "if", "then": [{"type": "click", "destructive": True}]}, {"type": "agent_span"}, {"type": "call_workflow"}):
        path.write_text(json.dumps([step]), encoding="utf-8")
        assert cr._step_facts(path)["ask_first"], step
