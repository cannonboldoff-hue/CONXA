"""EZ-65 / EZ-67: a button inside a dialog is not a row of a list; a click a model judged undoable is not flagged
"cannot be undone" by its words; the typed proof goes on the last step that cannot be undone, never an earlier opener."""
from conxa_compile.compiler.entity_binding import detect_entity_binding
from conxa_compile.conversation import answering, completion_checks


def _rows(n=3):
    return [f"<li class='Box-row'>Setting {k} Delete this repository kndemo/repo-1</li>" for k in range(n)]


def _event(dialog: bool) -> dict:
    rows = _rows()
    chain = [{"tag": "div", "classes": ["Overlay-footer"], "outer_html": "<div class='Overlay-footer'></div>"}]
    if dialog:
        chain.append({"tag": "dialog", "id": "confirm", "classes": ["Overlay"], "outer_html": "<dialog id='confirm' aria-modal='true'></dialog>"})
    chain += [{"tag": "li", "classes": ["Box-row"], "outer_html": rows[1]},
              {"tag": "ul", "classes": [], "outer_html": f"<ul>{''.join(rows)}</ul>"},
              {"tag": "div", "classes": [], "outer_html": ""}]
    return {"action": {"action": "click", "value": None}, "semantic": {"final_intent": "delete_repo"},
            "target": {"tag": "button", "inner_text": "Delete this repository"}, "ancestors": chain}


def test_a_button_in_a_dialog_is_not_tied_to_the_row_the_dialog_sits_in():
    assert detect_entity_binding(_event(dialog=False), destructive=True) is not None  # the same chain without the dialog still binds
    assert detect_entity_binding(_event(dialog=True), destructive=True) is None


def _step(consequence, destructive, checks=None):
    return {"action": {"action": "click"}, "consequence": consequence, "identity_bundle": {"destructive": destructive},
            "validation": {"assertions": [], "effect": {"kind": "delete", "checks": checks or [
                {"id": "c2", "rung": "completed", "witness": "renderer", "role": "veto",
                 "probe": {"type": "failure_signal", "scope": "new_since_baseline"}, "plain": "no error"}]}}}


def test_typed_proof_goes_only_to_the_last_step_that_cannot_be_undone():
    doc = {"inputs": [], "skills": [{"steps": [_step("irreversible", True), _step("irreversible", True), _step("irreversible", True)]}]}
    q = {"kind": "done_when", "choices": []}
    ops, _ = answering.plan_answer(q, {"selected": [], "custom_text": "was successfully deleted"}, doc)
    typed = [op for op in ops if op.get("op") == "add_typed_proof"]
    assert len(typed) == 1 and typed[0]["step_key"] == completion_checks.irreversible_without_proof(doc)[-1]


def test_a_step_not_flagged_cannot_be_undone_is_never_asked_for_proof():
    doc = {"inputs": [], "skills": [{"steps": [_step("reversible", False), _step("irreversible", True)]}]}
    assert completion_checks.irreversible_without_proof(doc) == [completion_checks.irreversible_without_proof(doc)[-1]]
    assert len(completion_checks.irreversible_without_proof(doc)) == 1


# EZ-69: GitHub's Danger Zone is 3 rows; the hidden delete dialog (its title names the repo) sits inside the delete row.
_REPO = "kndemo/repo-1"


def _danger_rows() -> list[str]:
    dialog = (f"<dialog-helper><dialog id='d' aria-modal='true'><h1>Delete {_REPO}</h1>"
              "<button>I want to delete this repository</button></dialog></dialog-helper>")
    return [f"<li class='Box-row d-flex'><div>Transfer ownership</div><button>Transfer</button></li>",
            f"<li class='Box-row d-flex'><div>Archive this repository</div><button>Archive</button></li>",
            f"<li class='Box-row d-flex'><div>Delete this repository</div><form><button>Delete this repository</button>{dialog}</form></li>"]


def _danger_chain(target_html: str, inside_dialog: bool) -> list[dict]:
    rows = _danger_rows()
    chain = [{"tag": "form", "classes": [], "outer_html": "<form></form>"}]
    if inside_dialog:
        chain = [{"tag": "dialog-helper", "classes": [], "outer_html": "<dialog-helper></dialog-helper>"},
                 {"tag": "dialog", "id": "d", "classes": [], "outer_html": "<dialog id='d' aria-modal='true'></dialog>"}] + chain
    return chain + [{"tag": "li", "classes": ["Box-row", "d-flex"], "outer_html": rows[2]},
                    {"tag": "ul", "classes": [], "outer_html": f"<ul>{''.join(rows)}</ul>"},
                    {"tag": "div", "classes": [], "outer_html": ""}]


def _danger_event(text: str, inside_dialog: bool) -> dict:
    return {"action": {"action": "click", "value": None}, "semantic": {"final_intent": "delete_repo"},
            "target": {"tag": "button", "inner_text": text}, "ancestors": _danger_chain(text, inside_dialog)}


def test_a_name_only_a_hidden_dialog_shows_never_names_a_row_ez69():
    typed = [_REPO]
    opener = _danger_event("Delete this repository", inside_dialog=False)
    dom = f"<html><body><ul>{''.join(_danger_rows())}</ul></body></html>"
    assert detect_entity_binding(opener, destructive=True, typed_before=typed, dom_html=dom) is None
    assert detect_entity_binding(opener, destructive=True, typed_before=typed) is None


def test_a_dialog_button_nested_in_a_row_gets_no_searched_row_binding_ez69():
    for text in ("I want to delete this repository", "Delete this repository"):
        assert detect_entity_binding(_danger_event(text, inside_dialog=True), destructive=True, typed_before=[_REPO]) is None


def test_a_visible_name_still_names_its_row_ez69():
    rows = [f"<li class='Box-row'>{n} <button>Delete</button></li>" for n in ("alpha-repo", "beta-repo", "gamma-repo")]
    ev = {"action": {"action": "click", "value": None}, "semantic": {}, "target": {"tag": "button", "inner_text": "Delete"},
          "ancestors": [{"tag": "li", "classes": ["Box-row"], "outer_html": rows[1]},
                        {"tag": "ul", "classes": [], "outer_html": f"<ul>{''.join(rows)}</ul>"}]}
    found = detect_entity_binding(ev, destructive=True, typed_before=["beta-repo"])
    assert found is not None and found.identifier == "beta-repo"
