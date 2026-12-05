"""The Mac customer installer (.pkg): its scripts, its payload layout, and the pkgbuild calls. The Apple tools
are replaced; the install script itself is run for real under bash with a fake runtime."""

from __future__ import annotations

import io
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

_PY_DIR = os.path.join(os.path.dirname(__file__), "..", "..", "conxa-builder", "python")
sys.path.insert(0, os.path.abspath(_PY_DIR))

from conxa_compile import installer_builder_mac as mac  # noqa: E402
from conxa_compile import installer_ci  # noqa: E402

def _working_bash() -> str | None:
    """A bash that really runs (on Windows `bash` may be the WSL launcher with no Linux installed)."""
    path = shutil.which("bash")
    if not path:
        return None
    try:
        done = subprocess.run([path, "-c", "echo ok"], capture_output=True, text=True, timeout=20)
    except (OSError, subprocess.SubprocessError):
        return None
    return path if done.stdout.strip() == "ok" else None


BASH = _working_bash()
HOST = "host-v1.2.0"
APP = "app-v3.0.0"
PACK = {"workspace_id": "org_acme", "sync_token": "SYNC-SECRET", "sync_endpoint": "https://cloud.test/x"}

FAKE_RUNTIME = """#!/bin/bash
# stands in for the real runtime: writes down what it was asked to do
echo "$(basename "$0") $* | CONXA_DIR=$CONXA_DIR CONXA_ENV=$CONXA_ENV CHANNEL=$CONXA_UPDATE_CHANNEL" >> "$CONXA_DIR/calls.log"
"""


def _fixture_files(root: Path):
    runtimes, keytars = {}, {}
    for arch in mac.ARCHES:
        (root / "rt").mkdir(exist_ok=True)
        runtimes[arch] = root / "rt" / f"rt-{arch}"
        runtimes[arch].write_text(FAKE_RUNTIME)
        keytars[arch] = root / "rt" / f"k-{arch}.node"
        keytars[arch].write_bytes(b"NODE-" + arch.encode())
    app = root / "app"
    app.mkdir(exist_ok=True)
    (app / "server.js").write_text("// app")
    return runtimes, keytars, app


def _render(tmp_path, **over):
    args = dict(slug="org_acme", company_name="Acme Corp", host_version=HOST, app_version=APP, environment="prod")
    args.update(over)
    mac.render_scripts(tmp_path, **args)


def test_all_placeholders_are_filled(tmp_path):
    _render(tmp_path)
    for f in (tmp_path / "scripts" / "postinstall", tmp_path / "payload" / "install-user.sh", tmp_path / "payload" / "uninstall.command"):
        text = f.read_text()
        assert "{{" not in text and "org_acme" in text
    assert 'HOST_VER="host-v1.2.0"' in (tmp_path / "payload" / "install-user.sh").read_text()


def test_dev_installers_use_their_own_folder_and_channel(tmp_path):
    _render(tmp_path, environment="dev")
    text = (tmp_path / "payload" / "install-user.sh").read_text()
    assert '$HOME/.conxa-dev"' in text and 'CONXA_UPDATE_CHANNEL="dev"' in text and 'CONXA_ENV="dev"' in text


@pytest.mark.skipif(BASH is None, reason="needs bash")
def test_every_script_is_valid_shell(tmp_path):
    _render(tmp_path)
    for f in (tmp_path / "scripts" / "postinstall", tmp_path / "payload" / "install-user.sh", tmp_path / "payload" / "uninstall.command"):
        done = subprocess.run([BASH, "-n", str(f)], capture_output=True, text=True)
        assert done.returncode == 0, done.stderr


def test_a_hostile_company_name_cannot_reach_the_shell(tmp_path):
    _render(tmp_path, company_name="Acme'; rm -rf ~ #\"$(reboot)`id`")
    for f in (tmp_path / "payload" / "install-user.sh", tmp_path / "payload" / "uninstall.command"):
        text = f.read_text()
        assert "$(reboot)" not in text and "`id`" not in text and "';" not in text.split("display notification")[-1][:80]
    assert installer_ci._safe_stem("Acme'; rm -rf ~") == "Acmerm-rf"


@pytest.mark.parametrize("field,value", [("slug", "a b"), ("slug", "x;y"), ("host_version", "v1$(x)"), ("app_version", "../x")])
def test_unsafe_ids_are_refused(tmp_path, field, value):
    with pytest.raises(ValueError):
        _render(tmp_path, **{field: value})


def test_payload_holds_both_chips_the_app_and_only_pack_json(tmp_path):
    runtimes, keytars, app = _fixture_files(tmp_path)
    payload = tmp_path / "payload"
    mac.stage_payload(payload, slug="org_acme", pack=PACK, host_version=HOST, runtimes=runtimes, keytars=keytars,
                      app_dir=app, app_version=APP)
    files = sorted(str(p.relative_to(payload)).replace("\\", "/") for p in payload.rglob("*") if p.is_file())
    assert files == [
        "conxa-app/app-v3.0.0/server.js",
        f"conxa-runtime/{HOST}/conxa-runtime-arm64",
        f"conxa-runtime/{HOST}/conxa-runtime-x64",
        f"conxa-runtime/{HOST}/keytar-arm64.node",
        f"conxa-runtime/{HOST}/keytar-x64.node",
        f"conxa-runtime/{HOST}/version.json",
        "skill-packs/org_acme/pack.json",
    ]
    assert json.loads((payload / "skill-packs" / "org_acme" / "pack.json").read_text()) == PACK


def test_a_missing_chip_stops_the_build_with_a_clear_message(tmp_path):
    runtimes, keytars, app = _fixture_files(tmp_path)
    del runtimes["x64"]
    with pytest.raises(RuntimeError, match="x64 is not published yet"):
        mac.stage_payload(tmp_path / "p", slug="s", pack=PACK, host_version=HOST, runtimes=runtimes, keytars=keytars,
                          app_dir=app, app_version=APP)


def test_an_incomplete_app_layer_stops_the_build(tmp_path):
    runtimes, keytars, app = _fixture_files(tmp_path)
    (app / "server.js").unlink()
    with pytest.raises(RuntimeError, match="no server.js"):
        mac.stage_payload(tmp_path / "p", slug="s", pack=PACK, host_version=HOST, runtimes=runtimes, keytars=keytars,
                          app_dir=app, app_version=APP)


def test_build_pkg_runs_pkgbuild_then_productbuild_and_signs_when_given_an_identity(tmp_path):
    runtimes, keytars, app = _fixture_files(tmp_path)
    calls, seen = [], {}

    def fake_run(cmd, **_kw):
        calls.append(cmd)
        if cmd[0] == "pkgbuild":
            root = Path(cmd[cmd.index("--root") + 1])
            scripts = Path(cmd[cmd.index("--scripts") + 1])
            seen["payload"] = sorted(p.name for p in root.iterdir())
            seen["postinstall"] = (scripts / "postinstall").is_file()
        return subprocess.CompletedProcess(cmd, 0, "", "")

    out = mac.build_pkg(slug="org_acme", company_name="Acme", version="2026.12.3", environment="prod", pack=PACK,
                        host_version=HOST, runtimes=runtimes, keytars=keytars, app_dir=app, app_version=APP,
                        out_path=tmp_path / "out" / "Acme.pkg", installer_identity="Developer ID Installer: Conxa", run=fake_run)
    assert out == tmp_path / "out" / "Acme.pkg"
    pkgbuild, productbuild = calls
    assert seen["payload"] == ["conxa-app", "conxa-runtime", "install-user.sh", "skill-packs", "uninstall.command"]
    assert seen["postinstall"] is True
    assert "ai.conxa.installer.org_acme" in pkgbuild and "/private/tmp/conxa-installer-org_acme" in pkgbuild
    assert productbuild[:2] == ["productbuild", "--package"] and "--sign" in productbuild
    assert productbuild[productbuild.index("--sign") + 1] == "Developer ID Installer: Conxa"


def test_build_pkg_without_an_identity_is_not_signed(tmp_path):
    runtimes, keytars, app = _fixture_files(tmp_path)
    calls = []
    mac.build_pkg(slug="s", company_name="A", version="1.0.0", environment="prod", pack=PACK, host_version=HOST,
                  runtimes=runtimes, keytars=keytars, app_dir=app, app_version=APP, out_path=tmp_path / "A.pkg",
                  run=lambda cmd, **_k: calls.append(cmd) or subprocess.CompletedProcess(cmd, 0, "", ""))
    assert "--sign" not in calls[1]


def test_pkg_version_keeps_the_numeric_part():
    assert installer_ci._pkg_version("2026.12.3") == "2026.12.3"
    assert installer_ci._pkg_version("1.2.3-beta.1") == "1.2.3"
    assert installer_ci._pkg_version("junk") == "1.0.0"


def test_build_log_prints_on_a_cp1252_console(tmp_path, monkeypatch):
    out = io.TextIOWrapper(io.BytesIO(), encoding="cp1252")  # what the Windows build machine gives Python
    monkeypatch.setattr(sys, "stdout", out)
    monkeypatch.delenv("GITHUB_OUTPUT", raising=False)

    def fake_build(_inputs, _api, out_dir):
        installer_ci._print_sink({"message": "Running makensis → setup.exe"})
        (out_dir / "setup.exe").write_bytes(b"x")
        return out_dir / "setup.exe"

    monkeypatch.setattr(installer_ci, "fetch_inputs", lambda *_a: {})
    monkeypatch.setattr(installer_ci, "build_windows", fake_build)
    assert installer_ci.main(["build", "--platform", "win", "--api", "x", "--build-id", "1", "--out", str(tmp_path)]) == 0


# ── the install script itself, run for real ────────────────────────────────────────────────

@pytest.mark.skipif(BASH is None or sys.platform == "win32", reason="runs the real script; needs a POSIX shell")
class TestInstallScript:
    def _install(self, tmp_path, home: Path | None = None):
        runtimes, keytars, app = _fixture_files(tmp_path)
        scratch = tmp_path / "build"
        _render(scratch)
        payload = scratch / "payload"
        mac.stage_payload(payload, slug="org_acme", pack=PACK, host_version=HOST, runtimes=runtimes, keytars=keytars,
                          app_dir=app, app_version=APP)
        (payload / "conxa-runtime" / HOST / "conxa-runtime-x64").chmod(0o755)
        home = home or tmp_path / "home"
        home.mkdir(exist_ok=True)
        env = {**os.environ, "HOME": str(home), "PAYLOAD": str(payload), "PATH": "/usr/bin:/bin"}
        done = subprocess.run([BASH, str(payload / "install-user.sh")], env=env, capture_output=True, text=True)
        return home, done

    def test_installs_into_the_persons_folder_and_calls_the_runtime(self, tmp_path):
        home, done = self._install(tmp_path)
        assert done.returncode == 0, done.stderr
        conxa = home / ".conxa"
        assert (conxa / "conxa-runtime" / "current" / "conxa-runtime").is_file()
        assert (conxa / "conxa-app" / "current" / "server.js").is_file()
        assert json.loads((conxa / "skill-packs" / "org_acme" / "pack.json").read_text()) == PACK
        assert (conxa / "uninstall-org_acme.command").is_file()
        calls = (conxa / "calls.log").read_text().splitlines()
        verbs = [c.split(" | ")[0].split(" ", 1)[1] for c in calls]
        assert verbs == ["--install-playwright", "sync", "register-mcp"]  # the order the Windows installer uses
        assert all("CONXA_ENV=prod" in c and "CHANNEL=stable" in c for c in calls)

    def test_a_newer_runtime_is_never_replaced(self, tmp_path):
        home = tmp_path / "home"
        cur = home / ".conxa" / "conxa-runtime" / "host-v9.0.0"
        cur.mkdir(parents=True)
        (cur / "version.json").write_text(json.dumps({"host_version": "host-v9.0.0"}))
        (cur / "conxa-runtime").write_text(FAKE_RUNTIME)
        (cur / "conxa-runtime").chmod(0o755)
        os.symlink(cur, home / ".conxa" / "conxa-runtime" / "current")
        _home, done = self._install(tmp_path, home=home)
        assert done.returncode == 0, done.stderr
        assert (home / ".conxa" / "conxa-runtime" / "current").resolve().name == "host-v9.0.0"
        assert not (home / ".conxa" / "conxa-runtime" / HOST).exists()
        assert (home / ".conxa" / "skill-packs" / "org_acme" / "pack.json").is_file()  # the company's pack still lands
