"""Matching columns to fields without a model: synonyms, close spelling, what is inside, one column per field,
and a plain warning when a chosen column looks wrong."""

from __future__ import annotations

from conxa_compile.running import list_match

PAN = {"name": "pan", "label": "PAN"}
GSTIN = {"name": "client_gstin", "label": "Client GSTIN"}
NAME = {"name": "client_name", "label": "Client name"}
EMAIL = {"name": "email"}
SECRET = {"name": "password", "sensitive": True}


def _rows(**cols):
    n = len(next(iter(cols.values())))
    return [{k: v[i] for k, v in cols.items()} for i in range(n)]


def test_a_known_synonym_is_high():
    got = list_match.suggest(["Name of Assessee", "Permanent Account Number"], [], [NAME, PAN])
    assert got["client_name"]["column"] == "Name of Assessee" and got["client_name"]["level"] == "high"
    assert got["pan"]["column"] == "Permanent Account Number" and got["pan"]["level"] == "high"


def test_a_near_spelling_is_a_guess_to_check():
    got = list_match.suggest(["Cleint Name"], [], [NAME])
    assert got["client_name"]["column"] == "Cleint Name" and got["client_name"]["level"] == "check"


def test_a_column_is_named_by_what_is_inside_it():
    rows = _rows(**{"Col C": ["abcde1234f", "FGHIJ5678K", " klmno9012p"], "Col D": ["27ABCDE1234F1Z5"] * 3})
    got = list_match.suggest(["Col C", "Col D"], rows, [PAN, GSTIN])
    assert got["pan"]["column"] == "Col C" and got["pan"]["how"] == "values" and got["pan"]["level"] == "check"
    assert got["client_gstin"]["column"] == "Col D"


def test_one_column_serves_one_field_and_taken_ones_are_left_alone():
    got = list_match.suggest(["PAN"], [], [PAN, {"name": "pan_number"}])
    assert len(got) == 1
    assert list_match.suggest(["PAN", "Mail"], [], [PAN, EMAIL], taken={"pan": "PAN"}) == {
        "email": {"column": "Mail", "score": 0.9, "how": "name", "level": "high"}}


def test_a_secret_field_is_matched_by_name_only_and_its_column_is_not_read():
    rows = _rows(**{"A": ["hunter2"] * 3})
    assert list_match.suggest(["A"], rows, [SECRET]) == {}


def test_nothing_is_suggested_when_nothing_fits():
    assert list_match.suggest(["Zebra", "Quux"], _rows(Zebra=["a"], Quux=["b"]), [PAN, EMAIL]) == {}


def test_a_column_that_does_not_look_right_gets_a_warning():
    rows = _rows(Notes=["hello", "world"], P=["ABCDE1234F", "FGHIJ5678K"])
    assert "does not look like" in list_match.warnings(rows, {"pan": "Notes"}, [PAN])["pan"]
    assert list_match.warnings(rows, {"pan": "P"}, [PAN]) == {}
    assert list_match.warnings(rows, {"password": "Notes"}, [SECRET]) == {}
