"""A scheduled list: when its time comes, the newest list in a folder is run one row at a time, with no one watching.

Started by the scheduler as ``backend --run-list <job.json>`` so it works with Conxa closed. It uses the same
reading, checking and journal as a list run from the app (``run_list``), so a row is never run twice. It asks no
question: a changed set of columns, a row that needs a look, a website question or an outage stops it and says why.
Exit code: 0 finished (or nothing new), 1 some rows did not finish or may not have run (Conxa closed under them),
3 stopped before or part-way, every row had already run (nothing was run again), the file was still being saved, or it
could not be moved to the done folder.
"""

from __future__ import annotations

import json
import os
import sys
import time
from pathlib import Path
from typing import Any, Callable

from conxa_compile.running import computer_runtime as cr
from conxa_compile.running import run_list

_LISTS = (".csv", ".tsv", ".xlsx")
_SETTLED_S = 60   # a file written this recently may still be being saved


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
            os.replace(source, done / f"{stamp} {source.name}")   # atomic: never a copy left in both places


def _why(problem: dict[str, Any]) -> str:
    """The first problem in plain words, with no cell value in it: this message is shown as a notification."""
    first = (problem.get("invalid") or [None])[0]
    if first:
        return f"row {problem['row']}: {first['label']} {first['reason']}"
    if problem.get("missing"):
        return f"row {problem['row']}: nothing in {problem['missing'][0]}"
    return f"row {problem['row']}"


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

    if not folder.is_dir():  # a list that was meant to be picked up is never silently skipped
        return finish(3, f"The folder “{folder.name}” isn't there any more. Nothing was run.")
    file = newest_list(folder)
    if file is None:
        return finish(0, "No new list was waiting in the folder.", nothing=True)
    try:
        before = file.stat()
        age = time.time() - before.st_mtime
        if age < _SETTLED_S:
            time.sleep(min(_SETTLED_S, _SETTLED_S - age))
            now = file.stat()
            if (now.st_size, now.st_mtime) != (before.st_size, before.st_mtime):
                return finish(3, f"“{file.name}” was still being saved when the list was due, so nothing was run. "
                                 "It will be picked up next time.")
        headers, rows = run_list.read_table(file)
        # Nobody is watching, so a column is never guessed: every column this list was set up with must still be
        # there under the same name. Extra columns do no harm.
        gone = [c for c in dict.fromkeys(spec["match"].values()) if c not in headers]
        if gone:
            return finish(3, f"“{file.name}” has no column called “{gone[0]}” any more, which this list was set up with. "
                             "Nothing was run. Open the list in Conxa to match the columns again.")
        found = next((w for w in cr.installed_workflows(cr.home() / ".conxa")
                      if w["skill"] == skill and w["workspace_id"] == workspace_id), None)
        inputs = found["inputs"] if found else None
        if inputs is None:
            return finish(3, "This workflow is no longer shared with you. Nothing was run.")
        # Each new file is read for itself: what it proves, else the recorded order, else what was set up (BUG-53).
        readings = {**(spec.get("readings") or {}), **run_list.guess_readings(rows, spec["match"], inputs)}
        problems = run_list.check(rows, spec["match"], inputs, readings)
        if problems:
            return finish(3, f"{len(problems)} rows in “{file.name}” need a look ({_why(problems[0])}). Nothing was run. "
                             "Open the list in Conxa to fix them or leave them out.")
        batch = run_list.open_batch(cr.home() / "lists", file, workspace_id, skill, spec["match"], readings=readings,
                                    inputs=inputs)
        if call is None:
            conxa_dir, data_dir = cr.prepare()
            cr.keep_leftovers(data_dir)
            call = cr.call_tool(conxa_dir, data_dir)
        def one_row(values: dict[str, str]) -> dict[str, Any]:
            result = cr.run_workflow(call, workspace_id, skill, values, attended=False)
            if result.get("ok"):
                result = {**result, "message": cr.copy_saved_files(result["message"], found["name"])}
            return result

        last: dict[str, Any] = {}
        ran = 0
        while True:
            last = batch.step(one_row)
            ran += last.get("row") is not None
            if last.get("stopped") or last["remaining"] <= 0:
                break
    except (run_list.ListError, cr.ComputerRuntimeError, OSError) as exc:
        return finish(3, str(exc))
    summary = {"done": last["done"], "failed": last["failed"], "total": last["total"], "file": file.name, "unknown": last["unknown"]}
    if last.get("stopped"):
        # Still waiting for the same sign-in: `nothing` keeps the scheduler from saying it again at every look (MD-20).
        return finish(3, last["stopped"], **summary, **({"nothing": True} if last.get("told_before") else {}))
    unsure = ""
    if last["unknown"]:
        unsure = (f"Row {', '.join(map(str, last['unknown']))} in “{file.name}” may or may not have run: Conxa closed "
                  "while it was running. Check it by hand; it will not be run again.")
    try:
        _move_to_done(file)
    except OSError:
        moved = (f"{'The rows ran, but' if ran else 'Nothing was run, and'} “{file.name}” could not be moved to the done folder "
                 "because another program has it open. Close it and move it there yourself.")
        return finish(3, f"{unsure} {moved}".strip(), **summary)
    if unsure:
        return finish(1, unsure, **summary)
    if not ran:   # the same list dropped again: never run twice, and never reported as finished (owner, 2026-12-06)
        return finish(3, f"Every row in “{file.name}” had already run on this computer, so nothing was run again. "
                         "To run it again, open it in Conxa and choose to start over.", **summary)
    if last["failed"]:
        return finish(1, f"{last['failed']} of {last['total']} rows in “{file.name}” did not finish.", **summary)
    return finish(0, f"All {last['total']} rows in “{file.name}” finished.", **summary)


def main(argv: list[str]) -> int:
    return run(Path(argv[argv.index("--run-list") + 1]))


if __name__ == "__main__":
    sys.exit(main(sys.argv))
