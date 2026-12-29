"""Chat on this computer: only on a big enough computer, and only files that match the pinned hashes."""

from __future__ import annotations

import hashlib

import pytest

from services import local_ai


def test_it_is_offered_only_from_twelve_gigabytes(monkeypatch):
    monkeypatch.setattr(local_ai, "_platform_key", lambda: ("win", "x64"))
    gb = 1024**3
    assert local_ai.why_not(8 * gb) and "12 GB" in local_ai.why_not(8 * gb)
    assert local_ai.why_not(11 * gb)
    assert local_ai.why_not(12 * gb) == ""


def test_every_pinned_download_has_a_full_sha256():
    assert len(local_ai.MODEL["sha256"]) == 64
    assert all(len(sha) == 64 for _name, sha in local_ai.LLAMA.values())


def test_a_download_is_kept_only_when_it_matches_and_a_wrong_one_is_thrown_away(tmp_path):
    source = tmp_path / "source.bin"
    source.write_bytes(b"model bytes")
    good = hashlib.sha256(b"model bytes").hexdigest()
    seen: list[float] = []
    dest = tmp_path / "out" / "model.gguf"
    local_ai.fetch(source.as_uri(), dest, good, seen.append)
    assert dest.read_bytes() == b"model bytes" and seen[-1] == 1.0
    bad = tmp_path / "out" / "other.gguf"
    with pytest.raises(local_ai.LocalAiUnavailable):
        local_ai.fetch(source.as_uri(), bad, "0" * 64)
    assert not bad.exists() and not bad.with_name("other.gguf.part").exists()


def test_status_says_why_when_it_cannot_run_and_when_it_is_ready(tmp_path, monkeypatch):
    monkeypatch.setattr(local_ai, "_platform_key", lambda: ("win", "x64"))
    monkeypatch.setattr(local_ai, "total_memory_bytes", lambda: 4 * 1024**3)
    mine = local_ai.LocalAi(tmp_path)
    assert mine.status()["state"] == "unsupported" and "12 GB" in mine.status()["why"]
    monkeypatch.setattr(local_ai, "why_not", lambda memory=None: "")
    assert mine.status()["state"] == "not_started"
    (tmp_path / local_ai.MODEL["file"]).write_bytes(b"x")
    (tmp_path / "llama").mkdir()
    (tmp_path / "llama" / ("llama-server.exe" if __import__("sys").platform == "win32" else "llama-server")).write_bytes(b"x")
    assert mine.status() == {"state": "ready", "progress": 100, "why": ""}


def test_it_is_refused_not_started_on_a_computer_that_cannot_run_it(tmp_path, monkeypatch):
    monkeypatch.setattr(local_ai, "total_memory_bytes", lambda: 4 * 1024**3)
    with pytest.raises(local_ai.LocalAiUnavailable):
        local_ai.LocalAi(tmp_path).ask("run_chat", {"user_text": "{}"}, 1000)


class _Mine:
    def __init__(self, state: str, why: str = "", reply=None):
        self._state, self._why, self._reply = state, why, reply
        self.asked, self.started = [], 0

    def status(self):
        return {"state": self._state, "progress": 0, "why": self._why}

    def download_in_background(self):
        self.started += 1

    def ask(self, task, payload, timeout_ms):
        self.asked.append(payload)
        return self._reply


def _backend(monkeypatch, cfg, mine):
    import backend as app_backend

    me = app_backend.Backend.__new__(app_backend.Backend)
    me._ai_jobs, me._ai_jobs_lock = {}, __import__("threading").Lock()
    from handlers import ai_calls

    monkeypatch.setattr(ai_calls, "_AI_JOB_REPORT_S", 3600)
    monkeypatch.setattr(me, "_computer_cfg", lambda job: cfg)
    monkeypatch.setattr(me, "_local_ai", lambda: mine)
    return me


def test_chat_is_answered_on_this_computer_when_the_model_is_there(monkeypatch):
    mine = _Mine("ready", reply={"tool": "list"})
    me = _backend(monkeypatch, {"source": "conxa", "chat_local": True}, mine)
    assert me._ask_local_chat({"user_text": "{}"}) == {"tool": "list"}
    assert mine.asked[0]["response_schema"]["required"] == ["tool"]
    assert list(me._ai_jobs) == [("chat", "local", "Qwen3-1.7B-Q8_0.gguf", "")]


def test_a_computer_that_cannot_run_it_uses_the_admins_fallback_or_says_so(monkeypatch):
    from services.llm_proxy_client import CloudUnreachable

    mine = _Mine("unsupported", why="This computer has less than 12 GB of memory, which chat on its own needs.")
    me = _backend(monkeypatch, {"source": "conxa", "chat_local": True, "chat_fallback": "running_ai"}, mine)
    assert me._ask_local_chat({}) is None, "the Running AI answers instead"
    me = _backend(monkeypatch, {"source": "conxa", "chat_local": True, "chat_fallback": "none"}, mine)
    with pytest.raises(CloudUnreachable, match="12 GB"):
        me._ask_local_chat({})
    assert not me._ai_jobs, "nothing was answered, so nothing is reported"


def test_a_model_still_downloading_starts_the_download_and_never_leaks_to_another_ai(monkeypatch):
    from services.llm_proxy_client import CloudUnreachable

    mine = _Mine("downloading")
    me = _backend(monkeypatch, {"source": "company", "chat_local": True, "chat_fallback": "none"}, mine)
    with pytest.raises(CloudUnreachable, match="still being set up"):
        me._ask_local_chat({})
    assert mine.started == 1
