# Runs the test set (testset\cases.json) and appends the results to testset\scores.jsonl. Exit 1 = a wrong action or over 1 GB.
#
# Windows (Task Scheduler), once, from a normal PowerShell:
#   schtasks /Create /SC DAILY /ST 02:00 /TN "Conxa nightly scoreboard" /TR "powershell -NoProfile -File C:\path\to\Conxa\scripts\nightly_scoreboard.ps1"
$root = Split-Path -Parent $PSScriptRoot
Set-Location (Join-Path $root "conxa-builder\python")
$env:PYTHONPATH = "$root\packages\conxa-core;."
python -m conxa_compile.scoreboard "$root\testset\cases.json" "$root\testset\scores.jsonl"
exit $LASTEXITCODE
