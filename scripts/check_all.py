"""Every test suite and check, with one answer at the end.

    python scripts/check_all.py
"""

import os
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
NPM = "npm.cmd" if os.name == "nt" else "npm"
# Side by side. The big suites then take a turn each: they use every processor and drive real browsers, and run
# together they failed 5 good tests that pass alone (2026-12-25).
SMALL = {
    "App tests": ([NPM, "test"], "conxa-builder/electron"),
    "App types": ([NPM, "run", "typecheck"], "conxa-builder/electron"),
    "App lint": ([NPM, "run", "lint"], "conxa-builder/electron"),
    "Website lint": ([NPM, "run", "lint"], "conxa-cloud/frontend"),
}
TYPING = "tests/test_recorder_bridge_js.py"
BIG = {
    "Python tests": ([sys.executable, "-m", "pytest", "-q", "-n", "auto", "tests", f"--ignore={TYPING}"], "conxa-cloud"),
    # Types against a short timer: on a full computer a slow key press reads as a pause and a good test fails.
    "Recorder typing tests": ([sys.executable, "-m", "pytest", "-q", "-n", "4", TYPING], "conxa-cloud"),
    "Engine tests": ([NPM, "test"], "runtime"),
}


def run(item, out: Path):
    name, (command, folder) = item
    began = time.time()
    log = out / f"{name.replace(' ', '-').lower()}.log"
    with log.open("wb") as handle:
        code = subprocess.run(command, cwd=ROOT / folder, stdout=handle, stderr=subprocess.STDOUT).returncode
    print(f"{'PASS' if code == 0 else 'FAIL'}  {name} ({time.time() - began:.0f} s){'' if code == 0 else f'  see {log}'}", flush=True)
    return code == 0


def main() -> int:
    out = Path(tempfile.mkdtemp(prefix="conxa-checks-"))
    with ThreadPoolExecutor(len(SMALL)) as pool:
        good = list(pool.map(lambda item: run(item, out), SMALL.items()))
    good += [run(item, out) for item in BIG.items()]
    print("\nALL PASS" if all(good) else f"\n{good.count(False)} FAILED")
    return 0 if all(good) else 1


if __name__ == "__main__":
    sys.exit(main())
