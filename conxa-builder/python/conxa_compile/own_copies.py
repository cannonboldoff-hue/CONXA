"""What a person approved, theirs to run before the admin releases it: by chat, button, list and schedule.

The copy is installed in the company's own pack on this computer, so it is the same workflow before and after the
release: one entry, and its schedules and saved column matches carry over. ``pack.own`` tells ``runtime/app/sync.js``
to leave it in place until the cloud offers a release it did not have at approval. It reaches nobody else."""

from __future__ import annotations

import json
import shutil
import tempfile
from pathlib import Path
from typing import Any

from conxa_compile.running import computer_runtime as cr
from conxa_compile import conxa_runtime


def _read(path: Path) -> dict[str, Any]:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _packs() -> list[Path]:
    """The signed-in company's pack file (a computer has one)."""
    root = cr.home() / ".conxa" / "skill-packs"
    return [p for p in sorted(root.glob("*/pack.json")) if _read(p).get("sync_endpoint")]


def workspace() -> str:
    """The company folder on this computer, '' before it has ever signed in."""
    return next((p.parent.name for p in _packs()), "")


def skills() -> set[str]:
    return {slug for p in _packs() for slug in _read(p).get("own") or {}}


def save(workflow: Any, source_dir: Path) -> str:
    """Install the package just approved. Returns the company folder it went into, '' when it could not."""
    company = workspace()
    built = _read(source_dir / "pack.json")
    group = (built.get("skill_groups") or {}).get(workflow.slug) or "_default"
    if not company or not (source_dir / group / workflow.slug / "manifest.json").is_file():
        return ""
    folder = cr.home() / ".conxa" / "skill-packs" / company
    kept = _read(folder / "pack.json")
    own = kept.get("own") or {}
    # The release this computer had before the copy: what sync keeps telling the cloud it holds.
    released = own.get(workflow.slug) or _read(
        folder / (kept.get("skill_groups") or {}).get(workflow.slug, group) / workflow.slug / "current" / "version.json"
    ).get("skill_version") or "0"
    sign_in_groups = {g["id"]: g for g in [*(kept.get("groups") or []), *(built.get("groups") or [])]}
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copytree(source_dir / group / workflow.slug, Path(tmp) / group / workflow.slug)
        (Path(tmp) / "pack.json").write_text(json.dumps({
            **kept,
            "groups": list(sign_in_groups.values()),
            "skills": sorted({*(kept.get("skills") or []), workflow.slug}),
            "skill_groups": {**(kept.get("skill_groups") or {}), workflow.slug: group},
            "own": {**own, workflow.slug: released},
        }), encoding="utf-8")
        conxa_runtime.sync_skill_pack(company, Path(tmp), cr.home() / ".conxa", data_dir=cr.home() / "data")
    return company


def forget(skill: str) -> None:
    """The workflow was deleted. One never released leaves the list; a released one is downloaded again by sync."""
    for path in _packs():
        pack = _read(path)
        released = (pack.get("own") or {}).pop(skill, None)
        if released is None:
            continue
        if released == "0":
            pack["skills"] = [s for s in pack.get("skills") or [] if s != skill]
        pack.pop("last_synced", None)
        path.write_text(json.dumps(pack), encoding="utf-8")
        (cr.home() / "data" / "cache" / "manifests.json").unlink(missing_ok=True)
