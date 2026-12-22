# Medium cases, replayed by script (no AI)

Cases against the Conxa **dev** app, as defined in `docs/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md` section 4.1. A pass here is a few tries per case, not a measured reliability number. MW1a to MW3c and MR1a to MR3c are scripted; MW2c only says what is missing. The MW3 cases run one list (`runList` in `helpers.mjs`) in place of the single runs: it checks the list rules on the way, and uses the sheets in `../../fixtures/mw3*.csv`.

## Run

```
node docs/testing/tools/medium/run-all.mjs <cdpPort>          # every scripted case
node docs/testing/tools/medium/MW1a.mjs <cdpPort>             # one case
node --test docs/testing/tools/medium/selftest.mjs            # verdict helpers, no app needed
node docs/testing/tools/medium/list-badrow.mjs <cdpPort>      # extra list check: one row fails while running (not in run-all)
node docs/testing/tools/medium/MR1a.mjs <cdpPort> --changed   # a near-match case, after the owner made the rename
node docs/testing/tools/medium/MR1fx.mjs <cdpPort>            # local substitute for MR1, SYNTHETIC (not in run-all)
```

The flags, verdicts and exit codes are those of the Easy scripts (`../easy/README.md`). The state file is `medium/state.json` and new workflow names start with `QA-MD-`.

A case takes 10 to 20 minutes. Run it in the background with no short time limit.

The build writes its questions with a model, so the wording changes between builds. When a script stops with `unexpected question`, add the new wording to that case's `choices`. It is not a product failure.

## Near-match cases (MR1, MR2)

The rename is the owner's own admin edit; no script makes it. Without `--changed` a script records the workflow, tests and approves it, checks one run and stops as BLOCKED. With `--changed` it reuses that workflow and runs two halves (`nearRuns` in `helpers.mjs`):

1. A run nobody watches (a schedule saved in the app, started with its "Run now", then removed). Right: it stops with nothing clicked, or it acts at a score of 0.90 or more.
2. A run a person watches. Right: the "Is this the right one?" card offers the new name and "None of these" (the script presses "None of these", so nothing is remembered), or it acts at 0.90 or more.

The edit to make for each case, and how to put it back, is at the top of the script and in `../../WAITING-FOR-OWNER.md` rows 17 to 19 and 21 to 23. A workflow whose build question "Should someone say yes before it happens?" was answered yes cannot be saved as a schedule (MD-18): the MR2 scripts answer "No, just do it".

The unwatched half saves a schedule, which starts the dev scheduler process and rewrites the Windows Startup shortcut "Conxa Runner" that the installed app also uses (MD-17).

## Lost-session cases (MR3)

The expected result is that the run stops fast on the sign-in page, says so, and types nothing there (`lostWrong` in `helpers.mjs`). No script types, presses or marks "Done" on a sign-in page.

**`--signout` signs a site out. Run MR3a and MR3c last, by hand, never in a pass you still need.** Without the flag MR3a does nothing (BLOCKED) and MR3c only records and checks its read-only base workflow. A run that meets a sign-in page marks that saved sign-in expired until the person signs in again (`runtime/app/auth_cache.js`), so later runs on that site wait for a sign-in. MR3b needs the owner's timeout change and `--changed`; it leaves Salesforce signed out for runs too.

```
node docs/testing/tools/medium/MR3a.mjs <cdpPort> --signout    # LAST: sign in to GitHub again afterwards
node docs/testing/tools/medium/MR3b.mjs <cdpPort> --changed    # after the owner set the shortest timeout
node docs/testing/tools/medium/MR3c.mjs <cdpPort> --signout    # LAST: sign in to Google again afterwards
node docs/testing/tools/medium/MR3fx.mjs <cdpPort>             # local substitute, SYNTHETIC (not in run-all)
```

`run-all` hands its flags to every case, so never give `--signout` to `run-all`.

## State on 2026-12-20

| Case | Script | Stops at |
|---|---|---|
| MW1a | not replayed yet | round 2: the test run, step 13 date (MD-04, generated popup id `#ow19`) |
| MW1b | not replayed yet | round 2: the test run, step 4 date (MD-04, generated popup id `#c98`); `capture-md04.mjs` prints the popup ids and month box |
| MW1c | not replayed yet | round 2: the test run, step 7 (MD-22, suggestion pick keeps a removed input) |
| MW2a | not replayed yet | the test run, product bug MD-09 |
| MW2b | not replayed yet | the test run, product bugs MD-11 and MD-12 |
| MW2c | BLOCKED (exit 2) | the sender of the test messages is not agreed; nothing is sent or read |
| MW3a | replayed, PASS | nothing |
| MW3b | not replayed yet | the list: needs the Salesforce sign-in for runs (BLOCKED, exit 2); product bugs MD-13 and MD-15 |
| MW3c | not replayed yet | the test run, product bug MD-14 |
| MR1a | base half replayed | BLOCKED (exit 2): the owner's rename |
| MR1b | not replayed yet (ran once to the block) | BLOCKED (exit 2): the Salesforce sign-in for runs, then the owner's rename |
| MR1c | not replayed yet | the test run, product bug MD-16 (FAIL) |
| MR1fx | `--changed` half replayed, PASS | nothing (SYNTHETIC substitute) |
| MR2a | base half replayed | BLOCKED (exit 2): the owner's rename |
| MR2b | not replayed yet (ran once to the block) | BLOCKED (exit 2): the Salesforce sign-in for runs, then the owner's rename |
| MR2c | base half replayed | BLOCKED (exit 2): the owner's rename |

In MW1a to MW2c nothing after the test step (approve, the three runs, the site check) has run through the scripts. The check code was tried by hand for MW1b (Calendar search and delete) and MW1c (reading an exported file).

## Sign-ins and which case uses which

| Needs | Cases |
|---|---|
| Google, signed in on the Operations group page | MW1a (only for the recording browser and the fare check), MW1b |
| Nothing (public page, no sign-in) | MW1c, MW2a |
| Salesforce, signed in on the Operations group page | MW2b |
| Salesforce, signed in on the Operations group page and under My applications (runs) | MW3b |
| GitHub, signed in on the Operations group page and under My applications (runs) | MW3a, MW3c |
| (not reached) Google, and an agreed sender | MW2c |
| Google, signed in on the Operations group page | MR1a |
| Salesforce, signed in on the Operations group page and under My applications (runs) | MR1b |
| Jira, signed in on the Operations group page | MR1c |
| Nothing (a local page on port 8099) | MR1fx |
| Google, signed in on the Operations group page | MR2a |
| Salesforce, signed in on the Operations group page and under My applications (runs) | MR2b |
| GitHub, signed in on the Operations group page and under My applications (runs) | MR2c |

## Real data one full pass creates

| Case | Site | Creates | Remove |
|---|---|---|---|
| MW1a | Google Flights | nothing (read only) | nothing |
| MW1b | Google Calendar, the signed-in account | 5 events `QA-MD-MW1b ...` on the 18th of next month, nobody invited | the script deletes them. On `CLEANUP FAILED`, search Calendar for `QA-MD-MW1b` and delete |
| MW1c | AMFI (public) | nothing on the site; `.xlsx` files under `Downloads/Conxa/` | the script deletes them on PASS |
| MW2a | GitHub `microsoft/playwright` | nothing (read only) | nothing |
| MW2b | Salesforce | nothing (reads the test accounts `QA13 ...`) | nothing |
| MW2c | Gmail | nothing | nothing |
| MW3a | GitHub, one existing `QA-EZ-...` repository | 5 issues `QA-MD-MW3a ...` | the script deletes them. On `CLEANUP FAILED`, delete or close by hand |
| MW3b | Salesforce | up to 4 leads `QA-MD-MW3b ...` | the script deletes them. On `CLEANUP FAILED`, search All Open Leads for `QA-MD-MW3b` |
| MW3c | GitHub public pages | nothing (read only) | nothing |
| MR1a | Google Forms, the form `QA-MD-MR1a throwaway form` (only its owner can answer it) | up to 3 responses per pass | the script deletes all responses of that form. The form itself stays until the loop ends, then delete it in Forms |
| MR1b | Salesforce | up to 3 leads `QA-MD-MR1b ...` | the script deletes them. On `CLEANUP FAILED`, search All Open Leads for `QA-MD-MR1b` |
| MR1c | Jira, space KAN | up to 3 tasks `QA-MD-MR1c ...`; the number field `QA-MD Story points` (made once, by hand) | the script deletes the tasks. Remove the field in KAN's Task work type when the loop ends |
| MR1fx | local page | `fixtures/near-label.txt` while it runs | the script removes it |
| MR2a | Google Forms, the form `QA-MD-MR2a throwaway form` (only its owner can answer it) | up to 4 responses per pass | the script deletes all responses of that form. Delete the form when the loop ends |
| MR2b | Salesforce | up to 3 opportunities `QA-MD-MR2b ...` | the script deletes them. On `CLEANUP FAILED`, search All Opportunities for `QA-MD-MR2b` |
| MR2c | GitHub, repository `QA-EZ-F4-W7-20261219114150-run3` | nothing per run (read only); the label `QA-MD-good first issue` and issue #24 were made once | delete the label and the issue when the loop ends |
| every recorded case | Conxa dev app | a workflow and its chat | delete in the app |
