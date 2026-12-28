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
import re

import greenlet
from pathlib import Path
from urllib.parse import urlparse
from typing import Any, Callable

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

_AI_JOB_REPORT_S = 30
_AI_SETTING_TTL_S = 60  # the cloud also refuses a company-AI workspace, so a stale answer cannot leak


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
):
    """JSON-RPC dispatcher. Command handlers (cmd_*) live in the handlers/
    package, grouped by domain and mixed in here; this class owns shared
    instance state (undo/redo stacks, auth, cloud API helpers) and dispatch."""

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

    def _install_proxy_router(
        self,
        sink: Callable[[dict[str, Any]], None] | None = None,
        *,
        usage_class: str = "compile",
        workflow: Any = None,
    ) -> None:
        """Redirect every compiler LLM call to the metered cloud proxy. A practice demo's workflow (``workflow`` is
        the record or its id) gets a client that only returns stored answers and never sends anything."""
        from services.llm_proxy_client import LLMProxyClient
        from conxa_core import llm as core_llm

        from services import attribution

        workflow_id = attribution.workflow_id_of(workflow)

        def _on_api_call(info: dict[str, Any]) -> None:
            if sink is not None:
                sink({"phase": "api_call", **info})
            self._note_ai_job("compile" if usage_class == "compile" else "edit", info, workflow_id)

        compile_id = self._compile_ids.get(workflow_id, "") if usage_class == "compile" else ""
        client = LLMProxyClient(
            self._cloud_api,
            token_provider=lambda: self._auth_service().get_token(),
            client_header=os.environ.get("CONXA_PROXY_CLIENT", "build-studio"),
            usage_class=usage_class,
            on_api_call=_on_api_call,
            extra_headers=attribution.headers_for(workflow_id, compile_id),
            blocked=self._demo_blocked(workflow),
            company_ai=self._building_ai,
        )
        core_llm.set_router(client)
        # Also scope it to this request's thread: each RPC runs on its own thread, so concurrent
        # commands (a compile and a chat turn) each keep their own usage class and event sink.
        # serve() runs every request on its own short-lived thread, so the scope dies with the
        # request. A handler called directly on the main thread (tests, scripts) would leave it
        # set for whoever runs next, so it only scopes on a worker thread.
        if threading.current_thread() is not threading.main_thread():
            core_llm.set_scoped_router(client)

    def _building_ai(self) -> dict[str, Any] | None:
        """The company's own Building AI, or None for Conxa's."""
        return self._computer_ai("building")

    def _running_ai(self) -> dict[str, Any] | None:
        """The company's own Running AI, or None for Conxa's."""
        return self._computer_ai("running")

    def _computer_ai(self, job: str) -> dict[str, Any] | None:
        """The company's own AI for ``job``, or None for Conxa's. Raises when that cannot be checked: guessing
        "Conxa" could send something where its admin said it must not go. The key stays in memory."""
        cfg = self._computer_cfg(job)
        own = cfg if cfg.get("source") == "company" else None
        return self._with_gateway_ticket(job, own)

    def _computer_cfg(self, job: str) -> dict[str, Any]:
        """The admin's setting for ``job`` as the cloud last told this computer (asked again after a minute)."""
        from services.llm_proxy_client import CloudUnreachable

        cache = self.__dict__.setdefault("_ai_cache", {})
        cached = cache.get(job)
        if cached is not None and time.monotonic() - cached[0] < _AI_SETTING_TTL_S:
            return cached[1]
        try:
            cfg = self._cloud_json("/api/v1/workspace/ai/computer").get(job)
        except _CommandError as exc:
            raise CloudUnreachable(
                "Conxa couldn't check which AI your company uses, so nothing was sent. "
                "Check your connection and try again.") from exc
        cfg = cfg if isinstance(cfg, dict) else {}
        cache[job] = (time.monotonic(), cfg)
        return cfg

    def _with_gateway_ticket(self, job: str, own: dict[str, Any] | None) -> dict[str, Any] | None:
        """A company on a gateway holds the provider key itself: this computer sends a short-lived ticket as the
        key. The ticket is asked for again a minute before it runs out; a ticket that cannot be had stops the job."""
        from services.llm_proxy_client import CloudUnreachable

        if own is None or own.get("auth") != "conxa_ticket":
            return own
        tickets = self.__dict__.setdefault("_gateway_tickets", {})
        got = tickets.get(job)
        if got is None or time.monotonic() >= got[0]:
            try:
                reply = self._cloud_json("/api/v1/workspace/ai/gateway-ticket", method="POST", body={"job": job})
            except _CommandError as exc:
                raise CloudUnreachable(
                    "Conxa couldn't get permission to use your company's AI, so nothing was sent. "
                    "Check your connection and try again.") from exc
            got = (time.monotonic() + max(int(reply.get("expires_in") or 0) - 60, 0), str(reply["ticket"]))
            tickets[job] = got
        return {**own, "auth": "bearer", "api_key": got[1], "gateway": True}

    def _ask_running_ai(self, payload: dict[str, Any], task: str = "run_chat") -> dict[str, Any] | None:
        """One question to the Running AI: the company's own, or Conxa's through the proxy."""
        from conxa_compile.running import run_chat
        from services.llm_proxy_client import LLMProxyClient

        client = LLMProxyClient(
            self._cloud_api,
            token_provider=lambda: self._auth_service().get_token(),
            client_header=os.environ.get("CONXA_PROXY_CLIENT", "build-studio"),
            usage_class="running_ai",
            company_ai=self._running_ai,
            on_api_call=lambda info: self._note_ai_job("list_match" if task.startswith("run_list") else "chat", info, ""),
        )
        if task == "run_chat" and self._computer_cfg("running").get("chat_local"):
            reply = self._ask_local_chat(payload)
            if reply is not None:
                return reply
        if task == "run_chat" and self._running_ai_takes_schema():
            payload = {**payload, "response_schema": run_chat.SCHEMA}
        if payload.get("image_base64"):
            return client.route_vision(task, payload, 60_000)
        return client.route_text(task, payload, 30_000)

    def _local_ai(self):
        from conxa_compile.running import computer_runtime as cr
        from services import local_ai

        mine = self.__dict__.get("_local_ai_instance")
        if mine is None:
            mine = self.__dict__["_local_ai_instance"] = local_ai.LocalAi(cr.home() / "local_ai")
        return mine

    def _chat_is_local(self) -> bool:
        """True when chat will be answered on this computer: the admin chose that and the model is here."""
        return bool(self._computer_cfg("running").get("chat_local")) and self._local_ai().status()["state"] == "ready"

    def _ask_local_chat(self, payload: dict[str, Any]) -> dict[str, Any] | None:
        """The reply from the model on this computer. None means "use the Running AI above": only when the admin
        allowed that (the default); otherwise the person is told why chat is not available here."""
        from conxa_compile.running import run_chat
        from services import local_ai
        from services.llm_proxy_client import CloudUnreachable

        mine = self._local_ai()
        state = mine.status()
        if state["state"] != "ready":
            mine.download_in_background()
            reason = state["why"] or "Chat on this computer is still being set up."
        else:
            try:
                reply = mine.ask("run_chat", {**payload, "response_schema": run_chat.SCHEMA}, 60_000)
            except local_ai.LocalAiUnavailable as exc:
                reason = str(exc)
            else:
                self._note_ai_job("chat", {"status": "ok", "source": "local", "model": local_ai.MODEL["file"]}, "")
                return reply
        if self._computer_cfg("running").get("chat_fallback") == "none":
            raise CloudUnreachable(reason)
        return None

    def _note_ai_job(self, job: str, info: dict[str, Any], workflow_id: str) -> None:
        """Count one AI call toward the audit trail's "which AI did this" line. Calls of one job in the same
        half minute become one entry, so the trail holds a line per job, not per call. Names and counts only.
        shortcut: a call still waiting when the app closes is not reported."""
        if info.get("status") != "ok":
            return
        model = re.sub(r"[^A-Za-z0-9._:/ -]", "", str(info.get("model") or ""))[:128]
        key = (job, str(info.get("source") or "conxa"), model, workflow_id if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", workflow_id) else "")
        with self._ai_jobs_lock:
            first = not self._ai_jobs
            self._ai_jobs[key] = self._ai_jobs.get(key, 0) + 1
            self.__dict__.setdefault("_ai_job_started", {}).setdefault(key, int(time.time()))   # the line says when the AI was asked, not when it was reported (BUG-13)
        if first:
            timer = threading.Timer(_AI_JOB_REPORT_S, self._report_ai_jobs)
            timer.daemon = True
            timer.start()

    def _report_ai_jobs(self) -> None:
        with self._ai_jobs_lock:
            done, self._ai_jobs = self._ai_jobs, {}
            started = self.__dict__.pop("_ai_job_started", {})
        for (job, source, model, workflow_id), calls in done.items():
            try:
                self._cloud_json("/api/v1/audit/ai-jobs", method="POST", body={
                    "job": job, "source": source, "model": model, "calls": calls, "workflow_id": workflow_id,
                    "started_at": started.get((job, source, model, workflow_id), 0)})
            except Exception:  # noqa: BLE001 - the trail is a record, never a reason for a job to fail
                pass

    def _running_ai_takes_schema(self) -> bool:
        """True only for a company model whose last test showed it follows a reply shape."""
        from conxa_compile.running import computer_runtime as cr
        from services import company_ai

        own = self._running_ai()
        return own is not None and bool(company_ai.capabilities(cr.home() / "ai_capabilities.json", "running", own).get("json_schema"))

    @staticmethod
    def _demo_blocked(workflow: Any) -> bool:
        """True when ``workflow`` (a record or an id) is a practice demo outside a capture run."""
        from conxa_compile.practice import replay

        if isinstance(workflow, str):
            from conxa_core.storage.workflow_store import get_workflow

            workflow = get_workflow(workflow) if workflow else None
        return workflow is not None and replay.model_blocked(workflow)

    def _cloud_api_base(self) -> str:
        return (self._cloud_api or "https://apis.conxa.in").rstrip("/")

    @staticmethod
    def _rebase_to_cloud(url: str, cloud_api: str) -> str:
        """Keep an absolute address's path (and query) but put it on `cloud_api`. Empty stays empty."""
        if not url:
            return ""
        parts = urlparse(url)
        return f"{cloud_api.rstrip('/')}{parts.path}" + (f"?{parts.query}" if parts.query else "")

    def _auto_publish_enabled(self) -> bool:
        if os.environ.get("CONXA_DISABLE_AUTO_PUBLISH") == "1":
            return False
        parsed = urlparse(self._cloud_api_base())
        return parsed.hostname not in {"127.0.0.1", "localhost", ""}

    def _installer_generation(self) -> str:
        """The Conxa-owned platform generation ("v1"/"v2"/...) that
        Build Studio should stamp into new skill-pack publishes. Cached for the process lifetime. Never blocks the build —
        falls back to "v2" if the cloud is unreachable."""
        if self._installer_generation_cache is not None:
            return self._installer_generation_cache
        try:
            payload = self._cloud_json("/api/v1/workflows/generations")
            generation = str(payload.get("current") or "").strip() or "v2"
        except Exception:
            generation = "v2"
        self._installer_generation_cache = generation
        return generation

    def _cloud_token(self) -> str:
        try:
            token = self._auth_service().get_token()
        except Exception as exc:
            raise _CommandError(
                "cloud_auth_required",
                "Sign in to Conxa and try again.",
            ) from exc
        if not token:
            raise _CommandError(
                "cloud_auth_required",
                "Sign in to Conxa and try again.",
            )
        return token

    def _cloud_json(self, path: str, *, method: str = "GET", body: dict[str, Any] | None = None) -> dict[str, Any]:
        import urllib.request

        from services.machine_id import get_machine_id_hash

        data = None if body is None else json.dumps(body).encode("utf-8")
        req = urllib.request.Request(f"{self._cloud_api_base()}{path}", data=data, method=method)
        if body is not None:
            req.add_header("Content-Type", "application/json")
        req.add_header("Authorization", f"Bearer {self._cloud_token()}")
        machine_hash = get_machine_id_hash()
        if machine_hash:
            req.add_header("X-Conxa-Machine", machine_hash)
        # Which computer this is and which Conxa it runs, so the dashboard shows it online while the app is in use and
        # names the version the person sees in About (T-BUG-23, T-UX-34).
        try:
            from conxa_compile.running import computer_runtime as cr

            install = (cr.home() / "data" / "identity" / "install_id").read_text(encoding="utf-8").strip()
            req.add_header("X-Conxa-Install", install)
        except OSError:
            pass
        if app_version := os.environ.get("CONXA_APP_VERSION", "").strip():
            req.add_header("X-Conxa-App-Version", app_version)
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                error_payload = json.loads(exc.read().decode("utf-8"))
                detail = str(error_payload.get("detail") or "")
            except Exception:
                detail = ""
            if detail:
                raise _CommandError(detail, self._entitlement_error_message(detail)) from exc
            raise _CommandError("cloud_unreachable", f"Conxa Cloud returned HTTP {exc.code}.") from exc
        except Exception as exc:
            raise _CommandError("cloud_unreachable", f"Conxa Cloud is unreachable: {exc}") from exc
        return payload if isinstance(payload, dict) else {}

    def _entitlement_error_message(self, code: str) -> str:
        messages = {
            "compile_credit_limit_exceeded": "Monthly compile credits are exhausted for this workspace.",
            "human_edit_pool_exceeded": "Monthly AI credits are exhausted for this workspace.",
            "ai_credits_exceeded": "Monthly AI credits are exhausted for this workspace.",
            "computer_limit": "Your company has used all its computers. Ask your admin.",
            "not_invited": "This email has not been given access to Conxa. Ask your admin to invite you.",
            "employee_email": "This email belongs to a person on a company's team. Use the Conxa app to sign in.",
            "groups_admin_only": "Only your admin can add or rename groups, on the Conxa website.",
            "trial_expired": "The 30-day free trial has ended. Upgrade to keep building.",
            "entitlements_unavailable": "Cloud entitlements are unavailable, so quota-gated actions are blocked.",
            "invalid_usage_class": "Invalid LLM usage class.",
            "legal_version_mismatch": "The Terms and Privacy Policy changed while you were reading them. Reopen Build Studio to see the current version.",
            "legal_acceptance_required": "Accept the Conxa Terms and Privacy Policy to continue.",
            "account_revoked": "Your access was removed. Ask your workspace admin.",
            "builder_seat_required": "You can't build workflows here. Ask your admin.",
            "group_permission_denied": "You don't have permission for this group. Ask your workspace admin.",
            "group_deleted": "Your admin removed this group.",
            "skill_slug_taken": "Another workflow already uses this name. Rename this one and send it again.",
            "ai_user_limit_exceeded": "You've reached your personal AI limit for this month. Ask your admin.",
            "ai_channel_limit_exceeded": "The company's AI limit for Build Studio is used up for this month. Ask your admin.",
        }
        return messages.get(code, code)

    def _compile_reservation_id(self, rid: str, workflow_id: str, session_id: str) -> str:
        raw = f"cmp_{rid}_{workflow_id}_{session_id}"
        return re.sub(r"[^A-Za-z0-9_.:-]+", "_", raw)[:240]

    def _reserve_compile_credit(
        self,
        *,
        reservation_id: str,
        workflow_id: str,
        session_id: str,
    ) -> dict[str, Any]:
        from services import attribution

        group_id = ""
        if workflow_id:
            headers = attribution.headers_for(workflow_id)
            group_id = headers.get("X-Conxa-Group", "")
        reply = self._cloud_json(
            "/api/v1/usage/compile/reserve",
            method="POST",
            body={
                "reservation_id": reservation_id,
                "workflow_id": workflow_id,
                "session_id": session_id,
                "group_id": group_id,
            },
        )
        self._compile_ids[workflow_id] = reservation_id
        return reply

    def _commit_compile_credit(self, reservation_id: str) -> dict[str, Any]:
        return self._cloud_json(
            "/api/v1/usage/compile/commit",
            method="POST",
            body={"reservation_id": reservation_id},
        )

    def _release_compile_credit(self, reservation_id: str) -> None:
        try:
            self._cloud_json(
                "/api/v1/usage/compile/release",
                method="POST",
                body={"reservation_id": reservation_id},
            )
        except Exception:
            pass

    def _refund_compile_credit(self, reservation_id: str) -> None:
        """Refund a *committed* reservation — used only when a compile aborts
        on an infrastructure failure after the credit was already spent (see
        handlers/compile.py). Best-effort like _release_compile_credit: a
        failed refund call shouldn't turn one broken thing into two."""
        try:
            self._cloud_json(
                "/api/v1/usage/compile/refund",
                method="POST",
                body={"reservation_id": reservation_id},
            )
        except Exception:
            pass

    def _read_pack_json(self, company_slug: str) -> tuple[Path, dict[str, Any]]:
        """Locate + parse the already-built pack.json for a company slug.
        Read-only — callers that need to mutate it write it back themselves."""
        from conxa_core.config import settings as _settings

        packs_dir = Path(_settings.data_dir) / "skill-packs" / company_slug
        pack_path = packs_dir / "pack.json"
        if not pack_path.is_file():
            raise _CommandError("pack_not_built", f"No built skill pack for {company_slug}")
        return pack_path, json.loads(pack_path.read_text(encoding="utf-8"))

    def _skill_group_id(self, company_slug: str, skill_slug: str) -> str:
        """This skill's group folder name, as already written into the local
        pack.json mirror by ``_write_skill_packs_format`` (falls back to
        "_default", matching that function's own fallback)."""
        _pack_path, pack = self._read_pack_json(company_slug)
        return str((pack.get("skill_groups") or {}).get(skill_slug) or "_default")

    def _collect_skill_pack_files(self, company_slug: str, skill_slug: str) -> list[dict[str, str]]:
        """Every file under ONE skill's own directory (``{group_id}/{skill_slug}/``
        under the built pack's root — see skill_package_builder_output.py's
        ``_write_skill_packs_format``), base64-encoded the same way a publish
        upload encodes them. Paths stay relative to the pack root (not the skill
        directory) so they round-trip unchanged through the cloud's mutable
        mirror and delta-sync, which both key on ``{group_id}/{skill_slug}/...``.

        Shared by ``_publish_skill_pack`` (the real upload) and
        ``cmd_release_preview`` (a read-only dry run against the exact same
        bytes, so the preview never drifts from what publish sends). Never
        walks the whole company directory — that would upload every other
        skill's files on every single-skill publish."""
        from conxa_core.config import settings as _settings
        import base64

        packs_dir = Path(_settings.data_dir) / "skill-packs" / company_slug
        group_id = self._skill_group_id(company_slug, skill_slug)
        skill_dir = packs_dir / group_id / skill_slug
        files: list[dict[str, str]] = []
        for fpath in sorted(skill_dir.rglob("*")):
            if fpath.is_file():
                files.append(
                    {
                        "path": fpath.relative_to(packs_dir).as_posix(),
                        "content_base64": base64.b64encode(fpath.read_bytes()).decode("ascii"),
                    }
                )
        return files

    def _publish_skill_pack(
        self,
        *,
        company_slug: str,
        company_name: str,
        skill_slug: str,
        version: str,
        release_notes: str,
        group_id: str,
        group_name: str = "",
        workflow_name: str = "",
        tests_passed: bool = False,
        skill_sha: str = "",
        recording_duration_seconds: float | None = None,
        workflow_id: str = "",
        sink: Callable[[dict[str, Any]], None],
    ) -> dict[str, Any]:
        """Publish ONE skill's built files and rewrite local pack.json with cloud
        tracking. Never uploads a sibling skill's files — see
        ``_collect_skill_pack_files``.

        This only ever gets the version to "ready" in Conxa Cloud — it does
        NOT deploy it. A Cloud admin's explicit Release/Deploy action is what
        moves the stable channel and makes runtimes start receiving it; see
        docs/App-Flow.md.

        Mandatory operation: any real-cloud failure raises _CommandError (see
        cmd_publish_skill_pack). Only a local dev cloud that's simply unreachable
        is swallowed — see _auto_publish_enabled.
        """
        import urllib.request

        pack_path, pack = self._read_pack_json(company_slug)
        # Display-only, best-effort: each skill has its own independent version
        # now (see the cloud's per-skill version history), so this local field
        # just reflects whichever skill was most recently published.
        pack["skill_pack_version"] = version
        pack["release_notes"] = release_notes
        pack_path.write_text(json.dumps(pack, indent=2, ensure_ascii=False), encoding="utf-8")

        # Collected AFTER the write above so pack.json's own uploaded bytes (if
        # ever included) would carry this release's release_notes. Deliberately
        # uses the on-disk snapshot's own group id to find the built files —
        # that's wherever the last build actually wrote them — which can lag
        # behind `group_id` (the workflow's *current* group, passed in by the
        # caller) if the workflow was reassigned to a different group after
        # its last build. The two are independent on purpose: reporting the
        # live group_id to Cloud is what keeps Skill Packages from splitting
        # one group into two when that happens; the disk lookup must still use
        # the snapshot's id or it won't find the files at all.
        files = self._collect_skill_pack_files(company_slug, skill_slug)

        cloud_api = self._cloud_api_base()
        generation = self._installer_generation()
        body = json.dumps(
            {
                "skill_slug": skill_slug,
                "workflow_id": workflow_id,
                "group_id": group_id,
                "group_name": group_name,
                "workflow_name": workflow_name,
                "display_name": company_name or company_slug,
                "target_url": str(pack.get("target_url") or ""),
                "protected_url": str(pack.get("protected_url") or ""),
                "skill_pack_version": version,
                "release_notes": release_notes,
                "tests_passed": tests_passed,
                "skill_sha": skill_sha,
                "recording_duration_seconds": recording_duration_seconds,
                "files": files,
            }
        ).encode("utf-8")
        sink({"kind": "skill_pack_publish", "stage": "validated", "message": f"Validated {len(files)} files for {skill_slug}."})
        sink({"kind": "skill_pack_publish", "stage": "uploading", "message": f"Publishing {skill_slug} to Conxa Cloud..."})
        try:
            req = urllib.request.Request(
                f"{cloud_api}/api/v1/workflows/{generation}/skill-packs/upload",
                data=body,
                method="POST",
            )
            req.add_header("Content-Type", "application/json")
            # _cloud_token() also belongs inside this try: not being signed in is just as
            # much a reason a local dev cloud attempt can't proceed as it being unreachable.
            req.add_header("Authorization", f"Bearer {self._cloud_token()}")
            with urllib.request.urlopen(req, timeout=120) as resp:
                published = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            # The cloud responded — it's reachable but rejected the request (bad auth,
            # bad payload, duplicate version, unchanged artifact, etc). Always a real
            # failure, local cloud or not — the stable channel was never touched (see
            # publish_routes._publish_skill_pack_impl's write ordering).
            try:
                body_text = exc.read().decode("utf-8", errors="replace")
            except Exception:
                body_text = ""
            if exc.code == 409 and "skill_pack_artifact_unchanged" in body_text:
                raise _CommandError(
                    "skill_pack_artifact_unchanged",
                    f"Nothing changed since the current stable release of {company_slug} — "
                    "this exact skill pack is already published. Make a change before republishing.",
                ) from exc
            for code in ("builder_seat_required", "group_permission_denied", "group_deleted", "skill_slug_taken",
                         "account_revoked"):
                if f'"{code}"' in body_text:
                    raise _CommandError(code, self._entitlement_error_message(code)) from exc
            if exc.code == 409 and "test_required" in body_text:
                raise _CommandError(
                    "test_required", "The cloud has no passing test for this exact version yet. Test it again, then approve.",
                ) from exc
            if exc.code == 409:
                raise _CommandError(
                    "skill_pack_version_exists",
                    f"Skill pack version {version} already exists in Conxa Cloud. Bump the version and republish.",
                ) from exc
            sink({
                "kind": "skill_pack_publish",
                "stage": "failed",
                "message": f"Cloud publish failed — Conxa Cloud responded {exc.code}: {body_text or exc}",
            })
            raise _CommandError("cloud_publish_failed", f"Cloud publish failed: {exc} — {body_text}") from exc
        except Exception as exc:
            # Nothing responded at all (connection refused, DNS failure, timeout, or not
            # signed in). For a local API base this just means there's no usable dev cloud
            # to publish to right now — skip publishing gracefully rather than blocking the
            # build. A real, non-local cloud failing is still fatal — skill-pack publish is
            # mandatory once a real cloud is configured (see cmd_publish_skill_pack).
            if not self._auto_publish_enabled():
                sink({
                    "kind": "skill_pack_publish",
                    "stage": "skipped",
                    "message": f"Cloud publish skipped — {cloud_api} is not reachable ({exc})",
                })
                return {"skipped": True, "slug": company_slug, "version": version}
            sink({
                "kind": "skill_pack_publish",
                "stage": "failed",
                "message": f"Cloud publish failed — could not reach {cloud_api} ({exc})",
            })
            raise _CommandError("cloud_publish_failed", f"Cloud publish failed: {exc}") from exc

        tracking = dict(published.get("tracking") or {})
        if not tracking.get("tracking_token"):
            sink({
                "kind": "skill_pack_publish",
                "stage": "failed",
                "message": "Cloud publish failed — Conxa Cloud accepted the upload but did not return a tracking token.",
            })
            raise _CommandError("cloud_publish_failed", "Cloud publish did not return a tracking token.")

        # sync_url/tracking_url are already correctly versioned by the cloud (see
        # publish_routes._publish_skill_pack_impl) — just qualify the relative sync_url.
        from conxa_core.sync_paths import sync_delta_path

        sync_url = str(published.get("sync_url") or sync_delta_path(company_slug, generation))
        # The reply's absolute tracking address is built from the cloud's own configured base, which in a
        # dev setup can still name production. Studio keeps the path and uses the cloud it just published to.
        tracking["tracking_url"] = self._rebase_to_cloud(tracking.get("tracking_url", ""), cloud_api)
        pack["tracking"] = tracking
        pack["sync_endpoint"] = f"{cloud_api}{sync_url}"
        pack.pop("sync_token", None)  # computers sign in as a person; a pack carries no company key
        pack["installer_version"] = generation
        pack["published"] = {
            "cloud_api": cloud_api,
            "workspace_id": str(published.get("workspace_id") or ""),
            "published_at": published.get("published_at"),
        }
        pack_path.write_text(json.dumps(pack, indent=2, ensure_ascii=False), encoding="utf-8")
        workspace_id = str(published.get("workspace_id") or "")
        sink(
            {
                "kind": "skill_pack_publish",
                "stage": "published",
                "message": (
                    f"Uploaded {company_slug} v{version} — Ready for Release in Conxa Cloud "
                    f"(workspace {workspace_id or 'unknown'}). A Cloud admin must Release/Deploy "
                    f"it before any runtime receives it."
                ),
            }
        )
        return {
            "slug": company_slug,
            "version": version,
            "cloud_api": cloud_api,
            "workspace_id": workspace_id,
            "tracking_url": tracking.get("tracking_url", ""),
            "tracking_token_present": True,
            "sync_endpoint": pack["sync_endpoint"],
            "published_at": published.get("published_at"),
        }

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
