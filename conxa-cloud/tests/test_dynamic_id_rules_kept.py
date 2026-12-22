"""MD-04 review: the one whole-path rule for ids (selector_filters.is_dynamic_id) is not widened. A calendar that was recorded
under a made-up id is handled where it is run (runtime/app/handlers.js::_calendarPart), never by accepting more selectors or
by changing the form-field hash."""

from __future__ import annotations

import pytest

from conxa_compile.compiler.identity_bundle import generate_deterministic_signals
from conxa_compile.compiler.selector_filters import is_dynamic_id, selector_passes_filters


@pytest.mark.parametrize("path", [
    "#root > div:nth-of-type(2) > button",
    "#root > div.css-1x2y3z > button",
])
def test_a_path_under_a_wrapper_id_with_a_position_or_a_build_class_is_still_refused(path):
    assert is_dynamic_id(path) and not selector_passes_filters(path)
    ev = {"target": {"tag": "button", "role": "button", "inner_text": "Edit"}, "semantic": {}, "selectors": {"css": path}}
    assert not any(s.engine == "css-id" and s.selector == path for s in generate_deterministic_signals(ev, None))


@pytest.mark.parametrize("steady", ["#q12", "#row15", "#tab10", "#gb70", "#email"])
def test_ids_with_two_digits_are_not_read_as_made_up(steady):
    assert not is_dynamic_id(steady)
