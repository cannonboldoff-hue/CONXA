# -*- mode: python ; coding: utf-8 -*-
#
# PyInstaller spec for the Conxa Build Studio Python backend.
#
# Output: dist/backend/  (--onedir, NOT --onefile — faster startup)
# Bundled into the Electron app by electron-builder as an extraFile.
#
# The app/ directory is imported verbatim as a library. db.py filesystem
# fallback activates automatically when SKILL_DATABASE_URL is unset.

import sys
import os
from pathlib import Path

from PyInstaller.utils.hooks import collect_all, collect_submodules

# Repo root is one level up from this spec file (conxa-builder/pyinstaller.spec).
REPO_ROOT = Path(SPECPATH).parent  # noqa: F821  (SPECPATH is injected by PyInstaller)
BACKEND_DIR = REPO_ROOT / "conxa-builder" / "python"
CORE_PACKAGE_DIR = REPO_ROOT / "packages" / "conxa-core"
# Make both conxa_compile and conxa_core importable in the spec-execution context
# so that collect_submodules() can enumerate all submodules. pathex only affects
# the Analysis module graph, not the process sys.path used by collect_* calls.
sys.path.insert(0, str(BACKEND_DIR))
sys.path.insert(0, str(CORE_PACKAGE_DIR))

block_cipher = None

# macOS: UPX corrupts Mach-O binaries and breaks code signing, so it is off there; the hardened-runtime
# exceptions the bundled Playwright Node driver needs come from the same plist Studio itself is signed with.
_MAC = sys.platform == "darwin"
_UPX = not _MAC
_ENTITLEMENTS = str(REPO_ROOT / "conxa-builder" / "electron" / "build" / "entitlements.mac.plist") if _MAC else None


def _fs_collect(src_root: Path, dest_prefix: str, patterns):
    """Glob for data files directly on the filesystem.

    collect_data_files() requires the package to be pip-installed (dist-info);
    conxa_compile and conxa_core are collected from source directly instead.
    """
    result = []
    for pat in patterns:
        for f in src_root.rglob(pat):
            dest = str(Path(dest_prefix) / f.relative_to(src_root).parent)
            result.append((str(f), dest))
    return result


# Collect conxa_core data files (templates, policy JSON) directly from source.
# collect_data_files() is unreliable when the wheel install is non-editable
# because PyInstaller's hook can't always locate the dist-info in CI.
_core_data = _fs_collect(
    CORE_PACKAGE_DIR / "conxa_core",
    "conxa_core",
    ["*.json", "*.tmpl", "*.gitignore"],
)

_compile_data = _fs_collect(
    BACKEND_DIR / "conxa_compile",
    "conxa_compile",
    ["*.js", "*.json", "*.tmpl", "*.gitignore", "*.onnx"],
)
# Playwright ships a self-contained Node driver used to download browsers at runtime.
# collect_all bundles the driver binary + CLI scripts so ensure_chromium() works when frozen.
_playwright_datas, _playwright_binaries, _ = collect_all("playwright")

# pydantic v2 ships a compiled pydantic_core extension and resolves much of its
# machinery through dynamic imports that PyInstaller's static analysis can miss.
# collect_all pulls the package data, binaries, and every submodule explicitly.
_pydantic_datas, _pydantic_binaries, _pydantic_hidden = collect_all("pydantic")
_pydantic_core_datas, _pydantic_core_binaries, _pydantic_core_hidden = collect_all("pydantic_core")

a = Analysis(
    [str(BACKEND_DIR / "backend.py")],
    pathex=[str(BACKEND_DIR), str(CORE_PACKAGE_DIR)],
    binaries=_playwright_binaries + _pydantic_binaries + _pydantic_core_binaries,
    datas=(
        _core_data + _compile_data + _playwright_datas
        + _pydantic_datas + _pydantic_core_datas
    ),
    hiddenimports=(
        collect_submodules("conxa_core")
        + collect_submodules("conxa_compile")
        + collect_submodules("pydantic_settings")
        + _pydantic_hidden
        + _pydantic_core_hidden
        + [
            # Services layer used by backend.py.
            "services.auth_service",
            "services.bootstrap",
            "services.llm_proxy_client",
            "services.validation",
            # JSON-RPC command handler mixins used by backend.py.
            "handlers.ai_calls",
            "handlers.answer_flow",
            "handlers.app_graph",
            "handlers.approve_flow",
            "handlers.autofix_flow",
            "handlers.cloud_calls",
            "handlers.cloud_sync",
            "handlers.compile",
            "handlers.compile_flow",
            "handlers.conversation",
            "handlers.copilot",
            "handlers.group_sign_in",
            "handlers.groups",
            "handlers.legal",
            "handlers.lists_schedules",
            "handlers.my_workflows",
            "handlers.notifications",
            "handlers.pack_upload",
            "handlers.protocol",
            "handlers.publishing",
            "handlers.question_flow",
            "handlers.run_chat_flow",
            "handlers.runs",
            "handlers.session",
            "handlers.skill_packages",
            "handlers.status",
            "handlers.test_flow",
            "handlers.test_run",
            "handlers.understand_flow",
            "handlers.workflow_editor",
            "handlers.workflow_flow",
            "handlers.workflows",
            # Python stdlib extras sometimes missed by the hook.
            "email.mime.multipart",
            "email.mime.text",
            "xml.etree.ElementTree",
        ]
    ),
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        # Don't pull in the full Next.js / React toolchain accidentally.
        "frontend",
        # Test-only deps.
        "pytest",
        "hypothesis",
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)  # noqa: F821

exe = EXE(  # noqa: F821
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,   # --onedir: binaries go into the collect step
    name="backend",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=_UPX,
    console=True,            # backend communicates via stdio; needs a console
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=_ENTITLEMENTS,
    icon=None,
)

coll = COLLECT(  # noqa: F821
    exe,
    a.binaries,
    a.zipfiles,
    a.datas,
    strip=False,
    upx=_UPX,
    upx_exclude=[],
    name="backend",
)
