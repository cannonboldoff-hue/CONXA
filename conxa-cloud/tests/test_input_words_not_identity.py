"""Words the run is given ("Maria Lopez") change every run, so they never stay in how an element is found: a deal page
headed "Deal for Maria Lopez" is headed with another name next time, and the step could not find its own dropdown."""

from types import SimpleNamespace

from conxa_compile.compiler.content_free_identity import strip_input_words


def _step(heading, anchors, tag="select", inner="Starter plan Team plan"):
    fp = SimpleNamespace(section_heading=heading, anchor_phrases=anchors, data_testid="", element_id="", name="",
                         inner_text=inner, aria_label="", title="", alt="", role="combobox", tag=tag)
    return SimpleNamespace(identity_bundle=SimpleNamespace(fingerprint=fp))


def test_a_heading_and_nearby_words_that_hold_a_typed_value_are_dropped():
    step = _step("Deal for Maria Lopez", ["Customers Help desk", "Deal for Maria Lopez"])
    strip_input_words(step, ["Maria Lopez", "maria@example.com"])
    fp = step.identity_bundle.fingerprint
    assert fp.section_heading == "" and fp.anchor_phrases == ["Customers Help desk"]


def test_other_words_and_short_values_are_kept():
    step = _step("Won deals", ["Deal stage"])
    strip_input_words(step, ["Won", "al"])
    fp = step.identity_bundle.fingerprint
    assert fp.section_heading == "" and fp.anchor_phrases == ["Deal stage"]
    step = _step("Deals", ["Deal stage"])
    strip_input_words(step, ["al"])
    assert step.identity_bundle.fingerprint.section_heading == "Deals"


def test_a_download_row_sends_the_file_name_not_its_one_off_address():
    """The address of a downloaded file is random each time ("blob:..."): no model needs it, and it stopped the practice
    demo's stored answers from ever lining up."""
    import json

    from conxa_compile.conversation.timeline_understanding import build_input

    value = json.dumps({"url": "blob:https://x/0f3a-77", "suggested_filename": "orders.csv", "path": "C:/tmp/a1"})
    merged = [{"kind": "event", "row_ref": "r1", "action": "download_observed", "value": value}]
    assert build_input(merged, "t", "", [])["rows"][0]["value"] == "orders.csv"
