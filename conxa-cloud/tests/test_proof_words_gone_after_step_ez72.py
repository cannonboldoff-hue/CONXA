"""EZ-72 / EZ-43: words a dialog showed after an earlier press, gone once a later press closes it, are never offered as
the proof of that later step (GitHub's delete box: "permanently remove" is in the warning, not on the page after Delete)."""

from __future__ import annotations

import pytest

import conxa_core.storage.session_events as se
import conxa_core.storage.snapshots as sn
from conxa_compile.conversation import completion_checks

from tests.test_compile_clarify import _doc, _step


def _recording(monkeypatch, last_page: str):
    def ev(seq, action, snap):
        return {"action": {"action": action}, "page": {"url": "https://git.test/settings"}, "extras": {"sequence": seq},
                "snapshot": {"dom_hash": snap}}

    events = [ev(1, "click", "closed"), ev(2, "click", "warning"), ev(3, "click", "last")]
    pages = {"closed": "<button>Delete this repository</button>",
             "warning": "<div role=dialog>This will permanently remove the repository</div>", "last": last_page}
    monkeypatch.setattr(se, "read_session_events", lambda _s: events)
    monkeypatch.setattr(sn, "read_dom_snapshot", lambda _s, h: pages.get(h))
    steps = [_step("click", "open", source_event=1), _step("click", "want_delete", source_event=2),
             _step("click", "delete", source_event=3)]
    doc = _doc(steps)
    doc["meta"]["source_session_id"] = "s72"
    return doc, steps


def _offered(doc, step, words):
    return completion_checks._offerable(doc, step, {"type": "text_present", "target": words, "required": False}, {})


def test_words_gone_after_the_step_are_not_offered(monkeypatch):
    doc, steps = _recording(monkeypatch, "<h1>Your repositories</h1>")
    assert _offered(doc, steps[2], "permanently remove") is False


def test_the_step_that_brought_them_up_still_offers_them(monkeypatch):
    doc, steps = _recording(monkeypatch, "<h1>Your repositories</h1>")
    assert _offered(doc, steps[1], "permanently remove") is True


def test_words_that_stay_on_the_page_after_a_later_step_are_still_offered(monkeypatch):
    doc, steps = _recording(monkeypatch, "<p>This will permanently remove the repository</p>")
    assert _offered(doc, steps[2], "permanently remove") is True


@pytest.mark.parametrize("session", ["", "s72"])
def test_no_recording_to_read_keeps_the_offer(monkeypatch, session):
    doc, steps = _recording(monkeypatch, "<h1>Your repositories</h1>")
    doc["meta"]["source_session_id"] = session
    monkeypatch.setattr(se, "read_session_events", lambda _s: [])
    assert _offered(doc, steps[2], "permanently remove") is True


def test_a_saved_page_that_cannot_be_read_keeps_the_offer(monkeypatch):
    doc, steps = _recording(monkeypatch, None)
    assert _offered(doc, steps[2], "permanently remove") is True
