""""A list given each time" on a recording that made the entry once, and input names taken from grey hints."""

from conxa_compile.compiler.step_key import step_keys
from conxa_compile.editor.workflow_mutations import make_table_loop
from handlers.compile_flow import _list_loop_op


def _step(action, before="", after="", **extra):
    return {"action": action, "state": {"before": {"url": before}, "after": {"url": after}},
            "identity_bundle": {"signals": [{"engine": "role", "selector": f"role=x[name=\"{action}{before}{after}\"]"}]},
            **extra}


def _doc():
    check = {"assertions": [{"type": "text_present", "target": "{{title}}", "required": True}]}
    steps = [
        _step("click", "https://a/issues", "https://a/issues/new"),
        _step("type", "https://a/issues/new", "https://a/issues/new", value="{{title}}", input_binding="title"),
        _step("click", "https://a/issues/new", "https://a/issues/1", validation=check),
        _step("scroll", "https://a/issues/1", "https://a/issues/1"),
    ]
    return {"meta": {"version": 1}, "inputs": [{"id": "title", "type": "text"}], "skills": [{"steps": steps}]}


def test_list_loop_covers_open_to_send_and_drops_the_single_input():
    doc = _doc()
    op = _list_loop_op(doc, "How many issues? A list of issues given each time")
    keys = step_keys(doc["skills"][0]["steps"])
    assert (op["from_step_key"], op["to_step_key"], op["name"]) == (keys[0], keys[2], "issues")
    out = make_table_loop(doc, op["from_step_key"], op["to_step_key"], op["columns"], input_name=op["name"])
    assert [i["id"] for i in out["inputs"]] == ["issues"]
    steps = out["skills"][0]["steps"]
    assert len(steps) == 1                       # the trailing scroll went inside the loop
    body = steps[0]["for_each"]["steps"]
    assert body[2]["validation"]["assertions"][0]["target"] == "{{row.title}}"


def test_input_name_from_a_grey_hint():
    from conxa_compile.compiler.input_binding import derive_input_binding
    from conxa_compile.policy.bundle import get_policy_bundle

    for hint, want in (("Add a title", "title"), ("Type your description here", "description")):
        ev = {"action": {"action": "type", "value": "x"}, "target": {"placeholder": hint}}
        _, name = derive_input_binding(ev, get_policy_bundle().data)
        assert name == want
