"""Which small model should answer chat on a person's own computer?

    python scripts/local_model_bakeoff.py --server llama-server.exe --model qwen3-1.7b.gguf --model gemma-3-1b.gguf

Runs every case in conxa-cloud/tests/fixtures/run_chat_cases.json through each model, asking for the chat reply
shape exactly as the app does, and prints one line per model: how many replies were valid calls, how many were the
call the case expects, seconds per reply, and the most memory the model's server used. Pick the smallest model
whose "right" number is high enough, then pin it in conxa-builder/python/services/local_ai.py (MODEL).
"""

from __future__ import annotations

import argparse
import json
import socket
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(ROOT / "conxa-builder" / "python"), str(ROOT / "packages" / "conxa-core")]

from conxa_compile.running import run_chat  # noqa: E402
from services import company_ai  # noqa: E402

CASES = json.loads((ROOT / "conxa-cloud" / "tests" / "fixtures" / "run_chat_cases.json").read_text(encoding="utf-8"))


def _free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def _rss_mb(pid: int) -> int:
    from conxa_compile.scoreboard import family_kb

    command = (["powershell.exe", "-NoProfile", "-Command",
                'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $([int64]($_.WorkingSetSize / 1024))" }']
               if sys.platform == "win32" else ["ps", "-axo", "pid=,ppid=,rss="])
    out = subprocess.run(command, capture_output=True, text=True, timeout=60).stdout
    table = [tuple(map(int, line.split())) for line in out.splitlines() if len(line.split()) == 3]
    return family_kb(table, pid) // 1024


def _matches(expect: dict, got: dict) -> bool:
    if got.get("tool") != expect["tool"]:
        return False
    if "workflow" in expect and got.get("skill") != CASES["workflows"][expect["workflow"] - 1]["skill"]:
        return False
    if "cron" in expect and got.get("cron") != expect["cron"]:
        return False
    return all(got.get("inputs", {}).get(k) == v for k, v in (expect.get("inputs") or {}).items())


def run_one(server: str, model: str) -> dict:
    port = _free_port()
    proc = subprocess.Popen([server, "-m", model, "--host", "127.0.0.1", "--port", str(port), "-c", "4096"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    try:
        for _ in range(240):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2)
                break
            except OSError:
                time.sleep(0.5)
        cfg = {"endpoint": f"http://127.0.0.1:{port}/v1", "model": "local", "api_key": "", "auth": "bearer"}
        flows = CASES["workflows"]
        valid = right = 0
        seconds = []
        peak = 0
        for case in CASES["cases"]:
            started = time.monotonic()
            payload = {**run_chat.payload(case["say"], flows, []), "response_schema": run_chat.SCHEMA}
            reply = company_ai.ask(cfg, "run_chat", payload, 120_000)
            seconds.append(time.monotonic() - started)
            peak = max(peak, _rss_mb(proc.pid))
            if isinstance(reply, dict) and reply.get("tool") in ("list", "status", "run", "schedule", "help"):
                valid += 1
            got = run_chat.read(reply, flows)
            right += _matches(case["expect"], got)
        return {"model": Path(model).name, "valid": f"{valid}/{len(CASES['cases'])}", "right": f"{right}/{len(CASES['cases'])}",
                "seconds_per_reply": round(sum(seconds) / len(seconds), 1), "peak_memory_mb": peak}
    finally:
        proc.terminate()


def main() -> None:
    ask = argparse.ArgumentParser()
    ask.add_argument("--server", required=True, help="path to llama-server")
    ask.add_argument("--model", action="append", required=True, help="a .gguf file; repeat for each candidate")
    args = ask.parse_args()
    for model in args.model:
        print(json.dumps(run_one(args.server, model)), flush=True)


if __name__ == "__main__":
    main()
