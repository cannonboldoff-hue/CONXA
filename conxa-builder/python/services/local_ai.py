"""A small chat model that runs on this computer (LF-4): llama.cpp's server plus one pinned model file.

Only for computers with enough memory, and only when the admin turned "chat on each computer" on. Both files are
downloaded once, in the background, into the account's own folder, and each is checked against the sha256 pinned
here before it is used: a file that does not match is deleted, never run. The server listens on 127.0.0.1 only
and stops after five idle minutes. Nothing here ever reaches the network except the two pinned downloads.
"""

from __future__ import annotations

import hashlib
import os
import platform
import shutil
import socket
import subprocess
import sys
import tarfile
import threading
import time
import urllib.request
import zipfile
from pathlib import Path
from typing import Any, Callable

from services import company_ai

# "12 GB or more" is what is sold; a 12 GB computer reports a little less than 12 GiB to programs.
MIN_MEMORY_BYTES = int(11.5 * 1024**3)
IDLE_STOP_S = 5 * 60
_LLAMA_TAG = "b13019"
_LLAMA_BASE = f"https://github.com/ggml-org/llama.cpp/releases/download/{_LLAMA_TAG}/llama-{_LLAMA_TAG}-bin-"
# (system, machine) -> (file name, sha256). Hashes are the release's own, read from GitHub on 2026-12-06.
LLAMA = {
    ("win", "x64"): ("win-cpu-x64.zip", "f28f04c9b7f127ac0ab0c2cb2cc0fc602fc8bd395a3876192c81bacc98fbc6f4"),
    ("win", "arm64"): ("win-cpu-arm64.zip", "e16936eed5acc08503f69cca3d35d363c5e38a91e392dad3ef4262a8a272010a"),
    ("mac", "arm64"): ("macos-arm64.tar.gz", "0e976435f32abaf81d92b5ca9854aa99e00c07f0309f127bc5334360bb5ce7b7"),
    ("mac", "x64"): ("macos-x64.tar.gz", "d57884ca04aaefe1e4bea7afc60bb650ca7f5ab659ee488ef079f3bb5fcddddb"),
}
# Chosen as the default before the bake-off (scripts/local_model_bakeoff.py) has run on real hardware.
MODEL = {
    "file": "Qwen3-1.7B-Q8_0.gguf",
    "url": "https://huggingface.co/Qwen/Qwen3-1.7B-GGUF/resolve/main/Qwen3-1.7B-Q8_0.gguf",
    "sha256": "061b54daade076b5d3362dac252678d17da8c68f07560be70818cace6590cb1a",
}


class LocalAiUnavailable(Exception):
    """Said to the person in plain words."""


def total_memory_bytes() -> int:
    """Installed memory, without a new dependency. 0 when it cannot be read."""
    try:
        if sys.platform == "win32":
            import ctypes

            class Status(ctypes.Structure):
                _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong), ("total", ctypes.c_ulonglong),
                            ("avail", ctypes.c_ulonglong), ("ptotal", ctypes.c_ulonglong), ("pavail", ctypes.c_ulonglong),
                            ("vtotal", ctypes.c_ulonglong), ("vavail", ctypes.c_ulonglong), ("ext", ctypes.c_ulonglong)]

            status = Status()
            status.length = ctypes.sizeof(Status)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))  # type: ignore[attr-defined]
            return int(status.total)
        if sys.platform == "darwin":
            return int(subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True, timeout=5).stdout.strip())
        with open("/proc/meminfo", encoding="utf-8") as handle:
            return int(handle.readline().split()[1]) * 1024
    except (OSError, ValueError, subprocess.SubprocessError, IndexError):
        return 0


def _platform_key() -> tuple[str, str] | None:
    system = {"win32": "win", "darwin": "mac"}.get(sys.platform)
    machine = {"amd64": "x64", "x86_64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(platform.machine().lower())
    return (system, machine) if system and machine and (system, machine) in LLAMA else None


def why_not(memory: int | None = None) -> str:
    """Empty when this computer can run it; otherwise the plain reason it cannot."""
    if _platform_key() is None:
        return "This kind of computer cannot run chat on its own."
    total = total_memory_bytes() if memory is None else memory
    if total < MIN_MEMORY_BYTES:
        return "This computer has less than 12 GB of memory, which chat on its own needs."
    return ""


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def fetch(url: str, dest: Path, sha256: str, progress: Callable[[float], None] | None = None) -> None:
    """Download to ``dest``, only keeping it when the file is the one that was pinned. shortcut: no resume."""
    if dest.is_file() and sha256_of(dest) == sha256:
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    with urllib.request.urlopen(url, timeout=60) as response, part.open("wb") as out:
        total = int(response.headers.get("Content-Length") or 0)
        done = 0
        while block := response.read(1 << 20):
            out.write(block)
            done += len(block)
            if progress and total:
                progress(done / total)
    if sha256_of(part) != sha256:
        part.unlink(missing_ok=True)
        raise LocalAiUnavailable("The downloaded chat model did not match what Conxa expected, so it was thrown away.")
    part.replace(dest)


def _unpack(archive: Path, into: Path) -> None:
    into.mkdir(parents=True, exist_ok=True)
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as zf:
            zf.extractall(into)  # a pinned, hash-checked release archive
    else:
        with tarfile.open(archive) as tf:
            tf.extractall(into, filter="data")


def _server_exe(folder: Path) -> Path | None:
    name = "llama-server.exe" if sys.platform == "win32" else "llama-server"
    return next(iter(folder.rglob(name)), None) if folder.is_dir() else None


class LocalAi:
    """One per account folder. Safe to ask for from several threads."""

    def __init__(self, folder: Path) -> None:
        self.folder = folder
        self._lock = threading.Lock()
        self._progress = 0.0
        self._failed = ""
        self._downloading = False
        self._proc: subprocess.Popen | None = None
        self._port = 0
        self._last_used = 0.0
        self._timer: threading.Timer | None = None

    # -- the files --------------------------------------------------------

    def _model_path(self) -> Path:
        return self.folder / MODEL["file"]

    def _ready_files(self) -> bool:
        return self._model_path().is_file() and _server_exe(self.folder / "llama") is not None

    def status(self) -> dict[str, Any]:
        """``state``: unsupported | ready | downloading | failed | not_started, plus ``progress`` (0-100) and ``why``."""
        reason = why_not()
        if reason:
            return {"state": "unsupported", "progress": 0, "why": reason}
        if self._ready_files():
            return {"state": "ready", "progress": 100, "why": ""}
        if self._downloading:
            return {"state": "downloading", "progress": int(self._progress * 100), "why": ""}
        if self._failed:
            return {"state": "failed", "progress": 0, "why": self._failed}
        return {"state": "not_started", "progress": 0, "why": ""}

    def download_in_background(self) -> None:
        """Start the two downloads once, unless this computer cannot run the model or they are already there."""
        with self._lock:
            if self._downloading or why_not() or self._ready_files():
                return
            self._downloading, self._failed, self._progress = True, "", 0.0
        threading.Thread(target=self._download, daemon=True).start()

    def _download(self) -> None:
        try:
            name, sha = LLAMA[_platform_key()]  # type: ignore[index]
            archive = self.folder / name
            fetch(_LLAMA_BASE + name, archive, sha, lambda p: setattr(self, "_progress", p * 0.1))
            _unpack(archive, self.folder / "llama")
            archive.unlink(missing_ok=True)
            fetch(MODEL["url"], self._model_path(), MODEL["sha256"], lambda p: setattr(self, "_progress", 0.1 + p * 0.9))
            exe = _server_exe(self.folder / "llama")
            if exe is not None and sys.platform != "win32":
                exe.chmod(0o755)
        except LocalAiUnavailable as exc:
            self._failed = str(exc)
            shutil.rmtree(self.folder / "llama", ignore_errors=True)
        except (OSError, tarfile.TarError, zipfile.BadZipFile):
            self._failed = "The chat model could not be downloaded. Conxa will try again next time."
        finally:
            self._downloading = False

    # -- the server -------------------------------------------------------

    def _start(self) -> None:
        exe = _server_exe(self.folder / "llama")
        if exe is None or not self._model_path().is_file():
            raise LocalAiUnavailable("Chat on this computer is not ready yet.")
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self._port = probe.getsockname()[1]
        flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "BELOW_NORMAL_PRIORITY_CLASS", 0)
        self._proc = subprocess.Popen(
            [str(exe), "-m", str(self._model_path()), "--host", "127.0.0.1", "--port", str(self._port), "-c", "4096",
             "--no-webui"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, creationflags=flags,
            env={**os.environ, "LLAMA_LOG_COLORS": "0"},
        )
        deadline = time.monotonic() + 120
        while time.monotonic() < deadline:
            if self._proc.poll() is not None:
                break
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self._port}/health", timeout=2) as r:
                    if r.status == 200:
                        return
            except OSError:
                time.sleep(0.5)
        self.stop()
        raise LocalAiUnavailable("Chat on this computer did not start.")

    def stop(self) -> None:
        with self._lock:
            proc, self._proc = self._proc, None
        if proc is not None and proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()

    def _idle_check(self) -> None:
        if time.monotonic() - self._last_used >= IDLE_STOP_S:
            self.stop()
        else:
            self._arm()

    def _arm(self) -> None:
        self._timer = threading.Timer(IDLE_STOP_S, self._idle_check)
        self._timer.daemon = True
        self._timer.start()

    def ask(self, task: str, payload: dict[str, Any], timeout_ms: int) -> dict[str, Any] | None:
        """One question to the model on this computer, started when needed."""
        if reason := why_not():
            raise LocalAiUnavailable(reason)
        with self._lock:
            starting = self._proc is None or self._proc.poll() is not None
        if starting:
            self._start()
            self._arm()
        self._last_used = time.monotonic()
        cfg = {"endpoint": f"http://127.0.0.1:{self._port}/v1", "model": "local", "api_key": "", "auth": "bearer"}
        reply = company_ai.ask(cfg, task, payload, timeout_ms)
        self._last_used = time.monotonic()
        return reply
