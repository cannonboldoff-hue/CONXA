"""A company on its own AI: the computer calls it directly, and nothing ever falls back to Conxa."""

from __future__ import annotations

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from services import company_ai
from services.llm_proxy_client import CloudUnreachable, LLMProxyClient, ProxyUnavailable


class _Fake:
    def __init__(self, status: int = 200, message: dict | None = None) -> None:
        seen = self.seen = []
        reply = {"choices": [{"message": message or {"content": json.dumps({"reply": "from the company"})}}]}

        class Handler(BaseHTTPRequestHandler):
            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                seen.append((self.path, dict(self.headers), json.loads(body or b"{}")))
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(json.dumps(reply).encode())

            def log_message(self, *a):
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"


@pytest.fixture
def cloud():
    fake = _Fake()
    yield fake
    fake.server.shutdown()


def _cfg(url: str) -> dict:
    return {"source": "company", "endpoint": f"{url}/v1", "model": "acme-1", "api_key": "acme-secret"}


def _client(cloud, company, **kw) -> LLMProxyClient:
    return LLMProxyClient(cloud.url, lambda: "t", company_ai=company, **kw)


def test_the_company_ai_is_called_directly_with_its_key(cloud):
    model = _Fake()
    out = _client(cloud, lambda: _cfg(model.url)).route_text("studio_chat_actions", {"prompt": "x"}, 5000)

    assert out and cloud.seen == []
    path, headers, body = model.seen[0]
    assert path == "/v1/chat/completions" and body["model"] == "acme-1"
    assert headers["Authorization"] == "Bearer acme-secret"


def test_a_failing_company_ai_fails_the_job_and_nothing_goes_to_conxa(cloud):
    model = _Fake(status=500)
    with pytest.raises(ProxyUnavailable, match="company's AI"):
        _client(cloud, lambda: _cfg(model.url)).route_text("studio_chat_actions", {"prompt": "x"}, 2000)
    assert cloud.seen == []


def test_not_knowing_which_ai_the_company_uses_sends_nothing(cloud):
    def unknown():
        raise CloudUnreachable("could not check")

    with pytest.raises(CloudUnreachable):
        _client(cloud, unknown).route_text("studio_chat_actions", {"prompt": "x"}, 2000)
    assert cloud.seen == []


def test_the_decision_model_is_skipped_and_a_practice_demo_sends_nothing(cloud):
    model = _Fake()
    assert _client(cloud, lambda: _cfg(model.url)).route_decision("proof_pick", {"input": "x"}, 2000) is None
    assert _client(cloud, lambda: _cfg(model.url), blocked=True).route_text("t", {"prompt": "x"}, 2000) is None
    assert model.seen == [] and cloud.seen == []


def test_a_streamed_reply_arrives_in_one_piece(cloud):
    model = _Fake(message={"content": "hello"})
    chunks: list[str] = []
    _client(cloud, lambda: _cfg(model.url)).route_text("copilot_reply", {"prompt": "x"}, 5000, on_delta=chunks.append)
    assert "".join(chunks) == "hello" and cloud.seen == []


def test_the_model_test_says_which_jobs_the_model_can_do():
    model = _Fake(message={"content": '{"ok": true}'})
    found = company_ai.probe(_cfg(model.url))
    assert found["text"] is True and found["json"] is True
    assert found["tools"] is False  # it answered in words instead of calling the tool
    model.server.shutdown()


def test_an_unreachable_model_is_reported_not_raised():
    found = company_ai.probe(_cfg("http://127.0.0.1:9"))
    assert found["text"] is False and found["problem"]


def test_a_model_that_follows_a_reply_shape_is_noted_as_such():
    model = _Fake(message={"content": '{"n": 7}'})
    found = company_ai.probe(_cfg(model.url))
    assert found["json_schema"] is True
    model.server.shutdown()
    plain = _Fake(message={"content": "seven"})
    assert company_ai.probe(_cfg(plain.url))["json_schema"] is False
    plain.server.shutdown()


def test_what_a_test_found_is_kept_for_that_address_and_model_only(tmp_path):
    path = tmp_path / "caps.json"
    cfg = {"endpoint": "https://ai.acme.test/v1", "model": "acme-1"}
    assert company_ai.capabilities(path, "running", cfg) == {}, "never tested: nothing is assumed"
    company_ai.remember(path, "running", cfg, {"text": True, "json_schema": True, "tools": False, "problem": ""})
    assert company_ai.capabilities(path, "running", cfg)["json_schema"] is True
    assert company_ai.capabilities(path, "building", cfg) == {}
    assert company_ai.capabilities(path, "running", {**cfg, "model": "acme-2"}) == {}
    path.write_text("{broken")
    assert company_ai.capabilities(path, "running", cfg) == {}


def test_chat_asks_for_the_exact_reply_shape_only_when_given_one():
    from conxa_compile.running import run_chat
    from conxa_core.llm.client import _openai_body_dict

    asked = _openai_body_dict("run_chat", {"user_text": "{}", "model": "m", "response_schema": run_chat.SCHEMA}, json_mode=True)
    assert asked["response_format"]["type"] == "json_schema"
    assert asked["response_format"]["json_schema"]["schema"]["required"] == ["tool"]
    plain = _openai_body_dict("run_chat", {"user_text": "{}", "model": "m"}, json_mode=True)
    assert plain["response_format"] == {"type": "json_object"}


def test_finished_ai_calls_become_one_audit_line_per_job_with_names_and_counts_only(monkeypatch):
    import backend as app_backend

    sent: list[dict] = []
    me = app_backend.Backend.__new__(app_backend.Backend)
    me._ai_jobs, me._ai_jobs_lock = {}, __import__("threading").Lock()
    from handlers import ai_calls

    monkeypatch.setattr(ai_calls, "_AI_JOB_REPORT_S", 3600)  # report by hand, not by timer
    monkeypatch.setattr(me, "_cloud_json", lambda path, **kw: sent.append({"path": path, **kw["body"]}) or {})
    for _ in range(3):
        me._note_ai_job("chat", {"status": "ok", "source": "company", "model": "acme-1; drop"}, "wf 1/../x")
    me._note_ai_job("chat", {"status": "error"}, "")
    me._report_ai_jobs()
    assert sent and sent[0].pop("started_at") > 0   # when the AI was first asked (BUG-13)
    assert sent == [{"path": "/api/v1/audit/ai-jobs", "job": "chat", "source": "company",
                     "model": "acme-1 drop", "calls": 3, "workflow_id": ""}]
