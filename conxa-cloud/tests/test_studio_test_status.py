"""A Studio test survives its pause and reports the truth (BUILD-96 (3), BUILD-107 (4), BUILD-116 (6)(11), RT-19 (3))."""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "conxa-builder" / "python"))

from conxa_compile import conxa_runtime  # noqa: E402
from conxa_compile.packaging import runtime_tool
from conxa_compile.sign_in import saved_session
from conxa_compile.conversation.lifecycle import derive_lifecycle  # noqa: E402
from conxa_core.config import settings  # noqa: E402
from conxa_core.storage import skill_pack_store, workflow_store  # noqa: E402
from handlers import approve_flow, test_flow, test_run, workflows  # noqa: E402
from handlers.protocol import _CommandError  # noqa: E402

PARK_ENV = test_run._TEST_RUN_ENV


@pytest.fixture()
def store(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "data_dir", tmp_path)
    monkeypatch.setattr(settings, "database_url", "")
    return tmp_path


# ── BUILD-96 (3): the paused test's process ─────────────────────────────────────────────────

def test_the_idle_close_outlasts_the_park_window_the_test_asks_for():
    assert runtime_tool._idle_timeout_s(PARK_ENV) > int(PARK_ENV["CONXA_RECOVERY_PARK_TTL_MS"]) / 1000
    assert runtime_tool._idle_timeout_s(None) == runtime_tool._IDLE_TIMEOUT_S
    assert test_flow._DECISION_TIMEOUT_S < runtime_tool._idle_timeout_s(PARK_ENV)


def test_a_process_is_never_reused_for_a_different_env(monkeypatch, tmp_path):
    spawned: list[dict] = []

    class Proc:
        def poll(self):
            return None

    def spawn(exe, runtime_dir, proc_env, version_tag=""):
        spawned.append(proc_env)
        entry = runtime_tool._PersistentRuntimeProcess(Proc(), version_tag=version_tag)
        entry.initialized = True
        return entry

    class Answer:
        def get(self, timeout=None):
            return {"result": {}}

    monkeypatch.setattr(runtime_tool, "_runtime_exe", lambda d: d / "conxa-runtime.exe")
    monkeypatch.setattr(runtime_tool, "_spawn", spawn)
    monkeypatch.setattr(runtime_tool, "_send", lambda entry, method, params: (1, Answer()))
    monkeypatch.setattr(runtime_tool, "_cache", {})
    timers: list[float] = []
    monkeypatch.setattr(runtime_tool.threading, "Timer",
                        lambda s, *a, **k: SimpleNamespace(start=lambda: timers.append(s), cancel=lambda: None))
    for env in (PARK_ENV, dict(PARK_ENV), None):
        runtime_tool.call_runtime_tool(tmp_path, "execute_skill", {}, env=env)
    assert len(spawned) == 2   # the same env reuses its process; no env gets another, with the default 3 minute pause
    assert timers == [runtime_tool._IDLE_TIMEOUT_S] * 3   # a finished answer closes at the normal idle time, whatever the env


def test_the_long_idle_wait_is_only_for_an_answer_that_shows_a_run_waiting_for_a_person():
    """LFB-040: a finished run closes the engine at the normal idle time; a question keeps it for the park window, a
    hand-over for its full 30 minutes."""
    plain, normal = {"content": [{"type": "text", "text": "Done."}]}, runtime_tool._IDLE_TIMEOUT_S
    assert runtime_tool._idle_timeout_s(PARK_ENV, plain) == normal
    assert runtime_tool._idle_timeout_s(PARK_ENV, {"_meta": {"conxa/failure": {}}}) == normal
    for key in ("conxa/fork", "conxa/guard", "conxa/agent_span", "conxa/proof_wait", "conxa/handed_off"):
        assert runtime_tool._idle_timeout_s(PARK_ENV, {"_meta": {key: {"run_id": "r"}}}) == 900 + 60
    handover = {"_meta": {"conxa/handover": {"run_id": "r"}}}
    assert runtime_tool._idle_timeout_s(PARK_ENV, handover) == 30 * 60 + 60   # not cut at the question window
    assert runtime_tool._idle_timeout_s(None, handover) == 30 * 60 + 60
    assert runtime_tool._idle_timeout_s(PARK_ENV) == 900 + 60                  # a failed call: unknown, so keep the long wait


# ── BUILD-96 (3) + BUILD-107 (4): the real test command ─────────────────────────────────────

def _drive_test(monkeypatch, tmp_path, runtime_text, phases=()):
    from conxa_core.storage.json_store import write_skill

    wf = workflow_store.create_workflow("Send report", "https://x.example.test", group_id="g")
    write_skill("sk_status", {"skills": [{"steps": []}], "inputs": []})
    saved = workflow_store.get_workflow(wf.id)
    saved.session_id, saved.skill_id = "s", "sk_status"
    workflow_store.save_workflow(saved)

    conxa_dir = tmp_path / "sandbox"
    (conxa_dir / "conxa-app" / "current").mkdir(parents=True)
    (conxa_dir / "conxa-app" / "current" / "server.js").write_text("", encoding="utf-8")
    from conxa_core.workspace import LOCAL_WORKSPACE_ID, workspace_dir_slug

    (tmp_path / "skill-packs" / workspace_dir_slug(LOCAL_WORKSPACE_ID)).mkdir(parents=True)
    pack = SimpleNamespace(build=SimpleNamespace(output_path=str(tmp_path), last_built_at=time.time() + 60))
    monkeypatch.setattr(skill_pack_store, "get_skill_pack", lambda _ws: pack)
    monkeypatch.setattr(test_flow, "_built_package_has", lambda *a: True)
    monkeypatch.setattr(conxa_runtime, "resolve_runtime_dir", lambda: tmp_path)
    monkeypatch.setattr(conxa_runtime, "_bootstrap_app_dir", lambda: tmp_path)
    monkeypatch.setattr(conxa_runtime, "ensure_test_sandbox", lambda *a: (conxa_dir, tmp_path / "data"))
    monkeypatch.setattr(conxa_runtime, "stale_app_layer_files", lambda *a: [])
    monkeypatch.setattr(conxa_runtime, "sync_skill_pack", lambda *a, **k: None)
    monkeypatch.setattr(conxa_runtime, "ensure_chromium_installed", lambda *a, **k: None)
    monkeypatch.setattr(test_run, "_stage_runtime_auth", lambda *a, **k: None)
    monkeypatch.setattr(test_run, "_sign_in_setup_drift", lambda *a: None)
    envs: list[dict] = []

    def call(runtime_dir, tool, args, **kwargs):
        envs.append(kwargs.get("env"))
        for entry in phases:
            kwargs["phase_sink"](entry)
        return {"content": [{"type": "text", "text": runtime_text}]}

    monkeypatch.setattr(runtime_tool, "call_runtime_tool", call)

    class Backend(test_run.TestRunMixin, workflows.WorkflowsMixin):
        def _require_no_unanswered_questions(self, _workflows):
            pass

        def _tf_ensure_built(self, *_a):
            pass

        def _answer_popup_choice(self, *_a):
            return None

    with pytest.raises(_CommandError) as raised:
        Backend().cmd_test_workflow({"workflow_id": wf.id, "use_ai": False}, "r")
    return workflow_store.get_workflow(wf.id), raised.value, envs


@pytest.mark.parametrize("lead, outcome, note", [
    ("Couldn't confirm.", "couldnt_confirm", "Couldn’t confirm the last test"),
    ("Partly done.", "partly_done", "only partly finished"),
])
def test_a_run_that_could_not_be_judged_is_not_stored_as_failed(store, monkeypatch, lead, outcome, note):
    wf, error, envs = _drive_test(monkeypatch, store, f"{lead} Look at the app.")
    assert error.outcome == outcome
    assert wf.last_test_status == "never" and wf.last_test_outcome["outcome"] == outcome
    assert wf.last_test_error.startswith(lead)            # chat and the evidence still read what happened
    state = derive_lifecycle(wf)
    assert state["substate"] == "unconfirmed" and note in state["note"]
    assert "investigate" in state["allowed_actions"] and "approve" not in state["allowed_actions"]
    assert envs and all(e["CONXA_RECOVERY_PARK_TTL_MS"] == "900000" for e in envs)


def test_an_ordinary_failure_is_still_failed(store, monkeypatch):
    wf, error, _envs = _drive_test(monkeypatch, store, "Step 2 (click) failed: Element is disabled")
    assert wf.last_test_status == "failed" and wf.last_test_outcome is None and error.outcome is None


def test_the_failure_is_filed_under_the_run_that_failed(store, monkeypatch):
    # "Yes, go ahead" resumes under a new run id; the screenshot of the failure is saved under that one.
    wf, _error, _envs = _drive_test(monkeypatch, store, "Step 2 (click) failed: nope",
                                    phases=({"run_id": "r_before_pause"}, {"run_id": "r_after_yes"}))
    assert wf.last_test_run_id == "r_after_yes"


def test_cancel_reaches_the_process_the_test_runs_in(monkeypatch):
    seen = {}
    monkeypatch.setattr(runtime_tool, "call_runtime_tool", lambda *a, **k: seen.update(k))
    monkeypatch.setitem(test_run._active_test_runs, "wf1",
                        {"run_id": "r1", "runtime_dir": Path("."), "conxa_dir": Path("."), "env": PARK_ENV})
    test_run._cancel_active_test_run("wf1")
    assert seen["env"] is PARK_ENV


# ── RT-19 (3): which inputs are files ───────────────────────────────────────────────────────

def test_upload_inputs_are_offered_a_file_picker():
    steps = [
        {"action": {"action": "upload", "value": "report.pdf"}},       # a recorded file name is not a path
        {"action": "for_each", "steps": [{"action": {"action": "upload"}, "value": "{{ photo }}"}]},
        {"action": {"action": "type"}, "value": "{{name}}"},
    ]
    assert test_flow._file_inputs(steps) == {"file_path", "photo"}


# ── BUILD-116 (6): Studio running older code ────────────────────────────────────────────────

def test_a_python_file_saved_after_start_makes_studio_stale(monkeypatch, tmp_path):
    handlers = tmp_path / "conxa-builder" / "python" / "handlers"
    handlers.mkdir(parents=True)
    source = handlers / "x.py"
    source.write_text("", encoding="utf-8")
    os.utime(source, (approve_flow._STARTED_AT - 60,) * 2)
    assert approve_flow.stale_studio_code(tmp_path) is False
    os.utime(source, (approve_flow._STARTED_AT + 60,) * 2)
    assert approve_flow.stale_studio_code(tmp_path) is True
    monkeypatch.setattr(sys, "frozen", True, raising=False)
    assert approve_flow.stale_studio_code(tmp_path) is False   # an installed Studio never says it


# ── BUILD-116 (11): unlocked saved sign-ins ─────────────────────────────────────────────────

def test_only_unlocked_saved_sign_ins_are_counted(monkeypatch, tmp_path):
    monkeypatch.setattr(saved_session.sys, "platform", "win32")
    auth = tmp_path / "groups" / "g1" / "auth"
    auth.mkdir(parents=True)
    (auth / "plain.json").write_text(json.dumps({"cookies": [], "origins": []}), encoding="utf-8")
    (auth / "locked.json").write_text(json.dumps({saved_session.MARK: 1, "dpapi": "x"}), encoding="utf-8")
    (auth / "half.json.tmp").write_text("{", encoding="utf-8")
    (auth / "broken.json").write_text("{", encoding="utf-8")
    assert saved_session.unsealed_sessions(tmp_path) == [auth / "plain.json"]
