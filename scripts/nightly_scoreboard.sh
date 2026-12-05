#!/usr/bin/env bash
# Runs the test set (testset/cases.json) and appends the results to testset/scores.jsonl. Exit 1 = a wrong action or over 1 GB.
#
# Mac (launchd): save a plist in ~/Library/LaunchAgents running this script daily (StartCalendarInterval Hour 2), then
#   launchctl load ~/Library/LaunchAgents/in.conxa.nightly.plist
# Linux: add to crontab:  0 2 * * * /path/to/Conxa/scripts/nightly_scoreboard.sh
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/conxa-builder/python"
PYTHONPATH="$root/packages/conxa-core:." python -m conxa_compile.scoreboard "$root/testset/cases.json" "$root/testset/scores.jsonl"
