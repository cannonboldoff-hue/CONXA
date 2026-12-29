"""The test set's scoreboard (docs/archive/design/Positioning-Local-First.md section 9).

    python -m conxa_compile.scoreboard testset.json [scores.jsonl]

``testset.json`` is a list of ``{"rung", "workspace_id", "skill", "inputs", "expect"}`` for workflows
already installed on this computer; ``expect`` is text a correct run's reply must contain. A run that
says it worked without it is a **wrong** result, which must stay at zero; the exit code says so.
So does a run whose programs (this one, the engine and its browser) used more than 1 GB, the 8 GB laptop
budget of section 15.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any, Callable


_LIMIT_MB = 1024
_PROCESSES_WINDOWS = ('Get-CimInstance Win32_Process | ForEach-Object '
                      '{ "$($_.ProcessId) $($_.ParentProcessId) $([int64]($_.WorkingSetSize / 1024))" }')


def family_kb(table: list[tuple[int, int, int]], root: int) -> int:
    family, grew = {root}, True
    while grew:
        found = {pid for pid, parent, _ in table if parent in family and pid not in family}
        family |= found
        grew = bool(found)
    return sum(kb for pid, _, kb in table if pid in family)


def used_mb() -> int:
    """Memory in use by this program and everything it started. Shared pages count once per program, so it reads high."""
    command = (["powershell.exe", "-NoProfile", "-Command", _PROCESSES_WINDOWS] if os.name == "nt"
               else ["ps", "-axo", "pid=,ppid=,rss="])
    asked = subprocess.Popen(command, stdout=subprocess.PIPE, text=True)
    out, _ = asked.communicate(timeout=60)
    table = [tuple(map(int, line.split())) for line in out.splitlines() if len(line.split()) == 3]
    return family_kb([row for row in table if row[0] != asked.pid], os.getpid()) // 1024


def _watched(work: Callable[[], dict[str, Any]], memory: Callable[[], int]) -> tuple[dict[str, Any], int]:
    seen, done = [0], threading.Event()

    def sample() -> None:
        while True:
            try:
                seen.append(memory())
            except (OSError, ValueError, subprocess.SubprocessError):
                pass
            if done.wait(2):
                return

    watcher = threading.Thread(target=sample, daemon=True)
    watcher.start()
    try:
        reply = work()
    finally:
        done.set()
        watcher.join(90)
    return reply, max(seen)


def judge(case: dict[str, Any], reply: dict[str, Any]) -> dict[str, Any]:
    expected = str(case.get("expect") or "")
    if not reply.get("ok"):
        verdict = "stopped"
    elif expected and expected not in str(reply.get("message") or ""):
        verdict = "wrong"
    else:
        verdict = "success"
    return {"rung": case.get("rung") or "unsorted", "skill": case.get("skill"), "verdict": verdict}


def tally(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for rung in dict.fromkeys(r["rung"] for r in rows):
        mine = [r for r in rows if r["rung"] == rung]
        verdicts = [r["verdict"] for r in mine]
        out[rung] = {"runs": len(mine), "success_rate": round(verdicts.count("success") / len(mine), 3),
                     "wrong": verdicts.count("wrong"), "stopped": verdicts.count("stopped"),
                     "over_memory": sum(r.get("peak_mb", 0) > _LIMIT_MB for r in mine)}
    return out


def five_numbers(rows: list[dict[str, Any]]) -> dict[str, Any]:
    """The numbers the nightly run is judged by. A row may say ``changed`` (the site changed since the last night),
    ``fix_seconds`` (how long a repair took), ``ai_fix`` ("success", "held" or "failed") and ``kind`` (what the site
    changed, for runs that healed themselves)."""
    def share(part: int, whole: int) -> float | None:
        return round(part / whole, 3) if whole else None

    steady = [r for r in rows if not r.get("changed")]
    fixes = [r for r in rows if r.get("ai_fix")]
    healed = [r for r in rows if r.get("changed") and r.get("verdict") == "success"]
    by_kind: dict[str, int] = {}
    for r in healed:
        by_kind[str(r.get("kind") or "unknown")] = by_kind.get(str(r.get("kind") or "unknown"), 0) + 1
    times = sorted(float(r["fix_seconds"]) for r in rows if r.get("fix_seconds") is not None)
    return {
        "success_while_unchanged": share(sum(r["verdict"] == "success" for r in steady), len(steady)),
        "wrong_actions": sum(r["verdict"] == "wrong" for r in rows),
        "median_seconds_to_fix": times[len(times) // 2] if times else None,
        "ai_fix_success": share(sum(r["ai_fix"] == "success" for r in fixes), len(fixes)),
        "ai_fix_held_for_approval": sum(r["ai_fix"] == "held" for r in fixes),
        "self_healed_by_kind": by_kind,
    }


def run(cases: list[dict[str, Any]], one: Callable[[dict[str, Any]], dict[str, Any]], log: Path,
        memory: Callable[[], int] | None = None) -> list[dict[str, Any]]:
    rows = []
    for case in cases:
        def attempt(case: dict[str, Any] = case) -> dict[str, Any]:
            try:
                return one(case)
            except Exception as exc:  # a case that cannot start must not end the night's run
                return {"ok": False, "message": str(exc)}

        started = time.time()
        reply, peak = _watched(attempt, memory) if memory else (attempt(), 0)
        row = {**judge(case, reply), "at": int(started), "seconds": round(time.time() - started, 1),
               "said": str(reply.get("message") or "")[:200], **({"peak_mb": peak} if memory else {})}
        with log.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(row) + "\n")
        rows.append(row)
    return rows


def main(argv: list[str]) -> int:
    from conxa_compile.running import computer_runtime as cr

    if not argv:
        print(__doc__)
        return 2
    cases = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
    conxa_dir, data_dir = cr.prepare()
    call = cr.call_tool(conxa_dir, data_dir)
    rows = run(cases, lambda c: cr.run_workflow(call, c["workspace_id"], c["skill"], c.get("inputs") or {}, attended=False),
               Path(argv[1] if len(argv) > 1 else "scores.jsonl"), memory=used_mb)
    table = tally(rows)
    print(json.dumps({"by_rung": table, "five_numbers": five_numbers(rows)}, indent=2))
    return 1 if any(t["wrong"] or t["over_memory"] for t in table.values()) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
