"""A scheduled list: when its time comes, the newest list in a folder is run one row at a time, with no one watching.

Started by the scheduler as ``backend --run-list <job.json>`` so it works with Conxa closed. It uses the same
reading, checking and journal as a list run from the app (``run_list``), so a row is never run twice. It asks no
question: a changed set of columns, a row that needs a look, a website question or an outage stops it and says why.
Exit code: 0 finished (or nothing new), 1 some rows did not finish, 3 stopped before or part-way.
"""

from __future__ import annotations

import json
import shutil
import sys
import time
from pathlib import Path
from typing import Any, Callable

from conxa_compile import computer_runtime as cr
from conxa_compile import run_list

_LISTS = (".csv", ".tsv", ".xlsx")


def newest_list(folder: Path) -> Path | None:
    """The newest list file waiting in ``folder``. Files already finished sit in ``done`` and are not looked at."""
    found = [p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in _LISTS and not p.name.endswith(" - results.csv")
             and not p.name.startswith(("~$", "."))] if folder.is_dir() else []
    return max(found, key=lambda p: p.stat().st_mtime, default=None)


def _move_to_done(file: Path) -> None:
    done = file.parent / "done"
    done.mkdir(exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    for source in (file, file.with_name(f"{file.stem} - results.csv")):
        if source.is_file():
            shutil.move(str(source), done / f"{stamp} {source.name}")


def run(job_path: Path, *, call: Callable[[str, dict[str, Any]], dict[str, Any]] | None = None) -> int:
    job = json.loads(job_path.read_text(encoding="utf-8"))
    spec, workspace_id, skill = job["list"], job["workspace_id"], job["slug"]
    folder = Path(spec["folder"])

    def finish(code: int, message: str, **extra: Any) -> int:
        status = {"at": time.time(), "code": code, "message": message[:300], "schedule_id": job.get("id"), **extra}
        out = Path(job["status_file"])
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(status), encoding="utf-8")
        return code

    file = newest_list(folder)
    if file is None:
        return finish(0, "No new list was waiting in the folder.", nothing=True)
    try:
        headers, rows = run_list.read_table(file)
        if headers != spec["headers"]:
            return finish(3, f"The columns in “{file.name}” are not the same as when this was set up. Nothing was run.")
        inputs = next((w["inputs"] for w in cr.installed_workflows(cr.home() / ".conxa")
                       if w["skill"] == skill and w["workspace_id"] == workspace_id), None)
        if inputs is None:
            return finish(3, "This workflow is no longer shared with you. Nothing was run.")
        problems = run_list.check(rows, spec["match"], inputs, spec.get("readings"))
        if problems:
            return finish(3, f"{len(problems)} rows in “{file.name}” need a look (for example row {problems[0]['row']}). Nothing was run.")
        batch = run_list.open_batch(cr.home() / "lists", file, workspace_id, skill, spec["match"], readings=spec.get("readings"))
        if call is None:
            conxa_dir, data_dir = cr.prepare()
            call = cr.call_tool(conxa_dir, data_dir)
        last: dict[str, Any] = {}
        while True:
            last = batch.step(lambda values: cr.run_workflow(call, workspace_id, skill, values, attended=False))
            if last.get("stopped") or last["remaining"] <= 0:
                break
    except (run_list.ListError, cr.ComputerRuntimeError, OSError) as exc:
        return finish(3, str(exc))
    summary = {"done": last["done"], "failed": last["failed"], "total": last["total"], "file": file.name}
    if last.get("stopped"):
        return finish(3, last["stopped"], **summary)
    _move_to_done(file)
    if last["failed"]:
        return finish(1, f"{last['failed']} of {last['total']} rows in “{file.name}” did not finish.", **summary)
    return finish(0, f"All {last['total']} rows in “{file.name}” finished.", **summary)


def main(argv: list[str]) -> int:
    return run(Path(argv[argv.index("--run-list") + 1]))


if __name__ == "__main__":
    sys.exit(main(sys.argv))
