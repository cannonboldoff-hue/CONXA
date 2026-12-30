"""Running one workflow once per row of a spreadsheet: matched columns, every row checked first, one at a
time, never a finished row twice, and a stop when something is wrong for all of them."""

from __future__ import annotations

import csv
import json

from pathlib import Path

import pytest

from conxa_compile.running import run_list

INPUTS = [{"name": "invoice_number", "label": "Invoice number"}, {"name": "amount"},
          {"name": "password", "sensitive": True, "optional": True}, {"name": "note", "optional": True}]


def _csv(tmp_path, text, name="bills.csv"):
    p = tmp_path / name
    p.write_text(text, encoding="utf-8-sig")
    return p


def test_a_csv_and_an_excel_file_read_the_same(tmp_path):
    openpyxl = pytest.importorskip("openpyxl")
    import datetime as dt

    book = openpyxl.Workbook()
    for row in (["Invoice number", "amount", "due"], ["INV-1", 4200.0, dt.datetime(2026, 12, 5)], [None, None, None]):
        book.active.append(row)
    book.save(tmp_path / "bills.xlsx")
    text = _csv(tmp_path, "Invoice number;amount;due\nINV-1;4200;2026-12-05\n;;\n")

    want = (["Invoice number", "amount", "due"], [{"Invoice number": "INV-1", "amount": "4200", "due": "2026-12-05"}])
    assert run_list.read_table(tmp_path / "bills.xlsx") == want
    assert run_list.read_table(text) == want


def test_two_columns_with_one_name_are_refused(tmp_path):
    with pytest.raises(run_list.ListError):
        run_list.read_table(_csv(tmp_path, "a,a\n1,2\n"))


def test_columns_are_matched_by_name_first_and_the_model_may_fill_only_real_ones():
    headers = ["Invoice Number", "Total", "Password"]
    assert run_list.guess(headers, INPUTS) == {"invoice_number": "Invoice Number", "password": "Password"}
    assert run_list.read_match({"amount": "Total", "made_up": "Total", "note": "No such column"}, headers, INPUTS) == {"amount": "Total"}
    assert run_list.read_match("nonsense", headers, INPUTS) == {}


def test_the_model_sees_headers_and_a_few_rows_but_no_secret_column():
    rows = [{"Invoice": f"INV-{i}", "Password": f"ZZSECRET{i}"} for i in range(20)]
    sent = json.dumps(run_list.match_payload(["Invoice", "Password"], rows, INPUTS))
    assert "INV-2" in sent and "INV-3" not in sent and "ZZSECRET" not in sent and "Invoice number" in sent


def test_every_row_is_checked_before_anything_runs():
    rows = [{"n": "INV-1", "t": "5"}, {"n": "", "t": "6"}]
    assert run_list.check(rows, {"invoice_number": "n", "amount": "t"}, INPUTS) == [{"row": 2, "missing": ["Invoice number"]}]
    assert run_list.check(rows, {"invoice_number": "n"}, INPUTS)[0] == {"row": 1, "missing": ["amount"]}


def _batch(tmp_path, n=5, restart=False):
    p = tmp_path / "bills.csv"
    if not p.exists():
        _csv(tmp_path, "n\n" + "".join(f"INV-{i}\n" for i in range(n)))
    return run_list.open_batch(tmp_path / "state", p, "w", "pay", {"invoice_number": "n"}, restart=restart)


def test_a_row_that_started_is_never_run_again_even_if_conxa_closed(tmp_path):
    ran = []

    def crash(values):
        ran.append(values["invoice_number"])
        raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        _batch(tmp_path).step(crash)
    again = _batch(tmp_path)
    again.step(lambda v: ran.append(v["invoice_number"]) or {"ok": True, "message": "Done."})
    assert ran == ["INV-0", "INV-1"]
    assert again.summary()["unknown"] == [2] and again.summary()["done"] == 1   # the spreadsheet's own row number (T-UX-15)


def test_results_go_to_a_file_beside_the_list(tmp_path):
    b = _batch(tmp_path, 2)
    b.step(lambda v: {"ok": True, "message": "Done. Total=42\nmore"})
    b.step(lambda v: {"ok": False, "message": "=HYPERLINK(\"http://evil\")"})
    out = list(csv.DictReader((tmp_path / "bills - results.csv").open(encoding="utf-8-sig")))
    assert [(r["n"], r["Conxa result"]) for r in out] == [("INV-0", "finished"), ("INV-1", "did not finish")]
    assert out[0]["Conxa details"] == "Done. Total=42"
    assert out[1]["Conxa details"].startswith("'=")      # a page's words can never become a formula


@pytest.mark.parametrize("result,word", [({"ok": False, "message": "x", "signed_out": True}, "sign"),
                                         ({"ok": False, "message": "x", "ask": {}}, "question"),
                                         ({"ok": False, "message": "x", "kind": "ambiguous"}, "your choice"),
                                         ({"ok": False, "message": "x", "kind": "element_changed"}, "your choice"),
                                         ({"ok": False, "message": "x", "kind": "fault:network"}, "not answering"),
                                         ({"ok": False, "message": "x", "kind": "fault:rate_limited"}, "not answering")])
def test_the_list_stops_when_the_next_row_cannot_do_better(tmp_path, result, word):
    got = _batch(tmp_path).step(lambda v: result)
    assert word in got["stopped"] and got["remaining"] == 4   # the row that met it is never repeated


def test_three_failures_in_a_row_stop_the_list(tmp_path):
    b = _batch(tmp_path)
    got = [b.step(lambda v: {"ok": False, "message": "no"})["stopped"] for _ in range(3)]
    assert got[:2] == [None, None] and "3 rows in a row" in got[2]


def test_a_changed_file_is_a_new_list_and_a_finished_one_can_be_started_over(tmp_path):
    b = _batch(tmp_path, 1)
    b.step(lambda v: {"ok": True, "message": "Done."})
    assert _batch(tmp_path).summary()["remaining"] == 0
    assert _batch(tmp_path, restart=True).summary()["remaining"] == 1
    _csv(tmp_path, "n\nINV-9\n")
    with pytest.raises(run_list.ListError):
        b.step(lambda v: {"ok": True, "message": "Done."})


FLOW = {"workspace_id": "w", "skill": "pay", "name": "Pay", "inputs": INPUTS}


def _app(monkeypatch, tmp_path, replies):
    from conxa_compile.running import computer_runtime as cr
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    sent = []
    monkeypatch.setattr(cr, "home", lambda: tmp_path / "home")
    monkeypatch.setattr(cr, "prepare", lambda: (tmp_path / ".conxa", tmp_path / "data"))
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [FLOW])
    monkeypatch.setattr(cr, "call_tool", lambda *a: lambda tool, args: sent.append(args) or replies.pop(0))
    return MyWorkflowsMixin(), sent


def test_a_list_runs_row_by_row_from_the_app_and_remembers_the_column_match(monkeypatch, tmp_path):
    path = _csv(tmp_path, "Bill,Total\nINV-1,5\nINV-2,6\n")
    app, sent = _app(monkeypatch, tmp_path, [{"content": [{"type": "text", "text": "Done."}]}] * 2)
    who = {"path": str(path), "workspace_id": "w", "skill": "pay"}

    opened = app.cmd_list_open(who, "1")
    # No model: "Bill" and "Total" are known synonyms of the two fields.
    assert (opened["rows"], opened["match"], opened["headers"]) == (2, {"invoice_number": "Bill", "amount": "Total"}, ["Bill", "Total"])
    assert opened["how"] == {"invoice_number": "name", "amount": "name"}
    assert app.cmd_list_start({**who, "match": {"invoice_number": "Bill"}}, "2")["problems"][0] == {"row": 1, "missing": ["amount"]}
    assert sent == []   # a bad row anywhere means nothing runs

    match = {"invoice_number": "Bill", "amount": "Total"}
    batch = app.cmd_list_start({**who, "match": match}, "3")
    assert batch["remaining"] == 2 and sent == []
    app.cmd_list_step({"batch_id": batch["batch_id"]}, "4")
    assert app.cmd_list_step({"batch_id": batch["batch_id"]}, "5")["remaining"] == 0
    assert [s["inputs"] for s in sent] == [{"invoice_number": "INV-1", "amount": "5"}, {"invoice_number": "INV-2", "amount": "6"}]
    assert app.cmd_list_open(who, "6")["match"] == match and app.cmd_list_open(who, "7")["matched_by"] == "saved"


def test_a_sign_in_that_ran_out_is_seen_from_the_engines_reply():
    from conxa_compile.running import computer_runtime as cr

    reply = {"content": [{"type": "text", "text": "sign-in expired"}], "_meta": {"conxa/session_expired": {}}}
    assert cr.run_workflow(lambda *_: reply, "w", "pay", {})["signed_out"] is True


def _sign_in_never_finished():
    """What the engine answers when a row's sign-in window is closed: it waits, then fails."""
    said = lambda text, **extra: {"content": [{"type": "text", "text": text}], **extra}
    return [said("Authentication required", _meta={"conxa/awaiting_auth": {"run_id": "r_1", "apps": ["Salesforce"]}}),
            said(json.dumps({"state": "failed", "run_id": "r_1", "summary": "Authentication failed or was cancelled."}))]


def test_md_13_a_sign_in_that_was_not_finished_stops_the_list_and_names_it(tmp_path):
    from conxa_compile.running import computer_runtime as cr

    replies = _sign_in_never_finished()
    b = _batch(tmp_path)
    got = b.step(lambda v: cr.run_workflow(lambda *_: replies.pop(0), "w", "pay", v, ask=False))
    assert got["stopped"] and "sign in to Salesforce" in got["stopped"]
    assert got["remaining"] == 4   # the other rows wait for "continue"; this one is never run again


def test_md_13_a_sign_in_that_ran_out_names_the_application():
    from conxa_compile.running import computer_runtime as cr

    reply = {"content": [{"type": "text", "text": "sign-in expired"}],
             "_meta": {"conxa/session_expired": {"apps": [{"id": "a1", "name": "Salesforce"}]}}}
    assert cr.run_workflow(lambda *_: reply, "w", "pay", {}, ask=False)["apps"] == ["Salesforce"]


def test_md_13_a_list_row_says_it_is_waiting_for_a_sign_in(monkeypatch, tmp_path):
    from handlers import my_workflows

    events = []
    monkeypatch.setattr(my_workflows, "_emit_event", lambda _rid, **e: events.append(e))
    path = _csv(tmp_path, "Bill,Total\nINV-1,5\nINV-2,6\n")
    app, _ = _app(monkeypatch, tmp_path, _sign_in_never_finished())
    batch = app.cmd_list_start({"path": str(path), "workspace_id": "w", "skill": "pay",
                                "match": {"invoice_number": "Bill", "amount": "Total"}}, "1")
    got = app.cmd_list_step({"batch_id": batch["batch_id"], "log_id": "list-1"}, "2")
    waiting = [e["line"] for e in events if e.get("phase") == "run_log" and e["line"]["step"] == -1]
    assert waiting[0]["state"] == "needs_you" and "sign in to Salesforce" in waiting[0]["text"]
    assert "Salesforce" in got["stopped"] and got["remaining"] == 1


def test_the_ai_is_asked_about_columns_only_when_the_person_asks(monkeypatch, tmp_path):
    path = _csv(tmp_path, "Alpha,Beta\nINV-1,5\n")
    app, _ = _app(monkeypatch, tmp_path, [])
    asked = []
    app._ask_running_ai = lambda payload, task: asked.append(task) or {"invoice_number": "Alpha", "amount": "Beta", "x": "y"}
    who = {"path": str(path), "workspace_id": "w", "skill": "pay"}
    app.cmd_list_open(who, "1")
    assert asked == []
    got = app.cmd_list_suggest(who, "2")
    assert got["match"] == {"invoice_number": "Alpha", "amount": "Beta"} and got["how"] == {"invoice_number": "ai", "amount": "ai"}
    assert asked == ["run_list_match"]


def test_the_ai_is_not_asked_when_every_column_is_already_matched(monkeypatch, tmp_path):
    path = _csv(tmp_path, "Bill,Total\nINV-1,5\n")
    app, _ = _app(monkeypatch, tmp_path, [])
    app._ask_running_ai = lambda payload, task: pytest.fail("nothing was left to ask")
    got = app.cmd_list_suggest({"path": str(path), "workspace_id": "w", "skill": "pay"}, "1")
    assert got["match"] == {"invoice_number": "Bill", "amount": "Total"} and got["note"] == ""


def test_the_ai_sees_only_the_columns_code_could_not_match(monkeypatch, tmp_path):
    path = _csv(tmp_path, "Bill,Mystery,Password\nINV-1,5,hunter2\n")
    app, _ = _app(monkeypatch, tmp_path, [])
    sent = []
    app._ask_running_ai = lambda payload, task: sent.append(json.dumps(payload)) or {"amount": "Mystery"}
    got = app.cmd_list_suggest({"path": str(path), "workspace_id": "w", "skill": "pay"}, "1")
    assert got["match"]["amount"] == "Mystery" and got["match"]["invoice_number"] == "Bill"
    assert "INV-1" not in sent[0] and "hunter2" not in sent[0] and "Bill" not in sent[0]


def test_when_the_ai_is_down_the_person_still_gets_codes_own_guesses(monkeypatch, tmp_path):
    path = _csv(tmp_path, "Bill,Mystery\nINV-1,5\n")
    app, _ = _app(monkeypatch, tmp_path, [])

    def down(payload, task):
        raise RuntimeError("offline")

    app._ask_running_ai = down
    got = app.cmd_list_suggest({"path": str(path), "workspace_id": "w", "skill": "pay"}, "1")
    assert got["match"] == {"invoice_number": "Bill"} and "own guesses" in got["note"]


def test_an_ai_answer_that_does_not_fit_the_field_is_dropped(monkeypatch, tmp_path):
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    path = _csv(tmp_path, "Notes,Mystery\nhello,world\n")
    app, _ = _app(monkeypatch, tmp_path, [])
    app._ask_running_ai = lambda payload, task: {"pan": "Notes"}
    monkeypatch.setattr(MyWorkflowsMixin, "_list_target", lambda self, p: (
        {"workspace_id": "w", "skill": "pay", "inputs": [{"name": "pan", "label": "PAN"}]}, ["Notes", "Mystery"],
        [{"Notes": "hello", "Mystery": "world"}]))
    assert app.cmd_list_suggest({}, "1")["match"] == {}


def test_a_failure_about_one_rows_data_does_not_stop_the_list_at_once(tmp_path):
    b = _batch(tmp_path)
    for kind in ("fault:validation", "fault:duplicate"):
        got = b.step(lambda v, kind=kind: {"ok": False, "message": "no", "kind": kind})
        assert got["stopped"] is None, "one bad row is only that row's trouble"


# ── dates and numbers ──

@pytest.mark.parametrize("value,reading,want", [
    ("05/01/2026", {"kind": "date", "order": "DMY"}, "2026-01-05"),
    ("05/01/2026", {"kind": "date", "order": "MDY"}, "2026-05-01"),
    ("2026-01-05", {"kind": "date", "order": "YMD"}, "2026-01-05"),
    ("5.1.26", {"kind": "date", "order": "DMY"}, "2026-01-05"),
    ("1.234,56", {"kind": "number", "decimal": ",", "thousands": "."}, "1234.56"),
    ("1,234.56", {"kind": "number", "decimal": ".", "thousands": ","}, "1234.56"),
    ("12,5", {"kind": "number", "decimal": ",", "thousands": ""}, "12.5"),
    ("anything", {}, "anything"),
])
def test_a_value_is_read_the_way_the_file_writes_it(value, reading, want):
    assert run_list.normalize(value, reading) == want


@pytest.mark.parametrize("value,reading", [
    ("31/02/2026", {"kind": "date", "order": "DMY"}), ("tomorrow", {"kind": "date", "order": "DMY"}),
    ("13/13/2026", {"kind": "date", "order": "MDY"}), ("12 apples", {"kind": "number", "decimal": ".", "thousands": ","}),
])
def test_a_value_that_does_not_fit_its_reading_is_refused_not_guessed(value, reading):
    with pytest.raises(run_list.ListError):
        run_list.normalize(value, reading)


def test_code_decides_only_what_the_whole_column_proves():
    assert run_list.infer_reading(["13/01/2026", "05/02/2026"]) == {"kind": "date", "order": "DMY"}
    assert run_list.infer_reading(["01/13/2026", "05/02/2026"]) == {"kind": "date", "order": "MDY"}
    assert run_list.infer_reading(["2026-01-05"]) == {"kind": "date", "order": "YMD"}
    assert run_list.infer_reading(["05/01/2026", "06/02/2026"]) is None, "05/01 is 5 January or 1 May"
    assert run_list.infer_reading(["1.234,56", "2.000,5"]) == {"kind": "number", "decimal": ",", "thousands": "."}
    assert run_list.infer_reading(["12,5", "7"]) is None, "12,5 could be twelve and a half or twelve thousand five"
    assert run_list.infer_reading(["INV-1"]) is None


def test_the_model_is_only_asked_about_what_code_could_not_settle_and_never_about_a_secret():
    headers, rows = ["Due", "Amount", "Password"], [{"Due": "05/01/2026", "Amount": "7", "Password": "01/02/2003"}]
    fields = [{"name": "due"}, {"name": "amount"}, {"name": "pw", "sensitive": True}]
    match = {"due": "Due", "amount": "Amount", "pw": "Password"}
    ask = json.loads(run_list.readings_payload(headers, rows, match, fields)["user_text"])
    assert [f["field"] for f in ask["fields"]] == ["due"]
    assert run_list.readings_payload(headers, rows, match, fields, skip={"due"}) is None


def test_only_readings_code_knows_are_kept_from_the_model():
    fields = [{"name": "due"}, {"name": "amount"}]
    reply = {"due": {"kind": "date", "order": "DMY"}, "amount": {"kind": "number", "decimal": "!", "thousands": ""},
             "other": {"kind": "date", "order": "DMY"}, "x": "y"}
    assert run_list.read_readings(reply, fields) == {"due": {"kind": "date", "order": "DMY"}}


def test_the_check_names_every_row_whose_date_cannot_be_read_before_anything_runs(tmp_path):
    rows = [{"Due": "05/01/2026"}, {"Due": "31/02/2026"}, {"Due": "soon"}]
    problems = run_list.check(rows, {"due": "Due"}, [{"name": "due"}], {"due": {"kind": "date", "order": "DMY"}})
    assert [p["row"] for p in problems] == [2, 3] and "date" in problems[0]["unreadable"]


def test_a_confirmed_reading_is_what_every_row_is_given_and_is_part_of_the_lists_identity(tmp_path):
    path = _csv(tmp_path, "Due\n05/01/2026\n")
    reading = {"due": {"kind": "date", "order": "DMY"}}
    one = run_list.open_batch(tmp_path / "j", path, "w", "pay", {"due": "Due"}, readings=reading)
    other = run_list.open_batch(tmp_path / "j", path, "w", "pay", {"due": "Due"}, readings={"due": {"kind": "date", "order": "MDY"}})
    assert one.id != other.id, "the same file read two ways is two lists"
    seen = []
    one.step(lambda v: seen.append(v) or {"ok": True, "message": "Done."})
    assert seen == [{"due": "2026-01-05"}]


def test_a_row_with_more_values_than_columns_is_refused_not_cut(tmp_path):
    with pytest.raises(run_list.ListError, match="Row 2 has more values"):
        run_list.read_table(_csv(tmp_path, "Client,Amount\nAcme,Rs 4,85,000\n"))
    assert run_list.read_table(_csv(tmp_path, 'Client,Amount\nAcme,"Rs 4,85,000"\n'))[1] == [{"Client": "Acme", "Amount": "Rs 4,85,000"}]
    assert run_list.read_table(_csv(tmp_path, "Client,Amount,\nAcme,5,\n"))[1] == [{"Client": "Acme", "Amount": "5"}]


@pytest.mark.parametrize("value,decimal,thousands", [
    ("1,5", ".", ","), ("12,50", ".", ","), ("1.234,56", ".", ","), ("1.5", ",", "."), ("1,2,3", ".", ","),
])
def test_a_thousands_mark_out_of_place_is_never_just_deleted(value, decimal, thousands):
    with pytest.raises(run_list.ListError):
        run_list.normalize(value, {"kind": "number", "decimal": decimal, "thousands": thousands})


@pytest.mark.parametrize("value,decimal,thousands,want", [
    ("Rs 4,85,000", ".", ",", "485000"), ("₹1,49,999.50", ".", ",", "149999.50"), ("12,34,567", ".", ",", "1234567"),
    ("-1,000", ".", ",", "-1000"), ("1 234,5", ",", " ", "1234.5"),
])
def test_currency_marks_and_indian_grouping_are_read(value, decimal, thousands, want):
    assert run_list.normalize(value, {"kind": "number", "decimal": decimal, "thousands": thousands}) == want


def test_a_rupee_column_gets_a_reading_offered():
    assert run_list.infer_reading(["Rs 4,85,000.50", "Rs 900.00"]) == {"kind": "number", "decimal": ".", "thousands": ","}
    ask = run_list.readings_payload(["Amount"], [{"Amount": "Rs 4,85,000"}], {"amount": "Amount"}, [{"name": "amount"}])
    assert ask and "Rs 4,85,000" in ask["user_text"]


def test_the_results_file_runs_no_formula_from_the_list(tmp_path):
    path = _csv(tmp_path, 'A,B,C,D\n"=HYPERLINK(""http://evil"",""x"")",@SUM(1),-500,+91\n')
    batch = run_list.open_batch(tmp_path / "j", path, "w", "pay", {"a": "A"})
    batch.step(lambda v: {"ok": True, "message": "Done."})
    row = list(csv.reader((tmp_path / f"{path.stem} - results.csv").read_text(encoding="utf-8-sig").splitlines()))[1]
    assert row[:4] == ["'=HYPERLINK(\"http://evil\",\"x\")", "'@SUM(1)", "-500", "+91"]


def test_a_utf16_file_is_read_and_a_binary_one_refused(tmp_path):
    path = tmp_path / "u.tsv"
    path.write_bytes("Client\tAmount\nAcme\t5\n".encode("utf-16"))
    assert run_list.read_table(path)[0] == ["Client", "Amount"]
    path.write_bytes("Client\tAmount\nAcme\t5\n".encode("utf-16-le"))
    with pytest.raises(run_list.ListError, match="not a text list"):
        run_list.read_table(path)


def test_a_saved_match_still_holds_for_columns_that_are_still_there(monkeypatch, tmp_path):
    app, _ = _app(monkeypatch, tmp_path, [{"content": [{"type": "text", "text": "Done."}]}])
    first = _csv(tmp_path, "Bill,Total\nINV-1,5\n", "first.csv")
    who = {"workspace_id": "w", "skill": "pay"}
    app.cmd_list_start({**who, "path": str(first), "match": {"invoice_number": "Bill", "amount": "Total"}}, "1")

    # Next month: one column added and "Total" renamed to something close but not the same.
    second = _csv(tmp_path, "Bill,Extra,Grand Total\nINV-2,x,6\n", "second.csv")
    opened = app.cmd_list_open({**who, "path": str(second)}, "2")
    assert opened["match"] == {"invoice_number": "Bill", "amount": "Grand Total"}
    assert opened["how"] == {"invoice_number": "saved", "amount": "name"} and opened["matched_by"] == "names"


def test_a_date_that_reads_both_ways_is_read_in_the_order_the_workflow_was_recorded_in(tmp_path):
    """BUG-53: never from an earlier file's answer. What this file itself proves still wins."""
    from conxa_compile.running import computer_runtime as cr

    current = tmp_path / "skill-packs" / "w" / "_default" / "s" / "current"
    current.mkdir(parents=True)
    (current.parents[2] / "pack.json").write_text(json.dumps({"skills": ["s"]}), encoding="utf-8")
    (current / "manifest.json").write_text(json.dumps({"name": "Dates"}), encoding="utf-8")
    (current / "inputs.json").write_text(json.dumps({"inputs": [{"name": "date", "format": "date"}]}), encoding="utf-8")
    (current / "execution.json").write_text(json.dumps([
        {"type": "date_pick", "value": "{{date}}", "handler_hints": {"date_picker": {"display_format": "MM/DD/YYYY"}}},
    ]), encoding="utf-8")
    inputs = cr.installed_workflows(tmp_path)[0]["inputs"]
    assert inputs[0]["date_order"] == "MDY"

    both_ways = [{"d": "03/04/2026"}, {"d": "07/08/2025"}]
    assert run_list.guess_readings(both_ways, {"date": "d"}, inputs) == {"date": {"kind": "date", "order": "MDY"}}
    assert run_list.guess_readings([{"d": "25/12/2024"}], {"date": "d"}, inputs)["date"]["order"] == "DMY"
    assert run_list.guess_readings(both_ways, {"date": "d"}, [{"name": "date"}]) == {}   # nothing recorded: nothing guessed


def test_row_numbers_are_the_spreadsheets_own_even_past_empty_lines(tmp_path):
    csv_file = tmp_path / "gaps.csv"
    csv_file.write_text("n,t\nA,1\n\nB,2\n", encoding="utf-8")
    assert run_list.line_numbers(csv_file) == [2, 4]


def test_a_yes_to_the_list_answers_only_the_confirm_step_of_each_row():
    """T-BUG-37: a workflow that asks before a step failed on every row. The person's yes to the list now covers it;
    any other AI part still ends the row, and without the yes the question ends it as before."""
    from conxa_compile.running import computer_runtime as cr

    confirm = {"_meta": {cr._SPAN_META: {"step_index": 3, "allowed": [], "answer_schema": {
        "type": "object", "properties": {"confirmed": {"type": "boolean", "enum": [True]}}, "required": ["confirmed"]}}},
        "content": [{"type": "text", "text": "Execution paused at step 4 for an agent span"}]}
    done = {"content": [{"type": "text", "text": "Done. ok"}]}
    calls: list[dict] = []

    def call(_tool, args):
        calls.append(args)
        return done if "span_actions" in args else confirm

    assert cr.run_workflow(call, "w", "s", {}, ask=False, approved=True)["ok"] is True
    assert calls[1]["span_actions"] == {"3": {"kind": "done", "answer": {"confirmed": True}}} and calls[1]["resume_from"] == 3
    calls.clear()
    assert cr.run_workflow(call, "w", "s", {}, ask=False)["ok"] is False and len(calls) == 1


def test_results_in_a_shared_folder_never_replace_a_file_already_there(tmp_path):
    shared = tmp_path / "Downloads"
    shared.mkdir()
    other = shared / "bills - results.csv"
    other.write_text("someone else's", encoding="utf-8")
    path = _csv(tmp_path, "n\n1\n2\n", name="bills.csv")
    batch = run_list.open_batch(tmp_path / "j", path, "w", "pay", {"a": "n"}, results_dir=shared)
    batch.step(lambda v: {"ok": True, "message": "Done."})
    batch.step(lambda v: {"ok": True, "message": "Done."})
    assert other.read_text(encoding="utf-8") == "someone else's"
    # The second row rewrites this list's own file, not a third one.
    assert sorted(p.name for p in shared.iterdir()) == ["bills - results (2).csv", "bills - results.csv"]
    # Conxa's own folder keeps a copy too, whatever the person does with the one in Downloads.
    assert batch.journal.with_suffix(".csv").is_file()


def test_list_open_takes_the_persons_picks_and_says_which_file_it_is(monkeypatch, tmp_path):
    app, _ = _app(monkeypatch, tmp_path, [])
    app._ask_running_ai = lambda *a: pytest.fail("no model in the guided list")
    path = _csv(tmp_path, "Bill,Total,Remark\nINV-1,5,ok\n")
    who = {"path": str(path), "workspace_id": "w", "skill": "pay"}
    plain = app.cmd_list_open(who, "1")
    assert plain["match"]["amount"] == "Total"
    # "Total" was only a guess or a name; a pick for another field on a guessed column drops the guess.
    guessed = next((f for f, h in plain["how"].items() if h in ("similar", "values")), None)
    picked = app.cmd_list_open({**who, "match": {"note": "Remark"}}, "2")
    assert picked["match"]["note"] == "Remark" and picked["how"]["note"] == "saved"
    assert "note" not in app.cmd_list_open({**who, "match": {"note": ""}}, "3")["match"]
    assert guessed is None or guessed not in app.cmd_list_open({**who, "match": {"note": plain["match"][guessed]}}, "4")["match"]
    path.write_text("Bill,Total,Remark\nINV-2,6,ok\n", encoding="utf-8")
    assert app.cmd_list_open(who, "5")["sha"] != plain["sha"]


def test_a_pick_takes_a_column_away_from_a_guess(monkeypatch, tmp_path):
    from conxa_compile.running import list_match

    app, _ = _app(monkeypatch, tmp_path, [])
    monkeypatch.setattr(list_match, "code_match", lambda *a: ({"amount": "Total"}, {"amount": "values"}, False))
    path = _csv(tmp_path, "Bill,Total\nINV-1,5\n")
    got = app.cmd_list_open({"path": str(path), "workspace_id": "w", "skill": "pay", "match": {"invoice_number": "Total"}}, "1")
    assert got["match"] == {"invoice_number": "Total"} and got["how"] == {"invoice_number": "saved"}


def test_a_date_that_reads_both_ways_with_nothing_recorded_is_named_as_unclear(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr

    app, _ = _app(monkeypatch, tmp_path, [])
    app._ask_running_ai = lambda *a: pytest.fail("no model in the guided list")
    flow = {"workspace_id": "w", "skill": "pay", "name": "Pay", "inputs": [{"name": "date"}, {"name": "amount"}]}
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [flow])
    path = _csv(tmp_path, "date,amount\n03/04/2026,5\n07/08/2025,6\n")
    who = {"path": str(path), "workspace_id": "w", "skill": "pay"}
    got = app.cmd_list_open(who, "1")
    assert got["unclear"] == {"date": "date"} and "date" not in got["readings"]
    flow["inputs"][0]["date_order"] = "MDY"
    got = app.cmd_list_open(who, "2")
    assert got["unclear"] == {} and got["readings"]["date"] == {"kind": "date", "order": "MDY"}


def test_the_model_only_suggests_what_code_could_not_match(monkeypatch, tmp_path):
    from conxa_compile.running import chat_model

    app, _ = _app(monkeypatch, tmp_path, [])
    app._ask_running_ai = lambda *a: pytest.fail("columns never go to an AI service")
    asked = []
    monkeypatch.setattr(chat_model, "columns", lambda headers, row, fields: asked.append(headers) or {f["name"]: "Ref" for f in fields if f["name"] == "invoice_number"})
    path = _csv(tmp_path, "Ref,Amount,Password\nINV-1,5,x\n")
    who = {"path": str(path), "workspace_id": "w", "skill": "pay"}
    got = app.cmd_list_open(who, "1")
    assert got["match"]["invoice_number"] == "Ref" and got["how"]["invoice_number"] == "model"
    assert asked == [["Ref"]]   # only the column code could not match
    assert app.cmd_list_open({**who, "match": {"invoice_number": ""}}, "2")["how"].get("invoice_number") is None


def test_a_sheet_is_the_upload_when_the_workflow_takes_a_file_and_a_folder_is_one_row_each(tmp_path):
    from conxa_compile.running import run_files, run_list

    sheet = _csv(tmp_path, "a\n1\n")
    takes_file = {"inputs": [{"name": "document"}], "file_inputs": ["document"]}
    out, values = run_files.plan([str(sheet)], takes_file, {})
    assert "list" not in out and out["upload"] and values["document"] == str(sheet)
    assert run_files.plan([str(sheet)], {"inputs": [{"name": "amount"}]}, {})[0]["list"] == str(sheet)
    folder = tmp_path / "bills"
    folder.mkdir()
    for name in ("b, 2.pdf", "a.pdf", ".hidden"):
        (folder / name).write_text("x")
    found = run_files.folder_files(folder)
    count = len(found)
    path = run_files.folder_list(folder, run_files.folder_rows(found, "document", {"month": "May"}), tmp_path / "lists")
    headers, rows = run_list.read_table(Path(path))
    assert count == 2 and headers == ["document", "month", "File version"]
    assert [Path(r["document"]).name for r in rows] == ["a.pdf", "b, 2.pdf"] and rows[0]["month"] == "May"


def test_a_folder_that_cannot_be_used_says_why(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr
    from conxa_compile.running import run_list
    from handlers.run_chat_flow import RunChatMixin

    monkeypatch.setattr(cr, "home", lambda: tmp_path / "home")
    folder = tmp_path / "in"
    (folder / "inner").mkdir(parents=True)

    def ask(flow, inputs):
        reply = {"tool": "run", "workspace_id": "w", "skill": "up", "inputs": dict(inputs), "missing": []}
        RunChatMixin()._folder_runs(folder, flow, reply)
        return reply["files"]

    takes = {"inputs": [{"name": "document"}, {"name": "month"}], "file_inputs": ["document"]}
    assert "does not upload" in ask({"inputs": [{"name": "month"}], "file_inputs": []}, {})["note"]
    assert "more than one" in ask({"inputs": [{"name": "a"}, {"name": "b"}], "file_inputs": ["a", "b"]}, {})["note"]
    assert "month" in ask(takes, {})["note"]
    assert "no files" in ask(takes, {"month": "May"})["note"]
    (folder / "a.pdf").write_text("x")
    (folder / "Thumbs.db").write_text("x")
    got = ask(takes, {"month": "May"})
    assert got["rows"] == 1 and "inside" in got["note"]
    monkeypatch.setattr(run_list, "MAX_ROWS", 0)
    assert "at most" in ask(takes, {"month": "May"})["note"]


def _folder_app(monkeypatch, tmp_path, inputs, said=None):
    """A workflow that uploads ``document``, the chat model answering with ``said``, and every step counted."""
    from conxa_compile.running import chat_model
    from conxa_compile.running import computer_runtime as cr
    from handlers.run_chat_flow import RunChatMixin

    flow = {"workspace_id": "w", "skill": "up", "name": "Upload bill", "inputs": inputs,
            "file_inputs": ["document"], "ask_first": False}
    app, sent = _app(monkeypatch, tmp_path, [{"content": [{"type": "text", "text": "Done."}]}] * 20)
    monkeypatch.setattr(cr, "installed_workflows", lambda d: [flow])
    monkeypatch.setattr(chat_model, "answer", lambda message, flows: {"tool": "run", "workflow": 1, "inputs": said or {}, "sure": True})
    monkeypatch.setattr(chat_model, "columns", lambda *a: pytest.fail("nothing is guessed for Conxa's own list"))
    chat = RunChatMixin()
    chat._save_run_turn = lambda *a: lambda reply: "item"
    chat._running_ai = lambda: None

    def attach(*paths):
        return chat.cmd_run_chat({"message": "run Upload bill", "files": [str(p) for p in paths]}, "1")["reply"]

    def run_all(listed):
        who = {"path": listed, "workspace_id": "w", "skill": "up"}
        opened = app.cmd_list_open(who, "2")
        assert opened["from_folder"]
        batch = app.cmd_list_start({**who, "match": opened["match"]}, "3")
        assert batch["problems"] == []
        for _ in range(batch["remaining"]):
            app.cmd_list_step({"batch_id": batch["batch_id"]}, "4")
        ran = [Path(s["inputs"]["document"]).name for s in sent]
        sent.clear()
        return ran

    return attach, run_all


def test_a_folder_attached_again_never_sends_a_file_twice(monkeypatch, tmp_path):
    # An upload field whose name looks like a PAN field: the path is still typed exactly as it is.
    inputs = [{"name": "document", "label": "PAN card", "file": True}, {"name": "client", "optional": True}]
    attach, run_all = _folder_app(monkeypatch, tmp_path, inputs, {"client": "Sharma"})
    folder = tmp_path / "bills"
    folder.mkdir()
    for name in ("May  bill.pdf", "May bill.pdf"):
        (folder / name).write_text(name)
    reply = attach(folder)
    listed = reply["files"]["list"]
    assert Path(listed).read_text(encoding="utf-8-sig").count("Sharma") == 2   # an optional value is kept
    assert run_all(listed) == ["May  bill.pdf", "May bill.pdf"]   # two names that differ by one space

    again = attach(folder)["files"]
    assert "already tried" in again["note"] and "list" not in again
    (folder / "c.pdf").write_text("c")
    more = attach(folder)["files"]
    assert more["rows"] == 1 and "2 of these 3 files were already tried" in more["note"] and run_all(more["list"]) == ["c.pdf"]
    (folder / "c.pdf").write_text("c, corrected")
    assert run_all(attach(folder)["files"]["list"]) == ["c.pdf"]   # a changed file is a new one


def test_two_folder_lists_opened_before_either_ran_still_send_each_file_once(monkeypatch, tmp_path):
    attach, run_all = _folder_app(monkeypatch, tmp_path, [{"name": "document", "file": True}])
    folder = tmp_path / "bills"
    folder.mkdir()
    (folder / "a.pdf").write_text("a")
    first = attach(folder)["files"]["list"]
    (folder / "b.pdf").write_text("b")
    second = attach(folder)["files"]["list"]
    assert first != second   # the older list is not written over
    assert run_all(second) == ["a.pdf", "b.pdf"]
    assert run_all(first) == []


def test_a_spreadsheet_for_a_workflow_that_takes_a_file_waits_for_the_press(monkeypatch, tmp_path):   # owner, 2026-12-30
    attach, _ = _folder_app(monkeypatch, tmp_path, [{"name": "document", "file": True}])
    for name, waits in (("bills.xlsx", True), ("bills.CSV", True), ("bill.pdf", False)):
        (tmp_path / name).write_text("x", encoding="utf-8")
        reply = attach(tmp_path / name)
        assert reply["inputs"]["document"].endswith(name) and reply["missing"] == []   # the card is filled
        assert bool(reply.get("overrode")) is waits, name


def test_a_password_said_in_chat_is_used_and_a_missing_file_uses_nothing(monkeypatch, tmp_path):
    inputs = [{"name": "document", "file": True}, {"name": "password", "sensitive": True}]
    attach, run_all = _folder_app(monkeypatch, tmp_path, inputs, {"password": "hunter2"})
    folder = tmp_path / "bills"
    folder.mkdir()
    (folder / "a.pdf").write_text("a")
    reply = attach(folder / "a.pdf", tmp_path / "gone.pdf")
    assert "gone.pdf" in reply["files"]["note"] and "upload" not in reply["files"] and "document" not in reply["inputs"]
    assert reply["keep"] == [str(folder / "a.pdf")]
    assert run_all(attach(folder)["files"]["list"]) == ["a.pdf"]


def test_starting_over_does_not_forget_and_other_details_are_said(monkeypatch, tmp_path):
    said = {"client": "Sharma"}
    attach, run_all = _folder_app(monkeypatch, tmp_path, [{"name": "document", "file": True}, {"name": "client", "optional": True}], said)
    folder = tmp_path / "bills"
    folder.mkdir()
    (folder / "a.pdf").write_text("a")
    listed = attach(folder)["files"]["list"]
    run_all(listed)
    run_list.open_batch(tmp_path / "home" / "lists", Path(listed), "w", "up",
                        {"document": "document", "client": "client"}, restart=True)   # "Start over", then nothing run
    assert "already tried" in attach(folder)["files"]["note"]
    said.pop("client")
    assert "run before with other details" in attach(folder)["files"]["note"]


def test_a_changed_file_is_not_sent_and_a_folder_list_asks_nothing_about_its_own_columns(monkeypatch, tmp_path):
    attach, run_all = _folder_app(monkeypatch, tmp_path, [{"name": "document", "file": True}, {"name": "client", "optional": True}])
    folder = tmp_path / "bills"
    folder.mkdir()
    (folder / "a.pdf").write_text("a")
    (folder / "b.pdf").write_text("b")
    listed = attach(folder)["files"]["list"]
    from handler_parts import MyWorkflows

    opened = MyWorkflows().cmd_list_open({"path": listed, "workspace_id": "w", "skill": "up"}, "1")
    assert opened["headers"] == ["document"] and opened["matched_by"] == "saved"
    (folder / "a.pdf").write_text("a, corrected")
    assert run_all(listed) == ["b.pdf"]
    results = next((tmp_path / "Downloads").glob("bills - results*.csv")).read_text(encoding="utf-8-sig")
    assert "File version" not in results and "the file changed" in results
    assert run_all(attach(folder)["files"]["list"]) == ["a.pdf"]


def test_the_model_answer_is_dropped_when_unsure_or_claimed_twice(monkeypatch):
    from conxa_compile.running import chat_model

    class Fake:
        def candidates(self, text, labels):
            at = lambda value: (text.index(value), text.index(value) + len(value))
            return {"a": [(.9, *at("one"))], "b": [(.9, *at("two")), (.85, *at("one"))],
                    "c": [(.4, *at("two"))], "d": [(.9, *at("two"))], "e": [(.9, *at("six"))], "f": [(.9, *at("six"))]}

    monkeypatch.setattr(chat_model, "_loaded", lambda: Fake())
    got = chat_model.columns(["X", "Y", "Z"], {"X": "one", "Y": "two", "Z": "six"}, [{"name": n} for n in "abcdef"])
    assert got == {"a": "X", "d": "Y"}   # b: too close to call; c: too weak; e and f: one column


def test_a_folder_that_drops_stops_the_list_and_a_returned_file_can_run(monkeypatch, tmp_path):
    attach, run_all = _folder_app(monkeypatch, tmp_path, [{"name": "document", "file": True}])
    folder = tmp_path / "bills"
    folder.mkdir()
    (folder / "a.pdf").write_text("a")
    (folder / "b.pdf").write_text("b")
    listed = attach(folder)["files"]["list"]
    batch = lambda: run_list.open_batch(tmp_path / "home" / "lists", Path(listed), "w", "up", {"document": "document"})
    away = tmp_path / "away"
    folder.rename(away)
    got = batch().step(lambda v: pytest.fail("nothing to send"))
    assert "cannot reach the folder" in got["stopped"] and got["remaining"] == 2 and got["changed"] == 0
    away.rename(folder)
    (folder / "a.pdf").rename(tmp_path / "a.pdf")   # one file gone for a moment
    assert batch().step(lambda v: {"ok": True, "message": "Done."})["changed"] == 1
    (tmp_path / "a.pdf").rename(folder / "a.pdf")
    assert run_all(attach(folder)["files"]["list"]) == ["a.pdf"]


def test_the_results_file_holds_no_password(tmp_path):
    path = tmp_path / "people.csv"
    path.write_text("who,secret\nasha,Zed#41\n", encoding="utf-8")
    batch = run_list.open_batch(tmp_path / "j", path, "w", "s", {"user": "who", "pw": "secret"},
                                inputs=[{"name": "user"}, {"name": "pw", "sensitive": True}])
    batch.step(lambda values: {"ok": True})
    out = (tmp_path / "people - results.csv").read_text(encoding="utf-8-sig")
    assert "asha" in out and "Zed#41" not in out
