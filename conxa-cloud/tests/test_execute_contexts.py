"""GET /api/v1/execute/contexts: seat workspace names and solo credits (EXEC-74 e, f)."""

from __future__ import annotations

import io
import json
import urllib.request
from types import SimpleNamespace

import pytest

from app.api import entitlement_routes as routes
from conxa_core.config import settings


@pytest.fixture
def contexts(monkeypatch):
    def run(*, grants=(), clerk_name=None):
        principal = SimpleNamespace(user_id="u1", email=None, workspace_id="personal_u1", workspace_name="x")
        monkeypatch.setattr(settings, "clerk_secret_key", "sk_test")
        monkeypatch.setattr(routes, "current_principal", lambda _request: principal)
        monkeypatch.setattr(routes, "personal_workspace_id", lambda user_id: f"personal_{user_id}")
        monkeypatch.setattr(routes, "clerk_user_organizations", lambda _user_id: [])
        monkeypatch.setattr(routes, "list_claimed_grant_workspaces_for", lambda _u: [{"workspace_id": g} for g in grants])
        monkeypatch.setattr(routes, "workspace_name_for", lambda _ws: "Workspace")
        monkeypatch.setattr(routes.access, "may_use_execute", lambda *_a: True)
        monkeypatch.setattr(routes, "execute_pool_status", lambda _ws: {"remaining": 42})

        def fake_urlopen(req, timeout):
            if clerk_name is None:
                raise OSError("clerk down")
            assert req.full_url == "https://api.clerk.com/v1/organizations/org_a"
            return io.BytesIO(json.dumps({"id": "org_a", "name": clerk_name}).encode())

        monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
        return routes.get_execute_contexts(None)["contexts"]

    return run


def test_seat_workspace_shows_the_clerk_organisation_name(contexts):
    assert contexts(grants=["org_a"], clerk_name="Alpha Team")[0]["workspace_name"] == "Alpha Team"


def test_seat_workspace_falls_back_to_the_stored_name_when_clerk_fails(contexts):
    assert contexts(grants=["org_a"])[0]["workspace_name"] == "Workspace"


def test_solo_personal_row_carries_credits(contexts):
    assert contexts() == [
        {"workspace_id": "personal_u1", "workspace_name": "Personal", "kind": "member", "credits_remaining": 42}
    ]
