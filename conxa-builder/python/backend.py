"""Build Studio Python backend — stdio JSON-RPC dispatcher.

Electron spawns this process and talks to it over stdin/stdout. The protocol is
newline-delimited JSON:

  request  (stdin) : {"id": "<uuid>", "type": "<command>", "payload": {...}}
  result   (stdout): {"id": "<uuid>", "type": "result", "result": {...}}
  error    (stdout): {"id": "<uuid>", "type": "error", "code": "...", "message": "..."}
  event    (stdout): {"type": "event", "id": "<uuid>"|null, ...}   (streaming progress)

The shared ``app/*`` package is used unchanged as a library; compile-time LLM
calls are redirected to the cloud proxy by swapping the router singleton.
Recording runs on a persistent asyncio loop in a background thread because the
Playwright recorder is async and long-lived.
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
import threading
import time
import traceback

import greenlet
from typing import Any

# Make this `python` dir importable (for the local `services` package and the
# bundled `conxa_compile` pipeline), regardless of launch CWD. The shared
# `conxa_core` package is installed as a dependency, not imported by path.
_PY_DIR = os.path.abspath(os.path.dirname(__file__))
if _PY_DIR not in sys.path:
    sys.path.insert(0, _PY_DIR)

from services import bootstrap as _bootstrap_pkg  # noqa: E402

# Point Playwright at the managed Chromium build before the recorder is imported
# or used. In frozen builds the browser lives in ~/.conxa/deps/chromium;
# without this, launches on a non-bootstrap startup fail with "Executable doesn't exist".
_bootstrap_pkg.configure_playwright_browsers_path()

# Pre-import the recorder, workflow store, and command handlers at startup (main
# thread, before serve() starts blocking on stdin). Importing these lazily in a
# dispatch thread causes a deadlock: two simultaneous record clicks hit Python's
# per-module import lock while conxa_core.config.Settings() tries to read the
# repo .env from a piped-stdin context. The handlers.* imports below transitively
# import conxa_compile.recorder.session and conxa_core.storage.workflow_store, so
# this ordering also pre-warms those modules.
#
# chat_model brings in numpy and onnxruntime, whose native libraries hang while loading if another thread is blocked
# reading stdin, so it must be here too. Its model file is read only when the first chat message comes.
from conxa_compile.running import chat_model as _chat_model  # noqa: E402, F401
from handlers.protocol import _CommandError, _write  # noqa: E402
from handlers.session import SessionMixin  # noqa: E402
from handlers.compile import CompileMixin  # noqa: E402
from handlers.workflows import WorkflowsMixin  # noqa: E402
from handlers.publishing import PublishingMixin  # noqa: E402
from handlers.test_run import TestRunMixin  # noqa: E402
from handlers.groups import GroupsMixin  # noqa: E402
from handlers.workflow_editor import WorkflowEditorMixin  # noqa: E402
from handlers.skill_packages import SkillPackagesMixin  # noqa: E402
from handlers.runs import RunsMixin  # noqa: E402
from handlers.legal import LegalMixin  # noqa: E402
from handlers.cloud_sync import CloudSyncMixin  # noqa: E402
from handlers.my_workflows import MyWorkflowsMixin  # noqa: E402
from handlers.run_chat_flow import RunChatMixin  # noqa: E402
from handlers.lists_schedules import ListsSchedulesMixin  # noqa: E402
from handlers.group_sign_in import GroupSignInMixin  # noqa: E402
from handlers.notifications import NotificationsMixin  # noqa: E402
from handlers.copilot import CopilotMixin  # noqa: E402
from handlers.conversation import ConversationMixin  # noqa: E402
from handlers.workflow_flow import WorkflowFlowMixin  # noqa: E402
from handlers.compile_flow import CompileFlowMixin  # noqa: E402
from handlers.question_flow import QuestionFlowMixin
from handlers.answer_flow import AnswerFlowMixin
from handlers.understand_flow import UnderstandFlowMixin  # noqa: E402
from handlers.test_flow import TestFlowMixin  # noqa: E402
from handlers.approve_flow import ApproveFlowMixin  # noqa: E402
from handlers.autofix_flow import AutofixFlowMixin  # noqa: E402
from handlers.app_graph import AppGraphMixin  # noqa: E402
from handlers.ai_calls import AiCallsMixin  # noqa: E402
from handlers.cloud_calls import CloudCallsMixin  # noqa: E402
from handlers.pack_upload import PackUploadMixin  # noqa: E402
from conxa_core.progress import set_event_sink  # noqa: E402

# Compile-time sub-step logging (conxa_compile/compiler/build.py's
# _compile_log calls) routes through conxa_core.progress.append_current_job_event,
# which is a no-op unless a sink is registered. Wiring it here — once, at
# module scope — turns those existing per-step logs ("Compiling step N.",
# "Generating vision anchors for step N.", ...) into live compile_log IPC
# events instead of being silently dropped. Stateless and routed purely by
# the job_id argument, so it's safe across the per-request dispatch threads
# spawned below.
def _progress_event_sink(job_id: str, event: str, message: str, data: dict[str, Any] | None) -> None:
    data = data or {}
    payload: dict[str, Any] = {
        "type": "event",
        "id": job_id,
        "phase": "compile_log",
        "message": message,
        "level": data.get("level", "info"),
        "ts": time.time(),
    }
    # step_index/step_count ride along (when the underlying _compile_log call
    # carries them) so the renderer's compile ETA can track progress *within*
    # a long-running pipeline step (e.g. vision-anchor generation across all
    # recorded events), not just which of the 7 coarse pipeline steps is
    # active. Without this every one of those per-event calls collapsed into
    # a single "selectors" step, so elapsed time kept climbing against a
    # doneCount that never moved and the ETA counted up instead of down.
    if "step_index" in data:
        payload["step_index"] = data["step_index"]
    if "step_count" in data:
        payload["step_count"] = data["step_count"]
    _write(payload)
    from handlers.protocol import notify_observer  # noqa: PLC0415

    notify_observer(job_id, payload)


set_event_sink(_progress_event_sink)

# App maps follow every skill write (compile, editor edit, undo) and delete.
from conxa_compile.app_graph import install_hooks as _install_app_graph_hooks  # noqa: E402

_install_app_graph_hooks()

# --- background asyncio loop for the recorder --------------------------------

class _Loop:
    def __init__(self) -> None:
        self.loop = asyncio.new_event_loop()
        self.loop.set_exception_handler(self._on_exception)
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()

    def _run(self) -> None:
        asyncio.set_event_loop(self.loop)
        self.loop.run_forever()

    def _on_exception(self, loop: asyncio.AbstractEventLoop, context: dict) -> None:
        # Playwright's sync driver can only be touched from the thread that started
        # it. On process shutdown (Ctrl+C, force-kill) a RecordingSession's own
        # thread can be torn down mid-callback, and its greenlet-based sync_api
        # raises this from asyncio's callback machinery — benign shutdown noise,
        # not a real fault. Anything else still goes to the default handler.
        exc = context.get("exception")
        if isinstance(exc, greenlet.error) and "different thread" in str(exc):
            return
        loop.default_exception_handler(context)

    def run(self, coro):
        return asyncio.run_coroutine_threadsafe(coro, self.loop).result()


# --- the backend -------------------------------------------------------------

def _clean_text(v: Any) -> Any:
    """Lone surrogates in typed text ('utf-8' codec can't encode '\udc9d') would crash the first file write
    that stores them. Bytes stdin couldn't decode are repaired; anything still lone becomes U+FFFD."""
    if isinstance(v, str):
        try:
            v.encode("utf-8")
            return v
        except UnicodeEncodeError:
            pass
        try:
            return v.encode("utf-8", "surrogateescape").decode("utf-8")
        except UnicodeError:
            return v.encode("utf-16", "surrogatepass").decode("utf-16", "replace")
    if isinstance(v, dict):
        return {_clean_text(k): _clean_text(x) for k, x in v.items()}
    if isinstance(v, list):
        return [_clean_text(x) for x in v]
    return v


class Backend(
    SessionMixin,
    CompileMixin,
    WorkflowsMixin,
    PublishingMixin,
    TestRunMixin,
    GroupsMixin,
    WorkflowEditorMixin,
    SkillPackagesMixin,
    RunsMixin,
    LegalMixin,
    CloudSyncMixin,
    GroupSignInMixin,  # before MyWorkflowsMixin: it adds to _note_arrivals
    MyWorkflowsMixin,
    RunChatMixin,
    ListsSchedulesMixin,
    NotificationsMixin,
    CopilotMixin,
    ConversationMixin,
    WorkflowFlowMixin,
    UnderstandFlowMixin,
    CompileFlowMixin,
    QuestionFlowMixin,
    AnswerFlowMixin,
    TestFlowMixin,
    ApproveFlowMixin,
    AutofixFlowMixin,
    AppGraphMixin,
    AiCallsMixin,
    CloudCallsMixin,
    PackUploadMixin,
):
    """JSON-RPC dispatcher. Command handlers (cmd_*) live in the handlers/
    package, grouped by domain and mixed in here; this class owns shared
    instance state (undo/redo stacks, auth) and dispatch."""

    _MAX_UNDO = 50

    def __init__(self) -> None:
        self._loop = _Loop()
        self._active_recording: str | None = None
        self._rec_lock = threading.Lock()
        self._auth = None  # AuthService, lazily built once configured
        self._cloud_api = os.environ.get("CONXA_CLOUD_API", "http://127.0.0.1:8000")
        self._undo_stacks: dict[str, list] = {}
        self._redo_stacks: dict[str, list] = {}
        self._installer_generation_cache: str | None = None
        self._synced_company_slug: str | None = None
        # workflow id -> the compile credit reservation its model calls are reported under
        self._compile_ids: dict[str, str] = {}
        self._ai_jobs: dict[tuple[str, str, str, str], int] = {}
        self._ai_jobs_lock = threading.Lock()

    # -- undo / redo helpers -------------------------------------------------

    def _push_undo(self, skill_id: str, snapshot: dict[str, Any]) -> None:
        """Push a pre-mutation snapshot and clear redo. Caller must pass a safe copy."""
        stack = self._undo_stacks.setdefault(skill_id, [])
        stack.append(snapshot)
        if len(stack) > self._MAX_UNDO:
            stack.pop(0)
        self._redo_stacks[skill_id] = []

    def _history_flags(self, skill_id: str) -> dict[str, bool]:
        return {
            "can_undo": len(self._undo_stacks.get(skill_id, [])) > 0,
            "can_redo": len(self._redo_stacks.get(skill_id, [])) > 0,
        }

    # -- lazy auth wiring ----------------------------------------------------

    def _auth_service(self):
        if self._auth is None:
            from services.auth_service import AuthService

            self._auth = AuthService(
                clerk_domain=os.environ.get("CONXA_CLERK_DOMAIN", ""),
                client_id=os.environ.get("CONXA_CLERK_CLIENT_ID", ""),
                client_secret=os.environ.get("CONXA_CLERK_CLIENT_SECRET", ""),
                cloud_api=self._cloud_api,
            )
        return self._auth

    # -- dispatch ------------------------------------------------------------

    # Commands that mutate a skill document from Human Edit — every command
    # here persists to a skill's steps and is worth attributing an edit-log
    # entry to (BUILD-25 stage a). Hooked once in dispatch() rather than at
    # each cmd_* so undo/redo (which bypass _push_undo) are covered too.
    _EDIT_COMMANDS = frozenset({
        "patch_step", "insert_branch_step", "delete_branch_step", "reorder_branch_steps",
        "confirm_optional_interstitial", "reorder_steps", "insert_step", "delete_step",
        "update_workflow_inputs", "replace_literals", "undo_workflow", "redo_workflow",
        "sign_off_workflow",
        # BUILD-26 stage (d): logged with source="copilot" below, not "patch_step" — the command
        # this delegates to internally is a plain method call, not a re-entrant dispatch(), so it
        # never trips this hook a second time under the wrong name.
        "accept_copilot_proposal",
        # One-click "generalize this to a loop" suggestion — deterministic, no LLM, but shares
        # the accept/undo/edit-log machinery above; logged with its own honestly-labeled source
        # below rather than "copilot" since no model produced this finding.
        "accept_for_each_suggestion",
        "remove_popup_answer",
    })

    def dispatch(self, msg: dict[str, Any]) -> None:
        rid = msg.get("id")
        cmd = str(msg.get("type") or "")
        payload = msg.get("payload") or {}
        handler = getattr(self, f"cmd_{cmd}", None)
        if handler is None:
            _write({"id": rid, "type": "error", "code": "unknown_command", "message": cmd})
            return
        skill_id_for_log = str(payload.get("skill_id") or "").strip() if cmd in self._EDIT_COMMANDS else ""
        before_doc = None
        if skill_id_for_log:
            try:
                from conxa_core.storage.json_store import read_skill  # noqa: PLC0415
                before_doc = read_skill(skill_id_for_log)
            except Exception:  # noqa: BLE001 — edit-log read must never block dispatch
                before_doc = None
        try:
            result = handler(payload, rid)
            _write({"id": rid, "type": "result", "result": result})
            if skill_id_for_log:
                try:
                    from conxa_core.storage.json_store import read_skill  # noqa: PLC0415
                    from conxa_compile.editor.edit_log import append_edit  # noqa: PLC0415
                    # BUILD-26 stage (d): an accepted copilot proposal is attributed here, not
                    # inside cmd_accept_copilot_proposal — that handler delegates to cmd_patch_step
                    # via a plain method call (never re-entering dispatch()), so this is the one
                    # place that ever sees the true top-level command name for this request.
                    if cmd == "accept_copilot_proposal":
                        source = "copilot"
                    elif cmd == "accept_for_each_suggestion":
                        source = "for_each_suggestion"
                    else:
                        source = "human"
                    # accept_for_each_suggestion carries its proposal id nested under
                    # payload["suggestion"]["id"] rather than a top-level proposal_id (its
                    # payload shape is {skill_id, suggestion}, not {skill_id, proposal_id, patch}
                    # like the copilot proposal commands) — check both.
                    proposal_id = str(
                        payload.get("proposal_id")
                        or (payload.get("suggestion") or {}).get("id")
                        or ""
                    ).strip() or None
                    append_edit(
                        skill_id_for_log, cmd, before_doc, read_skill(skill_id_for_log),
                        source=source, proposal_id=proposal_id,
                    )
                except Exception:  # noqa: BLE001 — edit-log write must never block dispatch
                    pass
        except _CommandError as exc:
            _write({"id": rid, "type": "error", "code": exc.code, "message": exc.message})
        except Exception as exc:  # noqa: BLE001 — report any handler failure to the renderer
            _write({
                "id": rid,
                "type": "error",
                "code": "internal_error",
                "message": str(exc),
                "trace": traceback.format_exc()[-2000:],
            })

    def serve(self) -> None:
        # Windows decodes a pipe with the locale code page by default, which turns curly quotes into "â€œ".
        sys.stdin.reconfigure(encoding="utf-8")
        # Lock any plain saved sign-in before the first command can read or write one (SG-27).
        try:
            from conxa_compile.sign_in.saved_session import seal_plain_sessions
            from conxa_core.config import settings as _settings

            seal_plain_sessions(_settings.data_dir)
        except Exception:  # noqa: BLE001 — never block startup; every plain file stays readable
            pass
        # One saved sign-in per app becomes the one builder bucket (spec A.6); nothing is lost if it cannot move.
        try:
            from conxa_compile.sign_in.builder_bucket import migrate_group_sign_ins

            migrate_group_sign_ins()
        except Exception:  # noqa: BLE001 — never block startup; every old file stays where it was
            pass
        # A video analysis that was still waiting when Studio last closed resumes by itself (C2).
        threading.Thread(target=self._resume_video_jobs, daemon=True).start()
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                _write({"type": "error", "code": "bad_json", "message": line[:200]})
                continue
            # Each request is handled on its own thread so a long build does not
            # block recording stop/cancel commands.
            threading.Thread(target=self.dispatch, args=(_clean_text(msg),), daemon=True).start()


def _shutdown_open_sessions(be) -> None:
    """Mirror cmd_stop_recording's teardown for any session still open when the
    process exits (Ctrl+C, or Electron closing our stdin) instead of letting the
    interpreter rip Playwright's sync driver out from under its own thread."""
    from conxa_compile.recorder.session import registry as _shutdown_registry

    for sess in _shutdown_registry.all():
        try:
            be._loop.run(sess.stop())
        except Exception:
            pass


if __name__ == "__main__":
    if "--run-list" in sys.argv:   # a scheduled list, started by the scheduler with Conxa closed
        from conxa_compile.running import scheduled_list

        sys.exit(scheduled_list.main(sys.argv))
    be = Backend()
    try:
        be.serve()
    except KeyboardInterrupt:
        pass
    finally:
        _shutdown_open_sessions(be)
