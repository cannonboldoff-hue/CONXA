"""A person added to a group signs in to every app its workflows use, once, before the first run
(docs/archive/design/Simple-Workflow-Creation.md §6). This remembers which apps of which group were already put to the person.

Only names are kept, in ``shell/seen_group_apps.json`` on this computer. It never syncs and holds no sign-in."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any
from urllib.parse import quote

from conxa_core.config import settings


def _seen_path() -> Path:
    return settings.data_dir / "shell" / "seen_group_apps.json"


def _read_seen() -> dict[str, list[str]]:
    try:
        seen = json.loads(_seen_path().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return seen if isinstance(seen, dict) else {}


def group_of(conxa_dir: Path, workspace_id: str, group_dir: str) -> dict[str, Any] | None:
    """``{"id", "name", "apps": [{"id", "name"}]}`` of the group a workflow is in, from the pack on this computer."""
    try:
        pack = json.loads((conxa_dir / "skill-packs" / workspace_id / "pack.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    for g in pack.get("groups") or []:
        if isinstance(g, dict) and group_dir in (g.get("id"), g.get("slug")):
            return {"id": str(g["id"]), "name": str(g.get("name") or ""),
                    "apps": [{"id": str(a.get("id") or ""), "name": str(a.get("name") or "")} for a in g.get("apps") or [] if isinstance(a, dict)]}
    return None


def new_apps(group: dict[str, Any]) -> list[dict[str, str]]:
    """The group's apps this person has not been asked to sign in to yet."""
    seen = set(_read_seen().get(group["id"]) or [])
    return [a for a in group["apps"] if a["id"] not in seen]


def mark_seen(group: dict[str, Any]) -> None:
    seen = _read_seen()
    seen[group["id"]] = sorted({a["id"] for a in group["apps"]})
    _seen_path().parent.mkdir(parents=True, exist_ok=True)
    _seen_path().write_text(json.dumps(seen), encoding="utf-8")


def note_new(conxa_dir: Path, flows: list[dict[str, Any]]) -> None:
    """A bell line per group that has apps the person has not signed in to yet. The first workflow of a group
    carries the link; the page it opens signs in to every app of the group."""
    from conxa_compile.running import notices

    done: set[str] = set()
    for f in flows:
        group = group_of(conxa_dir, f["workspace_id"], f.get("group") or "")
        if group is None or group["id"] in done or not group["apps"]:
            continue
        done.add(group["id"])
        fresh = new_apps(group)
        if not fresh:
            continue
        names = ", ".join(a["name"] for a in fresh)
        route = f"/group-sign-in/{quote(f['workspace_id'], safe='')}/{quote(f['skill'], safe='')}"
        notices.add("group_sign_in", f"Sign in to {names} to run {group['name'] or 'your group'}'s workflows.", route,
                    f"sign_in:{group['id']}:{','.join(a['id'] for a in fresh)}", source="cloud")
