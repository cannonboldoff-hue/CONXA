"""A <label> wrapped around a drop-down holds the choices too; the input is named by the caption alone."""
from conxa_compile.compiler.input_binding import derive_input_binding


def test_a_wrapped_dropdown_is_named_by_its_caption_not_its_choices():
    ev = {"action": {"action": "select", "value": "Urgent"}, "semantic": {},
          "target": {"tag": "select", "label_text": "Priority Choose… Low Urgent", "inner_text": "Choose…\nLow\nUrgent"}}
    assert derive_input_binding(ev, {})[1] == "priority"


def test_the_dropdown_group_is_named_without_its_choices_too():
    from conxa_compile.compiler.choice import _group_name

    cc = {"group_label": "Priority Choose… Low Urgent", "options": [{"label": t} for t in ("Choose…", "Low", "Urgent")]}
    assert _group_name(cc) == "priority"


def test_a_practice_recording_is_recognised_by_its_start_address():
    from conxa_compile.practice import replay

    assert replay.demo_for("https://www.conxa.in/practice/helpdesk/inbox") == "support"
    assert replay.demo_for("https://app.example.com/inbox") is None
