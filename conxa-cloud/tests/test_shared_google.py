"""Google is signed in once per computer and every group reuses it; group app lists come from the company."""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "conxa-builder" / "python"))

from conxa_compile.sign_in import shared_google as sg  # noqa: E402
from conxa_core.config import settings  # noqa: E402
from conxa_core.storage.group_store import create_group, get_group, set_group_app_auth  # noqa: E402


@pytest.fixture(autouse=True)
def _data(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)


def test_every_group_gets_a_google_row_first_and_signing_in_once_covers_all():
    a, b = create_group("Tax"), create_group("Audit")
    assert sg.ensure_google(a.id).apps[0].id == "google"
    sg.ensure_google(b.id)
    f = Path(settings.data_dir) / "g.json"
    f.write_text('{"cookies": []}', encoding="utf-8")
    set_group_app_auth(a.id, "google", str(f))
    sg.share_google(a.id)
    g = next(x for x in get_group(b.id).apps if x.id == "google")
    assert g.captured_at and Path(g.storage_state_path).is_file()
    # a group made later adopts it at once
    c = create_group("Later")
    assert next(x for x in sg.ensure_google(c.id).apps if x.id == "google").captured_at


def test_pull_adds_only_missing_apps_and_push_sends_no_session():
    g = create_group("Tax")
    sent = {}

    def cloud(path, method="GET", body=None):
        if method == "PUT":
            sent[path] = body
            return {}
        return {"groups": {g.id: [{"id": "gst", "name": "GST", "login_url": "https://gst.example/"}], "nope": [{"id": "x", "login_url": "https://x/"}]}}

    assert sg.pull_group_apps(cloud) == 1
    assert [a.id for a in get_group(g.id).apps] == ["gst"]
    assert sg.pull_group_apps(cloud) == 0
    sg.push_group_apps(cloud)
    assert set(sent[f"/api/v1/groups/{g.id}/apps"]["apps"][0]) == {"id", "name", "login_url"}
