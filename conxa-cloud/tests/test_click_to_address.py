"""A link click that picks "the run's item" becomes "open that item's address" (owner, 2026-12-08), and no copy
of the recorded words is left behind for the failed-run report to show."""

import json

from conxa_compile.editor.workflow_mutations import click_to_address, parameterize_click_text

RECORDED = "kndemo9970/provider_website"


def _doc(after="https://github.com/kndemo9970/Provider_Website", role="link"):
    click = {
        "action": "click",
        "intent": "interact_kndemo9970_provider_website",
        "tab": {"id": "tab_0"},
        "state": {"before": {"url": "https://github.com/"}, "after": {"url": after}},
        "identity_bundle": {
            "signals": [{"engine": "role", "selector": f'role=link[name="{RECORDED}"]'}],
            "fingerprint": {"role": role, "tag": "a" if role == "link" else "button", "inner_text": RECORDED},
        },
        "recovery": {"intent": "interact_kndemo9970_provider_website",
                     "anchors": [{"element": RECORDED, "relation": "target"}]},
    }
    return {"meta": {"version": 1}, "inputs": [], "skills": [{"steps": [click]}]}


def test_link_click_becomes_open_address():
    doc, changed = parameterize_click_text(_doc(), RECORDED, "repository", default=RECORDED)
    step = doc["skills"][0]["steps"][0]
    assert changed == 1
    assert step["action"] == "navigate"
    assert step["url"] == "https://github.com/{{repository}}"
    assert [i["id"] for i in doc["inputs"]] == ["repository"]


def test_a_button_or_an_unrelated_address_stays_a_click_and_keeps_no_recorded_words():
    for doc_in in (_doc(role="button"), _doc(after="https://github.com/settings")):
        doc, _ = parameterize_click_text(doc_in, RECORDED, "repository", default=RECORDED)
        step = doc["skills"][0]["steps"][0]
        assert step["action"] == "click"
        kept = {k: step[k] for k in ("intent", "recovery", "identity_bundle")}
        assert "kndemo9970" not in json.dumps(kept).lower()


def test_chat_swap_needs_a_recorded_address():
    import pytest

    doc, _ = parameterize_click_text(_doc(after="https://github.com/settings"), RECORDED, "repository", default=RECORDED)
    with pytest.raises(ValueError):
        click_to_address(doc, 0, "repository")
    doc["skills"][0]["steps"][0]["state"]["after"]["url"] = "https://github.com/kndemo9970/Provider_Website"
    assert click_to_address(doc, 0, "repository")["skills"][0]["steps"][0]["url"] == "https://github.com/{{repository}}"
