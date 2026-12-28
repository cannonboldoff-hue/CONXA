"""Tidying the cells of a list: only changes that cannot alter meaning, never a secret, and a batch keeps the
tidying it started with."""

from __future__ import annotations

from pathlib import Path

import pytest

from conxa_compile.running import list_clean, run_list

PAN = {"name": "pan", "label": "PAN"}
GSTIN = {"name": "client_gstin"}
EMAIL = {"name": "email"}
PHONE = {"name": "mobile"}
ID = {"name": "invoice_number"}
SECRET = {"name": "password", "sensitive": True}


@pytest.mark.parametrize("field,raw,want", [
    (PAN, " abcde 1234-f ", "ABCDE1234F"),
    (GSTIN, "27 abcde1234f1z5", "27ABCDE1234F1Z5"),
    (EMAIL, " mailto:Ram@Firm.IN ", "ram@firm.in"),
    (PHONE, "(98765) 432-10", "9876543210"),
    (ID, "1234.0", "1234"),
    (ID, "INV-1.0", "INV-1.0"),   # not only digits: could be a real code, left alone
    ({"name": "note"}, "a​  b c", "a b c"),
    (None, "  x  ", "x"),
])
def test_tidy_makes_only_safe_changes(field, raw, want):
    assert list_clean.tidy(raw, field) == want


def test_a_secret_is_never_touched():
    assert list_clean.tidy("  Pa ss​ ", SECRET) == "  Pa ss​ "


@pytest.mark.parametrize("field,value,fragment", [
    (PAN, "ABCDE1234", "PAN"), (GSTIN, "27ABCDE1234F1", "GSTIN"), (EMAIL, "ram.firm.in", "email"),
    (PHONE, "123", "phone"), (ID, "1.2E+11", "Excel"), ({"name": "x", "pattern": r"^\d{6}$"}, "12", "form"),
])
def test_problem_says_why_in_plain_words(field, value, fragment):
    assert fragment in list_clean.problem(value, field)


@pytest.mark.parametrize("field,value", [(PAN, "ABCDE1234F"), (GSTIN, "27ABCDE1234F1Z5"), (EMAIL, "a@b.in"),
                                         (PHONE, "+919876543210"), (ID, "1234"), (SECRET, "x"), ({"name": "x"}, "")])
def test_a_good_value_has_no_problem(field, value):
    assert list_clean.problem(value, field) is None


def test_a_bad_pattern_does_not_stop_a_list():
    assert list_clean.problem("a", {"name": "x", "pattern": "("}) is None


def test_values_tidies_before_it_reads_and_an_invisible_cell_counts_as_empty():
    fields = run_list.field_defs([PAN, {"name": "note", "optional": True}])
    row = {"P": " abcde1234f ", "N": "​ "}
    assert run_list.values(row, {"pan": "P", "note": "N"}, None, fields) == {"pan": "ABCDE1234F"}


def test_check_counts_an_invisible_cell_as_missing():
    assert run_list.check([{"P": "​"}], {"pan": "P"}, [PAN]) == [{"row": 1, "missing": ["PAN"]}]


def test_a_batch_tidies_each_row_the_way_it_started(tmp_path):
    f = tmp_path / "c.csv"
    f.write_text("P\n abcde1234f \n", encoding="utf-8")
    batch = run_list.open_batch(tmp_path / "s", f, "w", "k", {"pan": "P"}, inputs=[PAN])
    seen = []
    batch.step(lambda v: seen.append(v) or {"ok": True})
    assert seen == [{"pan": "ABCDE1234F"}]
    again = run_list.open_batch(tmp_path / "s", f, "w", "k", {"pan": "P"}, inputs=[{"name": "pan", "sensitive": True}])
    assert again.data["fields"] == {"pan": {"name": "pan", "label": "PAN"}}


# ── Phase 2: say why a row cannot run; leave rows out; type a value in ──

def test_check_says_which_field_is_wrong_and_why():
    got = run_list.check([{"P": "ABCDE123"}], {"pan": "P"}, [PAN])
    assert got[0]["row"] == 1 and got[0]["missing"] == []
    assert got[0]["invalid"][0]["label"] == "PAN" and "PAN" in got[0]["invalid"][0]["reason"]


def test_a_row_left_out_is_not_checked_and_a_typed_value_replaces_the_cell():
    rows = [{"P": "bad"}, {"P": "ABCDE1234F"}, {"P": "worse"}]
    assert [p["row"] for p in run_list.check(rows, {"pan": "P"}, [PAN])] == [1, 3]
    assert [p["row"] for p in run_list.check(rows, {"pan": "P"}, [PAN], skip={1})] == [3]
    assert run_list.check(rows, {"pan": "P"}, [PAN], skip={1}, overrides={"3": {"pan": " fghij 5678k "}}) == []


def test_a_typed_value_fills_a_field_with_no_column():
    assert run_list.check([{"X": "1"}], {}, [PAN], overrides={"1": {"pan": "ABCDE1234F"}}) == []


def test_tidied_counts_changes_and_never_shows_a_secret():
    rows = [{"P": " abcde1234f", "W": " pw "}, {"P": "ABCDE1234F", "W": "x"}]
    got = run_list.tidied(rows, {"pan": "P", "password": "W"}, [PAN, SECRET])
    assert got["cells"] == 1 and got["examples"] == [{"row": 1, "label": "PAN", "from": " abcde1234f", "to": "ABCDE1234F"}]


def _list(tmp_path, n=4):
    f = tmp_path / "c.csv"
    f.write_text("P\n" + "".join(f"ABCDE123{i}F\n" for i in range(n)), encoding="utf-8")
    return f


def test_left_out_rows_are_never_run_and_are_marked_in_the_results(tmp_path):
    f = _list(tmp_path)
    batch = run_list.open_batch(tmp_path / "s", f, "w", "k", {"pan": "P"}, inputs=[PAN], skip={2, 3})
    seen = []
    while batch.step(lambda v: seen.append(v) or {"ok": True})["remaining"] > 0:
        pass
    assert [v["pan"] for v in seen] == ["ABCDE1230F", "ABCDE1233F"]
    summary = batch.summary()
    assert summary["skipped"] == 2 and summary["done"] == 2
    assert Path(summary["results_path"]).read_text(encoding="utf-8-sig").count("left out by you") == 2


def test_a_typed_value_is_what_the_row_runs_with(tmp_path):
    f = _list(tmp_path, 1)
    batch = run_list.open_batch(tmp_path / "s", f, "w", "k", {"pan": "P"}, inputs=[PAN], overrides={"1": {"pan": "zzzzz9999z"}})
    seen = []
    batch.step(lambda v: seen.append(v) or {"ok": True})
    assert seen == [{"pan": "ZZZZZ9999Z"}]


def test_reopening_puts_a_row_back_unless_it_already_started(tmp_path):
    f = _list(tmp_path, 3)
    first = run_list.open_batch(tmp_path / "s", f, "w", "k", {"pan": "P"}, inputs=[PAN], skip={2, 3})
    first.step(lambda v: {"ok": True})   # row 1 runs
    again = run_list.open_batch(tmp_path / "s", f, "w", "k", {"pan": "P"}, inputs=[PAN], skip={3})
    assert again.data["rows"]["1"]["state"] == "done" and "2" not in again.data["rows"] and again.data["rows"]["3"]["state"] == "skipped"


def test_a_choice_for_a_row_that_does_not_exist_or_a_secret_is_dropped():
    from handler_parts import MyWorkflows as MyWorkflowsMixin

    rows = [{}, {}]
    skip, overrides = MyWorkflowsMixin._list_choices(
        {"skip_rows": [1, 9, 0, "2", True], "overrides": {"1": {"pan": "abc", "password": "hunter2", "nope": "x"},
                                                           "7": {"pan": "x"}, "x": {"pan": "y"}}},
        rows, [PAN, SECRET])
    assert skip == {1}
    assert overrides == {"1": {"pan": "abc"}}
