# The test set

About 50 real workflows, recorded once on real websites, run every night. They tell us whether a change made Conxa better or
worse on websites we do not control. Nothing here is a fixture: a case needs a workflow already installed on the computer that
runs it.

## A case

```json
{"rung": "easy", "workspace_id": "ws_...", "skill": "pay-invoice", "inputs": {"invoice": "INV-7"},
 "expect": "Invoice INV-7", "changed": false}
```

- `rung`: how hard the website is (`easy`, `medium-easy`, `medium`, `hard`).
- `expect`: text a correct run's reply must contain. A run that says it worked without it counts as **wrong**; that number must stay at zero.
- `changed` (optional): `true` the night after a site is known to have changed. Success on `changed: false` cases is the headline number.
- A run may also be given `ai_fix` (`success`, `held`, `failed`), `fix_seconds` and `kind` when a repair was involved.

`template.csv` lists the rows to fill in (site, task, rung, inputs, expect). Record each workflow in the Build Studio, publish it
to a test workspace, then add its row to `cases.json`.

## Running it

`scripts/nightly_scoreboard.ps1` (Windows) or `scripts/nightly_scoreboard.sh` (Mac/Linux) runs every case, appends one line per
run to `testset/scores.jsonl` and prints the five numbers. It exits non-zero when anything went **wrong** or a run used more than
1 GB. Run it once a night with Task Scheduler / launchd (setup notes inside each script) on a Windows computer, a Mac and an 8 GB laptop.

## The five numbers

1. Success while the website has not changed (share).
2. Wrong actions (count; stay at zero).
3. Median seconds to fix after a site changed.
4. AI fixes that worked (share), and how many were held for the admin.
5. Runs that healed themselves, by what changed.
