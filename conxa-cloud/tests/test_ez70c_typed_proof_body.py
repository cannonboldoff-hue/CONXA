"""EZ-70c: typed words can be the agreed proof of a step inside a popup option (a body address). EZ-82: a pre-ticked
"what you see" check uses only words from the clicked element's own label or row."""

from __future__ import annotations

from conxa_compile.conversation.completion_checks import irreversible_without_proof
from conxa_compile.editor.step_path import split_body_address
from conxa_compile.editor.proof_mutations import add_typed_proof


def _fork_doc() -> dict:
    option_step = {"action": "click", "semantic_description": "Click Delete", "consequence": "irreversible", "validation": {}}
    fork = {"action": "outcome_fork", "intent": "popup", "outcome_fork": {"states": [{
        "id": "s1", "policy": {"mode": "auto", "option_id": "yes", "author_approved": True},
        "options": [{"id": "yes", "role": "consequential", "steps": [option_step]}],
    }]}}
    return {"skills": [{"steps": [{"action": "click", "intent": "open", "validation": {"effect": {}}}, fork]}]}


def test_typed_words_become_a_confirmed_check_on_the_popup_option_step():
    doc = _fork_doc()
    address = irreversible_without_proof(doc)[0]
    parent, path = split_body_address(address)
    assert parent and path
    out = add_typed_proof(doc, 1, ["Deleted"], body_path=path)
    body = out["skills"][0]["steps"][1]["outcome_fork"]["states"][0]["options"][0]["steps"][0]
    checks = body["validation"]["effect"]["checks"]
    assert [c["probe"] for c in checks] == [{"type": "new_text", "words": ["deleted"]}]
    assert checks[0]["confirmed"] is True
    # the original document is not changed
    assert doc["skills"][0]["steps"][1]["outcome_fork"]["states"][0]["options"][0]["steps"][0]["validation"] == {}
