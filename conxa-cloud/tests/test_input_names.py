"""What a typed box or a choice is called (MD-06, MD-15, MD-16): the field's own words, never its example text,
its own value or a framework's internal id, and always a name a ``{{placeholder}}`` can hold."""

from __future__ import annotations

import pytest

from conxa_compile.compiler.choice import derive_choice
from conxa_compile.compiler.identity_bundle import _accessible_name
from conxa_compile.compiler.input_binding import derive_input_binding, input_name
from conxa_compile.editor.placeholder_grammar import is_valid_placeholder_id


def _bind(value: str, target: dict, input_type: str = "text"):
    return derive_input_binding(
        {"action": {"action": "type", "value": value}, "target": target, "semantic": {"input_type": input_type}}, {})


@pytest.mark.parametrize("text", ["92323", "2FA code", "Città", "हिंदी", "---", "Phone #", "1. Name"])
def test_a_name_is_a_valid_placeholder_or_nothing(text: str) -> None:
    assert input_name(text) == "" or is_valid_placeholder_id(input_name(text))


@pytest.mark.parametrize(("value", "target", "input_type", "expected"), [
    ("92323", {"label_text": "92323", "label_nearby": True, "id": "customfield_10075-field"}, "number", "number"),
    ("3", {"label_text": "3", "label_nearby": True}, "number", "number"),
    ("a@b.co", {"label_text": "Email", "label_nearby": True, "placeholder": "name@example.com"}, "text", "email"),
    ("x", {"placeholder": "DD/MM/YYYY", "label_text": "Start date"}, "text", "start_date"),
    ("x", {"label_text": "2FA code"}, "text", "field_2fa_code"),
    ("x", {"label_text": "हिंदी", "name": "city"}, "text", "city"),
    ("x", {"id": "_r_0_"}, "text", None),
])
def test_md_15_16_the_typed_input_is_named_by_words(value, target, input_type, expected) -> None:
    template, binding = _bind(value, target, input_type)
    assert binding == expected
    assert template == (f"{{{{{expected}}}}}" if expected else value)


@pytest.mark.parametrize("key", ["_R_ppfiv5ualtb_", ":r1:", "«r0»", "_r_3_"])
def test_md_06_a_frameworks_internal_id_never_names_a_choice(key: str) -> None:
    ev = {"action": {"value": "a"}, "choice_context": {"kind": "radio", "group_key": key,
                                                       "options": [{"value": "a", "label": "A"}, {"value": "b", "label": "B"}]}}
    assert derive_choice(ev)["input_binding"] == "choice"


def test_md_06_a_tied_label_beats_the_placeholder() -> None:
    box = {"tag": "input", "role": "combobox", "placeholder": "Select", "label_text": "Select Scheme"}
    assert _accessible_name({**box, "label_nearby": False}) == "Select Scheme"
    assert _accessible_name({**box, "label_tied": True}) == "Select Scheme"   # the same element as a built fingerprint
    assert _accessible_name({**box, "label_nearby": True}) == "Select"       # a guessed caption does not
