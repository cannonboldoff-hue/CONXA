"""The practice workflows a person can run from Chat during the guide.

They sit in their own folder, ``skill-packs/practice``, on this computer only. It has no sync address, so sync leaves it
alone and no company or computer slot is involved, and usage reports are off. ``pack.practice`` keeps, per workflow,
which demo it is and the values Chat fills in, so no model is ever asked about it.
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import tempfile
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from conxa_compile.running import computer_runtime as cr
from conxa_compile import conxa_runtime

WORKSPACE = "practice"
# The four workflows shipped with the app, for people who only run (built from real practice recordings).
READY = Path(__file__).with_name("ready")
_SITE = "https://www.conxa.in"   # the address they were recorded on


def _folder() -> Path:
    return cr.home() / ".conxa" / "skill-packs" / WORKSPACE


def _pack() -> dict[str, Any]:
    try:
        data = json.loads((_folder() / "pack.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def flows() -> dict[str, dict[str, Any]]:
    """``{skill: {"demo", "values"}}`` for what is installed."""
    return _pack().get("practice") or {}


def save(source_dir: Path, chosen: dict[str, dict[str, Any]]) -> None:
    """Add to the practice folder the ``chosen`` workflows of the package in ``source_dir``."""
    built = json.loads((source_dir / "pack.json").read_text(encoding="utf-8"))
    groups = {slug: (built.get("skill_groups") or {}).get(slug) or "_default" for slug in chosen}
    for slug, group in groups.items():
        if not (source_dir / group / slug / "manifest.json").is_file():
            raise FileNotFoundError(f"practice workflow {slug!r} is not in {source_dir}")
    # Only the practice group, and in it only the apps these workflows visit: a built package carries every company group.
    used = {app for slug, group in groups.items()
            for app in json.loads((source_dir / group / slug / "manifest.json").read_text(encoding="utf-8")).get("visited_apps") or []}
    kept = [{**g, "apps": [a for a in g.get("apps") or [] if not used or a.get("id") in used]}
            for g in built.get("groups") or [] if g.get("slug") in groups.values()]
    # What is already installed stays; a workflow with the same slug is replaced.
    old = _pack()
    old_groups = old.get("skill_groups") or {}
    for slug in chosen:
        if old_groups.get(slug, groups[slug]) != groups[slug]:
            shutil.rmtree(_folder() / old_groups[slug] / slug, ignore_errors=True)
    practice = {**(old.get("practice") or {}), **chosen}
    groups = {**old_groups, **groups}
    by_group = {g.get("slug"): g for g in old.get("groups") or [] if g.get("slug") in groups.values()}
    for g in kept:
        apps = [*by_group.get(g.get("slug"), {}).get("apps", []), *g["apps"]]
        by_group[g.get("slug")] = {**g, "apps": list({a.get("id"): a for a in apps}.values())}
    with tempfile.TemporaryDirectory() as tmp:
        for slug in chosen:   # only these are copied; the others are already on disk
            shutil.copytree(source_dir / groups[slug] / slug, Path(tmp) / groups[slug] / slug)
        (Path(tmp) / "pack.json").write_text(json.dumps({
            "workspace_id": WORKSPACE, "display_name": "Practice", "skills": list(practice), "skill_groups": groups,
            "groups": list(by_group.values()), "tracking": {"enabled": False}, "practice": practice,
        }), encoding="utf-8")
        conxa_runtime.sync_skill_pack(WORKSPACE, Path(tmp), cr.home() / ".conxa", data_dir=cr.home() / "data")


def remove(skill: str) -> None:
    """The practice workflow was deleted: take its installed copy too."""
    pack = _pack()
    practice = pack.get("practice") or {}
    if skill not in practice:
        return
    del practice[skill]
    groups = pack.get("skill_groups") or {}
    group = groups.pop(skill, None) or "_default"
    if practice:
        pack.update(skills=list(practice), skill_groups=groups, practice=practice,
                    groups=[g for g in pack.get("groups") or [] if g.get("slug") in groups.values()])
        (_folder() / "pack.json").write_text(json.dumps(pack), encoding="utf-8")
        shutil.rmtree(_folder() / group / skill, ignore_errors=True)
    else:
        shutil.rmtree(_folder(), ignore_errors=True)
    (cr.home() / "data" / "cache" / "manifests.json").unlink(missing_ok=True)


def install_ready(web_origin: str = "") -> list[str]:
    """Install the shipped workflows, on this app's own website address (a development build has another one)."""
    origin = (web_origin or _SITE).rstrip("/")
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copytree(READY, tmp, dirs_exist_ok=True)
        if origin != _SITE:
            host = urlparse(origin).hostname or ""
            swaps = [(_SITE, origin), (json.dumps(re.escape(_SITE))[1:-1], json.dumps(re.escape(origin))[1:-1]),
                     ('"site": "conxa.in"', f'"site": "{host}"')]
            for path in Path(tmp).rglob("*.json"):
                text = path.read_text(encoding="utf-8")
                for old, new in swaps:
                    text = text.replace(old, new)
                path.write_text(text, encoding="utf-8")
        # The engine checks these, and a checkout or the address swap above changes the bytes.
        for path in Path(tmp).rglob("manifest.json"):
            manifest = json.loads(path.read_text(encoding="utf-8"))
            manifest["checksum"] = {name: hashlib.sha256((path.parent / name).read_bytes()).hexdigest()
                                    for name in ("execution.json", "recovery.json", "inputs.json")}
            path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        chosen = json.loads((Path(tmp) / "pack.json").read_text(encoding="utf-8"))["practice"]
        save(Path(tmp), chosen)
    return list(chosen)
