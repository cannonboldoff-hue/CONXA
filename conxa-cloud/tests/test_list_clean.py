"""Tidying the cells of a list: only changes that cannot alter meaning, never a secret, and a batch keeps the
tidying it started with."""

from __future__ import annotations

import pytest

from conxa_compile import list_clean, run_list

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
