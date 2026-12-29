"""Measure the memory the 8 GB rule is about (docs/archive/design/Positioning-Local-First.md section 15): idle under ~300 MB, a run under ~1 GB.

    python scripts/measure_memory.py <pid-of-the-Conxa-app> [seconds]

Reads the memory of that program and everything it started (the same count the nightly scoreboard uses) every few seconds
for `seconds` (default 60) and prints the lowest, highest and last. Start it once with Conxa idle, and once while a workflow
runs; note both numbers in TODO.md under LF-10. Windows uses PowerShell, Mac uses ps.
"""

from __future__ import annotations

import os
import sys
import time

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "conxa-builder", "python"))
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "packages", "conxa-core"))
from conxa_compile import scoreboard  # noqa: E402


def sample(pid: int) -> int:
    """MB in use by `pid` and everything it started."""
    import subprocess
    command = (["powershell.exe", "-NoProfile", "-Command", scoreboard._PROCESSES_WINDOWS] if os.name == "nt"
               else ["ps", "-axo", "pid=,ppid=,rss="])
    out = subprocess.run(command, capture_output=True, text=True, timeout=60).stdout
    table = [tuple(map(int, line.split())) for line in out.splitlines() if len(line.split()) == 3]
    return scoreboard.family_kb(table, pid) // 1024


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 2
    pid, seconds = int(argv[0]), int(argv[1]) if len(argv) > 1 else 60
    seen = []
    end = time.time() + seconds
    while time.time() < end:
        seen.append(sample(pid))
        time.sleep(5)
    print(f"lowest {min(seen)} MB, highest {max(seen)} MB, last {seen[-1]} MB over {len(seen)} looks")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
