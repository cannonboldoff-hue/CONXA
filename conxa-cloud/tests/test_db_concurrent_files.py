"""One thread saving a document on the filesystem store never leaves another reading it half written."""

from __future__ import annotations

import threading
import time
from unittest.mock import patch

from conxa_core import db
from conxa_core.config import settings


def test_a_read_while_another_thread_saves_gets_the_whole_document(tmp_path):
    doc = {"rows": ["x" * 100] * 200}   # about 20 KB
    errors: list[str] = []
    done = threading.Event()

    def reader():
        while not done.is_set():
            try:
                assert db.db_get("things", "a") == doc
                assert db.db_list("things") == [doc]
            except Exception as exc:  # noqa: BLE001 — collected, the thread must not die quietly
                errors.append(repr(exc)[:200])
            time.sleep(0.001)   # without a pause the two readers starve the writer

    with patch.object(settings, "data_dir", tmp_path), patch.object(settings, "database_url", ""):
        db.db_set("things", "a", doc)
        readers = [threading.Thread(target=reader) for _ in range(2)]
        for thread in readers:
            thread.start()
        try:
            for _ in range(300):
                db.db_set("things", "a", doc)
        finally:
            done.set()
            for thread in readers:
                thread.join()

    assert not errors, f"{len(errors)} reads failed, first: {errors[0]}"
