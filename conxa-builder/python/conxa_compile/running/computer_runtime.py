"""The signed-in person's released workflows, on this computer.

Conxa signs the computer in as the person, the runtime downloads what that person's groups may run,
and a run happens here. Nothing here is a Studio test: it is the real run of a released workflow.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import platform
import re
import subprocess
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any, Callable

from conxa_compile import conxa_runtime

_AWAITING_META = "conxa/awaiting_auth"
_FORK_META = "conxa/fork"
_GUARD_META = "conxa/guard"
_SPAN_META = "conxa/agent_span"
GUARD_GO, GUARD_STOP = "Yes, go ahead", "No, stop here"
_GUARD_PENDING: dict[tuple[str, str], dict[str, Any]] = {}   # (workspace, skill) -> the parked step a run is waiting on
# The first words of a run that finished; the same list as the scheduler's (runtime classifyRunResult).
_FINISHED = ("Done.", "Done, please check.", "Submitted.")
# The engine's words when the installed steps are not the ones that were judged (runtime server/execute/load_skills.js, PG-35).
_CHANGED_BEFORE = "This workflow changed since it was checked. Nothing was run."
_CHANGED_WHILE = "This workflow changed while it was waiting, so it ended there."
_SYNC_TIMEOUT_S = 360  # the runtime's own sync budget is five minutes
_HISTORY_FILE = "run-history.json"
_HISTORY_MAX = 50
MESSAGE_MAX = 20_000   # a run's own words kept in the history: a table it read must stay readable as a table (UX-62)
_IMPACT_FILE = "impact.json"
# A person doing one step by hand (find it, click or type, wait for the page): an estimate, said so on screen.
_MANUAL_SECONDS_PER_STEP = 8


class ComputerRuntimeError(RuntimeError):
    pass


def home() -> Path:
    """The account's own runtime folder, apart from the test sandbox."""
    return conxa_runtime.resolve_test_sandbox_dir().parent / "computer"


def prepare() -> tuple[Path, Path]:
    """``(conxa_dir, data_dir)`` with the current engine in place."""
    runtime_dir = conxa_runtime.resolve_runtime_dir()
    if runtime_dir is None:
        raise ComputerRuntimeError("Conxa is still setting up on this computer. Try again in a minute.")
    try:
        return conxa_runtime.ensure_test_sandbox(runtime_dir, conxa_runtime._bootstrap_app_dir(), sandbox=home())
    except OSError:
        # A running scheduler holds the old engine's files while a new one is copied in. One that is in the middle
        # of a run is not stopped: the person waits for it instead.
        if scheduled_run_active(home() / "data"):
            raise ComputerRuntimeError("A scheduled workflow is running. Try again when it has finished.") from None
        _engine(home() / ".conxa", home() / "data", "runner", "stop")
        return conxa_runtime.ensure_test_sandbox(runtime_dir, conxa_runtime._bootstrap_app_dir(), sandbox=home())


def scheduled_run_active(data_dir: Path) -> bool:
    """True while the scheduler on this computer is in the middle of a run (it rewrites its state every 30 seconds)."""
    state = _read_json(data_dir / "scheduler" / "state.json")
    try:
        fresh = time.time() - datetime.fromisoformat(str(state.get("updated_at")).replace("Z", "+00:00")).timestamp() < 120
    except ValueError:
        return False
    return fresh and bool(state.get("active"))


def _safe_workspace(workspace_id: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,128}", workspace_id or ""):
        raise ValueError(f"invalid workspace id: {workspace_id!r}")
    return workspace_id


def _read_json(path: Path) -> dict[str, Any]:
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return value if isinstance(value, dict) else {}


def _write_json(path: Path, value: dict[str, Any], mode: int = 0o644) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, mode)
    with os.fdopen(fd, "w", encoding="utf-8") as handle:
        json.dump(value, handle)
    os.replace(tmp, path)


def run_history(root: Path) -> list[dict[str, Any]]:
    """Newest first. It stays on this computer."""
    try:
        runs = json.loads((root / _HISTORY_FILE).read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    except (OSError, ValueError):
        runs = None
    if isinstance(runs, list):
        return runs
    # Set an unreadable file aside, or the next run would write over the history in it.
    os.replace(root / _HISTORY_FILE, root / f"{_HISTORY_FILE}.corrupt-{uuid.uuid4().hex[:8]}")
    return []


def _settled(run: dict[str, Any], now: float) -> dict[str, Any]:
    """A question nobody answered in time is shown as such, not as a run still waiting."""
    if run.get("waiting") and now - float(run.get("at") or 0) > _ASK_WAIT_MS / 1000:
        return {**run, "waiting": False, "ok": False, "kind": "unanswered",
                "message": "Nobody answered the question in time, so the run stopped. Nothing more was done."}
    return run


def _scheduled_history(root: Path) -> list[dict[str, Any]]:
    """What the scheduler on this computer wrote for each run it made by itself (runtime/app/schedule/scheduler_daemon.js), named
    by the workflow's installed name. A row for a workflow no longer installed keeps its slug (BUG-36)."""
    try:
        rows = json.loads((root / "data" / "scheduler" / "history.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    names = {(w["workspace_id"], w["skill"]): w["name"] for w in installed_workflows(root / ".conxa")}
    return [{**r, "name": names.get((r.get("workspace_id"), r.get("skill"))) or str(r.get("skill") or "")}
            for r in rows if isinstance(r, dict) and r.get("skill")]


_ACTIVE_FILE = "active-run.json"


def mark_started(root: Path, entry: dict[str, Any]) -> None:
    """A run began in this process. If Conxa is closed before it ends, the next start finds this and says so (UX-40)."""
    try:
        _write_json(root / _ACTIVE_FILE, {"pid": os.getpid(), "entry": entry})
    except OSError:
        pass


def mark_ended(root: Path) -> None:
    try:
        (root / _ACTIVE_FILE).unlink()
    except OSError:
        pass


def settle_interrupted(root: Path) -> dict[str, Any] | None:
    """A run an earlier Conxa process began and never ended was cut short (the app was closed in the middle). It is written
    to the history as one that did not finish, so it is not invisible; nothing is run again."""
    left = _read_json(root / _ACTIVE_FILE)
    if not left or left.get("pid") == os.getpid():
        return None
    entry = left.get("entry") if isinstance(left.get("entry"), dict) else {}
    mark_ended(root)
    if entry.get("skill"):
        record_run(root, {**entry, "ok": False, "kind": "interrupted", "duration_ms": 0,
                          "message": "This run was cut short when Conxa was closed. Nothing more was done."})
        return entry
    return None


def waiting_history(root: Path) -> list[dict[str, Any]]:
    """The history as the person sees it: waiting questions that ran out of time are marked as unanswered, and the runs the
    scheduler made by itself are in it, newest first."""
    settle_interrupted(root)
    now = time.time()
    mine = [_settled(r, now) for r in run_history(root)]
    runs = sorted([*mine, *_scheduled_history(root)], key=lambda r: -float(r.get("at") or 0))
    return [_with_reason(r) for r in runs]


def _with_reason(run: dict[str, Any]) -> dict[str, Any]:
    """A run that did not finish says why in one plain sentence; the engine's full reply stays behind it (T-UX-19)."""
    if run.get("ok") or run.get("waiting") or run.get("reason"):
        return run
    if run.get("kind") in ("interrupted", "unanswered"):   # already written for a person
        return {**run, "reason": run.get("message")}
    from conxa_compile.conversation.failure_summary import summarize

    return {**run, "reason": summarize(str(run.get("message") or ""), run.get("kind"))}


def recently_failing(root: Path, skill: str, n: int = 3) -> bool:
    """Did this person's last ``n`` finished runs of this workflow on this computer all fail? A run still waiting for an
    answer is not a result, and fewer than ``n`` results is not enough to say so."""
    results = [r for r in run_history(root) if r.get("skill") == skill and not r.get("waiting")][:n]
    return len(results) == n and not any(r.get("ok") for r in results)


def step_count(conxa_dir: Path, flow: dict[str, Any]) -> int:
    """How many steps an installed workflow has: what a person would have done by hand."""
    path = conxa_dir / "skill-packs" / flow.get("workspace_id", "") / (flow.get("group") or "_default") / flow.get("skill", "") / "current" / "execution.json"
    try:
        steps = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return 0
    return len(steps) if isinstance(steps, list) else 0


def impact(root: Path) -> dict[str, Any]:
    """What this person's finished runs on this computer have saved, kept apart from the capped run history."""
    tally = _read_json(root / _IMPACT_FILE)
    flows = [f for f in tally.values() if isinstance(f, dict)]
    top = sorted(flows, key=lambda f: (-int(f.get("runs") or 0), str(f.get("name") or "")))[:3]
    return {
        "runs": sum(int(f.get("runs") or 0) for f in flows),
        "saved_seconds": sum(int(f.get("saved_seconds") or 0) for f in flows),
        "top": [{"name": f.get("name") or "", "runs": int(f.get("runs") or 0), "saved_seconds": int(f.get("saved_seconds") or 0)} for f in top],
    }


def _count_impact(root: Path, entry: dict[str, Any], steps: int) -> None:
    if not entry.get("ok") or entry.get("waiting"):
        return
    tally = _read_json(root / _IMPACT_FILE)
    key = f"{entry.get('workspace_id')}/{entry.get('skill')}"
    row = tally.get(key) if isinstance(tally.get(key), dict) else {"runs": 0, "saved_seconds": 0}
    saved = max(0, steps * _MANUAL_SECONDS_PER_STEP - int(entry.get("duration_ms") or 0) // 1000)
    tally[key] = {"name": entry.get("name") or "", "runs": int(row.get("runs") or 0) + 1,
                  "saved_seconds": int(row.get("saved_seconds") or 0) + saved}
    _write_json(root / _IMPACT_FILE, tally)


def record_run(root: Path, entry: dict[str, Any], steps: int = 0) -> None:
    # An answer (or an end) closes the question this workflow was waiting on.
    runs = [r for r in run_history(root) if not (r.get("waiting") and r.get("skill") == entry.get("skill")
                                                 and r.get("workspace_id") == entry.get("workspace_id"))]
    runs = [entry, *runs][:_HISTORY_MAX]
    root.mkdir(parents=True, exist_ok=True)
    tmp = root / f"{_HISTORY_FILE}.tmp"
    tmp.write_text(json.dumps(runs), encoding="utf-8")
    for attempt in range(5):   # Windows refuses the swap while another program holds the file open (EZ-83)
        try:
            os.replace(tmp, root / _HISTORY_FILE)
            break
        except PermissionError:
            if attempt == 4:
                raise
            time.sleep(0.1)
    _count_impact(root, entry, steps)


def install_id(data_dir: Path) -> str:
    """The same file and shape as runtime/app/install_identity.js, so the cloud sees one computer."""
    path = data_dir / "identity" / "install_id"
    try:
        stored = path.read_text(encoding="utf-8").strip()
    except OSError:
        stored = ""
    if re.fullmatch(r"[A-Za-z0-9_-]{12,96}", stored):
        return stored
    stored = str(uuid.uuid4())
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(stored, encoding="utf-8")
    return stored


def write_sign_in(conxa_dir: Path, data_dir: Path, grant: dict[str, Any]) -> None:
    workspace_id = _safe_workspace(str(grant.get("workspace_id") or ""))
    pack_path = conxa_dir / "skill-packs" / workspace_id / "pack.json"
    pack = _read_json(pack_path)
    pack.pop("sync_token", None)
    pack.pop("last_synced", None)  # the person asked: do not wait out the five-minute rest
    pack.update(workspace_id=workspace_id, sync_endpoint=grant["sync_endpoint"], tracking=grant.get("tracking") or {})
    if isinstance(grant.get("plan"), dict):
        pack["plan"] = grant["plan"]  # the runtime stops runs once the plan has ended (runtime/app/runs/plan_gate.js)
    pack.setdefault("skills", [])
    _write_json(pack_path, pack)
    _write_json(
        data_dir / "identity" / f"agent_{workspace_id}.json",
        {"token": grant["token"], "email": grant.get("email") or ""},
        mode=0o600,
    )


def sign_in(api: Callable[..., dict[str, Any]], conxa_dir: Path, data_dir: Path) -> None:
    """``api(path, method=..., body=...)`` is the signed-in cloud call (backend._cloud_json)."""
    grant = api(
        "/api/v1/computer-sign-in",
        method="POST",
        body={"install_id": install_id(data_dir), "device_name": platform.node()[:128]},
    )
    write_sign_in(conxa_dir, data_dir, grant)


def _env(data_dir: Path) -> dict[str, str]:
    # A run must not make the person's computer feel slow (runtime/app/runs/low_priority.js).
    # The recorder's page script lets a hand-over be recorded (learned_steps.py); without it nothing is learned.
    from conxa_compile.learned_steps import write_bridge

    bridge = write_bridge(data_dir)
    return {"CONXA_DATA_DIR": str(data_dir), "CONXA_LOW_PRIORITY": "1", **({"CONXA_RECORDER_BRIDGE": str(bridge)} if bridge else {})}


def _engine(conxa_dir: Path, data_dir: Path, *command: str) -> subprocess.CompletedProcess | None:
    """Run one engine command on this account's own runtime folder. None when there is no engine."""
    exe = conxa_runtime._runtime_exe(conxa_dir)
    if exe is None:
        return None
    env = {
        **os.environ,
        **_env(data_dir),
        "CONXA_DIR": str(conxa_dir),
        "CONXA_APP_DIR": str(conxa_dir / "conxa-app"),
        "CONXA_SKIP_SELF_UPDATE": "1",
        # The scheduler starts this program again, without a window, for a scheduled list (scheduled_list.py).
        # Only the packaged app can do that by itself; a development run has no such program.
        **({"CONXA_LIST_BACKEND": sys.executable} if getattr(sys, "frozen", False) else {}),
    }
    return subprocess.run(
        [str(exe), *command], env=env, capture_output=True, text=True, encoding="utf-8", errors="replace",
        timeout=_SYNC_TIMEOUT_S, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )


def keep_leftovers(data_dir: Path) -> None:
    """What a person did by hand in a run the app did not see the end of (it was closed, or the run went on by itself)
    becomes steps before the next run, which would otherwise ask them again."""
    from conxa_compile.learned_steps import take_pending

    take_pending(data_dir)


def start_scheduler(conxa_dir: Path, data_dir: Path) -> bool:
    """Make sure scheduled runs will fire, now and after the computer restarts. Starting one that is already
    running changes nothing. The start-at-login entry carries this account's folders (the engine reads them from
    the environment this call gives it); it is written on every start, so one that was lost comes back."""
    keep_leftovers(data_dir)
    done = _engine(conxa_dir, data_dir, "runner", "start")
    started = done is not None and done.returncode == 0
    if started:
        _engine(conxa_dir, data_dir, "runner", "autostart", "on")
    return started


def stop_scheduler(conxa_dir: Path, data_dir: Path) -> None:
    """Signing out: nothing of this account keeps running or starts again at login."""
    _engine(conxa_dir, data_dir, "runner", "autostart", "off")
    _engine(conxa_dir, data_dir, "runner", "stop")


def download(conxa_dir: Path, data_dir: Path) -> None:
    """Ask the engine to fetch what this person may run, and to remove what they may not."""
    done = _engine(conxa_dir, data_dir, "sync")
    if done is None:
        raise ComputerRuntimeError("Conxa's engine is missing on this computer.")
    if done.returncode != 0:
        raise ComputerRuntimeError("Your workflows could not be downloaded. Check your connection and try again.")
    (data_dir / "cache" / "manifests.json").unlink(missing_ok=True)


def outputs_from_message(message: str) -> dict[str, Any]:
    """The values a run read off the page, from the runtime's success text ("Outputs:" followed by
    indented ``name: value`` lines). A table or list arrives as JSON text and is returned as rows.
    Empty when the run extracted nothing."""
    out: dict[str, Any] = {}
    lines = str(message or "").splitlines()
    for i, line in enumerate(lines):
        if line.strip() == "Outputs:":
            for row in lines[i + 1:]:
                if not row.startswith("  ") or ":" not in row:
                    break
                name, _, value = row.strip().partition(":")
                value = value.strip()
                if value[:1] in "[{":
                    try:
                        value = json.loads(value)
                    except ValueError:
                        pass
                out[name.strip()] = value
            break
    return out


def installed_workflows(conxa_dir: Path) -> list[dict[str, Any]]:
    """Only what each pack lists: files left on disk after access was taken away are not runnable."""
    out: list[dict[str, Any]] = []
    root = conxa_dir / "skill-packs"
    for pack_dir in sorted(root.iterdir()) if root.is_dir() else []:
        pack = _read_json(pack_dir / "pack.json")
        groups = pack.get("skill_groups") or {}
        for slug in pack.get("skills") or []:
            current = pack_dir / (groups.get(slug) or "_default") / slug / "current"
            manifest = _read_json(current / "manifest.json")
            if not manifest:
                continue
            out.append({
                "workspace_id": pack_dir.name,
                "skill": slug,
                "group": groups.get(slug) or "_default",
                "name": manifest.get("name") or slug,
                "description": manifest.get("description") or "",
                "version": str(manifest.get("version") or ""),
                "inputs": _asked_for(current),
                **_step_facts(current / "execution.json"),
            })
            orders = out[-1].pop("date_orders", {})
            out[-1]["inputs"] = [{**i, "date_order": orders[i.get("name")]} if i.get("name") in orders else i
                                 for i in out[-1]["inputs"]]
            out[-1]["inputs"] = [{**i, "file": True} if i.get("name") in out[-1]["file_inputs"] else i
                                 for i in out[-1]["inputs"]]
    return out


def _asked_for(current: Path) -> list[dict[str, Any]]:
    """The inputs a person fills in: not the file this computer already has for "Always send this file" (PG-20)."""
    inputs = _read_json(current / "inputs.json").get("inputs") or []
    here = _files_here(current)
    return [i for i in inputs if not (isinstance(i, dict) and i.get("name") in here)]


def _files_here(current: Path) -> dict[str, str]:
    from conxa_compile.compiler.upload_binding import recorded_file_values
    from conxa_core.config import settings

    return recorded_file_values(_read_json(current / "inputs.json").get("inputs"), settings.data_dir)


def _with_files_here(conxa_dir: Path, args: dict[str, Any]) -> dict[str, Any]:
    """A run's (or a schedule's) values plus where its "Always send this file" file is on this computer."""
    workspace_id, skill = str(args.get("workspace_id") or ""), str(args.get("skill") or args.get("slug") or "")
    if not workspace_id or not skill or not isinstance(args.get("inputs"), dict):
        return args
    pack_dir = conxa_dir / "skill-packs" / workspace_id
    group = (_read_json(pack_dir / "pack.json").get("skill_groups") or {}).get(skill) or "_default"
    here = _files_here(pack_dir / group / skill / "current")
    given = args["inputs"]
    return {**args, "inputs": {**given, **{k: v for k, v in here.items() if not given.get(k)}}} if here else args


def _step_facts(path: Path) -> dict[str, Any]:
    """Which inputs go into an upload, and whether a run may start without the person's press. Anything that
    cannot be read, hands over to an AI or calls another workflow counts as "ask first"."""
    try:
        raw = path.read_bytes()
        steps = json.loads(raw)
    except (OSError, ValueError):
        return {"file_inputs": [], "ask_first": True}
    uploads: set[str] = set()
    orders: dict[str, str] = {}
    ask_first = False
    confirm_goals: list[str] = []
    todo = [steps]
    while todo:
        node = todo.pop()
        if isinstance(node, list):
            todo.extend(node)
        elif isinstance(node, dict):
            todo.extend(node.values())
            if node.get("destructive") or node.get("type") in ("agent_span", "call_workflow"):
                ask_first = True
            if node.get("type") == "agent_span" and _confirm_only(
                    {"allowed": node.get("allowed"), "answer_schema": (node.get("answer") or {}).get("schema")}):
                confirm_goals.append(str(node.get("goal") or ""))
            if node.get("type") == "upload":
                uploads.update(re.findall(r"\{\{\s*(\w+)\s*\}\}", str(node.get("value") or "")))
            if node.get("type") == "date_pick":
                # The day/month/year order the date box showed when it was recorded: how an unclear date in a list is read.
                shown = str(((node.get("handler_hints") or {}).get("date_picker") or {}).get("display_format") or "")
                if all(letter in shown for letter in "DMY"):
                    for name in re.findall(r"\{\{\s*(\w+)\s*\}\}", str(node.get("value") or "")):
                        orders[name] = "".join(sorted("DMY", key=shown.index))
    return {"file_inputs": sorted(uploads), "ask_first": ask_first, "date_orders": orders, "confirm_goals": confirm_goals,
            # Exactly the steps judged here: a run started on this judgement runs these or nothing (PG-35).
            "steps_sha": hashlib.sha256(raw).hexdigest()}


def saved_files_folder(downloads: Path | None = None) -> Path:
    """The person's Downloads folder: where a workflow's saved files and a list's results file go."""
    return downloads or Path.home() / "Downloads"


def copy_saved_files(message: str, workflow: str, downloads: Path | None = None) -> str:
    """The files a run saved sit deep in this computer's run folders. Each is copied to
    ``Downloads/Conxa/<workflow>`` and the reply names the copy, so "Show in folder" opens a place a person can find. A file that cannot be copied keeps its
    first path; the run is never failed by this."""
    import shutil

    lines = message.split("\n")
    try:
        start = lines.index("Downloaded files:")
    except ValueError:
        return message
    # A workflow's name is the person's own words: what a folder name cannot hold is replaced.
    own = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "-", workflow)[:80].strip(" .") or "Workflow"
    folder = saved_files_folder(downloads) / "Conxa" / own
    for i in range(start + 1, len(lines)):
        if not lines[i].startswith("  "):
            break
        source = Path(lines[i].strip())
        try:
            folder.mkdir(parents=True, exist_ok=True)
            target, n = folder / source.name, 1
            while target.exists():
                n += 1
                target = folder / f"{source.stem} ({n}){source.suffix}"
            shutil.copy2(source, target)
            lines[i] = f"  {target}"
        except OSError:
            continue
    return "\n".join(lines)


def _text(result: dict[str, Any]) -> str:
    return "\n".join(
        str(c.get("text") or "") for c in result.get("content") or [] if isinstance(c, dict) and c.get("type") == "text"
    ).strip()


_PICTURES_KEPT = 50


def _keep_picture(result: dict[str, Any]) -> str:
    """The engine's last look at the page, kept on this computer so "where did it end up?" has an answer (T-UX-50).
    Never synced or sent anywhere."""
    shot = next((c for c in result.get("content") or [] if isinstance(c, dict) and c.get("type") == "image"), None)
    if not shot:
        return ""
    try:
        folder = conxa_runtime.resolve_test_sandbox_dir().parent / "data" / "run-pictures"
        folder.mkdir(parents=True, exist_ok=True)
        name = f"{uuid.uuid4().hex}.png"
        (folder / name).write_bytes(base64.b64decode(str(shot.get("data") or "")))
        for old in sorted(folder.glob("*.png"), key=lambda p: p.stat().st_mtime)[:-_PICTURES_KEPT]:
            old.unlink(missing_ok=True)
        return f"conxa-asset://local/run-pictures/{name}"
    except (OSError, ValueError):
        return ""


def _confirm_only(span: dict[str, Any]) -> bool:
    """An agent step that only asks "go ahead?" (no actions, one yes answer): the author's own confirm step."""
    from conxa_compile.editor.patch_gate import is_confirm_only_span

    acting = [k for k in span.get("allowed") or [] if k not in ("done", "give_up", "wait", "read_text")]
    return is_confirm_only_span({"agent_span_allowed": acting, "agent_span_answer_schema": span.get("answer_schema"),
                                 "agent_span_on_failure": "abort"})


_SIGNED_OUT = "You were signed out of the site. Sign in again from My applications, then run it again."
_NO_WINDOW = "Conxa could not open the sign-in window, so the run did not start. Close Conxa, open it again and try again."


def _sign_in_facts(lost: dict[str, Any]) -> dict[str, Any]:
    """What the engine said about a lost sign-in: which applications, whether any step ran, whether the window opened."""
    apps = [str(a["name"]) for a in lost.get("apps") or [] if isinstance(a, dict) and a.get("name")]
    return {**({"apps": apps} if apps else {}), **{k: True for k in ("not_started", "launch_failed") if lost.get(k)}}


def run_workflow(
    call: Callable[[str, dict[str, Any]], dict[str, Any]], workspace_id: str, skill: str, inputs: dict[str, Any],
    *, answer: tuple[int, str] | None = None, attended: bool = True, ask: bool = True, fills: dict[str, str] | None = None,
    on_wait: Callable[[str, list[str], str], None] | None = None, trigger: str = "", approved: bool = False,
    steps_sha: str | None = None, often: str | None = None,
) -> dict[str, Any]:
    """``{"ok", "message"}``, plus ``ask`` when a popup needs the person's decision. A run waiting for the person to
    sign in to a website is followed to its end. ``answer`` (step, choice) continues a run that asked; ``fills`` is what
    the person typed into the popup's text boxes and ``often`` ("once", "sometimes", "always") how often the answer
    applies later. ``attended=False``
    is a scheduled run: no window, no question to ask. ``ask=False`` is a person's run that must not stop to ask
    (a list row): it still opens windows and sign-in. ``on_wait(run_id, app names, state)`` hears the wait for a person
    begin (``"waiting"``) and end (the run's state then), so the screen can say what the run is waiting for.
    ``approved`` (a list row whose person said yes to the whole list, T-BUG-37) answers the author's "confirm before"
    steps, and nothing else: any other part an AI does still ends the run. ``steps_sha`` is given by a caller that judged
    the installed steps before starting: the engine refuses when it finds others (``kind: "workflow_changed"``)."""
    # The person started this run and is watching it, so a popup nobody recorded is put to them too.
    args: dict[str, Any] = {"skill": skill, "workspace_id": workspace_id, "inputs": inputs, "watch": attended,
                            "answer_popups": attended and ask}
    if not attended:
        args["_trigger"] = "scheduled"   # nobody is there: a question stops the run cleanly and a window never opens
    elif trigger:
        args["_trigger"] = trigger       # "manual" or "list": only what the report calls this run
    if steps_sha:
        args["_steps_sha"] = steps_sha
    key = (workspace_id, skill)
    if attended and ask:
        # Before a step that cannot be undone, a person who is watching is asked, as a test asks (UX-19). An engine that
        # does not know this argument ignores it; a scheduled run or a list row never asks (they stop or run as before).
        args["_pause_before_irreversible"] = True
    if answer is not None:
        step, choice = answer
        pending = _GUARD_PENDING.pop(key, None)
        if pending and pending["step"] == step:
            if choice != GUARD_GO:
                try:
                    call("cancel_execution", {"run_id": pending["run_id"]})
                except Exception:  # noqa: BLE001 — the parked page also closes by itself after its wait
                    pass
                return {"ok": False, "message": "Stopped before the step that can't be undone. Nothing was done there."}
            args.update(resume_from=step, _guard_release=True)
            if pending.get("span"):   # the "confirm before" step is answered yes; the person's yes also covers the step after it
                args["span_actions"] = {str(step): {"kind": "done", "answer": {"confirmed": True}}}
        else:
            # The person clicked this answer in the app: the run log says so (BUG-13), as a test's answer does.
            args.update(resume_from=step, review_results={str(step): {"choice": choice, "by": "person",
                                                                       **({"fills": fills} if fills else {}),
                                                                       **({"often": often} if often else {})}})
    yes: dict[str, Any] = {}

    def say_yes(reply: dict[str, Any]) -> dict[str, Any]:
        """The list's one yes, for each "confirm before" step this reply is paused at, and nothing else. Also used on a
        reply met after a sign-in wait. A reply that is not such a pause comes back as it is."""
        while approved:
            span = (reply.get("_meta") or {}).get(_SPAN_META)
            if not (isinstance(span, dict) and isinstance(span.get("step_index"), int) and _confirm_only(span)):
                break
            step = span["step_index"]
            if str(step) in yes:   # the same question again: the yes did not take, so stop rather than loop
                break
            yes[str(step)] = {"kind": "done", "answer": {"confirmed": True}}
            reply = call("execute_skill", {**args, "resume_from": step, "_guard_release": True, "span_actions": yes})
        return reply

    return _outcome(call, key, say_yes(call("execute_skill", args)), attended=attended, ask=ask, on_wait=on_wait,
                    inputs=inputs, say_yes=say_yes)


def _changed(message: str) -> dict[str, Any]:
    """The installed steps were not the ones judged. ``not_started`` when the engine refused before the first step."""
    if message.startswith(_CHANGED_BEFORE):
        return {"kind": "workflow_changed", "not_started": True, "reason": f"{_CHANGED_BEFORE} Run it again."}
    if message.startswith(_CHANGED_WHILE):
        return {"kind": "workflow_changed", "reason": message.split("\n", 1)[0]}
    return {}


def _outcome(call: Callable[[str, dict[str, Any]], dict[str, Any]], key: tuple[str, str], result: dict[str, Any],
             *, attended: bool, ask: bool, on_wait: Callable[[str, list[str], str], None] | None,
             inputs: dict[str, Any] | None = None,
             say_yes: Callable[[dict[str, Any]], dict[str, Any]] | None = None) -> dict[str, Any]:
    """What a call of the engine came to, for ``run_workflow``. A run that was followed to the end after a sign-in comes
    back here too with what it stopped on, so a question it reached is asked instead of left parked (BUG-29)."""
    # Nobody will answer a list row or an unwatched run: its parked page is closed now, or it holds the computer's
    # one run slot and the next run waits for a run nobody can see (T-BUG-39).
    if not (attended and ask) and _text(result).startswith("Execution paused"):
        if parked := re.search(r"run_id:\s*([\w-]+)", _text(result)):
            try:
                call("cancel_execution", {"run_id": parked.group(1)})
            except Exception:  # noqa: BLE001 — the parked page also closes by itself after its wait
                pass
    guard = (result.get("_meta") or {}).get(_GUARD_META)
    if guard:
        from conxa_compile.plain_log import humanize

        step_name = humanize(str(guard.get("step_intent") or "")) or "the next step"
        _GUARD_PENDING[key] = {"step": guard.get("step_index"), "run_id": guard.get("run_id")}
        return {"ok": False, "message": "This run is waiting for your go-ahead.",
                "ask": {"step_index": guard.get("step_index"), "title": "This can't be undone",
                        "message": f"Next: {step_name}. Once it happens it cannot be taken back. Go ahead?",
                        "choices": [{"id": GUARD_GO, "label": GUARD_GO, "role": "consequential"},
                                    {"id": GUARD_STOP, "label": GUARD_STOP}]}}
    span = (result.get("_meta") or {}).get(_SPAN_META)
    if isinstance(span, dict) and attended and ask and isinstance(span.get("step_index"), int) and _confirm_only(span):
        # A "confirm before" step the author put in. Only a person can answer it: put it to them (it used to end the run
        # as "something went wrong"). Their yes also releases the can't-be-undone check, so they are asked once.
        found = re.search(r"\(run_id:\s*([\w-]+)\)", _text(result))
        _GUARD_PENDING[key] = {"step": span["step_index"], "run_id": found.group(1) if found else None, "span": True}
        goal = str(span.get("goal") or "").strip()
        # The goal can already end in a question ("Should it go ahead?"): ask it once (BUG-18).
        ask_text = goal if goal.endswith("?") else f"{goal.rstrip('.! ') or 'The next step needs your go-ahead'}. Go ahead?"
        # A site often changes a typed name (spaces to dashes, quotes dropped). The words shown here are what was typed,
        # not necessarily what the site will keep (UX-19).
        changed = [v for v in (inputs or {}).values() if isinstance(v, str) and v and re.search(r"[^A-Za-z0-9._-]", v) and v in goal]
        if changed:
            ask_text += " The site may change spaces or special characters in what you typed."
        return {"ok": False, "message": "This run is waiting for your go-ahead.",
                "ask": {"step_index": span["step_index"], "title": "Please confirm",
                        "message": ask_text,
                        "choices": [{"id": GUARD_GO, "label": GUARD_GO, "role": "consequential"},
                                    {"id": GUARD_STOP, "label": GUARD_STOP}]}}
    fork = (result.get("_meta") or {}).get(_FORK_META)
    if fork:
        return {"ok": False, "message": "This run is waiting for your decision.",
                "ask": {**{k: fork.get(k) for k in ("step_index", "title", "message", "choices")},
                        # An unrecorded popup also carries its text boxes and which popup it is; a missing step, which one.
                        **{k: fork[k] for k in ("fields", "signature", "skip_step", "step_key") if fork.get(k)}}}
    if "conxa/session_expired" in (result.get("_meta") or {}):
        lost = result["_meta"]["conxa/session_expired"] or {}
        return {"ok": False, "message": _text(result), "signed_out": True, **_sign_in_facts(lost),
                "reason": _NO_WINDOW if lost.get("launch_failed") else _SIGNED_OUT}
    waiting = (result.get("_meta") or {}).get(_AWAITING_META)
    # A run parked for the person at the keyboard (a sign-in that ran out mid-run) carries on by itself, so it is
    # followed like a sign-in wait, never reported as failed while it waits (T-BUG-53). A list row never waits.
    parked_for = "waiting"
    if not waiting and attended and ask and (handed := (result.get("_meta") or {}).get("conxa/handover")):
        if parked := re.search(r"run_id:\s*([\w-]+)", _text(result)):
            waiting = {"run_id": parked.group(1), "apps": []}
            # Anything but a sign-in (a popup, a step to do by hand): the step's own line already says what to do (PG-49).
            if isinstance(handed, dict) and handed.get("waiting", "sign_in") != "sign_in":
                parked_for = "your_part"
    if not waiting:
        message = _text(result)
        # A pause nobody here can answer (a list row, a schedule) is written for an AI: the person gets the fact, not
        # the instructions, and the run history keeps only this (T-BUG-38). The full text stays in the engine's log.
        paused = re.match(r"Execution paused at step (\d+)( for a hand-over)?", message)
        if paused:
            said = (f"It needed you to do something on the page at step {paused.group(1)}, so it stopped. Run it on its own."
                    if paused.group(2) else f"It wanted your yes or no at step {paused.group(1)}, so it stopped. Run it on its own to answer.")
            return {"ok": False, "message": said, "reason": said, "kind": "needs_answer"}
        if changed := _changed(message):
            return {"ok": False, "message": message, **changed}
        out = {"ok": message.startswith(_FINISHED), "message": message}
        if picture := _keep_picture(result):
            out["picture"] = picture
        kind = ((result.get("_meta") or {}).get("conxa/failure") or {}).get("kind")
        if not out["ok"]:
            from conxa_compile.conversation.failure_summary import summarize

            out["reason"] = summarize(message, str(kind) if kind else None)   # one plain sentence; the raw text stays in Details
            # This is a run, not a test: the sentences are shared with the test card (T-BUG-13).
            out["reason"] = out["reason"].replace("the test browser", "the browser").replace("the test", "the run").replace("The test", "The run").replace("test again", "run it again")
            if message.startswith("Execution cancelled"):   # a real run, not a test (UX-24)
                out["reason"], kind = "You stopped this run before it finished.", "stopped_by_person"
        return {**out, "kind": str(kind)} if kind and not out["ok"] else out
    if on_wait:
        on_wait(str(waiting["run_id"]), [str(n) for n in waiting.get("apps") or []], parked_for)
    # shortcut: each parked hand-over is followed for 30 minutes, the time the engine keeps its page; then the run is ended.
    pause_id: Any = object()
    deadline = 0.0
    while True:
        try:
            status = json.loads(_text(call("get_execution_status", {"run_id": waiting["run_id"], "wait_seconds": 30})))
        except ValueError:
            status = {}
        state = status.get("state")
        handed_over = state == "paused" and "conxa/handover" in (status.get("pause") or {})
        if handed_over:
            if status.get("ended_at") != pause_id:   # a new wait gets its own full time
                pause_id, deadline = status.get("ended_at"), time.monotonic() + 1800
            if time.monotonic() < deadline:
                time.sleep(2)   # still waiting for the person: a paused run answers at once, so do not spin
                continue
        if state not in ("running", "awaiting_auth"):
            if on_wait and parked_for == "waiting":
                on_wait(str(waiting["run_id"]), [], str(state or "failed"))
            message = str(status.get("summary") or "The run could not be followed.")
            if handed_over:
                message = ("Nobody finished the step on the page in time, so the run was stopped. "
                           "Something may already have been done on the page, so check the app before you run it again.")
            lost = status.get("sign_in") if isinstance(status.get("sign_in"), dict) else None
            if lost is None and message.startswith("Authentication failed"):
                lost = {}   # an older engine records no sign-in failure; its words are all there is
            if state == "paused":
                # The run got past the sign-in and then stopped to ask. Put its question to the person like any other;
                # one that cannot be asked is closed, so its parked page never keeps the next run waiting (BUG-29).
                pause = status.get("pause") if isinstance(status.get("pause"), dict) else {}
                text = message if "run_id:" in message else f"{message} (run_id: {waiting['run_id']})"
                if pause and not handed_over:   # a hand-over out of time is closed below, never followed again
                    paused_at = {"content": [{"type": "text", "text": text}], "_meta": pause}
                    reply = say_yes(paused_at) if say_yes else paused_at
                    if reply is not paused_at or (attended and ask):
                        return _outcome(call, key, reply, attended=attended, ask=ask, on_wait=on_wait, inputs=inputs,
                                        say_yes=say_yes)
                try:
                    call("cancel_execution", {"run_id": waiting["run_id"]})
                except Exception:  # noqa: BLE001 — the parked page also closes by itself after its wait
                    pass
            out: dict[str, Any] = {"ok": state == "completed", "message": message}
            if state == "cancelled":   # the person pressed Stop while the run waited for a person
                out.update(kind="stopped_by_person", reason="You stopped this run before it finished."
                           if message.startswith("Execution cancelled") else "You stopped this run before it started.")
            elif state == "failed" and lost is not None:
                # No step_index: it was refused at the sign-in, not part-way through.
                out.update(kind="sign_in", apps=[str(n) for n in waiting.get("apps") or []])
                out.update(_sign_in_facts(lost))
                out["reason"] = (_NO_WINDOW if lost.get("launch_failed") else
                                 "The sign-in was not finished, so the run did not start."
                                 if lost.get("not_started") or lost.get("step_index") is None else _SIGNED_OUT)
            elif handed_over or message.startswith("The run waited for a person"):   # run_registry.js::endPaused
                out["reason"] = message   # "try again" alone could do a step twice
            elif not out["ok"]:   # never leave the card without a reason (BUG-01)
                out.update(_changed(message) or {
                    "reason": "The run stopped before it finished. Try again; if it happens again, tell your admin."})
            return out


# How long the engine holds the page open while a person decides. Its default (3 minutes) suits a program.
_ASK_WAIT_MS = 15 * 60 * 1000


def call_tool(conxa_dir: Path, data_dir: Path, phase_sink: Callable[[dict[str, Any]], None] | None = None,
              ) -> Callable[[str, dict[str, Any]], dict[str, Any]]:
    """``phase_sink`` hears each step marker live while a call runs; it never changes which engine process is reused."""
    from conxa_compile.packaging.runtime_tool import call_runtime_tool

    return lambda tool, args: call_runtime_tool(conxa_dir, tool, _with_files_here(conxa_dir, args), conxa_dir=conxa_dir, phase_sink=phase_sink,
                                                  env={**_env(data_dir), "CONXA_RECOVERY_PARK_TTL_MS": str(_ASK_WAIT_MS)})
