from __future__ import annotations

import os
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from services import bootstrap  # noqa: E402


class _FakeResponse:
    def __init__(self, chunks: list[bytes], total: int | None = None) -> None:
        self._chunks = list(chunks)
        self.headers = {}
        if total is not None:
            self.headers["content-length"] = str(total)

    def __enter__(self) -> "_FakeResponse":
        return self

    def __exit__(self, *_args: object) -> None:
        return None

    def read(self, _size: int) -> bytes:
        return self._chunks.pop(0) if self._chunks else b""


class BootstrapDownloadTests(unittest.TestCase):
    def test_download_emits_byte_progress_speed_and_eta(self) -> None:
        events: list[dict] = []
        response = _FakeResponse([b"abc", b"def"], total=6)
        now = 100.0

        def monotonic() -> float:
            nonlocal now
            now += 0.3
            return now

        with tempfile.TemporaryDirectory() as tmpdir:
            dest = Path(tmpdir) / "conxa-runtime.exe"
            with patch.object(bootstrap.urllib.request, "urlopen", return_value=response) as opened, patch.object(
                bootstrap.time, "monotonic", side_effect=monotonic
            ):
                bootstrap._download("https://example.test/conxa-runtime.exe", dest, events.append, "runtime")

            self.assertEqual(dest.read_bytes(), b"abcdef")
            self.assertEqual(opened.call_args.args[0].get_header("User-agent"), "conxa-studio")

        progress = [e for e in events if e.get("status") == "downloading"]
        self.assertGreaterEqual(len(progress), 3)
        self.assertEqual(progress[-1]["downloaded_bytes"], 6)
        self.assertEqual(progress[-1]["total_bytes"], 6)
        self.assertEqual(progress[-1]["remaining_bytes"], 0)
        self.assertEqual(progress[-1]["pct"], 100)
        self.assertEqual(progress[-1]["file_name"], "conxa-runtime.exe")
        self.assertGreater(progress[-1]["bytes_per_sec"], 0)
        in_progress = [e for e in progress if e.get("remaining_bytes", 0) > 0]
        self.assertTrue(any("eta_seconds" in e for e in in_progress))

    def test_download_failure_removes_temp_file_and_reports_allow_url(self) -> None:
        events: list[dict] = []

        with tempfile.TemporaryDirectory() as tmpdir:
            dest = Path(tmpdir) / "nsis.zip"
            with patch.object(bootstrap.urllib.request, "urlopen", side_effect=OSError("network down")):
                with self.assertRaises(OSError):
                    bootstrap._download("https://example.test/nsis.zip", dest, events.append, "nsis")

            self.assertFalse(dest.exists())
            self.assertFalse(dest.with_suffix(".zip.tmp").exists())

        self.assertEqual(events[-1]["status"], "error")
        self.assertEqual(events[-1]["url"], "https://example.test/nsis.zip")
        self.assertIn("allow", events[-1]["message"])


class RecordInstalledConcurrencyTests(unittest.TestCase):
    def test_concurrent_record_installed_keeps_every_entry(self) -> None:
        """ensure_all() now downloads deps on parallel threads; each one's
        install must land in the ledger even when they finish at the same time."""
        with tempfile.TemporaryDirectory() as tmpdir:
            with patch.dict(os.environ, {"CONXA_STUDIO_HOME": tmpdir}):
                threads = [
                    threading.Thread(target=bootstrap._record_installed, args=(f"dep{i}", "1.0"))
                    for i in range(8)
                ]
                for t in threads:
                    t.start()
                for t in threads:
                    t.join()

                installed = bootstrap.load_installed()
                for i in range(8):
                    self.assertEqual(installed[f"dep{i}"]["version"], "1.0")


_MANIFEST = {
    "deps": {
        "nsis": {"version": "3"},
        "conxa-runtime": {"version": "1.0.0", "files": [{"filename": "conxa-runtime.exe"}]},
        "conxa-runtime-mac-arm64": {"version": "1.0.0", "files": [{"filename": "conxa-runtime"}]},
        "conxa-runtime-mac-x64": {"version": "1.0.0", "files": [{"filename": "conxa-runtime"}]},
        "conxa-app": {"version": "2.0.0"},
    }
}


class HostDepsTests(unittest.TestCase):
    """Each computer takes only the manifest entries that are for it."""

    def test_windows_keeps_its_entries_and_ignores_the_mac_ones(self) -> None:
        with patch.object(bootstrap.sys, "platform", "win32"):
            self.assertEqual(set(bootstrap._host_deps(_MANIFEST)), {"nsis", "conxa-runtime", "conxa-app"})

    def test_mac_skips_nsis_and_takes_the_runtime_for_its_chip(self) -> None:
        for chip, wanted in (("arm64", "conxa-runtime-mac-arm64"), ("x86_64", "conxa-runtime-mac-x64")):
            with patch.object(bootstrap.sys, "platform", "darwin"),                     patch("platform.machine", return_value=chip):
                deps = bootstrap._host_deps(_MANIFEST)
                self.assertEqual(set(deps), {"conxa-runtime", "conxa-app"})
                self.assertIs(deps["conxa-runtime"], _MANIFEST["deps"][wanted])

    def test_a_downloaded_file_is_made_runnable_off_windows(self) -> None:
        def fake_download(_url, dest, *_a, **_k):
            dest.write_bytes(b"binary")

        spec = {"version": "1.0.0", "files": [{"filename": "conxa-runtime", "url": "https://x.test/r", "action": "copy"}]}
        with tempfile.TemporaryDirectory() as tmpdir, patch.dict(os.environ, {"CONXA_STUDIO_HOME": tmpdir}),                 patch.object(bootstrap, "_download", fake_download):
            bootstrap.apply_dep_update("conxa-runtime", spec)
            exe = Path(tmpdir) / "deps" / "conxa-runtime" / "1.0.0" / "conxa-runtime"
            self.assertTrue(exe.is_file())
            if sys.platform != "win32":
                self.assertTrue(os.access(exe, os.X_OK))


class BundledHostTests(unittest.TestCase):
    """A host that ships inside Conxa is never downloaded, and always wins over a downloaded one."""

    def _bundle(self, tmpdir: str, version: str = "host-v2.0.0") -> Path:
        root = Path(tmpdir) / "host"
        (root / version).mkdir(parents=True)
        (root / version / bootstrap._runtime_file_name()).write_bytes(b"x")
        return root

    def test_no_host_download_when_bundled(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir, patch.dict(os.environ, {"CONXA_BUNDLED_HOST_DIR": str(self._bundle(tmpdir))}):
            deps = bootstrap._host_deps(_MANIFEST)
            self.assertNotIn("conxa-runtime", deps)
            self.assertIn("conxa-app", deps)
            self.assertTrue(bootstrap.check_status()["runtime"])

    def test_setup_reports_the_bundled_host_as_ready(self) -> None:
        """The setup screen waits for all three parts; a bundled host that says nothing leaves it stuck at 67%."""
        events: list[dict] = []
        with tempfile.TemporaryDirectory() as tmpdir:
            env = {"CONXA_BUNDLED_HOST_DIR": str(self._bundle(tmpdir)), "CONXA_STUDIO_HOME": tmpdir}
            with patch.dict(os.environ, env), patch.object(bootstrap, "ensure_chromium"), \
                    patch.object(bootstrap, "load_manifest_cache", return_value={}):
                bootstrap.ensure_all("https://x.test", events.append)
        self.assertIn(("conxa-runtime", "ready"), [(e.get("dep"), e.get("status")) for e in events])

    def test_bundled_host_beats_a_downloaded_one(self) -> None:
        from conxa_compile import conxa_runtime

        with tempfile.TemporaryDirectory() as tmpdir:
            root = self._bundle(tmpdir)
            with patch.dict(os.environ, {"CONXA_BUNDLED_HOST_DIR": str(root), "CONXA_RUNTIME_LOCAL_DIR": str(Path(tmpdir) / "old")}):
                self.assertEqual(conxa_runtime.resolve_runtime_dir(), root / "host-v2.0.0")


if __name__ == "__main__":
    unittest.main()
