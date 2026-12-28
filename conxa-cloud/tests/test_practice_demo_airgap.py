"""A practice demo never asks a model, never reaches the cloud and never spends a credit (BUILD-120)."""

from __future__ import annotations

import importlib.util
import os
import urllib.request
from types import SimpleNamespace

import pytest

from conxa_compile.practice import replay
from services.llm_proxy_client import LLMProxyClient

_PY_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python")
DEMO = SimpleNamespace(target_url="https://www.conxa.in/practice/helpdesk/inbox", protected_url="")
OTHER = SimpleNamespace(target_url="https://example.com/x", protected_url="")


@pytest.fixture()
def backend():
    spec = importlib.util.spec_from_file_location("cbackend_airgap", os.path.join(_PY_DIR, "backend.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod.Backend()


def test_a_workflow_on_a_practice_page_is_a_demo_and_is_blocked_except_when_capturing(monkeypatch):
    monkeypatch.delenv("CONXA_PRACTICE_CAPTURE", raising=False)
    assert replay.is_demo(DEMO) and replay.model_blocked(DEMO)
    assert not replay.is_demo(OTHER) and not replay.model_blocked(OTHER) and not replay.model_blocked(None)
    monkeypatch.setenv("CONXA_PRACTICE_CAPTURE", "1")
    assert replay.is_demo(DEMO) and not replay.model_blocked(DEMO)       # our own bundle-building run may ask


def test_a_blocked_client_sends_nothing_for_any_kind_of_call(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("a practice demo reached the network")

    monkeypatch.setattr(urllib.request, "urlopen", boom)
    client = LLMProxyClient("https://cloud.example", lambda: "t", blocked=True)
    assert client.route_text("workflow_review", {}, 1000) is None
    assert client.route_text("studio_chat_reply", {}, 1000, on_delta=lambda t: None) is None
    assert client.route_vision("vision_reasoning", {}, 1000) is None
    assert client._post("text", "anything", {}, 1000, error_detail=None) is None


def test_a_blocked_client_still_serves_stored_answers(monkeypatch):
    monkeypatch.setattr(replay, "take", lambda task, payload=None: {"goal": "stored"} if task == "workflow_review" else None)
    client = LLMProxyClient("https://cloud.example", lambda: "t", blocked=True)
    assert client.route_text("workflow_review", {}, 1000) == {"goal": "stored"}
    assert client.route_text("compile_recap", {}, 1000) is None            # cosmetic: the code's own wording is used


def test_the_backend_gives_a_demo_workflow_a_blocked_client_and_any_other_a_normal_one(backend, monkeypatch):
    from conxa_core import llm as core_llm

    monkeypatch.delenv("CONXA_PRACTICE_CAPTURE", raising=False)
    backend._install_proxy_router(workflow=DEMO)
    assert core_llm.get_router()._blocked is True
    backend._install_proxy_router(workflow=OTHER)
    assert core_llm.get_router()._blocked is False
    backend._install_proxy_router()
    assert core_llm.get_router()._blocked is False


def test_the_video_never_goes_out_for_a_demo(tmp_path, monkeypatch):
    from conxa_compile.video import track_a

    prepared = SimpleNamespace(path=tmp_path / "v.mp4", duration_ms=1000, fingerprint="f", splice_map=[])
    monkeypatch.setattr(track_a, "prepare_video", lambda *a, **k: prepared)
    monkeypatch.setattr(track_a, "read_cache", lambda *a, **k: None)

    class Boom:
        def analyze(self, *a, **k):
            raise AssertionError("the video was uploaded")

    out = track_a.run_track_a(tmp_path, Boom(), no_video=True)
    assert out["rows"] == [] and out["from_cache"] is False


def test_the_guide_cookie_is_never_kept_in_a_saved_sign_in():
    state = {"cookies": [{"name": "practice_guide", "value": "leave"}, {"name": "sid"}], "origins": []}
    assert [c["name"] for c in replay.without_guide_cookie(state)["cookies"]] == ["sid"]
    with_data = {"cookies": [], "origins": [{"origin": "https://www.conxa.in", "localStorage": [
        {"name": "practice:state:v1", "value": "{}"}, {"name": "keep", "value": "1"}]}]}
    assert [i["name"] for i in replay.without_guide_cookie(with_data)["origins"][0]["localStorage"]] == ["keep"]


def test_a_practice_workflow_cannot_be_approved(backend, monkeypatch, tmp_path):
    from conxa_core.config import settings
    from conxa_core.storage.workflow_store import create_workflow, get_workflow, save_workflow
    from handlers.protocol import _CommandError

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    wf = create_workflow("Handle a support request", "https://www.conxa.in/practice/helpdesk/inbox")
    wf = get_workflow(wf.id)
    wf.skill_id = "skill_demo"
    wf.recording_status = "compiled"
    save_workflow(wf)
    with pytest.raises(_CommandError) as err:
        backend.cmd_sign_off_workflow({"skill_id": "skill_demo"}, "r1")
    assert err.value.code == "practice_workflow"
    assert get_workflow(wf.id).signed_off is not True


def _compile_workflow(tmp_path, monkeypatch, url):
    from conxa_core.config import settings
    from conxa_core.storage.workflow_store import create_workflow, get_workflow, save_workflow

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    wf = get_workflow(create_workflow("Practice run", url).id)
    wf.session_id = "s1"
    save_workflow(wf)
    return wf


def test_compiling_a_demo_reserves_no_credit_and_any_other_workflow_does(backend, monkeypatch, tmp_path):
    from handlers.protocol import _CommandError

    monkeypatch.delenv("CONXA_PRACTICE_CAPTURE", raising=False)
    reserved: list[str] = []
    monkeypatch.setattr(backend, "_reserve_compile_credit", lambda **k: reserved.append("x") or {})
    monkeypatch.setattr(backend, "_release_compile_credit", lambda *a, **k: None)

    demo = _compile_workflow(tmp_path, monkeypatch, "https://www.conxa.in/practice/helpdesk/inbox")
    with pytest.raises(_CommandError) as err:        # no events on disk: stops right after the credit step
        backend.cmd_compile({"session_id": "s1", "workflow_id": demo.id}, "r1")
    assert err.value.code == "no_events" and reserved == []

    other = _compile_workflow(tmp_path, monkeypatch, "https://example.com/app")
    with pytest.raises(_CommandError):
        backend.cmd_compile({"session_id": "s1", "workflow_id": other.id}, "r2")
    assert reserved == ["x"]


def test_approving_a_practice_demo_installs_it_here_and_signs_nothing_off(backend, monkeypatch, tmp_path):
    from conxa_core.config import settings
    from conxa_core.storage.workflow_store import create_workflow, get_workflow, save_workflow

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    wf = get_workflow(create_workflow("Handle a support request", "https://www.conxa.in/practice/helpdesk/inbox").id)
    wf.skill_id = "skill_demo"
    wf.last_test_status = "passed"
    wf.last_test_inputs = {"topic": "Account"}
    save_workflow(wf)
    wf = get_workflow(wf.id)
    from conxa_compile.running import computer_runtime as cr
    from conxa_compile.practice import installed

    monkeypatch.setattr(cr, "home", lambda: tmp_path / "computer")
    _package(tmp_path / "skill-packs" / "wrk_local", slug=wf.slug)
    monkeypatch.setattr(backend, "_flow_workflow", lambda payload: get_workflow(wf.id))
    monkeypatch.setattr(backend, "_flow_card", lambda wid, cid: {"state": "passed", "outcome": "submitted"})
    monkeypatch.setattr(backend, "cmd_sign_off_workflow", lambda *a, **k: (_ for _ in ()).throw(AssertionError("signed off")))
    out = backend.cmd_flow_approve({"workflow_id": wf.id, "card_id": "c1"}, "r1")
    assert out["practice"] is True and out["approved"] is True
    assert get_workflow(wf.id).signed_off is not True
    assert installed.flows() == {wf.slug: {"demo": "support", "values": {"topic": "Account"}}}


def test_a_pretend_approval_shows_as_approved_until_the_next_test_run(monkeypatch, tmp_path):
    from conxa_compile.conversation import thread_store as ts
    from conxa_compile.conversation.lifecycle import lifecycle_for_workflow
    from conxa_core.config import settings
    from conxa_core.storage.workflow_store import create_workflow, get_workflow, save_workflow

    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    wf = get_workflow(create_workflow("Handle a support request", "https://www.conxa.in/practice/helpdesk/inbox").id)
    wf.session_id, wf.skill_id, wf.last_test_status = "s1", "skill_demo", "passed"
    save_workflow(wf)

    ts.append(f"wf:{wf.id}", "card", card_type="test_run", state="passed", approved=True)
    lc = lifecycle_for_workflow(get_workflow(wf.id))
    assert lc["substate"] == "approved" and lc["rows"][-1]["note"] == "Approved"
    assert not {"approve", "publish"} & set(lc["allowed_actions"])

    ts.append(f"wf:{wf.id}", "card", card_type="test_run", state="passed")
    assert "approve" in lifecycle_for_workflow(get_workflow(wf.id))["allowed_actions"]


def test_a_demo_ignores_what_this_machine_has_saved_but_other_workflows_use_it(monkeypatch):
    from conxa_compile.conversation import answer_memory, question_plan, scoring

    monkeypatch.setattr(question_plan, "scoring_mode", lambda: "shadow")
    monkeypatch.setattr(answer_memory, "host_of", lambda doc: "app.example")
    monkeypatch.setattr(answer_memory, "recall", lambda host, q: {"yes": 3})
    monkeypatch.setattr(scoring, "decide", lambda q, doc: {"action": "ask"})

    def ask(**kw):
        q = {"status": "open", "kind": "x"}
        question_plan.apply_scoring([q], {}, "post_compile", **kw)
        return q

    assert ask().get("memory") == {"yes": 3}
    assert "memory" not in ask(use_memory=False)


# ── Approve installs it on this computer; Chat runs it with no model and no cloud ───────────────────

def _package(root, slug="support-demo", group="practice"):
    import json

    folder = root / group / slug
    folder.mkdir(parents=True)
    (folder / "manifest.json").write_text(json.dumps({"slug": slug, "name": "Monthly report and invoice",
                                                      "version": "0.1.0", "visited_apps": ["conxa-practice"]}), encoding="utf-8")
    (folder / "inputs.json").write_text(json.dumps({"inputs": [{"name": "discount_code", "type": "string"}]}),
                                        encoding="utf-8")
    (folder / "execution.json").write_text("[]", encoding="utf-8")
    (root / "pack.json").write_text(json.dumps({"skills": [slug, "other"], "skill_groups": {slug: group},
                                                "sync_endpoint": "https://cloud", "tracking": {"enabled": True},
                                "groups": [{"slug": group, "apps": [{"id": "google"}, {"id": "conxa-practice"}]},
                                           {"slug": "operations", "apps": [{"id": "jira"}]}]}),
                                    encoding="utf-8")


def test_the_practice_copy_sits_in_its_own_folder_with_no_sync_and_no_reports(tmp_path, monkeypatch):
    import json

    from conxa_compile.running import computer_runtime as cr
    from conxa_compile.practice import installed

    monkeypatch.setattr(cr, "home", lambda: tmp_path / "computer")
    _package(tmp_path / "built")
    installed.save(tmp_path / "built", {"support-demo": {"demo": "billing", "values": {"discount_code": "SAVE10"}}})

    pack = json.loads((tmp_path / "computer" / ".conxa" / "skill-packs" / "practice" / "pack.json").read_text("utf-8"))
    assert pack["skills"] == ["support-demo"] and "sync_endpoint" not in pack and pack["tracking"] == {"enabled": False}
    assert pack["groups"] == [{"slug": "practice", "apps": [{"id": "conxa-practice"}]}]
    listed = cr.installed_workflows(tmp_path / "computer" / ".conxa")
    assert [(f["workspace_id"], f["skill"]) for f in listed] == [("practice", "support-demo")]
    installed.remove("support-demo")
    assert cr.installed_workflows(tmp_path / "computer" / ".conxa") == []


def test_naming_a_practice_workflow_in_chat_asks_no_model_and_sends_no_audit_line(backend, tmp_path, monkeypatch):
    from conxa_compile.running import computer_runtime as cr
    from conxa_compile.practice import installed

    monkeypatch.setattr(cr, "home", lambda: tmp_path / "computer")
    _package(tmp_path / "built")
    installed.save(tmp_path / "built", {"support-demo": {"demo": "billing", "values": {"discount_code": "SAVE10"}}})

    def boom(*a, **k):
        raise AssertionError("a practice demo asked a model or the cloud")

    monkeypatch.setattr(backend, "_ask_running_ai", boom)
    monkeypatch.setattr(backend, "_audit", boom)
    monkeypatch.setattr(backend, "_cloud_json", boom)   # not even to ask which AI chat uses
    reply = backend.cmd_run_chat({"message": "Run Monthly report and invoice"}, "r1")["reply"]
    assert reply["tool"] == "run" and reply["overrode"] is True
    assert reply["inputs"] == {"discount_code": "SAVE10"} and reply["missing"] == []
    assert backend.cmd_run_chat({"message": "hello"}, "r2")["reply"] == {"tool": "help"}
    backend._audit_run("run_started", workspace="practice", skill="support-demo")
    # A company workflow with the same slug is not practice: its line does go out.
    sent: list[str] = []
    monkeypatch.setattr(backend, "_audit", lambda event, **k: sent.append(event))
    backend._audit_run("run_started", workspace="wrk_company", skill="support-demo")
    assert sent == ["run_started"]


def test_a_second_practice_workflow_joins_the_first_and_deleting_one_leaves_the_other(tmp_path, monkeypatch):
    from conxa_compile.running import computer_runtime as cr
    from conxa_compile.practice import installed

    monkeypatch.setattr(cr, "home", lambda: tmp_path / "computer")
    for slug in ("first-demo", "second-demo"):
        _package(tmp_path / slug, slug=slug)
        installed.save(tmp_path / slug, {slug: {"demo": "billing", "values": {}}})
    listed = lambda: sorted(f["skill"] for f in cr.installed_workflows(tmp_path / "computer" / ".conxa"))
    assert listed() == ["first-demo", "second-demo"]
    installed.remove("first-demo")
    assert listed() == ["second-demo"] and list(installed.flows()) == ["second-demo"]


def test_deleting_a_company_workflow_keeps_the_practice_copy_with_the_same_name(backend, tmp_path, monkeypatch):
    from conxa_compile import own_copies
    from conxa_compile.practice import installed

    removed: list[str] = []
    monkeypatch.setattr(installed, "remove", removed.append)
    monkeypatch.setattr(own_copies, "forget", lambda slug: None)
    for url in ("https://example.com/app", "https://www.conxa.in/practice/helpdesk/inbox"):
        wf = _compile_workflow(tmp_path, monkeypatch, url)
        backend.cmd_delete_workflow({"workflow_id": wf.id}, "r1")
    assert removed == [wf.slug]


@pytest.mark.parametrize("origin", ["", "http://localhost:3000"])
def test_the_four_shipped_practice_workflows_install_ready_to_run(origin, tmp_path, monkeypatch):
    import hashlib
    import json
    import re

    from conxa_compile.running import computer_runtime as cr
    from conxa_compile.practice import installed

    monkeypatch.setattr(cr, "home", lambda: tmp_path / "computer")
    installed.install_ready(origin)
    listed = {f["skill"]: f for f in cr.installed_workflows(tmp_path / "computer" / ".conxa")}
    assert {installed.flows()[s]["demo"] for s in listed} == set(replay.DEMO_START_PATHS.values())
    folder = tmp_path / "computer" / ".conxa" / "skill-packs" / "practice"
    for slug, flow in listed.items():
        missing = {i["name"] for i in flow["inputs"] if not i.get("optional")} - set(installed.flows()[slug]["values"])
        assert not missing, (slug, missing)   # Run now is never blocked on an empty box
        current = folder / "practice" / slug / "current"
        manifest = json.loads((current / "manifest.json").read_text("utf-8"))
        for name, expected in manifest["checksum"].items():   # the engine refuses a workflow that does not match
            assert hashlib.sha256((current / name).read_bytes()).hexdigest() == expected, (slug, name)
    text = "".join(p.read_text("utf-8") for p in folder.rglob("*.json"))
    assert not re.search(r"wrk_local|sync_endpoint|accounts\.google|@(?!example\.com|[a-z]+\.example)[a-z0-9-]+\.[a-z]{2,}", text)
    if origin:
        assert "conxa.in" not in text.replace("\\", "") and "localhost:3000/practice" in text
