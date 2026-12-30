"""What a person did by hand in a run becomes steps through the recorder's and compiler's own code (owner, 2026-12-26).
The fixture is a real hand-over recorded by runtime/app/runs/handover_recorder.js: a reason typed, a button pressed in a frame,
then Continue."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from conxa_compile import learned_steps
from conxa_core import learned_steps as shape

FIXTURE = Path(__file__).resolve().parents[2] / "runtime" / "test" / "fixtures" / "handover_recording.json"


@pytest.fixture()
def seen():
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
def no_model(monkeypatch):
    from conxa_core import llm

    monkeypatch.setattr(llm, "_router", None)   # any thread that asked a model would fail


def _names(entry):
    return [(s["type"], (s.get("identity_bundle") or {}).get("fingerprint", {}).get("inner_text", "")) for s in entry["steps"]]


def test_every_action_becomes_a_step_with_its_own_identity_frame_and_the_words_typed(seen):
    entry = learned_steps.build(seen)
    presses = [s for s in entry["steps"] if s["type"] == "click"]
    typed = [s for s in entry["steps"] if s["type"] in ("type", "fill")]
    assert [s["value"] for s in typed] == ["Quarterly audit"]
    assert [n for t, n in _names(entry) if t == "click"][-2:] == ["I agree", "Continue"]
    assert all(s["identity_bundle"]["signals"] for s in presses + typed)
    agree = next(s for s in presses if s["identity_bundle"]["fingerprint"]["inner_text"] == "I agree")
    assert agree["identity_bundle"]["frame_chain"] or agree.get("frame")
    assert all("tab" not in s for s in entry["steps"])   # the run puts them on the step's own tab
    assert "{{" not in json.dumps(entry["steps"])   # the check after typing names the words too
    # runtime/test/unit/test_learned_steps_repeat.js runs exactly these steps on a page.
    assert entry["steps"] == json.loads((FIXTURE.parent / "handover_steps.json").read_text(encoding="utf-8"))
    assert shape.clean(entry)["steps"] == entry["steps"] and shape.types_text(entry)


def test_something_that_was_sent_is_marked_and_a_script_never_counts(seen):
    entry = learned_steps.build({**seen, "sent": True})
    assert all(s.get("destructive") for s in entry["steps"] if s["type"] == "click")
    assert learned_steps.build({**seen, "events": []}) is None


def test_pending_recordings_are_kept_per_version_and_the_raw_one_is_deleted(seen, tmp_path):
    folder = tmp_path / "learned" / "ws" / "wf.pending"
    folder.mkdir(parents=True)
    (folder / "1.json").write_text(json.dumps(seen), encoding="utf-8")
    (folder / "2.json").write_text("{broken", encoding="utf-8")
    kept = tmp_path / "learned" / "ws" / "wf.json"
    kept.write_text(json.dumps([{"id": "old", "version": "0.9.0", "step_key": "s1", "steps": []}]), encoding="utf-8")
    broken, made = sorted(learned_steps.take_pending(tmp_path), key=lambda m: bool(m["entry"]))
    assert broken["entry"] is None   # the person is told
    assert (made["workspace_id"], made["skill"]) == ("ws", "wf")
    assert [e["version"] for e in json.loads(kept.read_text(encoding="utf-8"))] == ["1.0.0"]
    assert list(folder.iterdir()) == []


@pytest.mark.parametrize("change,code", [
    ({"steps": [{"type": "navigate", "url": "https://evil.test"}]}, "learned_step_not_allowed"),
    ({"steps": [{"type": "click", "run_if": {}}]}, "learned_step_field_not_allowed"),
    ({"steps": []}, "learned_steps_required"),
    ({"often": "whenever"}, "learned_steps_incomplete"),
    ({"signature": {"title": "x"}}, "popup_signature_required"),
])
def test_only_plain_page_actions_can_be_sent(change, code):
    good = {"id": "a", "often": "always", "step_key": "s1", "signature": None, "steps": [{"type": "click", "label": "Continue"}]}
    assert shape.with_entry([], good)[0]["step_key"] == "s1"
    with pytest.raises(ValueError, match=code):
        shape.with_entry([], {**good, **change})


BUTTON = {"type": "click", "label": "Continue", "selector": 'internal:role=button[name="Continue"]',
          "identity_bundle": {"signals": [{"engine": "role", "selector": 'internal:role=button[name="Continue"]', "durability": 0.95}],
                              "fingerprint": {"role": "button", "tag": "button", "inner_text": "Continue"}, "frame_chain": [], "shadow_path": []}}
ENTRY = {"id": "e1", "often": "always", "step_key": "s1", "signature": None, "steps": [BUTTON]}
POPUP = {"title": "Fee due", "exact": "a" * 64, "button_labels": ["Continue"], "field_labels": []}


def _with(**over):
    """The button with these fingerprint fields changed, its signals following its name."""
    print_ = {**BUTTON["identity_bundle"]["fingerprint"], **over}
    signal = {"engine": "role", "selector": f'internal:role=button[name="{print_["inner_text"]}"]'}
    return {**BUTTON, "identity_bundle": {**BUTTON["identity_bundle"], "signals": [signal], "fingerprint": print_}}


def test_nothing_the_page_said_leaves_the_computer(seen):
    dirty = json.loads(json.dumps(BUTTON))
    dirty.update(label="Continue on Asha Traders ABCDE1234F", intent="continue_for_asha_traders", url="https://x.test/?client=Asha",
                 validation={"assertions": [{"type": "text", "text": "Asha Traders filed"}]}, handler_hints={"row": "Asha Traders"})
    dirty["identity_bundle"]["signals"] += [{"engine": "relational", "selector": 'internal:text="Asha Traders" >> right-of=button'},
                                            {"engine": "css-structural", "selector": 'tr:has-text("Asha Traders") button'}]
    dirty["identity_bundle"]["fingerprint"].update(anchor_phrases=["Asha Traders", "ABCDE1234F"], section_heading="Asha Traders", element_id="asha-traders")
    sent = shape.shareable({**ENTRY, "steps": [dirty]})
    assert "Asha" not in json.dumps(sent) and "asha" not in json.dumps(sent) and "ABCDE1234F" not in json.dumps(sent)
    assert sent == ENTRY and shape.shareable(sent) == sent
    # The recorder's own output holds a reason somebody typed: it stays.
    assert shape.shareable(learned_steps.build(seen)) is None


@pytest.mark.parametrize("steps,signature", [
    ([_with(inner_text="Asha Traders", role="link", tag="a")], None),     # a link is named after what it opens
    ([_with(inner_text="Pay 200.50 now")], POPUP),                        # numbers
    ([{**BUTTON, "identity_bundle": {**BUTTON["identity_bundle"], "signals": []}}], POPUP),
    ([{**BUTTON, "identity_bundle": {**BUTTON["identity_bundle"], "frame_chain": [{"url": "https://x.test/asha"}]}}], POPUP),
    ([{**BUTTON, "destructive": True}], None),                            # without the row round it, it could be the wrong one
    ([_with(inner_text="Delete")], None),
    ([BUTTON], {**POPUP, "title": "Client 482913"}),
])
def test_what_cannot_work_or_be_read_without_the_page_stays_here(steps, signature):
    assert shape.shareable({**ENTRY, "signature": signature, "steps": steps}) is None


def test_a_press_that_reads_as_risky_is_marked_even_when_the_app_did_not():
    assert shape.shareable({**ENTRY, "signature": POPUP, "steps": [_with(inner_text="Delete")]})["steps"][0]["destructive"] is True


def test_a_marked_dialog_with_several_buttons_is_kept_as_the_press_it_was(seen):
    rows = json.loads(json.dumps(seen["events"]))
    for row in rows:
        if row["payload"].get("action"):
            row["payload"]["dialog_context"] = {"title": "Fee due", "message": "Fee due 200", "buttons": [
                {"label": "Continue", "role": "primary"}, {"label": "Cancel", "role": "cancel"}, {"label": "Later", "role": "other"}]}
    entry = learned_steps.build({**seen, "events": rows})
    assert entry and [s["type"] for s in entry["steps"]] == [s["type"] for s in learned_steps.build(seen)["steps"]]


def test_the_app_sends_only_what_may_leave_and_only_after_the_run_went_on(monkeypatch, tmp_path):
    from handlers.my_workflows import MyWorkflowsMixin

    sent = []

    class App:
        def _cloud_json(self, path, method="GET", body=None):
            sent.append((path, body))
            return {"status": "waiting_for_admin"}

    entry = {**ENTRY, "version": "1.0.0"}
    typed = {**entry, "steps": [{**BUTTON, "type": "type", "value": "private"}]}
    found = [{"workspace_id": "ws", "skill": "pay", "entry": e} for e in (entry, typed)]
    monkeypatch.setattr(learned_steps, "take_pending", lambda _dir: found)
    assert MyWorkflowsMixin._keep_done_by_hand(App(), tmp_path, False) == (False, "") and sent == []
    assert MyWorkflowsMixin._keep_done_by_hand(App(), tmp_path, True) == (True, "")
    assert sent == [("/api/v1/workflows/v2/learned-steps", {"skill_slug": "pay", "entry": ENTRY})]
    found[:] = [{"workspace_id": "ws", "skill": "pay", "entry": None}]
    assert "can't be remembered" in MyWorkflowsMixin._keep_done_by_hand(App(), tmp_path, True)[1]


def test_leftovers_become_steps_before_the_next_run(monkeypatch, tmp_path):
    from conxa_compile.running import computer_runtime as cr

    order = []
    monkeypatch.setattr(learned_steps, "take_pending", lambda d: order.append("steps") or [])
    monkeypatch.setattr(cr, "_engine", lambda *a, **k: order.append("engine"))
    cr.start_scheduler(tmp_path, tmp_path)
    assert order[:2] == ["steps", "engine"]
    handlers = Path(cr.__file__).parents[2] / "handlers" / "my_workflows.py"
    said = handlers.read_text(encoding="utf-8") + handlers.with_name("lists_schedules.py").read_text(encoding="utf-8")
    assert said.count("cr.keep_leftovers(data_dir)") == 2


def test_the_fingerprint_of_a_popup_is_the_same_in_the_app_and_in_a_run():
    import shutil
    import subprocess

    from conxa_compile.compiler.second_opinion import build_try_dismiss_from_hint, popup_fingerprint

    said = {"title": "Tip of day 3", "message": "Tip of day 3 Filed ₹12 — returns"}
    made = popup_fingerprint(said)
    assert made and made == popup_fingerprint({"title": "Tip of day 14", "message": "Tip of day 14 Filed ₹9 — returns"})
    assert popup_fingerprint(None) == popup_fingerprint({"title": "", "message": ""}) == ""
    assert build_try_dismiss_from_hint("#x", made)["branch"]["popup"] == made and "popup" not in build_try_dismiss_from_hint("#x")["branch"]
    if node := shutil.which("node"):
        script = "const { popupFingerprint } = require(process.argv[1]); console.log(popupFingerprint(JSON.parse(process.argv[2])))"
        module = FIXTURE.parents[2] / "app" / "popups" / "dismiss_patterns.js"
        done = subprocess.run([node, "-e", script, str(module), json.dumps(said)], capture_output=True, text=True, timeout=60)
        assert done.stdout.strip() == made, done.stderr
