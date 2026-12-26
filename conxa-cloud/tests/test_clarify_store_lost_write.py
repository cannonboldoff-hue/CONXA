"""PG-37: an answer stayed "applying" for good. The background sync reads the question file without the store's lock, and
Windows refuses to swap or open a file another program holds: the write that closed the question was dropped in silence,
while the next one (the ledger) went through."""

import builtins
import threading
import time

import pytest

from conxa_compile.conversation import clarify_store


@pytest.fixture()
def store(tmp_path, monkeypatch):
    monkeypatch.setattr(clarify_store.settings, "data_dir", tmp_path)
    clarify_store.save("wf", {"added_steps": 3, "questions": [{"id": "q", "status": "applying", "base_version": 8}]})
    return clarify_store


def _busy(monkeypatch, name, owner, times):
    """`owner.name` is refused `times` times, as Windows does while the file is held."""
    real, left = getattr(owner, name), [times]

    def call(*args, **kwargs):
        if left[0] > 0:
            left[0] -= 1
            raise PermissionError(13, "held by another program")
        return real(*args, **kwargs)

    monkeypatch.setattr(owner, name, call)


@pytest.mark.parametrize("name", ["replace", "read"])
def test_an_answer_is_kept_while_another_program_holds_the_file(store, monkeypatch, name):
    if name == "replace":
        _busy(monkeypatch, "replace", store.os, 3)
    else:
        _busy(monkeypatch, "read_text", store.Path, 3)
    assert store.answer_question("wf", "q", answer={"choice": "yes"}, receipt="ok", added_steps=1)
    data = store.load("wf")
    assert data["questions"][0]["status"] == "answered" and data["added_steps"] == 4


def test_a_real_reader_holding_the_file(store):
    ready = threading.Event()

    def hold():
        with builtins.open(store._path("wf"), encoding="utf-8"):
            ready.set()
            time.sleep(0.4)

    reader = threading.Thread(target=hold)
    reader.start()
    ready.wait()
    store.answer_question("wf", "q", answer={"choice": "yes"}, receipt="ok", added_steps=1)
    reader.join()
    assert store.get_question("wf", "q")["status"] == "answered"


def test_a_write_that_never_goes_through_is_not_reported_as_done(store, monkeypatch):
    monkeypatch.setattr(store, "_HELD_WAIT_S", 0.05)
    _busy(monkeypatch, "replace", store.os, 10_000)
    assert not store.answer_question("wf", "q", answer={"choice": "yes"}, receipt="ok", added_steps=1)
    assert store.mutate("wf", lambda d: d) is None
