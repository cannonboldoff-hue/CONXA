"""The fix card's three sentences are templates: nothing a page showed can reach them."""

from __future__ import annotations

import base64
import json

import pytest
from fastapi.testclient import TestClient

from conxa_compile.plain_log import line_for
from conxa_core.config import settings
from conxa_core.step_words import step_title
from app.api import skillpack_storage
from app.main import app
from app.services import failure_types, failure_words

client = TestClient(app)


@pytest.fixture(autouse=True)
def _isolate(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")


def test_every_kind_has_three_sentences():
    kinds = {*failure_types._KINDS, "website_fault", "unknown"}
    assert kinds == set(failure_words.WORDS)
    for kind in kinds:
        row = {"ai_fix": {"first_step": 0, "last_step": 0, "base_version": "9", "failure": {"step_index": 0, "type": kind}}}
        out = failure_words.sentences("s", "k", row, "Ria")
        assert set(out) == {"what_broke", "why", "how_fixed"} and all(out.values())


def _snapshot(steps):
    skillpack_storage.write_release_snapshot("s", "k", "1.0.0", {"k/execution.json": json.dumps({"steps": steps}).encode()})


def test_no_page_text_can_reach_the_words():
    steps = [{"type": "click", "intent": i} for i in
             ("click_https://evil.example/x", "type_ravi@firm.in", "click_invoice_4251234")] + [{"type": "fill", "intent": "fill_secret"}]
    _snapshot(steps)
    for i in range(4):
        row = {"ai_fix": {"first_step": i, "last_step": i, "base_version": "1.0.0",
                          "failure": {"step_index": i, "type": "element_moved"}}}
        text = " ".join(failure_words.sentences("s", "k", row, "Ria").values())
        assert "://" not in text and "@" not in text and "4251234" not in text and "secret" not in text
    assert failure_words.step_name("s", "k", "1.0.0", 3) == "Filling in a field"


def test_a_fix_without_a_failure_record_gets_safe_sentences():
    _snapshot([{"type": "click", "intent": "click_save"}])
    out = failure_words.sentences("s", "k", {"ai_fix": {"first_step": 0, "last_step": 0, "base_version": "1.0.0"}}, "Ria")
    assert out["what_broke"] == "Step 1, “Click save”, needed a repair."
    assert "before Conxa recorded why" in out["why"]
    assert failure_words.step_name("s", "k", "9.9.9", 0) == "A step"


def test_step_names_match_the_app_run_log():
    for kind in ("click", "fill", "select", "upload", "extract"):
        entry = {"step": 0, "phase": f"step_0_{kind}_start", "intent": "pay_the_bill"}
        assert line_for(entry)["text"] == step_title({"type": kind, "intent": "pay_the_bill"})
