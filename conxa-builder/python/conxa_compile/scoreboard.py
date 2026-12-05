"""The test set's scoreboard (docs/Positioning-Local-First.md section 9).

    python -m conxa_compile.scoreboard testset.json [scores.jsonl]

``testset.json`` is a list of ``{"rung", "workspace_id", "skill", "inputs", "expect"}`` for workflows
already installed on this computer; ``expect`` is text a correct run's reply must contain. A run that
says it worked without it is a **wrong** result, which must stay at zero; the exit code says so.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path
from typing import Any, Callable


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
        verdicts = [r["verdict"] for r in rows if r["rung"] == rung]
        out[rung] = {"runs": len(verdicts), "success_rate": round(verdicts.count("success") / len(verdicts), 3),
                     "wrong": verdicts.count("wrong"), "stopped": verdicts.count("stopped")}
    return out


def run(cases: list[dict[str, Any]], one: Callable[[dict[str, Any]], dict[str, Any]], log: Path) -> list[dict[str, Any]]:
    rows = []
    for case in cases:
        started = time.time()
        try:
            reply = one(case)
        except Exception as exc:  # a case that cannot start must not end the night's run
            reply = {"ok": False, "message": str(exc)}
        row = {**judge(case, reply), "at": int(started), "seconds": round(time.time() - started, 1),
               "said": str(reply.get("message") or "")[:200]}
        with log.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(row) + "\n")
        rows.append(row)
    return rows


def main(argv: list[str]) -> int:
    from conxa_compile import computer_runtime as cr

    if not argv:
        print(__doc__)
        return 2
    cases = json.loads(Path(argv[0]).read_text(encoding="utf-8"))
    conxa_dir, data_dir = cr.prepare()
    call = cr.call_tool(conxa_dir, data_dir)
    rows = run(cases, lambda c: cr.run_workflow(call, c["workspace_id"], c["skill"], c.get("inputs") or {}),
               Path(argv[1] if len(argv) > 1 else "scores.jsonl"))
    table = tally(rows)
    print(json.dumps(table, indent=2))
    return 1 if any(t["wrong"] for t in table.values()) else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
