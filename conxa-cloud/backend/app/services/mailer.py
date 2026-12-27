"""Plain emails for people, sent through Resend: the sign-in link for a newly added person, and
"a scheduled workflow stopped".

For the stop email: at most one per workflow per hour, the workspace can turn them off (default on), and a message carries only the
workflow's name and a plain reason: never a value that was typed or read. Without a Resend key nothing is sent and
the caller is told so, so a missing setup never breaks a run report.
"""

from __future__ import annotations

import logging
import time
from typing import Any

import httpx

from conxa_core.config import settings
from conxa_core.db import db_get, db_set

logger = logging.getLogger(__name__)

_SETTING_NS = "workspace_alerts"
_SENT_NS = "alert_sent"
_ONE_PER_S = 3600

_WHY = {
    "sign_in": "it was signed out of the website",
    "website_fault": "the website had a problem",
    "popup": "a question came up that only a person can answer",
    "ambiguous": "more than one choice fitted and nobody was there to pick",
    "unanswered": "a question was not answered in time",
    "element_moved": "the website looks different from when it was recorded",
    "input": "a value it was given did not fit the website",
}


def emails_on(workspace_id: str) -> bool:
    return (db_get(_SETTING_NS, workspace_id) or {}).get("scheduled_stop_email", True) is not False


def set_emails(workspace_id: str, on: bool) -> None:
    db_set(_SETTING_NS, workspace_id, {**(db_get(_SETTING_NS, workspace_id) or {}), "scheduled_stop_email": bool(on)})


def shares_failure_shape(workspace_id: str) -> bool:
    """The admin's permission for the page shape (no values) of a failure Conxa has no rule for to be reported. Default off."""
    return (db_get(_SETTING_NS, workspace_id) or {}).get("share_failure_shape") is True


def set_failure_shape(workspace_id: str, on: bool) -> None:
    db_set(_SETTING_NS, workspace_id, {**(db_get(_SETTING_NS, workspace_id) or {}), "share_failure_shape": bool(on)})


def _send(to: str, subject: str, text: str) -> bool:
    if not settings.resend_api_key:
        return False
    try:
        resp = httpx.post("https://api.resend.com/emails", headers={"Authorization": f"Bearer {settings.resend_api_key}"},
                          json={"from": settings.alert_from_email, "to": [to], "subject": subject, "text": text}, timeout=15.0)
    except httpx.HTTPError as exc:
        logger.warning("alert email failed: %s", type(exc).__name__)
        return False
    if resp.status_code >= 300:
        logger.warning("alert email refused: %s", resp.status_code)
        return False
    return True


def sign_in_link(email: str, first_name: str, link: str, *, admin: bool, days: int) -> bool:
    """The one-time link sent when an admin gives someone access."""
    what = "You are now a Conxa admin." if admin else "You now have access to Conxa."
    return _send(email, what, f"Hi {first_name[:80] or 'there'},\n\n{what} Open this link to sign in:\n\n{link}\n\n"
                 f"It works once and expires in {days} days. Do not forward it: whoever opens it is signed in as you.\n")


def scheduled_run_stopped(workspace_id: str, workflow_id: str, email: str, name: str, kind: str, now: float | None = None) -> bool:
    """Tell the person whose computer ran it. True when an email went out."""
    now = time.time() if now is None else now
    if not email or "@" not in email or not emails_on(workspace_id):
        return False
    key = f"{workspace_id}:{workflow_id}"
    last: Any = (db_get(_SENT_NS, key) or {}).get("at")
    if isinstance(last, (int, float)) and now - last < _ONE_PER_S:
        return False
    why = _WHY.get(kind, "something went wrong")
    sent = _send(email, f"Your scheduled workflow {chr(0x201c)}{name[:80]}{chr(0x201d)} stopped",
                 f"Your scheduled workflow {chr(0x201c)}{name[:80]}{chr(0x201d)} did not finish because {why}."
                 f"\n\nNothing more was done. Open Conxa to see where it stopped and to run it again.\n")
    if sent:
        db_set(_SENT_NS, key, {"at": now})
    return sent
