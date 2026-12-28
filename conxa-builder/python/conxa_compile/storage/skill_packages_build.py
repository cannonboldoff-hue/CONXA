"""Scaffold for skill-package bundle output.

Build-Studio-only. The read/list/resolve side of bundle storage (used by both
the cloud dashboard and the Build Studio) lives in conxa_core.storage.skill_packages.
"""

from __future__ import annotations

import shutil
from pathlib import Path

from conxa_core.storage.skill_packages import (
    SKILLS_SUBDIR,
    _bundle_folder_name,
    _sanitize_segment,
    skill_package_root_dir,
    validate_bundle_slug,
)

BUNDLE_RUNTIME_DIRS = ("auth", "execution")
STALE_BUNDLE_DIRS = ("engine", "bridge", "claude", ".opencode", ".codex", "orchestration")


def ensure_bundle_scaffold(bundle_slug: str) -> Path:
    """Ensure ``<container>/<bundle>-plugin/`` exists with execution/, auth/, skills/."""
    name = _sanitize_segment(bundle_slug)
    if not name or not validate_bundle_slug(name):
        raise ValueError(f'Invalid bundle name "{bundle_slug}".')
    root = skill_package_root_dir() / _bundle_folder_name(name)
    root.mkdir(parents=True, exist_ok=True)

    (root / SKILLS_SUBDIR).mkdir(parents=True, exist_ok=True)
    for dirname in BUNDLE_RUNTIME_DIRS:
        (root / dirname).mkdir(parents=True, exist_ok=True)

    for stale_dir in STALE_BUNDLE_DIRS:
        candidate = root / stale_dir
        if candidate.is_dir():
            shutil.rmtree(candidate)
    return root
