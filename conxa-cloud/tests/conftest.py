"""Global pytest configuration for the test suite."""

import os

# Allow tests to run without LLM provider credentials.
os.environ.setdefault("SKILL_ALLOW_NO_PROVIDERS", "1")
# Disable Clerk auth enforcement so route tests don't need valid JWTs.
os.environ.setdefault("SKILL_AUTH_REQUIRED", "false")

# Install the concrete provider-pool router into the conxa_core singleton so the
# compile pipeline behaves exactly as it did pre-split (when get_router() lazily
# built an LLMRouter). At runtime the Build Studio installs the metered cloud
# proxy client instead via conxa_core.llm.set_router().
import conxa_core.llm as _core_llm  # noqa: E402

try:
    from app.llm.router import LLMRouter  # noqa: E402

    _core_llm.set_router(LLMRouter())
except Exception:  # pragma: no cover - router optional for non-compile tests
    pass


import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _company_profile_done(request, monkeypatch):
    """The profile gate (403 profile_incomplete) is tested on its own; every other test has a finished profile."""
    if "profile_gate" not in request.keywords:
        monkeypatch.setattr("app.services.access.profile_complete", lambda _workspace_id: True)


@pytest.fixture(autouse=True)
def _no_real_downloads(monkeypatch, tmp_path):
    """A list's results and a run's saved files go to the person's Downloads: no test may write into the real one."""
    from conxa_compile.running import computer_runtime as cr

    monkeypatch.setattr(cr, "saved_files_folder", lambda downloads=None: downloads or tmp_path / "Downloads")


@pytest.fixture(autouse=True)
def _fresh_fleet_memo():
    """The fleet page keeps run records for 30 s per workspace; tests reuse workspace ids."""
    from app.services import fleet

    fleet._memo.clear()
    yield
