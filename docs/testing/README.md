# Testing

What is live now. Finished rounds are in [`../archive/testing-history/`](../archive/testing-history/README.md).

| File | What it is |
|---|---|
| [`21-PILOT-GATE.md`](21-PILOT-GATE.md) | The last test run before the pilot: cases and rules |
| [`22-PILOT-GATE-RESULTS.md`](22-PILOT-GATE-RESULTS.md) | Its results so far (dev rehearsals, not gate passes) |
| [`23-PILOT-BUG-FIXING.md`](23-PILOT-BUG-FIXING.md) | How to fix a pilot bug, step by step |
| [`24-PILOT-BUGS.md`](24-PILOT-BUGS.md) | One entry per pilot bug |
| [`25-OWNER-TESTS.md`](25-OWNER-TESTS.md) | The two computer tests the owner runs by hand |
| [`26-STEP-CHOICES-PLAN.md`](26-STEP-CHOICES-PLAN.md) | Plan for "just once, sometimes, every time" |
| [`27-SIGNINS-NEEDED.md`](27-SIGNINS-NEEDED.md) | Sign-ins the test loop is waiting for |
| [`28-LOOP-RESUME-PROMPT.md`](28-LOOP-RESUME-PROMPT.md) | Current state of the test loop, newest section last |
| [`WAITING-FOR-OWNER.md`](WAITING-FOR-OWNER.md) | Things only the owner can do |
| [`Workflow-Complexity-Map.md`](Workflow-Complexity-Map.md) | How hard a workflow is to run (Easy, Medium and up) |
| [`Recovery-Complexity-Map.md`](Recovery-Complexity-Map.md) | How hard a break is to recover from |
| `tools/easy`, `tools/medium`, `tools/pilot` | Replay scripts. `osinput.ps1` and `winpos.ps1` are shared by them and by the old scripts |
| `fixtures/` | Pages and files the scripts use |
| `evidence/` | Screenshots and logs. Large and not in git; do not move it, the scripts write there |

Automated tests: `cd conxa-cloud && pytest -q -n auto tests` and `cd runtime && npm test`.
