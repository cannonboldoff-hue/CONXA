# Easy cases, replayed by script (no AI)

18 cases against the Conxa **dev** app: W1-W9 (workflows) and R1-R9 (recovery), as defined in `docs/archive/testing-history/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md`. A pass here is a few tries per case, not a measured reliability number.

## Run

```
node docs/testing/tools/easy/run-all.mjs <cdpPort>            # all 18, full mode: a real pass
node docs/testing/tools/easy/run-all.mjs <cdpPort> W1 R4      # some cases
node docs/testing/tools/easy/W1.mjs <cdpPort>                 # one case
```

- `<cdpPort>`: the last line of the `scripts\e2e-up.ps1` output (playbook section 2). It changes at each start.
- Full mode (default): record, answer the questions, build, test, approve, run, check the real result. Only this tests a compiler fix.
- `--runs-only`: run the workflow named in `state.json` again. Does not test a compiler fix.
- `--runs=N`: override the number of runs. Fewer than the default prints `PARTIAL`, never `PASS`. More than 2 on R5/R6 fails run 3 (it expects only run 2 to stop).
- `R2 --no-break`: diagnosis only, prints `PARTIAL`.
- Default runs: 3 for W1-W7 and W9; 4 for W8 (the last with the Create dialog defaulting to another space). Recovery: R1, R3, R4, R9 one break run; R2, R5, R6, R7, R8 two (run 2 is the break or safety run). In R2, R7 and R8 run 1 has no break and fails on any missed look-up or retry; R2 fails there while EZ-97 is open.
- One line per case. Exit 0 PASS, 1 FAIL, 2 BLOCKED (a person is needed), 3 PARTIAL. `run-all` exits non-zero if any case does.
- Questions are answered by option wording. A new wording of "always this, or each time?" keeps what was recorded, and "what if it does not happen?" is answered "Stop and tell me". Any other new wording stops with `unexpected question`: add it to that case's `choices`.
- Self-check of the verdict helpers (no app needed): `node --test docs/testing/tools/easy/selftest.mjs`.

## Before you start

- Dev stack up, Conxa signed in, screen unlocked, nobody using the mouse or keyboard. Recording needs the Conxa window in front. A minimized window is restored without taking focus; a run that still hits the "normal size" stop is `BLOCKED`.
- The Operations group exists and every app of that group is signed in (New workflow refuses otherwise). Sign in yourself, under My applications and the Operations group page; the scripts never type a password or code.

| Needs | Cases |
|---|---|
| GitHub | W5, W7, W9, R1, R2, R8, R9 |
| Jira (`kirannandi010.atlassian.net`, space `KAN`) | W8, R6 |
| Salesforce (the dev org in `R3.mjs`, account `QA- Pilot Co`) | R3, R5 |
| Local fixture server: in `docs/testing/fixtures` run `python -m http.server 8099` | R7 |
| Nothing (public pages; W4 is a public Google Form) | W1, W2, W3, W4, W6, R4 |

## Dependencies

`run-all` runs W before R, so the order is already right.

| Case | Uses |
|---|---|
| W9 | the repository W7 made last (`state.json`, `W7repo`) |
| R1 | the approved W7 workflow |
| R2 | the W7 repository and W9's run2 and run3 issues (`W9issue`; W9 needs 3 runs) |
| R5 | the approved R3 workflow |
| R9 | the approved W9 workflow |

In one `run-all` pass, R1, R5 and R9 are `BLOCKED` if the case they reuse was in the pass but did not get as far as approval. Run alone, they use whatever `state.json` names.

## Real data one full pass creates

| Case | Site | Creates | Remove |
|---|---|---|---|
| W4 | Google Form "QA- Pilot intake" | 5 responses (recording, test, 3 runs) | the form's owner, by hand, Responses tab |
| W7 | GitHub | 5 public repositories `QA-EZ-F4-W7-<stamp>-{rec,test,run1,run2,run3}` | by hand: each repository, Settings, Delete (may ask for an email code) |
| W9 | GitHub, in the W7 repository | up to 5 issues | go with the repository |
| R1 | GitHub | 1 public repository `QA-EZ-F4-R1-<stamp>-1` | by hand, as above |
| R9 | GitHub | 1 issue | goes with the repository |
| W8 | Jira | tickets in `KAN`, one throwaway space, the label `QA-EZ-F4` | the script deletes tickets and space; the label stays. On `CLEANUP FAILED`, delete by hand (search the stamp) |
| R6 | Jira | spaces `QA-EZ-F4-R6 <stamp> ...` | the script deletes them for good (no trash). On `CLEANUP FAILED`, by hand |
| W1, W3, R4 | this computer | files in `Downloads/Conxa/<workflow>` | the script deletes the runs' files on PASS; the file the test saved, and any left after a failure, by hand |
| every recorded case | Conxa dev app | a workflow and its chats, approved, not released | delete in the app |

W2, W5, W6, R2, R3, R5, R7 and R8 only read.
