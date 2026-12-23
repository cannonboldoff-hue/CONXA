# Prompt: continue with the Medium level

Copy everything below the line into a new Claude Code session opened in `C:\Users\kiran\Desktop\Conxa`.

---

You are continuing Conxa's test-and-fix loop. **The Easy level is closed**: the owner accepted it on 2026-12-19. Your job now is the Medium level (Part B of `docs/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md`). Every test you carry out must also be saved as a script, so the next run of that test needs no model.

## Where Easy ended

The full account is at the top of `docs/testing/19-EASY-FINAL-PASS-RESULTS.md`. In short:

- All 18 cases have a PASS, but not in one clean pass. The owner accepted it with that limit.
- EZ-99 (the build model puts its "can this be undone" answers on the wrong steps) can happen again, also in Medium.
- Open items are in `TODO.md`. These owner decisions are still open and **do not block Medium**: EZ-24, EZ-32b, EZ-45, EZ-59, and row 13 of `docs/testing/WAITING-FOR-OWNER.md` (opening a GitHub issue now asks "Yes, go ahead").
- Easy test data is still on the sites and in the app (row 12 of `WAITING-FOR-OWNER.md`). GitHub repositories are deleted only by running the recorded Conxa delete workflow, or by the owner by hand, never with the GitHub API or `gh`.
- The 18 Easy cases are replayed by script (`docs/testing/tools/easy/README.md`). If a Medium fix touches shared code, rerun the Easy cases it could break with those scripts.

## Read these first, in this order

1. `CLAUDE.md` (the invariants and working rules are binding).
2. `docs/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md`: §1 rules, §2 dev stack recipe, §4 Part B, §5 final report. §0 and §3 are about Easy and are history.
3. The top of `docs/testing/19-EASY-FINAL-PASS-RESULTS.md`.
4. `docs/testing/tools/easy/README.md`, `lib.mjs`, `run-all.mjs` and one case script. Your Medium scripts follow the same pattern.
5. `docs/testing/F4-tester-brief.md` (copy it to `docs/testing/MD-tester-brief.md` and adapt it for Medium).
6. `docs/testing/WAITING-FOR-OWNER.md`.
7. `docs/Workflow-Complexity-Map.md` and `docs/Recovery-Complexity-Map.md` (what Medium means).
8. `docs/testing/16-EASY-DEV-LOOP-LOG.md` only when you need an EZ bug entry. It is over 300 KB, so use `grep` and offsets.
9. The memory files `close-easy-playbook-decisions.md` and `easy-cases-replay-scripts.md`.

## Cases

- Workflows: MW1a, MW1b, MW1c, MW2a, MW2b, MW2c, MW3a, MW3b, MW3c.
- Recovery: MR1a, MR1b, MR1c, MR2a, MR2b, MR2c, MR3a, MR3b, MR3c.
- Names are `QA-MD-...`. The tasks and breaks are in playbook §4.1.
- Log in `docs/testing/18-MEDIUM-DEV-LOOP-LOG.md` (create it, with the layout of the Easy log). Evidence goes in `docs/testing/evidence/MD-DEV/`.

## Save every test as a script

The goal is that a later run of all 18 cases costs no model tokens. A test that was only driven by hand is not finished.

- Put the scripts in `docs/testing/tools/medium/`: one file per case (`MW1a.mjs` to `MR3c.mjs`), plus `run-all.mjs`, `README.md`, `state.json` and `selftest.mjs`.
- Use the same verdicts and exit codes as Easy: 0 PASS, 1 FAIL, 2 BLOCKED, 3 PARTIAL.
- Import the helpers from `../easy/lib.mjs`; do not copy them. Two things need changing first:
  - `lib.mjs` writes its state to `easy/state.json`. Make the state path a parameter, so Medium does not overwrite Easy's state.
  - `easy/run-all.mjs` only finds files named like `W1` or `R1`. The Medium runner needs its own name pattern, and runs MW cases before MR cases because recovery cases reuse the workflows.
- A script does the whole case: record, answer the questions, build, test, approve, run, **check the real result on the site or in the file**, and delete what it created where it can. It never trusts the app's own "success".
- Each script checks that no AI was used during the runs.
- Write a case's script as soon as that case first works in round 1. Do not leave the scripting to the end.
- Parts a script cannot do alone must stop as BLOCKED and say what is needed:
  - MR1 and MR2 need the admin change on the site. The script waits for a flag such as `--changed`, given after the owner has made the change.
  - MR2c runs unwatched, on a schedule.
  - MR3: reaching the sign-in page is the expected result. The script types nothing there.
  - MW2c stays BLOCKED until the sender is agreed.
- MW3 lists use a small fake spreadsheet, with one bad row, saved in `docs/testing/fixtures/`.
- The `README.md` has the same tables as the Easy one: sign-ins needed, which case uses which, and the real data one pass creates with how to remove it.
- `selftest.mjs` checks the new verdict helpers without the app.

**The final clean pass is `node docs/testing/tools/medium/run-all.mjs <cdpPort>`.** After that, a model is used only to find out why a case failed. An `unexpected question` stop means the script does not know a wording: add it, and do not count it as a product failure.

## Method

Follow playbook §4. Where this list differs from the playbook, this list wins.

- The loop is **test, then fix, then review, then retest** (owner, 2026-12-23):
  1. **Test (Sonnet).** A tester runs at most 3 cases and writes logs, evidence and test scripts under `docs/testing/tools/medium/`, never product code. It records each bug it finds, and it does not fix anything.
  2. **Fix (Opus).** One Opus agent takes the bugs of the round, finds the root cause of each, writes the cause and the fix plan into the bug's log entry, and then implements it, with a test that fails first. Before finishing, this agent tries to break its own fix: can a run act on the wrong element, accept a wrong value, or repeat a step that cannot be undone?
  3. **Review (Opus).** A second Opus agent reads the diff and reports only real problems. They go back to the fixer until the review says the change is safe to retest.
  4. **Retest (Sonnet).** After the full tests pass and the stack is restarted, a Sonnet tester runs the failed cases again. A case that still fails goes back to step 2.
- Restart the stack after every fix. Never run two testers at once, and never run a tester while the Opus agent is editing.
- Finish a round, collect all failures, batch-fix them, run the full tests, restart the stack **with the runtime build** (`scripts\e2e-up.ps1` without `-SkipRuntimeBuild`), then run one complete pass with no code change.
- Medium is closed only when one complete pass of all 18 cases has no FAIL. A case that needs the owner (a sign-in, a code, a site change, sending real mail) is logged in `WAITING-FOR-OWNER.md` and skipped, not guessed.

## Case notes

- **MW1 (dates, suggestions, calendars):** the check for each step must answer differently if the step did nothing. Typed-words checks are fine for a step that cannot be undone, but ticked boxes alone are refused (EZ-59). Google Calendar (MW1b) invites nobody.
- **MW2 (find by data):** a click inside the row of an item searched for earlier must bind to the row, never to hidden dialog text (EZ-65, EZ-69). MW2c needs a Gmail inbox seeded with about 100 `QA-MD-...` messages. The owner gave permission, but the sender was never agreed. **Confirm the sender before sending any mail.** Mail goes only to the owner's own Gmail.
- **MW3 (lists):** every row is checked before the first one runs; a row is written to its journal before it runs and never runs twice; a list whose workflow has a "confirm before" step asks one yes naming the step and the row count.
- **MR1, MR2 (near matches):** a near match is acted on only at score 0.90 or more. Below it, a watched run asks with the candidates ranked and "None of these", and an unwatched run stops and alerts. The change to the throwaway form, org or label is the owner's own admin edit; say so in the log, and put it back afterwards.
- **MR3 (lost session):** the run fails fast on the sign-in page. Nobody but the owner signs in.
- A recording or build that goes wrong is recorded again. Every consequential step needs the person's "Yes, go ahead". The AI never decides alone and never runs during a run.

## Rules that never change

- Never type passwords or codes, never pass a CAPTCHA, never make a payment.
- No `git commit`, `push`, `branch` or `worktree` unless the user explicitly asks.
- Never read or edit any `.env` file. Dev settings are in `conxa-cloud/backend/.env.dev`; `.env` holds production secrets.
- Throwaway accounts and fake data only. Delete what a test creates.
- Stop only programs this session started.
- Testers run with `model: "sonnet"`. The agent that investigates, plans and implements a fix, and the reviewer, run with `model: "opus"`. This overrides the "one tier below" rule.
- Stop and ask the owner when the same bug survives 3 fix rounds, when a fix needs a product decision or would break an invariant, when only BLOCKED cases are left, or when a site asks for a sign-in, a code or a CAPTCHA. If the owner is away, log it, skip the case and continue.
- Each prompt gets a `FIX.md` entry in plain words, as `CLAUDE.md` says. Finished `TODO.md` items move to `Done.md`.
- Chat replies may be terse. Anything saved to a file is written in plain full sentences.

## Start of the session

1. Start the stack (below).
2. Ask the owner, in one message, for the sign-ins (Google, GitHub, Jira, Salesforce), while no tester runs. The owner signs in under "My applications" **and** presses "Reconnect" on the Operations group page, because a run and a recording use different saved sign-ins.
3. The owner must not touch the mouse during a test, and the Conxa window must stay in front.

## Dev stack recipe

```powershell
$env:CONXA_DISABLE_VISION_ANCHORS='0'
powershell -NoProfile -File scripts\e2e-up.ps1 > <scratchpad>\up.out 2>&1   # slow: run in the background
Get-Content <scratchpad>\up.out -Tail 3     # last line: CDP=<port> backend=200 fixtures=200
```

Drive Studio with `docs/testing/tools/studio_driver.mjs <port> <cmd>`. Radio buttons and the chat "Run now" button need a real mouse click; a script click does nothing. Check that Caps Lock is off before typing.

## Tests to run after every fix

- Python: `cd conxa-cloud && SKILL_DATABASE_URL= pytest -q -n auto tests > <file> 2>&1`, and read only the tail. Under load a few timing tests fail but pass alone; list them and never weaken them.
- Runtime: `cd runtime && npm test > <file> 2>&1` (about 6 to 8 minutes, in the background).
- App: `cd conxa-builder/electron && npm test`, and the type check when the screens changed.
- Last known results (2026-12-19): Python 4947 passed, runtime 1781 of 1781.

## The final report must say

- That this is a dev run of a few tries per case and **not** a measured reliability number.
- Which cases passed, failed or were blocked, and which breaks were SYNTHETIC.
- Which cases run fully by script and which still need the owner, with the command to run them again.
- That `conxa-cloud/backend/.env` holds production secrets, and the production database password from the first chat should be changed in Render.
- What is left behind on sites and in the app.

---

# What was done so far (2026-12-20 to 2026-12-22)

This section is the handover. Read it before anything above, because it says what is already finished and what you must not repeat. It is a dev run of a few tries per case and not a measured reliability number.

## Setup decisions of this run

- Shopify was removed from the Operations group on the owner's order, and HubSpot is the application used in its place. The app's own Remove button does not stick for a company-shared group, because only the admin may remove an application and the next sync puts it back (bug MD-08). For this run Shopify was removed on the local dev cloud as admin.
- Google, GitHub, Jira, Salesforce and HubSpot were signed in. No application had to be swapped for another one. The only substitutions are written in the log under "Substitutions" (Salesforce has no sample accounts, so MW2b uses the `QA13 ...` test accounts; Google Analytics needs a terms acceptance the owner has not given, so MW1c uses the AMFI NAV history page).
- On 2026-12-22 the owner asked for a product change: starting a recording now checks only the Google sign-in. Any other expired application is signed in inside the recording itself. This is built and tested but was never tried on live sites. A group with no Google application has no start gate. The run side is unchanged: a workflow recorded this way still asks for the sign-in the first time it runs on a computer.

## Test results

Round 1 ran all 18 cases on the build of 2026-12-20. Result: 1 pass (MW3a), 7 fail (MW1a, MW1b, MW1c, MW2a, MW2b, MW3c, MR1c) and 10 blocked.

- The blocked cases need the owner: MW2c (no mail sender was agreed, so no mail was sent or read), MW3b and MR2b (the Salesforce sign-in for runs ended), MR1a, MR1b, MR2a, MR2b and MR2c (the site rename is the owner's own admin edit), and MR3a, MR3b and MR3c (they must run last, because MR3a and MR3c sign the owner out of GitHub and Google, and MR3b needs the owner's Salesforce session-timeout edit).
- Every one of the blocked MR cases has a script that records, tests and approves its base workflow and then waits for `--changed`. A local-page stand-in (`MR1fx`, `MR3fx`, SYNTHETIC) exercised the near-match and lost-session rules and passed. It is not a pass of the real-site cases.
- A retest round started after the fixes. It reached only MW1a, MW1b and MW1c, which all failed again: MW1a and MW1b on the date step (MD-04, still open) and MW1c on the suggestion pick (MD-22, fixed afterwards). The retest of MW2a, MW2b and MW3c was stopped when the owner needed the computer to sign in to GitHub. Nothing was retested after the last code changes.

## Bugs found, and where each stands

The full entries are in `docs/testing/18-MEDIUM-DEV-LOOP-LOG.md`. Every fix below is reviewed by an Opus subagent, has tests that failed first, and is **not retested in the app**.

- Recording: MD-01 (page-written text recorded as typing, with a second review round that stopped it from dropping a real paste), MD-03 (dropdowns cut at 60 choices), MD-05 (half-typed years), MD-11 (a Ctrl+click result opened in a new tab replayed as the recorded record's address, which opened the wrong account; this is the serious one).
- Naming: MD-06, MD-15, MD-16 (boxes named "Select", after their example text, or after their own value so the run typed `{{92323}}`).
- Finding and reading: MD-10, MD-12, MD-14 (a read value is now found by the words beside it, with the new engine capability `read_caption`; reviewed twice, and fixed so that it can no longer read another record's value), MD-09 (partly fixed).
- Answers and suggestions: MD-07 ("always the same" answers now remove the inputs), MD-22 (removing an input now fixes the suggestion pick that used it).
- Lists and schedules: MD-13 (a list with an ended sign-in now stops and says so), MD-18 (the refusal to schedule a "yes first" workflow now tells the truth), MD-20 (a scheduled list with an ended sign-in no longer loses one row at every check).
- The app itself: MD-02 (the first "Run test" press was refused while a reply was being written; now shown and refreshed), MD-08 (Remove is explained and refused for a shared group), MD-17 (a second Conxa account on the computer overwrote the installed app's start-at-login entry; each account now has its own).
- Still open: **MD-04** (the date step stops safely because the popup is found by an id the page makes up on every load, such as `#c98`). Three attempts at a run-time fallback were each shown by review to be able to click a wrong element or a wrong day, so the fallback was taken out. The safe fix is a design task: TODO item BUILD-132 lists what the reviews found. Also open: MD-19 (GitHub's Labels page did not load in a test; cause not checked) and MD-21 (a video check said `analysis_failed` once).
- One safety fix was kept in the date code: a year or month list that cannot be set, with no heading to confirm the month, now stops the run.

## Owner decisions waiting

All are in `docs/testing/WAITING-FOR-OWNER.md` (rows 13 to 30). The ones that change what to do next:

- Row 27 (MD-09): may a click on a result whose title holds more than the typed words be followed as "the one row containing the input"? The code for it is saved as a patch at `docs/testing/evidence/MD-DEV/MD-09-follow-clicked-words.patch`. That folder is not under git, so the patch exists only on the owner's computer.
- Row 28 (MD-18): should a workflow with a "yes first" question be schedulable? Today it is refused.
- Row 15: name the mail sender for MW2c.
- Rows 16, 29 and 30: Salesforce sign-in for runs, and the GitHub sign-in of the recording browser, were lost again at the end of the session. Sign in under "My applications" and press "Reconnect" on the Operations group page.
- Row 20: the installed app lost its start-at-login entry. It comes back by itself the next time the installed app starts its scheduler, after the next app build is installed.
- Rows 17, 18, 19, 21, 22, 23, 25: the site renames for MR1 and MR2 and the Salesforce timeout. Do not ask the owner to make them before the base workflow of that case has been recorded again, because the old base workflows cannot be scheduled (MD-18, fixed).
- Rows 24 and 26: MR3a and MR3c sign the owner out. Run them last.

## What to do next

1. Start the stack with the runtime build (`scripts\e2e-up.ps1` without `-SkipRuntimeBuild`), because the runtime changed. Ask the owner for the sign-ins in rows 16, 29 and 30 first, while no tester runs.
2. Retest only what failed or was blocked, in this order: MW1c (record again, because of MD-22 and the box names), MW2a (build again), MW2b, MW3c and MR1c (record again), then MW3b and the base halves of MR1b and MR2b. Then MW1a and MW1b only to confirm that the date step still stops safely, because MD-04 is open.
3. Give what the retest finds to one Opus agent, which investigates, plans and implements the fixes (see "Method"). Three reviews of the calendar fallback each found a new wrong click; keep that lesson: stopping beats guessing.
4. Make the BUILD-132 design for the date popup before trying MW1a and MW1b for a pass.
5. Run the final clean pass of all 18 with `node docs/testing/tools/medium/run-all.mjs <cdpPort>` only when no code changes during the pass, and run the Easy replay scripts for any shared code the fixes touched (`docs/testing/tools/easy/README.md`). Several shared files were edited in this run (`easy/lib.mjs` got a list hook, a `ctrlclick` helper and a longer build wait), and no Easy case has been replayed since.

## Things you must know

- The test scripts and the evidence folder are in `docs/testing/tools/medium/` and `docs/testing/evidence/MD-DEV/` (the second is not under git).
- Test counts at the end of the session: Python 5120 passed (two timing tests fail only under parallel load and pass alone), runtime 1804 of 1804, Electron 140 of 140, renderer type check clean.
- Test data left behind: the Google Form `QA-MD-MR1a` and a throwaway form `QA-MD-MR2a throwaway form` (owner-only), the Jira field `QA-MD Story points` on KAN Task, the GitHub label `QA-MD-good first issue` on `QA-EZ-F4-W7-20261219114150-run3` (keep that repository until MR2c is done), the QA-MD workflows in the dev app, and the Easy test data still listed in row 12. Test issues, leads, tickets and calendar events were deleted.
- A fixer once emptied the bug log by mistake and rebuilt it from file history. The log is complete, but read it with that in mind.
- `conxa-cloud/backend/.env` holds production secrets, and the production database password from the first chat should be changed in Render.
