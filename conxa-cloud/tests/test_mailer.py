"""A stopped scheduled run is emailed once an hour at most, only when the workspace wants it, and without any value."""

from __future__ import annotations

import uuid

import pytest

from app.services import mailer
from app.api import tracking_routes


# The test database outlives a run, so each test uses workspaces of its own.
W1, W2, W3, W4 = (f"w_{uuid.uuid4().hex[:8]}" for _ in range(4))


@pytest.fixture
def sent(monkeypatch):
    out: list[tuple[str, str, str]] = []
    monkeypatch.setattr(mailer, "_send", lambda to, subject, text: out.append((to, subject, text)) or True)
    return out


def test_one_email_per_workflow_per_hour(sent):
    assert mailer.scheduled_run_stopped(W1, "pay", "a@x.com", "Pay", "sign_in", now=1000.0)
    assert not mailer.scheduled_run_stopped(W1, "pay", "a@x.com", "Pay", "sign_in", now=1000.0 + 3599)
    assert mailer.scheduled_run_stopped(W1, "pay", "a@x.com", "Pay", "sign_in", now=1000.0 + 3601)
    assert mailer.scheduled_run_stopped(W1, "other", "a@x.com", "Other", "popup", now=1000.0)
    assert len(sent) == 3 and "signed out" in sent[0][2]


def test_turned_off_or_no_address_sends_nothing(sent):
    mailer.set_emails(W2, False)
    assert not mailer.scheduled_run_stopped(W2, "pay", "a@x.com", "Pay", "popup")
    assert not mailer.scheduled_run_stopped(W3, "pay", "", "Pay", "popup")
    mailer.set_emails(W2, True)
    assert mailer.scheduled_run_stopped(W2, "pay", "a@x.com", "Pay", "popup", now=5.0)
    assert len(sent) == 1


def test_without_a_resend_key_nothing_is_sent_and_nothing_breaks(monkeypatch):
    from conxa_core.config import settings
    monkeypatch.setattr(settings, "resend_api_key", "")
    assert mailer._send("a@x.com", "s", "t") is False


def test_only_a_failed_scheduled_run_sends_an_email(monkeypatch, sent):
    monkeypatch.setattr(tracking_routes.agent_auth, "find_install", lambda ws, uid: {"email": "p@x.com", "user_id": "u"})
    base = {"workspace_id": W4, "uid": "i", "run_id": "r", "workflow_id": "pay"}
    tracking_routes._audit_runs({**base, "events": [{"e": "wf_fail", "fc": "auth_failure", "trig": "sched"}]})
    tracking_routes._audit_runs({**base, "events": [{"e": "wf_fail", "fc": "auth_failure"}]})            # run by hand: no email
    tracking_routes._audit_runs({**base, "workflow_id": "ok", "events": [{"e": "wf_ok", "trig": "sched"}]})
    assert [s[0] for s in sent] == ["p@x.com"]
    assert "signed out" in sent[0][2]


def test_sharing_the_shape_of_a_failure_is_off_until_the_admin_allows_it():
    ws = f"w_{uuid.uuid4().hex[:8]}"
    assert mailer.shares_failure_shape(ws) is False
    mailer.set_failure_shape(ws, True)
    assert mailer.shares_failure_shape(ws) is True and mailer.emails_on(ws) is True   # the other switch is untouched
    mailer.set_emails(ws, False)
    assert mailer.shares_failure_shape(ws) is True                                   # and the reverse
