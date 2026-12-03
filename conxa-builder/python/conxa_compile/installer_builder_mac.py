"""Builds the customer installer for Macs: one ``.pkg`` that works on Apple Silicon and Intel.

Runs on a Mac build machine (Conxa's GitHub Actions), never on a vendor's or customer's computer, because
signing needs Conxa's Apple certificates. It mirrors the Windows installer (``setup.nsi.tmpl``):

- the package carries both chips' runtime and the app layer, plus the company's ``pack.json`` and nothing else
  of the company's (skills arrive by the runtime's first sync);
- the postinstall script picks the chip it finds, installs into the signed-in person's ``~/.conxa``, and
  calls the runtime's ``register-mcp`` (only the runtime edits an AI app's MCP config).

Pure file work apart from the two Apple tools (``pkgbuild``, ``productbuild``), so the staging and the
scripts are testable anywhere.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Callable

_TEMPLATES = Path(__file__).parent / "installer_templates" / "mac"
_SAFE_ID = re.compile(r"^[A-Za-z0-9._-]+$")
ARCHES = ("arm64", "x64")


def _script_safe(name: str) -> str:
    """A company name that can sit inside a shell script's quotes: letters, digits, spaces and . _ - & only."""
    cleaned = re.sub(r"[^A-Za-z0-9 ._&-]", "", name).strip()
    return cleaned or "Conxa"


def _require_id(value: str, what: str) -> str:
    if not _SAFE_ID.match(value or ""):
        raise ValueError(f"unsafe {what}: {value!r}")
    return value


def render_scripts(
    out: Path,
    *,
    slug: str,
    company_name: str,
    host_version: str,
    app_version: str,
    environment: str,
) -> None:
    """Writes ``postinstall`` (into out/scripts) and ``install-user.sh`` + ``uninstall.command`` (into out/payload)."""
    _require_id(slug, "company id")
    _require_id(host_version, "runtime version")
    _require_id(app_version, "app version")
    # Same rule as the Windows installer: a dev-built installer lands in its own tree and channel.
    install_subdir, channel = (".conxa-dev", "dev") if environment == "dev" else (".conxa", "stable")
    values = {
        "{{COMPANY_SLUG}}": slug,
        "{{COMPANY_NAME}}": _script_safe(company_name),
        "{{RUNTIME_VERSION}}": host_version,
        "{{APP_VERSION}}": app_version,
        "{{INSTALL_SUBDIR}}": install_subdir,
        "{{CONXA_ENV}}": "dev" if environment == "dev" else "prod",
        "{{CONXA_UPDATE_CHANNEL}}": channel,
    }

    def render(template: str, dest: Path) -> None:
        text = (_TEMPLATES / template).read_text(encoding="utf-8")
        for key, value in values.items():
            text = text.replace(key, value)
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(text, encoding="utf-8", newline="\n")
        dest.chmod(0o755)

    render("postinstall.tmpl", out / "scripts" / "postinstall")
    render("install-user.sh.tmpl", out / "payload" / "install-user.sh")
    render("uninstall.command.tmpl", out / "payload" / "uninstall.command")


def stage_payload(
    payload: Path,
    *,
    slug: str,
    pack: dict,
    host_version: str,
    runtimes: dict[str, Path],
    keytars: dict[str, Path],
    app_dir: Path,
    app_version: str,
) -> None:
    """Lays out what the postinstall copies: both chips' runtime, the app layer and pack.json."""
    missing = [a for a in ARCHES if a not in runtimes or a not in keytars]
    if missing:
        raise RuntimeError(f"The Mac runtime for {', '.join(missing)} is not published yet; build it first.")
    rt = payload / "conxa-runtime" / host_version
    rt.mkdir(parents=True, exist_ok=True)
    for arch in ARCHES:
        shutil.copy2(runtimes[arch], rt / f"conxa-runtime-{arch}")
        shutil.copy2(keytars[arch], rt / f"keytar-{arch}.node")
    (rt / "version.json").write_text(
        json.dumps({"host_version": host_version, "runtime_version": host_version, "app_version": app_version}),
        encoding="utf-8",
    )
    if not (app_dir / "server.js").is_file():
        raise RuntimeError(f"The app layer is incomplete: {app_dir} has no server.js.")
    shutil.copytree(app_dir, payload / "conxa-app" / app_version)
    packs = payload / "skill-packs" / slug
    packs.mkdir(parents=True, exist_ok=True)
    (packs / "pack.json").write_text(json.dumps(pack, indent=2, ensure_ascii=False), encoding="utf-8")


def build_pkg(
    *,
    slug: str,
    company_name: str,
    version: str,
    environment: str,
    pack: dict,
    host_version: str,
    runtimes: dict[str, Path],
    keytars: dict[str, Path],
    app_dir: Path,
    app_version: str,
    out_path: Path,
    installer_identity: str | None = None,
    log: Callable[[str], None] = lambda _m: None,
    run: Callable[..., subprocess.CompletedProcess] = subprocess.run,
) -> Path:
    """Builds, and when ``installer_identity`` is given signs, the ``.pkg`` at ``out_path``.

    Notarization is a separate step in the workflow (it needs Apple credentials and a wait).
    """
    _require_id(version, "version")
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        render_scripts(
            tmp, slug=slug, company_name=company_name, host_version=host_version,
            app_version=app_version, environment=environment,
        )
        stage_payload(
            tmp / "payload", slug=slug, pack=pack, host_version=host_version, runtimes=runtimes,
            keytars=keytars, app_dir=app_dir, app_version=app_version,
        )
        component = tmp / "component.pkg"
        log("Packing the installer…")
        run(
            [
                "pkgbuild", "--root", str(tmp / "payload"),
                "--identifier", f"ai.conxa.installer.{slug}",
                "--version", version,
                # The payload waits here until the postinstall has copied it into the person's own folder.
                "--install-location", f"/private/tmp/conxa-installer-{slug}",
                "--scripts", str(tmp / "scripts"),
                str(component),
            ],
            check=True, capture_output=True, text=True,
        )
        cmd = ["productbuild", "--package", str(component)]
        if installer_identity:
            cmd += ["--sign", installer_identity]
            log("Signing the installer…")
        else:
            log("No Apple installer certificate: the installer is not signed.")
        out_path.parent.mkdir(parents=True, exist_ok=True)
        run(cmd + [str(out_path)], check=True, capture_output=True, text=True)
    return out_path
