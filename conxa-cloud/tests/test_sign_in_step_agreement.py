"""One page, one answer to "is this still a sign-in step?": the runtime (page_scripts/sign_in.js::pauseSignProbe) and Build
Studio (auth_learning.PROBE_SCRIPT, which embeds that function verbatim) must agree. Cases live in
runtime/test/fixtures/sign_in_step_cases.json; `still_signing_in` there is Studio's Done gate on the person's page."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from conxa_compile.sign_in import auth_learning

from tests.runtime_source import app_source, js_function
from tests.test_recorder_bridge_js import browser, page  # noqa: F401  (fixtures)

ROOT = Path(__file__).resolve().parents[2] / "runtime"
CASES = json.loads((ROOT / "test" / "fixtures" / "sign_in_step_cases.json").read_text(encoding="utf-8"))["cases"]
RUNTIME_FN = js_function(app_source("page_scripts"), "pauseSignProbe")


def test_studio_embeds_the_runtime_rule_verbatim() -> None:
    assert js_function(auth_learning.PROBE_SCRIPT, "pauseSignProbe") == RUNTIME_FN


@pytest.mark.parametrize("case", CASES, ids=lambda c: c["name"])
def test_runtime_and_studio_agree_on_the_page(page, case):  # noqa: F811
    page.set_content(case["html"])
    runtime = page.evaluate(f"() => {{ {RUNTIME_FN}\n return pauseSignProbe(); }}")
    studio = page.evaluate(auth_learning.PROBE_SCRIPT)
    assert runtime["signInStep"] is case["sign_in_step"]
    assert studio["otpLike"] is case["sign_in_step"]
    seen = {**studio, "url": "https://app.test/home"}
    assert auth_learning.still_signing_in(seen, seen) is case["still_signing_in"]


def test_a_page_still_moving_has_not_opened() -> None:
    """A redirect, or a loop between two sign-in hosts: the address changed between Done's two reads."""
    opened = {"passwordBox": False, "otpLike": False, "controls": 40}
    assert auth_learning.still_signing_in({**opened, "url": "https://sso.test/saml"}, {**opened, "url": "https://signon.test/"})
    # Only the query or fragment changed: the same page.
    assert not auth_learning.still_signing_in({**opened, "url": "https://app.test/home?a=1"}, {**opened, "url": "https://app.test/home#x"})


def test_an_unreadable_page_is_no_evidence() -> None:
    assert not auth_learning.still_signing_in({"url": "https://app.test/home"}, {"url": "https://app.test/home"})
