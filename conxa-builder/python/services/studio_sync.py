"""Keep this computer's workspace and Conxa Cloud in step.

One bundle per workflow, per group and one private bundle per person. ``data/sync/state.json``
remembers, per bundle, the cloud revision and the hashes of the local files at the last sync:

* local files differ from that memory -> there is local work to send (so working offline needs
  no queue of its own);
* the cloud revision differs -> someone else sent something.

Both at once is a conflict: the cloud copy becomes the current one and this computer's copy is
set aside until the person picks. Chat history never conflicts: it is an append-only log, so
the two are merged line by line. Nothing that was not sent is ever deleted.
"""

from __future__ import annotations

import base64
import hashlib
import json
import logging
import shutil
import urllib.request
from pathlib import Path
from typing import Any, Callable

from conxa_compile.conversation.lifecycle import SYNCED_MARKER
from conxa_core.config import settings
from conxa_core.studio_sync_files import (
    MAX_FILE_BYTES,
    SESSION_FILES,
    WORKFLOW_DIR_FILES,
    allowed_path,
    parse_bundle_id,
)

logger = logging.getLogger(__name__)

MAX_UNREACHABLE = 3

THREAD = "dir/thread.jsonl"
# Fields of a group's apps that describe a sign-in on one computer. Never uploaded, and never
# overwritten by what comes down.
_LOCAL_APP_FIELDS = (
    "storage_state_path", "captured_at", "checked_at", "person_confirmed_at", "last_error", "check_note",
    "detect_warning",
)
# Changes on every save without meaning anything changed, or belongs to this computer only.
_LOCAL_WORKFLOW_FIELDS = ("updated_at", "last_test_inputs", "workspace_id", "owner_user_id")
_LOCAL_GROUP_FIELDS = ("updated_at", "workspace_id", "cloud_status", "cloud_pending_name", "slug")


def _sha(raw: bytes) -> str:
    return hashlib.sha256(raw).hexdigest()


def _canonical(data: Any) -> bytes:
    return json.dumps(data, ensure_ascii=False, sort_keys=True, indent=1).encode("utf-8")


def _sync_dir() -> Path:
    path = settings.data_dir / "sync"
    path.mkdir(parents=True, exist_ok=True)
    return path


def merge_log(theirs: bytes, mine: bytes) -> bytes:
    """Union of two append-only logs: theirs first, then my lines they do not have."""
    seen = set(theirs.splitlines())
    extra = [line for line in mine.splitlines() if line and line not in seen]
    base = [line for line in theirs.splitlines() if line]
    return b"".join(line + b"\n" for line in [*base, *extra])


# ── reading the local workspace ─────────────────────────────────────────────


def _read_capped(path: Path) -> bytes | None:
    if not path.is_file() or path.stat().st_size > MAX_FILE_BYTES:
        return None
    return path.read_bytes()


def _workflow_files(workflow: Any) -> dict[str, bytes]:
    from conxa_core.storage.json_store import read_skill
    from services import attribution

    record = workflow.model_dump(mode="json")
    for key in _LOCAL_WORKFLOW_FIELDS:
        record.pop(key, None)
    if record.get("passed_before"):   # it keeps a copy of last_test_inputs, which stay on this computer (PG-34)
        record["passed_before"].pop("inputs", None)
    record["group_id"] = attribution.cloud_group_id(workflow.group_id)
    files = {"workflow.json": _canonical(record)}
    if workflow.skill_id:
        skill = read_skill(workflow.skill_id)
        if skill is not None:
            files["skill.json"] = _canonical(skill)
    if workflow.session_id:
        session = settings.data_dir / "sessions" / workflow.session_id
        for name in SESSION_FILES:
            raw = _read_capped(session / name)
            if raw is not None:
                files[f"session/{name}"] = raw
    folder = settings.data_dir / "workflows" / workflow.id
    for name in (*WORKFLOW_DIR_FILES, *sorted(p.name for p in folder.glob("thread_v*.jsonl"))):
        raw = _read_capped(folder / name)
        if raw is not None:
            files[f"dir/{name}"] = raw
    return files


def skill_sha(workflow: Any) -> str:
    """A fingerprint of the built workflow as it stands. A test is tied to it: edit the workflow and it changes."""
    from conxa_core.storage.json_store import read_skill

    skill = read_skill(workflow.skill_id) if workflow.skill_id else None
    return _sha(_canonical(skill)) if skill is not None else ""


def _group_files(group: Any) -> dict[str, bytes]:
    record = group.model_dump(mode="json")
    for key in _LOCAL_GROUP_FIELDS:
        record.pop(key, None)
    for app in record.get("apps") or []:
        for key in _LOCAL_APP_FIELDS:
            app.pop(key, None)
    return {"group.json": _canonical(record)}


def _private_files() -> dict[str, bytes]:
    files: dict[str, bytes] = {}
    for folder, pattern in (("cache", "*.json"),):
        root = settings.data_dir / folder
        for path in sorted(root.glob(pattern)) if root.is_dir() else []:
            rel = f"{folder}/{path.name}"
            raw = _read_capped(path)
            if raw is not None and allowed_path("private", rel):
                files[rel] = raw
    memory = _read_capped(settings.data_dir / "answer_memory.json")
    if memory is not None:
        files["answer_memory.json"] = memory
    return files


def local_bundles(user_id: str, only: str = "") -> dict[str, dict[str, Any]]:
    """``{bundle_id: {"group_id", "files": {path: bytes}}}`` for everything that may travel. ``only``, one bundle id,
    reads just that one's files."""
    from conxa_compile.practice import replay
    from conxa_core.storage.group_store import DEFAULT_GROUP_NAME, list_groups
    from conxa_core.storage.workflow_store import list_workflows
    from services import attribution

    out: dict[str, dict[str, Any]] = {}
    for group in list_groups():
        if group.name == DEFAULT_GROUP_NAME or group.cloud_status == "deleted":
            continue
        if only and only != f"group:{group.id}":
            continue
        out[f"group:{group.id}"] = {"group_id": group.id, "files": _group_files(group)}
    for workflow in list_workflows():
        if only and only != f"workflow:{workflow.id}":
            continue
        if replay.model_blocked(workflow):
            continue  # a practice demo never leaves the computer
        out[f"workflow:{workflow.id}"] = {
            "group_id": attribution.cloud_group_id(workflow.group_id), "files": _workflow_files(workflow),
        }
    private = _private_files() if not only or only.startswith("private:") else {}
    if private and user_id:
        safe = "".join(c if c.isalnum() or c in "_-" else "_" for c in user_id)[:128]
        out[f"private:{safe}"] = {"group_id": "", "files": private}
    return out


# ── writing what came down ──────────────────────────────────────────────────


def _local_group_id(cloud_id: str) -> str:
    from conxa_core.storage.group_store import ensure_default_group
    from services import attribution

    return ensure_default_group().id if cloud_id == attribution.CLOUD_DEFAULT_GROUP_ID else cloud_id


def _safe_ident(value: str) -> str:
    if not value or any(not (c.isalnum() or c in "_-") for c in value):
        raise ValueError("unsafe id from the cloud")
    return value


def _apply_workflow(ident: str, files: dict[str, bytes]) -> None:
    from conxa_core.models.workflow import Workflow
    from conxa_core.storage.json_store import write_skill
    from conxa_core.storage.workflow_store import get_workflow, save_workflow
    from conxa_core.workspace import LOCAL_WORKSPACE_ID

    record = json.loads(files["workflow.json"])
    if record.get("id") != ident:
        raise ValueError("workflow record does not match its bundle")
    current = get_workflow(ident)
    record["group_id"] = _local_group_id(str(record.get("group_id") or ""))
    record["workspace_id"] = current.workspace_id if current else LOCAL_WORKSPACE_ID
    record["owner_user_id"] = current.owner_user_id if current else "local"
    record["last_test_inputs"] = current.last_test_inputs if current else {}
    mine = current.passed_before if current else None
    if mine and record.get("passed_before") and record["passed_before"].get("at") == mine.get("at"):
        record["passed_before"]["inputs"] = mine.get("inputs")   # left behind on the way up (PG-34)
    for key in ("session_id", "skill_id"):
        if record.get(key):
            _safe_ident(str(record[key]))
    folder = settings.data_dir / "workflows" / ident
    folder.mkdir(parents=True, exist_ok=True)
    if record.get("skill_id") and "skill.json" in files:
        write_skill(record["skill_id"], json.loads(files["skill.json"]), keep_test=True)
    session = None
    if record.get("session_id"):
        session = settings.data_dir / "sessions" / record["session_id"]
        session.mkdir(parents=True, exist_ok=True)
        if not (session / "recording.webm").is_file():
            (session / SYNCED_MARKER).write_text("", encoding="utf-8")
    for path, raw in files.items():
        prefix, _, name = path.partition("/")
        if prefix == "session" and session is not None:
            (session / name).write_bytes(raw)
        elif prefix == "dir":
            target = folder / name
            if name == "thread.jsonl" and target.is_file():
                raw = merge_log(raw, target.read_bytes())
            target.write_bytes(raw)
    # Written last: a workflow only appears once everything it points at is on disk.
    save_workflow(Workflow.model_validate(record))


def _apply_group(ident: str, files: dict[str, bytes]) -> None:
    from conxa_core.models.workflow import WorkflowGroup
    from conxa_core.storage.group_store import _write_raw, get_group
    from conxa_core.workspace import LOCAL_WORKSPACE_ID

    record = json.loads(files["group.json"])
    if record.get("id") != ident:
        raise ValueError("group record does not match its bundle")
    current = get_group(ident)
    local_apps = {a.id: a for a in current.apps} if current else {}
    for app in record.get("apps") or []:
        # The sign-in on this computer is this computer's: keep it, and never accept one.
        for key in _LOCAL_APP_FIELDS:
            app.pop(key, None)
        mine = local_apps.get(app.get("id"))
        if mine is not None:
            kept = mine.model_dump(mode="json")
            app.update({key: kept[key] for key in _LOCAL_APP_FIELDS if key in kept})
    record["workspace_id"] = current.workspace_id if current else LOCAL_WORKSPACE_ID
    record["slug"] = current.slug if current else f"{_slugify(record.get('name', ''))}-{ident[:8]}"
    record["cloud_status"] = current.cloud_status if current else "approved"
    _write_raw(WorkflowGroup.model_validate(record))


def _slugify(name: str) -> str:
    return "".join(c if c.isalnum() else "-" for c in name.lower()).strip("-") or "group"


def _apply_private(files: dict[str, bytes]) -> None:
    for path, raw in files.items():
        target = settings.data_dir / path
        target.parent.mkdir(parents=True, exist_ok=True)
        if path.endswith(".jsonl") and target.is_file():
            raw = merge_log(raw, target.read_bytes())
        target.write_bytes(raw)


def apply_bundle(bundle_id: str, files: dict[str, bytes]) -> None:
    parsed = parse_bundle_id(bundle_id)
    if parsed is None:
        raise ValueError("unknown bundle")
    kind, ident = parsed
    if kind == "private":  # copies of chats uploaded by an older app are ignored, never written
        files = {p: raw for p, raw in files.items() if allowed_path(kind, p)}
    if any(not allowed_path(kind, p) for p in files):
        raise ValueError("a file the cloud may not send")
    if kind == "workflow":
        _apply_workflow(ident, files)
    elif kind == "group":
        _apply_group(ident, files)
    else:
        _apply_private(files)


# ── the sync itself ─────────────────────────────────────────────────────────


class StudioSync:
    """``api(path, method=..., body=...)`` is the signed-in cloud call (backend._cloud_json)."""

    def __init__(self, api: Callable[..., dict[str, Any]], user_id: str) -> None:
        self.requests = 0
        self._down = 0   # calls in a row that could not reach the cloud

        def counted(path: str, **kwargs: Any) -> dict[str, Any]:
            self.requests += 1
            reply = api(path, **kwargs)
            self._down = 0
            return reply

        self.api = counted
        self.user_id = user_id

    # -- state --------------------------------------------------------------

    def _state(self) -> dict[str, Any]:
        try:
            return json.loads((_sync_dir() / "state.json").read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}

    def _save_state(self, state: dict[str, Any]) -> None:
        from conxa_compile.conversation.clarify_store import _when_free

        tmp = _sync_dir() / "state.json.tmp"
        tmp.write_text(json.dumps(state), encoding="utf-8")
        _when_free(lambda: tmp.replace(_sync_dir() / "state.json"))   # the screen reads this file while a sync runs

    def conflicts(self) -> list[dict[str, Any]]:
        root = _sync_dir() / "conflicts"
        out = []
        for meta in sorted(root.glob("*/conflict.json")) if root.is_dir() else []:
            try:
                out.append(json.loads(meta.read_text(encoding="utf-8")))
            except (OSError, json.JSONDecodeError):
                continue
        return out

    def _conflict_dir(self, bundle_id: str) -> Path:
        return _sync_dir() / "conflicts" / bundle_id.replace(":", "_")

    def _set_aside(self, bundle_id: str, files: dict[str, bytes], changed: list[str]) -> None:
        folder = self._conflict_dir(bundle_id)
        if folder.exists():
            return  # an earlier copy of mine is still waiting for a decision: keep that one
        name = bundle_id
        if "workflow.json" in files:
            name = json.loads(files["workflow.json"]).get("name") or bundle_id
        elif "group.json" in files:
            name = json.loads(files["group.json"]).get("name") or bundle_id
        for path, raw in files.items():
            target = folder / "files" / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
        (folder / "conflict.json").write_text(
            json.dumps({"bundle_id": bundle_id, "name": name, "changed": changed}), encoding="utf-8")

    def resolve(self, bundle_id: str, keep: str) -> dict[str, Any]:
        """``keep`` "mine" puts this computer's copy back (sent on the next sync); "theirs" drops it."""
        if parse_bundle_id(bundle_id) is None or keep not in ("mine", "theirs"):
            raise ValueError("invalid choice")
        folder = self._conflict_dir(bundle_id)
        if not folder.is_dir():
            return {"resolved": bundle_id}
        if keep == "mine":
            root = folder / "files"
            files = {p.relative_to(root).as_posix(): p.read_bytes() for p in root.rglob("*") if p.is_file()}
            apply_bundle(bundle_id, files)
        shutil.rmtree(folder)
        return {"resolved": bundle_id}

    # -- transfer -----------------------------------------------------------

    def _download(self, bundle_id: str, listing: dict[str, str]) -> dict[str, bytes]:
        """Fetched into a staging folder keyed by hash, so an interrupted sync resumes."""
        staging = _sync_dir() / "staging"
        staging.mkdir(exist_ok=True)
        files: dict[str, bytes] = {}
        for path, sha in listing.items():
            cached = staging / sha
            if not cached.is_file() or _sha(cached.read_bytes()) != sha:
                reply = self.api(f"/api/v1/studio-sync/files/{sha}?bundle_id={bundle_id}")
                if reply.get("url"):
                    with urllib.request.urlopen(reply["url"], timeout=60) as resp:
                        raw = resp.read(MAX_FILE_BYTES + 1)
                else:
                    raw = base64.b64decode(reply.get("content_base64") or "")
                if _sha(raw) != sha:
                    raise ValueError(f"damaged download: {path}")
                cached.write_bytes(raw)
            files[path] = cached.read_bytes()
        return files

    def _upload(self, raw: bytes) -> str:
        sha = _sha(raw)
        target = self.api("/api/v1/studio-sync/files/target", method="POST", body={"sha": sha})
        if target.get("exists"):
            return sha
        if target.get("url"):
            request = urllib.request.Request(target["url"], data=raw, method="PUT")
            with urllib.request.urlopen(request, timeout=120):
                pass
            self.api("/api/v1/studio-sync/files", method="POST", body={"sha": sha})
        else:
            self.api("/api/v1/studio-sync/files", method="POST",
                     body={"sha": sha, "content_base64": base64.b64encode(raw).decode("ascii")})
        return sha

    def _push(self, bundle_id: str, group_id: str, files: dict[str, bytes], base_rev: int,
              *, deleted: bool = False, held: dict[str, str] | None = None) -> int:
        stored = set((held or {}).values())   # what the cloud's copy already lists is there: don't ask file by file (UX-13)
        listing = {path: sha if (sha := _sha(raw)) in stored else self._upload(raw) for path, raw in files.items()}
        name, signed_off = "", False
        if "workflow.json" in files:  # the cloud keeps one live name per company, and shows a draft only to its author
            try:
                record = json.loads(files["workflow.json"])
                name, signed_off = str(record.get("name") or ""), bool(record.get("signed_off"))
            except (ValueError, AttributeError):
                pass
        reply = self.api(
            f"/api/v1/studio-sync/bundles/{bundle_id}/commit", method="POST",
            body={"group_id": group_id, "base_rev": base_rev, "files": listing, "deleted": deleted, "name": name,
                  "signed_off": signed_off},
        )
        return int(reply.get("rev") or base_rev + 1)

    def _quarantine(self, bundle_id: str, files: dict[str, bytes]) -> None:
        """Access was taken away (or the workflow deleted) and nothing here is unsent: move the
        workflow out of sight, keeping a copy. A group folder holds this computer's sign-ins,
        so it is left where it is."""
        from conxa_core.storage.workflow_store import delete_workflow

        kind, ident = parse_bundle_id(bundle_id) or ("", "")
        if kind != "workflow":
            return
        folder = _sync_dir() / "quarantine" / bundle_id.replace(":", "_")
        for path, raw in files.items():
            target = folder / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(raw)
        own = settings.data_dir / "workflows" / ident
        if own.is_dir():
            shutil.copytree(own, folder / "folder", dirs_exist_ok=True)
        delete_workflow(ident)

    def run(self, progress: Callable[[int, int, str], None] | None = None) -> dict[str, Any]:
        manifest = self.api("/api/v1/studio-sync/manifest")
        remote = {b["bundle_id"]: b for b in manifest.get("bundles") or []}
        local = local_bundles(self.user_id)
        state = self._state()
        result: dict[str, Any] = {"downloaded": 0, "uploaded": 0, "conflicts": [], "failed": []}
        # Groups first: a workflow needs its group to exist.
        order = {"group": 0, "private": 1, "workflow": 2}
        # Ones the cloud already holds go first: a rename frees its old name before a new workflow takes it.
        ids = sorted({*remote, *local, *state}, key=lambda i: (order.get(i.split(":")[0], 3), i not in remote, i))
        for index, bundle_id in enumerate(ids):
            if progress:
                progress(index, len(ids), bundle_id.split(":")[0])
            was = state.get(bundle_id)
            try:
                self._one(bundle_id, remote.get(bundle_id), local.get(bundle_id), state, result)
            except Exception as exc:  # noqa: BLE001 — one bad bundle never stops the rest
                logger.warning("studio_sync_bundle_failed bundle=%s error=%s", bundle_id, exc)
                code = getattr(exc, "code", type(exc).__name__)
                if code == "cloud_unreachable":
                    self._down += 1
                    if self._down >= MAX_UNREACHABLE:   # each one waits out its own timeout: the next sync carries on
                        raise
                result["failed"].append({"bundle_id": bundle_id, "error": code})
                if code == "name_taken":  # the person must rename one; plain sync can't fix it
                    result.setdefault("name_clash", []).append(bundle_id)
            if state.get(bundle_id) != was:   # after every change, so a cut-off sync carries on from here
                self._save_state(state)
        if progress:
            progress(len(ids), len(ids), "done")
        if not result["failed"]:
            shutil.rmtree(_sync_dir() / "staging", ignore_errors=True)
        result["conflicts"] = self.conflicts()
        result["requests"] = self.requests
        return result

    def _one(self, bundle_id: str, theirs: dict[str, Any] | None, mine: dict[str, Any] | None,
             state: dict[str, Any], result: dict[str, Any]) -> None:
        known = state.get(bundle_id)
        mine_hashes = {p: _sha(r) for p, r in mine["files"].items()} if mine else {}
        dirty = mine is not None and (known is None or mine_hashes != known.get("local"))

        if theirs is None:
            if known is None and mine is not None:
                rev = self._push(bundle_id, mine["group_id"], mine["files"], 0)
                state[bundle_id] = {"rev": rev, "local": mine_hashes}
                result["uploaded"] += 1
            elif known is not None:
                # No longer visible to this person. Unsent work stays where it is.
                if mine is not None and not dirty:
                    self._quarantine(bundle_id, mine["files"])
                state.pop(bundle_id)
            return

        rev = int(theirs.get("rev") or 0)
        if theirs.get("deleted"):
            if mine is not None and not dirty:
                self._quarantine(bundle_id, mine["files"])
            state.pop(bundle_id, None)
            return

        if mine is None and known is not None and known.get("rev") == rev:
            # Deleted here since the last sync, and nobody changed it meanwhile.
            self._push(bundle_id, theirs.get("group_id", ""), {}, rev, deleted=True)
            state.pop(bundle_id)
            result["uploaded"] += 1
            return

        if known is not None and known.get("rev") == rev and mine is not None:
            # A workflow the cloud holds without a name key is saved once more so name checks can see it.
            if dirty or (bundle_id.startswith("workflow:") and not theirs.get("name_key")):
                new_rev = self._push(bundle_id, mine["group_id"], mine["files"], rev, held=theirs.get("files"))
                state[bundle_id] = {"rev": new_rev, "local": mine_hashes}
                result["uploaded"] += 1
            return

        files = self._download(bundle_id, theirs.get("files") or {})
        merged_only = False
        if mine is not None and dirty:
            differs = sorted(
                p for p in {*files, *mine["files"]} if files.get(p) != mine["files"].get(p)
            )
            if differs and set(differs) <= {THREAD}:
                merged_only = True
            elif differs:
                self._set_aside(bundle_id, mine["files"], differs)
        apply_bundle(bundle_id, files)
        result["downloaded"] += 1
        after = local_bundles(self.user_id, bundle_id).get(bundle_id)
        after_files = after["files"] if after else files
        state[bundle_id] = {"rev": rev, "local": {p: _sha(r) for p, r in after_files.items()}}
        if merged_only and after and after_files.get(THREAD) != files.get(THREAD):
            new_rev = self._push(bundle_id, after["group_id"], after_files, rev, held=theirs.get("files"))
            state[bundle_id]["rev"] = new_rev
            result["uploaded"] += 1
