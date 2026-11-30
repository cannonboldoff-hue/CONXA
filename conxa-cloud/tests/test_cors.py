"""The dashboard calls some routes straight from the browser, so preflights must pass."""

from __future__ import annotations

from fastapi.testclient import TestClient

from conxa_core.config import Settings, settings

from app.main import app

# Allowed by the default preview-origin regex, so the test needs no env setup.
ORIGIN = "https://preview.vercel.app"


def test_preflight_passes_without_a_token(monkeypatch):
    monkeypatch.setattr(settings, "auth_required", True)
    res = TestClient(app).options(
        "/api/v1/bug-reports",
        headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST",
                 "Access-Control-Request-Headers": "authorization"},
    )
    assert res.status_code == 200, res.text
    assert res.headers["access-control-allow-origin"] == ORIGIN


def test_auth_refusal_is_readable_by_the_browser(monkeypatch):
    monkeypatch.setattr(settings, "auth_required", True)
    res = TestClient(app).post("/api/v1/bug-reports", headers={"Origin": ORIGIN})
    assert res.status_code == 401
    assert res.headers["access-control-allow-origin"] == ORIGIN


def test_documented_env_name_sets_the_allowed_origins(monkeypatch):
    monkeypatch.setenv("SKILL_CORS_ORIGINS", "https://conxa.in,https://www.conxa.in")
    assert Settings().cors_origins == ["https://conxa.in", "https://www.conxa.in"]
