"""The log behind "Report this problem": enough to find the bug, without what the person typed or the run read."""

import json

from conxa_compile.running import run_report


def _build(tmp_path, **run):
    return run_report.build({"name": "GST return", "ok": False, **run}, app_version="1.2.30", engine_version="app-v1.1.28",
                            log_dir=tmp_path)


def test_the_report_has_the_versions_the_failed_step_and_only_this_runs_engine_lines(tmp_path):
    rows = [{"msg": "execute_failed", "run_id": "r_1"}, {"msg": "other", "run_id": "r_2"}, {"msg": "no run"}]
    (tmp_path / "runtime.log").write_text("\n".join(json.dumps(r, separators=(",", ":")) for r in rows), encoding="utf-8")
    (tmp_path / "runtime.log.1").write_text('{"msg":"earlier","run_id":"r_1"}\n', encoding="utf-8")

    log = _build(tmp_path, message="Step 3 failed. (run_id: r_1)", steps=["Open the site", "FAILED: Click Download"])

    assert "1.2.30" in log and "app-v1.1.28" in log and "FAILED: Click Download" in log
    assert log.index("earlier") < log.index("execute_failed")
    assert "r_2" not in log and "no run" not in log


def test_typed_values_outputs_and_secrets_in_addresses_are_left_out(tmp_path):
    log = _build(
        tmp_path,
        message="Done.\nOutputs:\n  balance: 91,000\nWarning:\n  look at https://x.test/a?token=abc123&page=2 for ACME Traders",
        inputs={"company": "Acme Traders", "password": "pw1", "count": "2"},
    )

    assert "91,000" not in log and "abc123" not in log and "acme traders" not in log.lower()
    assert "[company]" in log and "page=2" in log and "Warning:" in log


def test_a_secret_is_hidden_at_any_length_and_a_run_without_a_log_still_reports(tmp_path):
    log = _build(tmp_path, message="typed pw1 here", inputs={"password": "pw1"})
    assert "pw1" not in log and "(no lines found for this run)" in log


def test_the_app_asks_for_a_run_and_gets_its_text_with_the_installed_version(tmp_path, monkeypatch):
    from conxa_compile.running import computer_runtime as cr
    from handlers.my_workflows import MyWorkflowsMixin

    monkeypatch.setattr(cr, "home", lambda: tmp_path)
    monkeypatch.setenv("CONXA_APP_VERSION", "1.2.30")
    current = tmp_path / ".conxa/skill-packs/org_a/_default/gst/current"
    current.mkdir(parents=True)
    (current / "manifest.json").write_text('{"name":"GST return","version":"1.4.0"}', encoding="utf-8")
    (tmp_path / ".conxa/skill-packs/org_a/pack.json").write_text('{"skills":["gst"]}', encoding="utf-8")
    (tmp_path / ".conxa/version.json").write_text('{"app_version":"app-v1.1.28"}', encoding="utf-8")

    log = MyWorkflowsMixin().cmd_my_run_report(
        {"workspace_id": "org_a", "skill": "gst", "name": "GST return", "ok": False, "message": "Stopped.", "at": 1798187996}, "r")["log"]

    assert "GST return 1.4.0" in log and "App version: 1.2.30" in log and "Engine version: app-v1.1.28" in log and "2026-12-25" in log
