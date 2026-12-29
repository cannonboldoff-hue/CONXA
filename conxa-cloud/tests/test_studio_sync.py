"""Two computers, one workspace: the real sync client against the real cloud routes."""

from __future__ import annotations

import base64
import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from conxa_compile.conversation.lifecycle import derive_lifecycle
from conxa_core.config import settings
from conxa_core.models.workflow import Workflow
from conxa_core.storage.group_store import create_group, get_group, save_group
from conxa_core.storage.workflow_store import get_workflow, list_workflows, save_workflow

from app.main import app
from app.services import access, s3_presign
from app.services.saas import upsert_billing
from handlers.protocol import _CommandError
from services.studio_sync import StudioSync, _workflow_files, local_bundles, merge_log

client = TestClient(app)
ORG = "org_sync"
STUDIO = settings.clerk_studio_client_ids.split(",")[0]


def _claims(token: str) -> dict:
    email, role, kind = token.split("|")
    claims = {"sub": "u_" + email.split("@")[0], "org_id": ORG, "org_role": f"org:{role}", "email": email}
    if kind == "studio":
        claims["client_id"] = STUDIO
    return claims


ADMIN = {"Authorization": "Bearer boss@x.test|admin|dashboard"}


class World:
    """The cloud and two Studio computers each have their own data folder."""

    def __init__(self, monkeypatch, tmp_path):
        self.monkeypatch = monkeypatch
        self.dirs = {name: tmp_path / name for name in ("cloud", "a", "b")}
        self.online = True

    def on(self, name: str) -> None:
        self.monkeypatch.setattr(settings, "data_dir", self.dirs[name])

    def api(self, person: str, machine: str):
        def call(path: str, *, method: str = "GET", body=None):
            if not self.online:
                raise _CommandError("cloud_unreachable", "offline")
            here = settings.data_dir
            self.on("cloud")
            try:
                res = client.request(method, path, json=body,
                                     headers={"Authorization": f"Bearer {person}|member|studio"})
            finally:
                self.monkeypatch.setattr(settings, "data_dir", here)
            if res.status_code >= 400:
                raise _CommandError(str(res.json().get("detail")), "refused")
            return res.json()

        return call

    def sync(self, machine: str, person: str = "sam@x.test") -> dict:
        self.on(machine)
        return StudioSync(self.api(person, machine), "u_" + person.split("@")[0]).run()


@pytest.fixture()
def world(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "database_url", "")
    monkeypatch.setattr(settings, "auth_required", True)
    monkeypatch.setattr(settings, "clerk_secret_key", "")
    monkeypatch.setattr(settings, "studio_sync_enabled", True)
    monkeypatch.setattr("app.api.security.verify_clerk_jwt", _claims)
    w = World(monkeypatch, tmp_path)
    w.on("cloud")
    upsert_billing(ORG, {"plan": "starter"})
    from app.api.skillpack_storage import save_known_group
    save_known_group({"slug": "org_sync", "group_id": "gx", "group_name": "X", "status": "approved", "created_at": 1.0})
    for email in ("sam@x.test", "kim@x.test"):
        body = {"email": email, "first_name": "A", "last_name": "B", "run_groups": ["gx"], "build_groups": ["gx"]}
        assert client.post("/api/v1/people", json=body, headers=ADMIN).status_code == 200
    return w


def _grant(world: World, group_id: str, members: dict) -> None:
    world.on("cloud")
    access.set_group_access(ORG, group_id, members)


ALL = ["view", "create", "edit", "submit"]


def _make_workflow(world: World, group_id: str = "", signed_off: bool = True) -> tuple[str, str]:
    world.on("a")
    group = get_group(group_id) if group_id else create_group("Sales")
    workflow = save_workflow(Workflow(
        id="wf_quote", slug="quote", name="Quote", group_id=group.id, target_url="https://app.test",
        workspace_id="wrk_local", session_id="sess_1", last_test_inputs={"amount": "5"}, signed_off=signed_off,
    ))
    session = settings.data_dir / "sessions" / "sess_1"
    session.mkdir(parents=True, exist_ok=True)
    (session / "events.jsonl").write_text('{"n":1}\n', encoding="utf-8")
    (session / "recording.webm").write_bytes(b"video")
    folder = settings.data_dir / "workflows" / workflow.id
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "thread.jsonl").write_text('{"id":"1","text":"hi"}\n', encoding="utf-8")
    _grant(world, group.id, {"sam@x.test": ALL, "kim@x.test": ALL})
    world.on("a")
    return workflow.id, group.id


def test_the_values_of_the_test_before_a_failed_one_stay_on_this_computer_too(world):
    """PG-34: after a failed test the values of the one before it, a file's full path among them, went to the cloud."""
    wid, _gid = _make_workflow(world)
    workflow = get_workflow(wid)
    workflow.last_test_status, workflow.passed_before = "failed", {"at": 5.0, "inputs": {"file": "C:/Users/sam/pay.pdf"}}
    save_workflow(workflow)
    sent = _workflow_files(get_workflow(wid))["workflow.json"].decode()
    assert "pay.pdf" not in sent and json.loads(sent)["passed_before"] == {"at": 5.0}
    assert get_workflow(wid).passed_before["inputs"], "this computer keeps them"


def test_a_change_from_another_computer_does_not_lose_the_values_of_the_test_before(world):
    """They never travel, so a pull puts this computer's own back, only for the very same test."""
    wid, _gid = _make_workflow(world)
    before = {"at": 5.0, "inputs": {"file": "C:/Users/sam/pay.pdf"}}
    save_workflow(get_workflow(wid).model_copy(update={"last_test_status": "failed", "passed_before": before}))
    world.sync("a")
    for at, kept in ((5.0, before), (9.0, {"at": 9.0})):
        world.sync("b", "kim@x.test")
        world.on("b")
        there = get_workflow(wid)
        save_workflow(there.model_copy(update={"name": f"Quote {at}", "passed_before": {**there.passed_before, "at": at}}))
        world.sync("b", "kim@x.test")
        world.sync("a")
        world.on("a")
        assert get_workflow(wid).name == f"Quote {at}" and get_workflow(wid).passed_before == kept


def test_second_computer_gets_the_work_but_never_video_sign_ins_or_test_values(world):
    wid, gid = _make_workflow(world)
    group = get_group(gid)
    group.apps = []
    save_group(group)
    auth = settings.data_dir / "groups" / gid / "auth"
    auth.mkdir(parents=True, exist_ok=True)
    (auth / "app.json").write_text("cookies", encoding="utf-8")
    sent = {p for b in local_bundles("u_sam").values() for p in b["files"]}
    assert not any("webm" in p or "auth" in p for p in sent)

    first = world.sync("a")
    assert first["uploaded"] >= 2 and not first["failed"], first
    second = world.sync("b", "kim@x.test")
    assert not second["failed"], second
    world.on("b")
    copied = get_workflow(wid)
    assert copied.name == "Quote" and copied.group_id == gid and copied.last_test_inputs == {}
    assert (settings.data_dir / "sessions" / "sess_1" / "events.jsonl").read_text() == '{"n":1}\n'
    assert not (settings.data_dir / "sessions" / "sess_1" / "recording.webm").exists()
    state = derive_lifecycle(copied)
    assert state["allowed_actions"] == ["re_record"] and state["note"] == "The recording is on another computer"
    built = derive_lifecycle(copied.model_copy(update={"skill_id": "sk", "last_test_status": "passed"}))
    assert "rebuild" not in built["allowed_actions"] and "test" in built["allowed_actions"]
    assert world.sync("b", "kim@x.test")["uploaded"] == 0  # nothing changed, nothing sent


def test_offline_work_is_sent_later_and_a_clash_keeps_both_copies(world):
    wid, _gid = _make_workflow(world)
    world.sync("a")
    world.sync("b", "kim@x.test")

    world.on("b")
    save_workflow(get_workflow(wid).model_copy(update={"name": "Quote from B"}))
    world.sync("b", "kim@x.test")

    world.on("a")
    save_workflow(get_workflow(wid).model_copy(update={"name": "Quote from A"}))
    world.online = False
    with pytest.raises(_CommandError):
        world.sync("a")
    assert get_workflow(wid).name == "Quote from A"
    world.online = True

    result = world.sync("a")
    assert [c["bundle_id"] for c in result["conflicts"]] == [f"workflow:{wid}"]
    assert get_workflow(wid).name == "Quote from B"  # the cloud copy is current
    StudioSync(world.api("sam@x.test", "a"), "u_sam").resolve(f"workflow:{wid}", "mine")
    assert get_workflow(wid).name == "Quote from A"
    assert world.sync("a")["uploaded"] == 1
    world.sync("b", "kim@x.test")
    world.on("b")
    assert get_workflow(wid).name == "Quote from A"


def test_chat_history_is_merged_not_fought_over(world):
    wid, _gid = _make_workflow(world)
    world.sync("a")
    world.sync("b", "kim@x.test")
    for machine, line in (("b", '{"id":"2","text":"from b"}'), ("a", '{"id":"3","text":"from a"}')):
        world.on(machine)
        path = settings.data_dir / "workflows" / wid / "thread.jsonl"
        path.write_text(path.read_text(encoding="utf-8") + line + "\n", encoding="utf-8")
    world.sync("b", "kim@x.test")
    result = world.sync("a")
    assert result["conflicts"] == []
    world.sync("b", "kim@x.test")
    world.on("b")
    text = (settings.data_dir / "workflows" / wid / "thread.jsonl").read_text(encoding="utf-8")
    assert "from a" in text and "from b" in text


def test_interrupted_download_carries_on(world):
    wid, _gid = _make_workflow(world)
    world.sync("a")
    world.on("b")
    real = world.api("kim@x.test", "b")
    calls = {"n": 0}

    def flaky(path, **kwargs):
        if "/studio-sync/files/" in path and "?bundle_id=workflow" in path:
            calls["n"] += 1
            if calls["n"] == 2:
                raise _CommandError("cloud_unreachable", "dropped")
        return real(path, **kwargs)

    result = StudioSync(flaky, "u_kim").run()
    assert result["failed"] and get_workflow(wid) is None  # half a workflow never appears
    assert not StudioSync(real, "u_kim").run()["failed"]
    assert get_workflow(wid) is not None


def test_losing_access_hides_the_workflow_and_others_never_see_it(world):
    wid, gid = _make_workflow(world)
    world.sync("a")
    world.sync("b", "kim@x.test")
    _grant(world, gid, {"sam@x.test": ALL})
    world.on("b")
    manifest = world.api("kim@x.test", "b")("/api/v1/studio-sync/manifest")
    assert not [b for b in manifest["bundles"] if b["bundle_id"] == f"workflow:{wid}"]
    world.sync("b", "kim@x.test")
    world.on("b")
    assert get_workflow(wid) is None
    assert (settings.data_dir / "sync" / "quarantine" / f"workflow_{wid}" / "workflow.json").is_file()
    world.on("a")
    assert [w.id for w in list_workflows()] == [wid]


def _commit(headers_person: str, bundle: str, body: dict):
    return client.post(f"/api/v1/studio-sync/bundles/{bundle}/commit", json=body,
                       headers={"Authorization": f"Bearer {headers_person}|member|studio"})


def test_server_refuses_forbidden_files_groups_and_stale_revisions(world):
    world.on("cloud")
    access.set_group_access(ORG, "g1", {"sam@x.test": ALL, "kim@x.test": ["view"]})
    sha = hashlib.sha256(b"x").hexdigest()
    sam = {"Authorization": "Bearer sam@x.test|member|studio"}
    client.post("/api/v1/studio-sync/files", json={"sha": sha, "content_base64": base64.b64encode(b"x").decode()},
                headers=sam)
    for path in ("session/recording.webm", "../escape", "auth/app.json", "dir/../../x"):
        res = _commit("sam@x.test", "workflow:w1", {"group_id": "g1", "files": {path: sha}})
        assert res.json()["detail"] == "file_not_allowed", path
    assert _commit("sam@x.test", "workflow:w1", {"group_id": "g1", "files": {"skill.json": sha}}).status_code == 200
    assert _commit("sam@x.test", "workflow:w1", {"group_id": "g1", "files": {}}).json()["detail"] == "sync_conflict"
    res = _commit("kim@x.test", "workflow:w1", {"group_id": "g1", "base_rev": 1, "files": {}})
    assert res.json()["detail"] == "group_permission_denied"
    res = _commit("sam@x.test", "workflow:w1", {"group_id": "g2", "base_rev": 1, "files": {}})
    assert res.json()["detail"] == "group_permission_denied"  # cannot move it into a group they cannot create in


def test_sync_is_off_until_switched_on_and_enterprise_stays_local(world, monkeypatch):
    world.on("cloud")
    sam = {"Authorization": "Bearer sam@x.test|member|studio"}
    upsert_billing(ORG, {"plan": "enterprise"})
    assert client.get("/api/v1/studio-sync/manifest", headers=sam).json()["detail"] == "sync_local_only"
    monkeypatch.setattr(settings, "studio_sync_enabled", False)
    assert client.get("/api/v1/studio-sync/manifest", headers=sam).json()["detail"] == "sync_disabled"


def test_enterprise_bucket_sends_the_bytes_straight_to_the_customer(world, monkeypatch):
    world.on("cloud")
    monkeypatch.setattr(settings, "byok_encryption_key", base64.b64encode(b"k" * 32).decode())
    monkeypatch.setattr(s3_presign, "public_https_endpoint", lambda url: True)
    body = {"sync_mode": "customer_bucket", "endpoint": "https://s3.customer.test", "bucket": "conxa",
            "access_key": "AK", "secret_key": "very-secret"}
    assert client.put("/api/v1/access/storage", json=body, headers=ADMIN).status_code == 402  # Team plan
    upsert_billing(ORG, {"plan": "enterprise"})
    saved = client.put("/api/v1/access/storage", json=body, headers=ADMIN).json()
    assert saved["has_secret"] is True and "very-secret" not in json.dumps(saved)
    assert "very-secret" not in json.dumps(access.get_settings(ORG))
    sha = hashlib.sha256(b"y").hexdigest()
    sam = {"Authorization": "Bearer sam@x.test|member|studio"}
    target = client.post("/api/v1/studio-sync/files/target", json={"sha": sha}, headers=sam).json()
    assert target["url"].startswith("https://s3.customer.test/conxa/conxa/files/")
    assert "very-secret" not in target["url"]


def test_presigned_url_matches_the_published_aws_example():
    url = s3_presign.presign(
        "GET", endpoint="https://examplebucket.s3.amazonaws.com", bucket="", key="test.txt",
        access_key="AKIAIOSFODNN7EXAMPLE", secret_key="wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
        expires=86400, now=datetime(2013, 5, 24, tzinfo=UTC),
    )
    assert url.endswith("X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404")


def test_private_addresses_are_refused_as_storage():
    for url in ("http://s3.amazonaws.com", "https://127.0.0.1", "https://10.0.0.5", "https://169.254.169.254"):
        assert s3_presign.public_https_endpoint(url) is False, url


def test_merge_log_keeps_every_line_once():
    assert merge_log(b"a\nb\n", b"a\nc\n") == b"a\nb\nc\n"


def test_one_live_name_per_company_and_a_name_check_that_agrees(world):
    from conxa_core.slugs import name_key

    assert name_key("  Ｑuote   FROM A ") == name_key("quote from a")
    world.on("cloud")
    access.set_group_access(ORG, "g1", {"sam@x.test": ALL, "kim@x.test": ALL})
    sha = hashlib.sha256(b"x").hexdigest()
    client.post("/api/v1/studio-sync/files", json={"sha": sha, "content_base64": base64.b64encode(b"x").decode()},
                headers={"Authorization": "Bearer sam@x.test|member|studio"})
    body = {"group_id": "g1", "files": {"skill.json": sha}, "name": "Month End"}
    assert _commit("sam@x.test", "workflow:w1", body).status_code == 200
    taken = _commit("kim@x.test", "workflow:w2", {**body, "name": "  month   end "})
    assert taken.status_code == 409 and taken.json()["detail"] == "name_taken"
    assert _commit("kim@x.test", "workflow:w2", {**body, "name": "Other"}).status_code == 200
    assert _commit("sam@x.test", "workflow:w1", {**body, "base_rev": 1, "name": "Month End 2"}).status_code == 200  # rename
    kim = {"Authorization": "Bearer kim@x.test|member|studio"}
    check = lambda q: client.get(f"/api/v1/workflows/name-check?{q}", headers=kim).json()  # noqa: E731
    assert check("name=MONTH END 2")["available"] is False
    assert check("name=month end 2&exclude=w1")["available"] is True
    assert check("name=Month End")["available"] is True  # w1 was renamed away
    clash = _commit("kim@x.test", "workflow:w2", {**body, "base_rev": 1, "name": "month end 2"})  # rename into a taken name
    assert clash.status_code == 409 and clash.json()["detail"] == "name_taken"
    manifest = client.get("/api/v1/studio-sync/manifest", headers=kim).json()["bundles"]
    assert all(b["name_key"] for b in manifest if b["bundle_id"].startswith("workflow:"))


def test_a_draft_stays_with_its_author_until_it_is_approved(world):
    wid, _gid = _make_workflow(world, signed_off=False)
    assert world.sync("a")["uploaded"] >= 2
    world.sync("b", "kim@x.test")
    world.on("b")
    assert get_workflow(wid) is None  # the other builder never gets a draft

    world.on("a")
    save_workflow(get_workflow(wid).model_copy(update={"signed_off": True}))  # the author approves
    world.sync("a")
    world.sync("b", "kim@x.test")
    world.on("b")
    assert get_workflow(wid) is not None

    world.on("a")  # an edit after approval does not hide it again
    save_workflow(get_workflow(wid).model_copy(update={"signed_off": False, "name": "Quote v2"}))
    world.sync("a")
    world.sync("b", "kim@x.test")
    world.on("b")
    assert get_workflow(wid).name == "Quote v2"

    world.on("cloud")  # the Version list shows the earlier saves, newest first
    revisions = client.get("/api/v1/studio-sync/bundles/workflow:" + wid + "/revisions",
                           headers={"Authorization": "Bearer sam@x.test|member|studio"}).json()
    assert revisions["rev"] >= 3 and [h["rev"] for h in revisions["history"]] == sorted((h["rev"] for h in revisions["history"]), reverse=True)


def _counting(world: World, machine: str, calls: list, fail_after_manifest: bool = False) -> StudioSync:
    world.on(machine)
    real = world.api("sam@x.test", machine)

    def call(path: str, **kwargs):
        calls.append(path)
        if fail_after_manifest and not path.endswith("/manifest"):
            raise _CommandError("cloud_unreachable", "timed out")
        return real(path, **kwargs)

    return StudioSync(call, "u_sam")


def test_a_file_the_cloud_already_holds_is_not_offered_again(world):
    """UX-13: saving one small change asked the cloud about every file of the workflow."""
    _make_workflow(world)
    world.sync("a")
    (settings.data_dir / "sessions" / "sess_1" / "events.jsonl").write_text('{"n":2}\n', encoding="utf-8")
    calls: list = []
    result = _counting(world, "a", calls).run()
    assert result["uploaded"] == 1 and not result["failed"]
    assert sum(c.endswith("/files/target") for c in calls) == 1 and result["requests"] == len(calls)


def test_sync_stops_when_the_cloud_keeps_not_answering(world):
    """UX-13: each of about fifty items waited out its own timeout."""
    _make_workflow(world)
    for name in ("One", "Two", "Three", "Four"):
        world.on("a")
        create_group(name)
    calls: list = []
    with pytest.raises(_CommandError) as refused:
        _counting(world, "a", calls, fail_after_manifest=True).run()
    assert refused.value.code == "cloud_unreachable"
    assert len(calls) == 4  # the list, then three tries


def test_the_sync_record_is_written_only_when_a_bundle_changes(world, monkeypatch):
    """435 rewrites of a 506 KB record per sync, and each one a chance to meet the screen reading it."""
    wid, _gid = _make_workflow(world)
    world.sync("a")
    writes = []
    real = StudioSync._save_state
    monkeypatch.setattr(StudioSync, "_save_state", lambda self, state: (writes.append(1), real(self, state)))
    world.sync("a")
    assert writes == []
    save_workflow(get_workflow(wid).model_copy(update={"name": "Quote 2"}))
    world.sync("a")
    assert len(writes) == 1


def test_a_sync_record_another_program_holds_for_a_moment_does_not_end_the_sync(world, monkeypatch):
    """Windows refuses to replace a file that is open, and the Publish page reads this one while a sync runs."""
    wid, _gid = _make_workflow(world)
    real, held = Path.replace, []

    def replace(self, target):
        if self.name == "state.json.tmp" and len(held) < 2:
            held.append(1)
            raise PermissionError(13, "Access is denied")
        return real(self, target)

    monkeypatch.setattr(Path, "replace", replace)
    result = world.sync("a")
    assert len(held) == 2 and not result["failed"], result
    assert f"workflow:{wid}" in json.loads((settings.data_dir / "sync" / "state.json").read_text(encoding="utf-8"))


def test_one_bundle_read_alone_is_the_same_as_in_the_whole_list(world):
    wid, gid = _make_workflow(world)
    (settings.data_dir / "answer_memory.json").write_text("{}", encoding="utf-8")
    everything = local_bundles("u_sam")
    assert set(everything) == {f"group:{gid}", f"workflow:{wid}", "private:u_sam"}
    for bundle_id, bundle in everything.items():
        assert local_bundles("u_sam", bundle_id) == {bundle_id: bundle}
