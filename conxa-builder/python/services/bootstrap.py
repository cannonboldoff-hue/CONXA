"""Dependency bootstrap and update manager for Build Studio.

The installer ships only the irreducible app (Electron + PyInstaller backend).
All other dependencies are managed independently from the app version:

- NSIS (makensis.exe)  -> deps/nsis/{version}/   (versioned, cloud manifest)
- Chromium             -> playwright-managed       (playwright install chromium)
- conxa-runtime.exe -> deps/conxa-runtime/{version}/  (versioned, cloud manifest)

On every startup, ``ensure_all()`` fetches the cloud manifest (cached 24 h),
compares each dep version against ``deps/installed.json``, and downloads only
what changed. Progress is reported through ``on_event`` so the Electron setup
screen can render it. Failures surface the exact URL so IT teams on proxied
networks can whitelist or pre-seed manually.

Updating a dep (e.g. runtime v1.0.1) requires only a cloud env-var change —
no new Build Studio release needed.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any, Callable

EventSink = Callable[[dict[str, Any]], None]


def _deps_dir() -> Path:
    base = (
        os.environ.get("CONXA_STUDIO_HOME")
        or os.environ.get("SKILL_DATA_DIR")
        or "~/.conxa-build-studio"
    )
    d = Path(os.path.expanduser(base)) / "deps"
    d.mkdir(parents=True, exist_ok=True)
    return d


# ── Which manifest deps this computer uses ────────────────────────────────────

def _mac_arch() -> str:
    """"arm64" or "x64": the key suffix the cloud uses for the Mac runtime entries."""
    import platform

    return "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"


def _local_dep_name(manifest_name: str) -> str | None:
    """The folder name a manifest dep installs under on this computer, or None when it is not for this computer.

    Windows keeps "nsis" and "conxa-runtime" exactly as before. A Mac has no NSIS, and takes the runtime entry
    for its own chip ("conxa-runtime-mac-arm64" / "conxa-runtime-mac-x64"), which installs as "conxa-runtime"
    so everything that looks the runtime up finds it in the same place on both systems.
    """
    is_mac_entry = manifest_name.startswith("conxa-runtime-mac-")
    if sys.platform == "darwin":
        if manifest_name == "nsis" or manifest_name == "conxa-runtime":
            return None
        if is_mac_entry:
            return "conxa-runtime" if manifest_name == f"conxa-runtime-mac-{_mac_arch()}" else None
        return manifest_name
    return None if is_mac_entry else manifest_name


def _host_deps(manifest: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """The manifest's deps that apply to this computer, keyed by their local folder name."""
    out: dict[str, dict[str, Any]] = {}
    for name, spec in (manifest.get("deps") or {}).items():
        local = _local_dep_name(name)
        if local is not None:
            out[local] = spec
    return out


def _runtime_file_name() -> str:
    return "conxa-runtime.exe" if sys.platform == "win32" else "conxa-runtime"


# ── Installed-versions ledger ─────────────────────────────────────────────────

def _installed_path() -> Path:
    return _deps_dir() / "installed.json"


def _manifest_cache_path() -> Path:
    return _deps_dir() / "manifest-cache.json"


def load_installed() -> dict[str, Any]:
    """Return the installed-versions ledger, or {} if it doesn't exist yet."""
    p = _installed_path()
    if not p.is_file():
        return {}
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}


def save_installed(data: dict[str, Any]) -> None:
    """Atomically write the installed-versions ledger."""
    p = _installed_path()
    tmp = p.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(p)


_installed_lock = threading.Lock()


def _record_installed(dep_name: str, version: str) -> None:
    """Read-modify-write the installed-versions ledger under a lock.

    ensure_all() downloads deps concurrently, so two apply_dep_update() calls
    can race a plain load_installed()/save_installed() pair — whichever
    writes last wins and silently drops the other dep's ledger entry.
    """
    with _installed_lock:
        installed = load_installed()
        installed[dep_name] = {"version": version}
        save_installed(installed)


# ── Manifest TTL cache ────────────────────────────────────────────────────────

def load_manifest_cache(cloud_api: str, *, force: bool = False) -> dict[str, Any]:
    """Return the deps manifest, using a local 24 h cache to avoid repeated fetches.

    Pass ``force=True`` to bypass the cache and always hit the cloud.
    """
    ttl = int(os.environ.get("CONXA_DEPS_MANIFEST_TTL_SECONDS", 86400))
    cache_path = _manifest_cache_path()

    if not force and cache_path.is_file():
        try:
            cached = json.loads(cache_path.read_text(encoding="utf-8"))
            if time.time() - float(cached.get("_cached_at", 0)) < ttl:
                return cached
        except Exception:
            pass

    manifest = fetch_manifest(cloud_api)
    manifest["_cached_at"] = time.time()
    tmp = cache_path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    tmp.replace(cache_path)
    return manifest


# ── Update detection ──────────────────────────────────────────────────────────

def check_for_updates(cloud_api: str, *, force: bool = False) -> list[dict[str, Any]]:
    """Return a list of deps that have a newer version available in the manifest.

    Each entry: {"dep": str, "installed": str|None, "available": str}
    Deps with ``managed_by`` (e.g. chromium managed by Playwright) are skipped.
    """
    manifest = load_manifest_cache(cloud_api, force=force)
    installed = load_installed()
    outdated: list[dict[str, Any]] = []
    for dep_name, dep_spec in _host_deps(manifest).items():
        if dep_spec.get("managed_by"):
            continue
        avail_ver = dep_spec.get("version")
        if not avail_ver:
            continue
        inst_ver = installed.get(dep_name, {}).get("version")
        version_dir = _deps_dir() / dep_name / avail_ver
        if inst_ver != avail_ver or not version_dir.is_dir():
            outdated.append({"dep": dep_name, "installed": inst_ver, "available": avail_ver})
    return outdated


# ── Generic atomic installer ──────────────────────────────────────────────────

def _configure_dep_env(dep_name: str, version_dir: Path) -> None:
    """Set the env var that downstream tools use to locate this dep."""
    if dep_name == "nsis":
        ready = _find_nsis_in_dir(version_dir)
        if ready:
            os.environ["MAKENSIS_PATH"] = str(ready)
    elif dep_name == "conxa-runtime":
        os.environ["CONXA_RUNTIME_LOCAL_DIR"] = str(version_dir)
    elif dep_name == "conxa-app":
        os.environ["CONXA_APP_LOCAL_DIR"] = str(version_dir)


def apply_dep_update(
    dep_name: str,
    dep_spec: dict[str, Any],
    on_event: EventSink | None = None,
) -> None:
    """Download, verify, and atomically install a new dep version.

    On success the previous version dir is kept as ``{version}.prev`` for
    one-step rollback. The installed-versions ledger is updated atomically.
    Leaves no partial state on failure — the temp dir is cleaned up.
    """
    version = dep_spec["version"]
    dep_dir = _deps_dir() / dep_name
    version_dir = dep_dir / version
    tmp_dir = dep_dir / f".tmp-{int(time.time())}"

    try:
        tmp_dir.mkdir(parents=True, exist_ok=True)

        for file_spec in dep_spec.get("files", []):
            filename = file_spec["filename"]
            url = file_spec["url"]
            sha = file_spec.get("sha256", "")
            action = file_spec.get("action", "copy")
            dest = tmp_dir / filename

            _download(url, dest, on_event, dep_name, file_name=filename)
            _emit(on_event, dep=dep_name, status="verifying", file_name=filename)
            if sha and _sha256(dest) != sha:
                dest.unlink(missing_ok=True)
                _emit(on_event, dep=dep_name, status="error",
                      message=f"{filename} checksum mismatch")
                raise RuntimeError(f"{dep_name} {filename} checksum mismatch")

            if action == "extract_zip":
                _emit(on_event, dep=dep_name, status="extracting", file_name=filename)
                with zipfile.ZipFile(dest) as z:
                    z.extractall(tmp_dir)
                dest.unlink(missing_ok=True)
            elif sys.platform != "win32":
                # A download is saved without the "may run" permission; the Mac runtime would refuse to start.
                dest.chmod(0o755)

        # Keep previous version as .prev for rollback
        if version_dir.exists():
            prev_dir = dep_dir / f"{version}.prev"
            if prev_dir.exists():
                shutil.rmtree(prev_dir)
            version_dir.rename(prev_dir)

        tmp_dir.rename(version_dir)

        _record_installed(dep_name, version)

        _configure_dep_env(dep_name, version_dir)
        _emit(on_event, dep=dep_name, status="ready", version=version)

    except Exception:
        if tmp_dir.exists():
            shutil.rmtree(tmp_dir, ignore_errors=True)
        raise


def rollback_dep(dep_name: str) -> bool:
    """Restore the previous version of a dep from its .prev dir.

    Returns True if a rollback was available and applied, False otherwise.
    Updates installed.json so the next startup reflects the reverted version.
    """
    installed = load_installed()
    current_ver = installed.get(dep_name, {}).get("version", "")
    dep_dir = _deps_dir() / dep_name
    prev_dir = dep_dir / f"{current_ver}.prev" if current_ver else None

    if not prev_dir or not prev_dir.exists():
        # Try any .prev directory as a last resort
        prev_candidates = list(dep_dir.glob("*.prev")) if dep_dir.is_dir() else []
        if not prev_candidates:
            return False
        prev_dir = prev_candidates[0]

    prev_version = prev_dir.name.removesuffix(".prev")
    current_dir = dep_dir / current_ver if current_ver else None
    if current_dir and current_dir.exists():
        shutil.rmtree(current_dir, ignore_errors=True)
    prev_dir.rename(dep_dir / prev_version)

    installed[dep_name] = {"version": prev_version}
    save_installed(installed)
    _configure_dep_env(dep_name, dep_dir / prev_version)
    return True


def chromium_dir() -> Path:
    """Managed Playwright browsers directory for frozen builds (~/.conxa-build-studio/deps/chromium)."""
    return _deps_dir() / "chromium"


def configure_playwright_browsers_path() -> None:
    """Point Playwright at the managed Chromium location in frozen builds.

    ensure_chromium() sets PLAYWRIGHT_BROWSERS_PATH, but it only runs during
    first-run bootstrap. On later launches the deps are already present, so
    bootstrap is skipped and the env var is never set — the recorder process
    then falls back to Playwright's default location and fails with
    "Executable doesn't exist". Set it unconditionally at startup so every
    process that launches the browser resolves the managed build. No-op in dev,
    where Playwright's default managed location is used.
    """
    if getattr(sys, "frozen", False):
        os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(chromium_dir())


def _emit(on_event: EventSink | None, **kw: Any) -> None:
    if on_event:
        on_event({"phase": "bootstrap", **kw})


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _download(url: str, dest: Path, on_event: EventSink | None, label: str, file_name: str | None = None) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    display_name = file_name or dest.name
    _emit(on_event, dep=label, status="downloading", url=url, file_name=display_name)
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    try:
        with urllib.request.urlopen(url, timeout=120) as resp, open(tmp, "wb") as out:
            total = int(resp.headers.get("content-length") or 0)
            read = 0
            started_at = time.monotonic()
            last_emit_at = 0.0

            def emit_progress(force: bool = False) -> None:
                nonlocal last_emit_at
                now = time.monotonic()
                if not force and now - last_emit_at < 0.25:
                    return
                elapsed = max(now - started_at, 0.001)
                bytes_per_sec = read / elapsed if read else None
                remaining = max(total - read, 0) if total else None
                eta_seconds = int(round(remaining / bytes_per_sec)) if remaining and bytes_per_sec else None
                fields: dict[str, Any] = {
                    "dep": label,
                    "status": "downloading",
                    "url": url,
                    "file_name": display_name,
                    "downloaded_bytes": read,
                }
                if total:
                    fields.update(
                        {
                            "total_bytes": total,
                            "remaining_bytes": remaining,
                            "pct": min(100, round(100 * read / total)),
                        }
                    )
                if bytes_per_sec:
                    fields["bytes_per_sec"] = round(bytes_per_sec)
                if eta_seconds is not None:
                    fields["eta_seconds"] = max(0, eta_seconds)
                _emit(on_event, **fields)
                last_emit_at = now

            emit_progress(force=True)
            while True:
                chunk = resp.read(1 << 20)
                if not chunk:
                    break
                out.write(chunk)
                read += len(chunk)
                emit_progress()
            emit_progress(force=True)
        tmp.replace(dest)
    except Exception:
        tmp.unlink(missing_ok=True)
        _emit(on_event, dep=label, status="error", url=url,
              message=f"Download failed. If on a corporate network, allow: {url}")
        raise


def _find_nsis_in_dir(nsis_dir: Path) -> Path | None:
    """Return a makensis.exe under nsis_dir, or None.

    Modern NSIS (3.x) ships a fully standalone command-line makensis.exe — verified
    by direct compile, no makensisw.exe companion required.
    """
    for p in nsis_dir.rglob("makensis.exe"):
        return p
    return None


def ensure_nsis(manifest: dict[str, Any], on_event: EventSink | None = None) -> Path:
    """Ensure makensis.exe is present; return its path. Sets MAKENSIS_PATH."""
    nsis_dir = _deps_dir() / "nsis"

    ready = _find_nsis_in_dir(nsis_dir)
    if ready:
        os.environ["MAKENSIS_PATH"] = str(ready)
        _emit(on_event, dep="nsis", status="ready")
        return ready

    spec = manifest.get("nsis") or {}
    url, sha = spec.get("url"), spec.get("sha256")
    if not url:
        raise RuntimeError("deps manifest missing nsis.url")
    archive = nsis_dir / "nsis.zip"
    _download(url, archive, on_event, "nsis", file_name=archive.name)
    _emit(on_event, dep="nsis", status="verifying", file_name=archive.name)
    if sha and _sha256(archive) != sha:
        archive.unlink(missing_ok=True)
        _emit(on_event, dep="nsis", status="error", message="NSIS checksum mismatch")
        raise RuntimeError("nsis checksum mismatch")
    _emit(on_event, dep="nsis", status="extracting", file_name=archive.name)
    with zipfile.ZipFile(archive) as z:
        z.extractall(nsis_dir)
    archive.unlink(missing_ok=True)
    _emit(on_event, dep="nsis", status="verifying")
    ready = _find_nsis_in_dir(nsis_dir)
    if not ready:
        _emit(on_event, dep="nsis", status="error", message="makensis.exe not found in NSIS archive")
        raise RuntimeError("makensis.exe not found in NSIS archive")
    os.environ["MAKENSIS_PATH"] = str(ready)
    _emit(on_event, dep="nsis", status="ready")
    return ready


def _run_playwright_install(cmd: list[str], on_event: EventSink | None) -> None:
    pct_re = re.compile(r"(\d{1,3})\s*%")
    # Playwright's non-TTY progress line looks like "|####  |  45% of 167.7 MiB"
    size_re = re.compile(r"([\d.]+)\s*MiB")
    output_tail: list[str] = []
    _emit(on_event, dep="chromium", status="installing", file_name="Chromium")
    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.DEVNULL,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        encoding='utf-8',
        errors='replace',
    )
    assert proc.stdout is not None
    last_total: int | None = None
    last_downloaded = 0
    last_time = time.monotonic()
    for line in proc.stdout:
        text = line.strip()
        if text:
            output_tail.append(text)
            output_tail = output_tail[-20:]
        match = pct_re.search(text)
        pct = min(100, int(match.group(1))) if match else None
        size_match = size_re.search(text)
        fields: dict[str, Any] = {
            "dep": "chromium",
            "status": "installing",
            "file_name": "Chromium",
            "pct": pct,
            "message": text[-240:] if text else None,
        }
        if size_match and pct is not None:
            # Each browser component (Chromium, headless shell, ffmpeg...) restarts
            # its own progress bar at a new total, so reset the speed baseline then.
            total_bytes = round(float(size_match.group(1)) * 1024 * 1024)
            downloaded_bytes = round(total_bytes * pct / 100)
            now = time.monotonic()
            if last_total != total_bytes:
                last_total, last_downloaded, last_time = total_bytes, 0, now
            elapsed = max(now - last_time, 0.001)
            gained = max(downloaded_bytes - last_downloaded, 0)
            if gained:
                fields["bytes_per_sec"] = round(gained / elapsed)
            fields["total_bytes"] = total_bytes
            fields["downloaded_bytes"] = downloaded_bytes
            last_downloaded, last_time = downloaded_bytes, now
        _emit(on_event, **fields)
    code = proc.wait()
    if code != 0:
        message = "\n".join(output_tail)[-500:] or f"playwright install chromium exited with code {code}"
        _emit(on_event, dep="chromium", status="error", message=message)
        raise RuntimeError(f"playwright install chromium failed: {message[-300:]}")


def ensure_chromium(on_event: EventSink | None = None) -> None:
    """Ensure the Playwright Chromium build is available.

    Dev mode: uses Playwright's default managed location (AppData/Local/ms-playwright).
    Packaged (frozen) mode: installs into ~/.conxa/deps/chromium so the app is self-contained.
    """
    if getattr(sys, "frozen", False):
        # Packaged build: redirect to a managed path under ~/.conxa/deps/
        browsers_path = chromium_dir()
        os.environ["PLAYWRIGHT_BROWSERS_PATH"] = str(browsers_path)
        # Always run the playwright installer — it checks the exact required revision
        # internally and exits in under a second when already correct.  A version-blind
        # glob check here caused stale revisions (from prior Playwright upgrades) to
        # suppress the reinstall, leaving the packed runtime unable to find its browser.
        driver_dir = Path(sys._MEIPASS) / "playwright" / "driver"  # type: ignore[attr-defined]
        node_exe = driver_dir / ("node.exe" if sys.platform == "win32" else "node")
        driver_js = driver_dir / "package" / "cli.js"
        _run_playwright_install([str(node_exe), str(driver_js), "install", "chromium"], on_event)
    else:
        # Dev mode: use Playwright's default location; install only if missing (fast no-op if present).
        _run_playwright_install([sys.executable, "-m", "playwright", "install", "chromium"], on_event)
    _emit(on_event, dep="chromium", status="ready")


def check_status() -> dict[str, Any]:
    """Fast, offline check of which deps are already present. No downloads."""
    deps = _deps_dir()
    installed = load_installed()

    # NSIS: check installed version dir, fall back to legacy flat dir. A Mac has no NSIS, so it is never missing.
    nsis_ver = installed.get("nsis", {}).get("version")
    if sys.platform == "darwin":
        nsis_ready = True
    elif nsis_ver:
        nsis_ready = _find_nsis_in_dir(deps / "nsis" / nsis_ver) is not None
    else:
        nsis_ready = _find_nsis_in_dir(deps / "nsis") is not None

    chromium_dir_ = deps / "chromium"
    chromium_ready = (
        chromium_dir_.is_dir()
        and any(d.is_dir() and d.name.startswith("chromium-") for d in chromium_dir_.iterdir())
    ) if chromium_dir_.is_dir() else False

    runtime_ready = False
    runtime_dir = deps / "conxa-runtime"
    if runtime_dir.is_dir():
        for ver_dir in runtime_dir.iterdir():
            if (ver_dir / _runtime_file_name()).is_file():
                runtime_ready = True
                break

    app_ready = False
    app_dir = deps / "conxa-app"
    if app_dir.is_dir():
        for ver_dir in app_dir.iterdir():
            if ver_dir.is_dir() and not ver_dir.name.startswith(".") and (ver_dir / "server.js").is_file():
                app_ready = True
                break

    all_ready = nsis_ready and chromium_ready and runtime_ready and app_ready
    return {
        "nsis": nsis_ready,
        "chromium": chromium_ready,
        "runtime": runtime_ready,
        "app": app_ready,
        "all_ready": all_ready,
        "versions": {
            k: v.get("version") for k, v in installed.items() if isinstance(v, dict)
        },
    }


def fetch_manifest(cloud_api: str) -> dict[str, Any]:
    """Fetch the deps manifest so versions bump without reshipping Studio."""
    import json

    url = f"{cloud_api.rstrip('/')}/api/v1/updates/deps-manifest"
    with urllib.request.urlopen(url, timeout=30) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _ensure_chromium_task(on_event: EventSink | None) -> str | None:
    try:
        ensure_chromium(on_event)
        return None
    except Exception as exc:
        _emit(on_event, dep="chromium", status="error", message=str(exc))
        return f"chromium: {exc}"


def _apply_dep_update_task(
    dep_name: str, dep_spec: dict[str, Any], on_event: EventSink | None
) -> str | None:
    try:
        apply_dep_update(dep_name, dep_spec, on_event=on_event)
        return None
    except Exception as exc:
        return f"{dep_name}: {exc}"


def ensure_all(cloud_api: str, on_event: EventSink | None = None) -> dict[str, Any]:
    """Ensure all deps are present and up-to-date. Runs on every startup.

    Always fetches the cloud manifest fresh (cache bypassed). Chromium and
    every outdated manifest dep (nsis, conxa-runtime, conxa-app) download
    concurrently on separate threads — they're independent files on
    independent network requests, so there's no reason to serialize them.
    Falls back gracefully when the network is unavailable.

    Always emits status="complete" before returning, even on partial failure,
    so the frontend banner is never left stuck in the "updating" state.
    Returns ok=False with an "errors" list if any dep failed.
    """
    with ThreadPoolExecutor(max_workers=4) as pool:
        futures = [pool.submit(_ensure_chromium_task, on_event)]

        # Fetch manifest (with TTL cache; tolerate network failures) while
        # Chromium downloads in the background.
        try:
            manifest = load_manifest_cache(cloud_api, force=True)
        except Exception as exc:
            _emit(on_event, status="warning",
                  message=f"Manifest fetch failed: {exc}. Using installed deps.")
            manifest = {}

        installed = load_installed()
        for dep_name, dep_spec in _host_deps(manifest).items():
            if dep_spec.get("managed_by"):
                continue
            avail_ver = dep_spec.get("version")
            if not avail_ver:
                continue
            inst_ver = installed.get(dep_name, {}).get("version")
            version_dir = _deps_dir() / dep_name / avail_ver
            if inst_ver == avail_ver and version_dir.is_dir():
                _configure_dep_env(dep_name, version_dir)
                _emit(on_event, dep=dep_name, status="ready", version=avail_ver)
            else:
                futures.append(pool.submit(_apply_dep_update_task, dep_name, dep_spec, on_event))

        errors = [err for err in (f.result() for f in futures) if err]

    _emit(on_event, status="complete")
    if errors:
        return {
            "ok": False,
            "errors": errors,
            "manifest_version": manifest.get("manifest_version", manifest.get("version")),
        }
    return {"ok": True, "manifest_version": manifest.get("manifest_version", manifest.get("version"))}
