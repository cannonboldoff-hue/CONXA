"""Which AI a job uses, asking it, and reporting what it cost."""

from __future__ import annotations

import os
import threading
import time
import re
from typing import Any, Callable

from handlers.protocol import _CommandError


_AI_JOB_REPORT_S = 30
_AI_SETTING_TTL_S = 60  # the cloud also refuses a company-AI workspace, so a stale answer cannot leak


class AiCallsMixin:
    """Which AI a job uses, asking it, and reporting what it cost."""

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
