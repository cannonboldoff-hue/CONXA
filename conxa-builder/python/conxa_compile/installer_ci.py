"""Builds a customer installer inside Conxa's GitHub Actions job (``.github/workflows/build-installer.yml``).

    python -m conxa_compile.installer_ci build  --platform win|mac --api URL --build-id ID --out DIR
    python -m conxa_compile.installer_ci upload --platform win|mac --api URL --build-id ID --file PATH
    python -m conxa_compile.installer_ci fail   --platform win|mac --api URL --build-id ID --error TEXT

The job never has the company's data on disk beforehand: it fetches this build's inputs from Conxa Cloud with
the CI credential (env ``CONXA_ADMIN_TOKEN``), builds, and uploads the finished file straight back. The inputs
include the company's secret sync token, so nothing here prints ``pack.json`` or the token.

Windows reuses the very same builder Build Studio uses (``installer_builder.build_installer``), so a
cloud-built ``.exe`` is identical to a locally built one. Mac builds the ``.pkg`` (``installer_builder_mac``).
Only the standard library is needed for the Mac path; the Windows path also needs conxa-core.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import shutil
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path
from typing import Any

from conxa_compile.installer_builder_mac import ARCHES, _script_safe, build_pkg


def _token() -> str:
    token = os.environ.get("CONXA_ADMIN_TOKEN", "")
    if not token:
        raise RuntimeError("CONXA_ADMIN_TOKEN is not set")
    return token


def _request(url: str, *, method: str = "GET", data: Any = None, headers: dict[str, str] | None = None, timeout: int = 60):
    req = urllib.request.Request(url, data=data, method=method, headers=headers or {})
    return urllib.request.urlopen(req, timeout=timeout)  # noqa: S310 — https URLs from Conxa Cloud


def _cloud_json(api: str, path: str, *, method: str = "GET", body: dict | None = None) -> dict[str, Any]:
    data = json.dumps(body).encode() if body is not None else None
    headers = {"Authorization": f"Bearer {_token()}"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    with _request(f"{api.rstrip('/')}{path}", method=method, data=data, headers=headers) as resp:
        return json.loads(resp.read().decode())


def fetch_inputs(api: str, build_id: str) -> dict[str, Any]:
    return _cloud_json(api, f"/api/v1/installer-builds/ci/{build_id}/inputs")


def _download(url: str, dest: Path, sha256: str = "") -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    digest = hashlib.sha256()
    with _request(url, timeout=300) as resp, open(dest, "wb") as out:
        for chunk in iter(lambda: resp.read(1 << 20), b""):
            digest.update(chunk)
            out.write(chunk)
    if sha256 and digest.hexdigest() != sha256:
        dest.unlink(missing_ok=True)
        raise RuntimeError(f"{dest.name}: checksum mismatch")


def _dep(manifest: dict, name: str) -> dict:
    spec = (manifest.get("deps") or {}).get(name)
    if not spec or not spec.get("files"):
        raise RuntimeError(f"{name} is not published yet")
    return spec


def _safe_stem(display_name: str) -> str:
    return _script_safe(display_name).replace(" ", "") or "Conxa"


# ── Mac ──────────────────────────────────────────────────────────────────────────

def build_mac(inputs: dict[str, Any], api: str, out_dir: Path) -> Path:
    manifest = _cloud_public_json(api, "/api/v1/updates/deps-manifest")
    work = Path(tempfile.mkdtemp(prefix="conxa-mac-"))
    try:
        runtimes: dict[str, Path] = {}
        keytars: dict[str, Path] = {}
        versions = set()
        for arch in ARCHES:
            spec = _dep(manifest, f"conxa-runtime-mac-{arch}")
            versions.add(spec["version"])
            for f in spec["files"]:
                dest = work / "rt" / arch / f["filename"]
                _download(f["url"], dest, f.get("sha256", ""))
                if f["filename"] == "conxa-runtime":
                    runtimes[arch] = dest
                elif f["filename"] == "keytar.node":
                    keytars[arch] = dest
        if len(versions) != 1:
            raise RuntimeError(f"The two Mac runtimes are different versions: {sorted(versions)}")
        app_spec = _dep(manifest, "conxa-app")
        zip_file = app_spec["files"][0]
        zip_path = work / "app.zip"
        _download(zip_file["url"], zip_path, zip_file.get("sha256", ""))
        app_dir = work / "app" / app_spec["version"]
        with zipfile.ZipFile(zip_path) as z:
            z.extractall(app_dir)
        return build_pkg(
            slug=inputs["slug"],
            company_name=inputs["display_name"],
            version=_pkg_version(inputs["version"]),
            environment=inputs["environment"],
            pack=inputs["pack"],
            host_version=versions.pop(),
            runtimes=runtimes,
            keytars=keytars,
            app_dir=app_dir,
            app_version=app_spec["version"],
            out_path=out_dir / f"{_safe_stem(inputs['display_name'])}-Agent-Setup.pkg",
            installer_identity=os.environ.get("MAC_INSTALLER_IDENTITY") or None,
            log=print,
        )
    finally:
        shutil.rmtree(work, ignore_errors=True)


def _pkg_version(version: str) -> str:
    """pkgbuild wants dotted numbers; a dashed tag like 1.2.3-beta keeps its numeric core."""
    core = version.split("-", 1)[0]
    return core if core and all(p.isdigit() for p in core.split(".")) else "1.0.0"


def _cloud_public_json(api: str, path: str) -> dict[str, Any]:
    with _request(f"{api.rstrip('/')}{path}") as resp:
        return json.loads(resp.read().decode())


# ── Windows ──────────────────────────────────────────────────────────────────────

def build_windows(inputs: dict[str, Any], api: str, out_dir: Path) -> Path:
    """Runs Build Studio's own installer builder against a scratch copy of the company's pack."""
    # conxa_core reads these once at import, so they are set before anything imports it.
    studio_home = Path(tempfile.mkdtemp(prefix="conxa-win-"))
    os.environ["CONXA_STUDIO_HOME"] = str(studio_home)
    os.environ["CONXA_ENV"] = "dev" if inputs["environment"] == "dev" else "prod"
    os.environ.setdefault("SKILL_ALLOW_NO_PROVIDERS", "1")
    os.environ.setdefault("SKILL_ALLOW_ENV_MISMATCH", "1")
    try:
        from services import bootstrap

        manifest = bootstrap.fetch_manifest(api)
        for name, spec in bootstrap._host_deps(manifest).items():
            if not spec.get("managed_by"):
                bootstrap.apply_dep_update(name, spec)  # nsis, conxa-runtime, conxa-app; sets their env vars

        from conxa_core.config import settings
        from conxa_core.storage.skill_pack_store import get_or_create_skill_pack, set_build
        from conxa_core.workspace import workspace_dir_slug
        from conxa_compile.installer_builder import build_installer

        workspace_id = inputs["workspace_id"]
        slug = workspace_dir_slug(workspace_id)
        get_or_create_skill_pack(workspace_id, display_name=_script_safe(inputs["display_name"]))
        pack_dir = Path(settings.data_dir) / "skill-packs" / slug
        pack_dir.mkdir(parents=True, exist_ok=True)
        (pack_dir / "pack.json").write_text(json.dumps(inputs["pack"], indent=2, ensure_ascii=False), encoding="utf-8")
        set_build(workspace_id, str(pack_dir), inputs["version"])

        logo_path = None
        if inputs.get("logo_base64"):
            logo_path = str(studio_home / "logo.png")
            Path(logo_path).write_bytes(base64.b64decode(inputs["logo_base64"]))

        result = build_installer(workspace_id, logo_path=logo_path, version=inputs["version"], installer_name=None, realtime_sink=_print_sink)
        out_dir.mkdir(parents=True, exist_ok=True)
        dest = out_dir / result["filename"]
        shutil.copy2(result["installer_path"], dest)
        return dest
    finally:
        shutil.rmtree(studio_home, ignore_errors=True)


def _print_sink(event: dict) -> None:
    print(event.get("message", ""))


# ── result back to the cloud ─────────────────────────────────────────────────────

def upload(api: str, build_id: str, platform: str, path: Path) -> None:
    url = (f"{api.rstrip('/')}/api/v1/installer-builds/ci/{build_id}/result"
           f"?platform={platform}&filename={urllib.parse.quote(path.name)}")
    last: Exception | None = None
    for attempt in range(1, 4):
        try:
            with open(path, "rb") as fh:
                headers = {"Authorization": f"Bearer {_token()}", "Content-Type": "application/octet-stream",
                           "Content-Length": str(path.stat().st_size)}
                with _request(url, method="POST", data=fh, headers=headers, timeout=900):
                    return
        except (urllib.error.URLError, OSError) as exc:
            last = exc
            print(f"upload attempt {attempt} failed: {exc}", file=sys.stderr)
            time.sleep(10)
    raise RuntimeError(f"upload failed after 3 attempts: {last}")


def report_failure(api: str, build_id: str, platform: str, error: str) -> None:
    try:
        _cloud_json(api, f"/api/v1/installer-builds/ci/{build_id}/failed", method="POST",
                    body={"platform": platform, "error": error[:500]})
    except Exception as exc:  # noqa: BLE001 — the job is already failing; this is best effort
        print(f"could not report the failure: {exc}", file=sys.stderr)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="installer_ci")
    sub = parser.add_subparsers(dest="cmd", required=True)
    for name in ("build", "upload", "fail"):
        p = sub.add_parser(name)
        p.add_argument("--platform", required=True, choices=["win", "mac"])
        p.add_argument("--api", required=True)
        p.add_argument("--build-id", required=True)
        if name == "build":
            p.add_argument("--out", required=True)
        if name == "upload":
            p.add_argument("--file", required=True)
        if name == "fail":
            p.add_argument("--error", default="")
    args = parser.parse_args(argv)
    # The Windows runner's console is cp1252, which cannot print the build log's arrows.
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")

    if args.cmd == "build":
        inputs = fetch_inputs(args.api, args.build_id)
        out = Path(args.out)
        out.mkdir(parents=True, exist_ok=True)
        path = build_mac(inputs, args.api, out) if args.platform == "mac" else build_windows(inputs, args.api, out)
        print(f"built {path.name} ({path.stat().st_size // 1024} KB)")
        github_output = os.environ.get("GITHUB_OUTPUT")
        if github_output:
            with open(github_output, "a", encoding="utf-8") as fh:
                fh.write(f"file={path}\n")
    elif args.cmd == "upload":
        upload(args.api, args.build_id, args.platform, Path(args.file))
    else:
        report_failure(args.api, args.build_id, args.platform, args.error)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
