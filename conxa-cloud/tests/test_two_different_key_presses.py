"""EZ-55: Enter then Escape in the same box are two presses; one press twice is still one."""

from __future__ import annotations

import json

from conxa_compile.compiler.step_anchors import clean_steps


def _press(seq: int, key: str) -> dict:
    return {"action": {"action": "keyboard_shortcut", "value": json.dumps({"key": key, "modifiers": {"ctrl": False}})},
            "target": {"tag": "input", "role": "combobox"}, "selectors": {"css": "input"},
            "extras": {"sequence": seq, "element_ref": "e1"}}


def test_enter_then_escape_in_one_box_both_stay_steps():
    out = clean_steps([_press(1, "Enter"), _press(2, "Escape")])
    assert [json.loads(e["action"]["value"])["key"] for e in out] == ["Enter", "Escape"]


def test_the_same_key_twice_in_a_row_is_still_one_step():
    assert len(clean_steps([_press(1, "Enter"), _press(2, "Enter")])) == 1
