"""Only the admin makes groups, on the website: the app pulls them and never sends or makes one."""

from __future__ import annotations

import pytest

from conxa_compile.sign_in import shared_google
from conxa_core.config import settings
from conxa_core.storage.group_store import get_group, list_groups
from handlers.groups import GroupsMixin
from handlers.protocol import _CommandError


class _Studio(GroupsMixin):
    def __init__(self):
        self.calls = []

    def _installer_generation(self):
        return "v2"

    def _cloud_json(self, path, method="GET", body=None):
        self.calls.append((path, method, body))
        return {}


@pytest.fixture(autouse=True)
def _data(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)


def test_creating_a_group_in_the_app_is_refused_except_the_practice_group():
    studio = _Studio()
    with pytest.raises(_CommandError) as e:
        studio.cmd_create_group({"name": "Sales"}, "r")
    assert e.value.code == "groups_admin_only"
    with pytest.raises(_CommandError) as e:
        studio.cmd_rename_group({"group_id": "x", "name": "y"}, "r")
    assert e.value.code == "groups_admin_only"
    assert studio.cmd_create_group({"name": "Practice", "practice": True}, "r")["group"]["name"] == "Practice"
    assert studio.calls == []


def test_pull_groups_adds_renames_and_marks_deleted():
    rows = {"groups": [
        {"group_id": "g-1", "group_name": "Sales", "status": "approved"},
        {"group_id": "g-2", "group_name": "Gone", "status": "deleted"},
        {"group_id": "_default", "group_name": "Default", "status": "approved"},
    ]}
    seen = []

    def cloud(path, **_k):
        seen.append(path)
        return rows

    assert shared_google.pull_groups(cloud) == 1
    assert get_group("g-1").name == "Sales" and get_group("g-1").cloud_status == "approved" and get_group("g-2") is None
    rows["groups"][0]["group_name"] = "Revenue"
    rows["groups"].append({"group_id": "g-3", "group_name": "Mine", "status": "approved"})
    assert shared_google.pull_groups(cloud) == 2
    assert get_group("g-1").name == "Revenue" and get_group("g-3").name == "Mine"
    rows["groups"][0]["status"] = "deleted"
    shared_google.pull_groups(cloud)
    assert get_group("g-1").cloud_status == "deleted"
    local = shared_google.create_group("Local only")                 # a local group the cloud does not know is left alone
    shared_google.pull_groups(cloud)
    assert get_group(local.id).name == "Local only"
    assert seen[0] == "/api/v1/workflows/v2/groups"


def test_the_app_never_sends_a_group_to_the_cloud():
    studio = _Studio()
    shared_google.create_group("Tax")
    studio.cmd_list_groups({}, "r")
    assert studio.calls == [] and len(list_groups()) == 1
