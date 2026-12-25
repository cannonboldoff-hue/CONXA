from app.services import entitlements
from app.services.entitlements import normalize_plan


def test_every_production_company_has_business(monkeypatch):
    monkeypatch.setattr(entitlements.settings, "environment", "prod")
    assert normalize_plan({}) == "pro"
    assert normalize_plan({"plan": "company", "plan_expires_at": 1}) == "pro"
    assert normalize_plan({"plan": "enterprise"}) == "enterprise"
    monkeypatch.setattr(entitlements.settings, "environment", "dev")
    assert normalize_plan({}) == "free"
