"""LFB-034: the lane's own env file (.env.dev) beats the shared .env, and a real shell value beats both."""

from __future__ import annotations

import os

from conxa_core import config

KEY = "SKILL_API_BASE_URL"


def _load(monkeypatch, tmp_path, shell=None):
    (tmp_path / ".env").write_text(f"{KEY}=https://a.example\n")
    (tmp_path / ".env.dev").write_text(f"{KEY}=http://127.0.0.1:8000\n")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("CONXA_ENV", "dev")
    monkeypatch.setenv(KEY, shell) if shell else monkeypatch.delenv(KEY, raising=False)
    try:
        config._load_env_files_into_process()
        return os.environ.get(KEY)
    finally:
        os.environ.pop(KEY, None)


def test_the_lane_file_beats_the_shared_one(monkeypatch, tmp_path):
    assert _load(monkeypatch, tmp_path) == "http://127.0.0.1:8000"


def test_a_value_already_in_the_shell_beats_both(monkeypatch, tmp_path):
    assert _load(monkeypatch, tmp_path, shell="http://shell.example") == "http://shell.example"
