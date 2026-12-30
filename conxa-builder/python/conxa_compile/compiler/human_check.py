"""Robot checks (reCAPTCHA, hCaptcha, Cloudflare Turnstile): a wall no workflow can get past by itself.

A click inside one is not a repeatable step. It is recorded, left out at compile, and put to the person, who can add a
hand-over step so someone does the check on each run (WF-8 8.13). Mirrored in runtime/app/page/human_check.js, which stops
a run that meets one instead of acting on it.
"""

from __future__ import annotations

import re
from typing import Any

# The frames a robot check lives in. Only frames: reCAPTCHA's own demo page (google.com/recaptcha/api2/demo) is a
# normal page, and a step on it is a normal step.
HUMAN_CHECK_FRAME = re.compile(
    r"^https?://(?:[\w-]+\.)*(?:google\.com|recaptcha\.net)/recaptcha/(?:api2|enterprise)/(?:anchor|bframe)"
    r"|^https?://(?:[\w-]+\.)*hcaptcha\.com/"
    r"|^https?://challenges\.cloudflare\.com/",
    re.IGNORECASE,
)


# Words a page shows when it is asking whether you are a person. Only used to WARN a person while recording (BUG-14);
# nothing is clicked, skipped or compiled on these words.
HUMAN_CHECK_WORDS = re.compile(
    r"i['’]?m not a robot|i am (a )?human|i['’]?m (a )?human|verify (that )?you(?:'re| are) (a )?human|"
    r"check the box to continue|are you a robot|press (?:and|&) hold|captcha", re.IGNORECASE)


def page_asks_if_human(ev: dict[str, Any]) -> bool:
    """True when what the recorder saw around this action reads like a robot check (a warning, never a decision)."""
    page = ev.get("page") if isinstance(ev.get("page"), dict) else {}
    ctx = ev.get("surface_context") if isinstance(ev.get("surface_context"), dict) else {}
    parts = [str(page.get("title") or ""), str(page.get("url") or "")]
    for item in ctx.get("items") or []:
        if isinstance(item, dict):
            parts += [str(w) for w in item.get("words") or []]
            parts.append(str(item.get("text") or ""))
    return bool(HUMAN_CHECK_WORDS.search(" ".join(parts))) or in_human_check(ev)


def in_human_check(ev: dict[str, Any]) -> bool:
    """True when the recorded action happened inside a robot-check frame."""
    frame = ev.get("frame") if isinstance(ev.get("frame"), dict) else {}
    return any(isinstance(c, dict) and HUMAN_CHECK_FRAME.match(str(c.get("url") or "")) for c in frame.get("chain") or [])
