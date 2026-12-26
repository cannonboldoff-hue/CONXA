"""Is the release we meant to ship the one customers get?

    python scripts/check_live.py                                  # compares with the newest release tags in git
    python scripts/check_live.py --engine app-v1.1.29 --studio 1.2.31
"""

import argparse
import json
import subprocess
import sys
import urllib.request

API = "https://apis.conxa.in/api/v1"


def newest_tag(prefix: str) -> str:
    out = subprocess.run(["git", "tag", "--list", f"{prefix}*", "--sort=-v:refname"], capture_output=True, text=True, check=True)
    return next(iter(out.stdout.split()), "")


def get(path: str) -> dict:
    with urllib.request.urlopen(API + path, timeout=30) as resp:
        return json.loads(resp.read())


def main() -> int:
    args = argparse.ArgumentParser()
    args.add_argument("--engine", default=newest_tag("app-v"))
    args.add_argument("--studio", default=newest_tag("studio-v"))
    want = args.parse_args()
    try:
        # What the installed app reads when it opens, and what the download page and the app's own updater read.
        engine = get("/updates/deps-manifest")["deps"]["conxa-app"]["version"]
        studio = get("/updates/studio-manifest")["version"]
    except (OSError, ValueError, KeyError) as exc:
        print(f"FAIL  the live cloud did not answer properly: {exc}")
        return 1
    ok = True
    for name, live, wanted in (("Run engine", engine, want.engine), ("Conxa app", studio, want.studio)):
        same = live.removeprefix("studio-").removeprefix("v") == wanted.removeprefix("studio-").removeprefix("v")
        ok &= same
        print(f"{'PASS' if same else 'FAIL'}  {name}: live {live}, wanted {wanted}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
