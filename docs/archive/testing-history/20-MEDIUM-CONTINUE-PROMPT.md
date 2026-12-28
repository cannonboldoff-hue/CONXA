# Prompt: continue with the Medium level

Copy everything below the line into a new Claude Code session opened in `C:\Users\kiran\Desktop\Conxa`.

---

You are continuing Conxa's test-and-fix loop. **The Easy level is closed**: the owner accepted it on 2026-12-19. Your job now is the Medium level (Part B of `docs/archive/testing-history/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md`). Every test you carry out must also be saved as a script, so the next run of that test needs no model.

## Where Easy ended

The full account is at the top of `docs/archive/testing-history/19-EASY-FINAL-PASS-RESULTS.md`. In short:

- All 18 cases have a PASS, but not in one clean pass. The owner accepted it with that limit.
- EZ-99 (the build model puts its "can this be undone" answers on the wrong steps) can happen again, also in Medium.
- Open items are in `TODO.md`. These owner decisions are still open and **do not block Medium**: EZ-24, EZ-32b, EZ-45, EZ-59, and row 13 of `docs/testing/WAITING-FOR-OWNER.md` (opening a GitHub issue now asks "Yes, go ahead").
- Easy test data is still on the sites and in the app (row 12 of `WAITING-FOR-OWNER.md`). GitHub repositories are deleted only by running the recorded Conxa delete workflow, or by the owner by hand, never with the GitHub API or `gh`.
- The 18 Easy cases are replayed by script (`docs/testing/tools/easy/README.md`). If a Medium fix touches shared code, rerun the Easy cases it could break with those scripts.

## Read these first, in this order

1. `CLAUDE.md` (the invariants and working rules are binding).
2. `docs/archive/testing-history/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md`: §1 rules, §2 dev stack recipe, §4 Part B, §5 final report. §0 and §3 are about Easy and are history.
3. The top of `docs/archive/testing-history/19-EASY-FINAL-PASS-RESULTS.md`.
4. `docs/testing/tools/easy/README.md`, `lib.mjs`, `run-all.mjs` and one case script. Your Medium scripts follow the same pattern.
5. `docs/archive/testing-history/F4-tester-brief.md` (copy it to `docs/archive/testing-history/MD-tester-brief.md` and adapt it for Medium).
6. `docs/testing/WAITING-FOR-OWNER.md`.
7. `docs/testing/Workflow-Complexity-Map.md` and `docs/testing/Recovery-Complexity-Map.md` (what Medium means).
8. `docs/archive/testing-history/16-EASY-DEV-LOOP-LOG.md` only when you need an EZ bug entry. It is over 300 KB, so use `grep` and offsets.
9. The memory files `close-easy-playbook-decisions.md` and `easy-cases-replay-scripts.md`.

## Cases

- Workflows: MW1a, MW1b, MW1c, MW2a, MW2b, MW2c, MW3a, MW3b, MW3c.
- Recovery: MR1a, MR1b, MR1c, MR2a, MR2b, MR2c, MR3a, MR3b, MR3c.
- Names are `QA-MD-...`. The tasks and breaks are in playbook §4.1.
- Log in `docs/archive/testing-history/18-MEDIUM-DEV-LOOP-LOG.md` (create it, with the layout of the Easy log). Evidence goes in `docs/testing/evidence/MD-DEV/`.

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
  1. **Test (Sonnet), in batches of 3 (owner, 2026-12-23).** Each round tests every case that is not yet passed on the current build: failed ones and ones never run, skipping only those that wait for the owner. Split them into batches of 3. One tester runs one batch; when it reports, the next tester starts on the next batch, so each tester starts with a clean context. Testers never run at the same time, and no fix starts until the last batch of the round has reported. Then all the bugs of the round go to step 2 together. A tester runs at most 3 cases and writes logs, evidence and test scripts under `docs/testing/tools/medium/`, never product code. It records each bug it finds, and it does not fix anything.
     - **One try per case (owner, 2026-12-24).** A tester runs each case once. A failed or broken try is put back, cleaned up, logged and reported; the tester never retries it on its own and never loops set-up, run and clean-up. Every tester brief says this. Only the main session decides on another try, after reading the report.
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
- **Nothing is skipped (owner, 2026-12-23).** The site changes that make the MR1 and MR2 breaks (renaming a form question, a Jira field, a Salesforce field label or list value, a GitHub label) and the MR3b session timeout are made by the tester itself, only on the QA test items, and are put back right after the case. A sign-out (MR3a, MR3c, or a session that ends) is not a block: the tester stops, the main session asks the owner to sign in again, and the case goes on. MW2c: the sender is `kirannandi010@gmail.com` and the inbox searched is `kirannandi01234@gmail.com`; both are already signed in to the app's Google (owner, 2026-12-23, final) (owner, 2026-12-23). Mail goes only from the first to the second, and nowhere else. HubSpot (signed in on the Operations group page) may be used in place of Salesforce for any CRM case where Salesforce gets in the way, for example a field rename or a session timeout it does not allow; write the substitution in the log.
- **Secret start links (owner, 2026-12-24).** The rule that stops a build whose start address looks like a secret link (a reset, invite or verify word plus a long token) stays as it is; it is not made stricter. A code a site asks for while a workflow runs is put to the person. It seldom shows while recording, and when it does, a question is asked.
- **MR1, MR2 (near matches):** a near match is acted on only at score 0.90 or more. Below it, a watched run asks with the candidates ranked and "None of these", and an unwatched run stops and alerts. The tester makes the change to the throwaway form, field or label itself, logs it, and puts it back afterwards.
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

Drive Studio with `docs/archive/testing-history/tools/studio_driver.mjs <port> <cmd>`. Radio buttons and the chat "Run now" button need a real mouse click; a script click does nothing. Check that Caps Lock is off before typing.

## Tests to run after every fix

- Python: `cd conxa-cloud && SKILL_DATABASE_URL= pytest -q -n auto tests > <file> 2>&1`, and read only the tail. Under load a few timing tests fail but pass alone; list them and never weaken them.
- Runtime: `cd runtime && npm test > <file> 2>&1` (about 6 to 8 minutes, in the background).
- App: `cd conxa-builder/electron && npm test`, and the type check when the screens changed.
- Last known results (2026-12-24): Python 5172 passed, runtime 1854 of 1854.

## The final report must say

- That this is a dev run of a few tries per case and **not** a measured reliability number.
- Which cases passed, failed or were blocked, and which breaks were SYNTHETIC.
- Which cases run fully by script and which still need the owner, with the command to run them again.
- That `conxa-cloud/backend/.env` holds production secrets, and the production database password from the first chat should be changed in Render.
- What is left behind on sites and in the app.

---

# What was done so far (2026-12-20 to 2026-12-24)

This section is the handover. Read it before anything above, because it says what is already finished and what you must not repeat. It is a dev run of a few tries per case and not a measured reliability number. The full entries are in `docs/archive/testing-history/18-MEDIUM-DEV-LOOP-LOG.md` (its case table at the top is the current state of every case).

## Where each case stands (2026-12-24)

- **Passed on a recent build, with a script that replays them:** MW1b, MW1c, MW2a, MW2b, MW3a, MW3b, MW3c, MR1a, MR1b, MR1c. They still have to pass again in the final clean pass.
- **Failed, now fixed but not retested:** MW1a (bug MD-31) and MR2a (bug MD-33). The fixes are in the last commit.
  - MW1a: rebuilding the existing recording is enough; no new recording is needed. The workflow should now open Google Flights directly and ask for nothing at step 1.
  - MR2a: rerun the existing workflow with `node docs/testing/tools/medium/MR2a.mjs <cdpPort> --runs-only` after the tester renames the option again. A watched run must now ask, with the options closest first and "None of these"; an unwatched run must still stop.
- **Blocked by test-script problems, not by Conxa (no verdict yet):**
  - MW2c: the script `MW2c.mjs` is written but has never run. Close every Gmail tab before running it; an open Gmail tab blocked the seed step.
  - MR2b: eight tries in batch 5, each stopped by a script or test-setup problem (an unexpected close-date question, short waits, a leftover "New workflow" draft, the stage list read too early, the mouse missing the recording window). The base workflow recorded, tested, approved and ran correctly. `MR2b.mjs` has a new `--putback` option.
  - MR2c: the base scheduled and watched runs passed with no AI. The script could not open the GitHub label's "Edit" menu item, so the rename never happened. Look at that click first.
  - MR3b: the recording stopped because "Account Owner" did not appear within 45 seconds after the script opened the account "QA13 Beta". The rest of the case (set the timeout to 15 minutes, wait 17 minutes, run, put back "2 hours") has never run.
- **Not run yet, to be run last:** MR3a and MR3c, because they sign the owner out of GitHub and Google. Ask the owner before each, and ask them to sign in again afterwards.

## What to do next

1. Start the stack with the runtime build (`scripts\e2e-up.ps1` without `-SkipRuntimeBuild`) in the background, with a new log file name, and read the `CDP=` port from it. The runtime changed in the last commit.
2. Check the sign-ins under "My applications" and on the Operations group page. If any application says it is not signed in, ask the owner before any tester runs.
3. Retest with Sonnet testers, three cases per tester, one tester at a time, one try per case: (a) MW1a, MR2a, MW2c; (b) MR2b, MR2c, MR3b (fix the script problems listed above first; the tester may fix its own script, never product code). Then MR3a and MR3c last, after asking the owner.
4. Give every new bug of the round to one Opus fixer, then one Opus reviewer, then commit (the owner asked for a commit after each passed review), restart the stack and retest.
5. When no case fails, run the final clean pass of all 18 with `node docs/testing/tools/medium/run-all.mjs <cdpPort>`, with no code change during the pass, and replay the Easy scripts for shared code the fixes touched (`docs/testing/tools/easy/README.md`; last replayed 2026-12-23: W1, W5 and R2 passed).
6. Write the final report (see "The final report must say").

## Owner decisions of 2026-12-23 and 2026-12-24

- The loop: Sonnet tests in batches of 3, Opus fixes, Opus reviews, commit after the review passes, then Sonnet retests. One try per case.
- Testers make the site changes for MR1, MR2 and the MR3b timeout themselves, only on QA test items, and put them back. HubSpot may stand in for Salesforce. On a sign-out, ask the owner.
- MW2c: `kirannandi010@gmail.com` sends and `kirannandi01234@gmail.com` is the inbox searched. Both are signed in to the app's Google (`/mail/u/0` is 01234, `/mail/u/1` is 010).
- Dates (BUILD-132): a date box that shows a month name is filled by typing, then Tab, then an exact read-back; a day picked in a grid needs a proven month.
- A start address that looks like a secret link (a reset, invite or verify word with a long token) stops the build and refunds the credit. The rule stays as it is, not stricter. The check now looks at the start address the workflow really uses, after the sign-in pages are cut. A code a site asks for during a run is put to the person. The review of 2026-12-24 found this is only partly built: when signing in runs out on a watched run, the run waits on the page and the person types the code. A code asked for in the middle of the task (for example to confirm a payment) is not detected: the next step fails, or a recorded code box is typed again and the site rejects it. Nothing ever types or guesses a code. Building the rest is open work (TODO item to be written; ask the owner before designing it).
- The four app screen files that move the Google sign-in into the right-hand browser (`SignInPane.tsx`, `BrowserPane.tsx`, `GroupPage.tsx`, `browserStore.ts`) are the owner's own change and were committed with the last fixes.

## Bugs still open

- MD-32: one MR1b run hung for 8.5 minutes; not seen again, cause unknown.
- MD-19 (GitHub's Labels page did not load once), MD-21 (a video check said `analysis_failed` once), MD-23, MD-25 part 2 and MD-26: see the log.
- EXEC-24: a step that cannot be undone might be sent twice within the 2.5-second retries. Not reproduced.
- A race in how candidates are gathered on the page (noted in the log, not reproduced).
- Seen, not investigated: after Salesforce Setup pages, the app's Close button sometimes needed a second press.
- Owner decisions still open in `docs/testing/WAITING-FOR-OWNER.md`: row 27 (MD-09) and row 28 (MD-18). Most other open rows there are about old sign-ins and are out of date; check the sign-ins yourself instead of trusting them. Row 35 (did the owner close the dev app on 2026-12-23?) has no answer.

## Things you must know

- The test scripts are in `docs/testing/tools/medium/`; the evidence is in `docs/testing/evidence/MD-DEV/` (not under git).
- The laptop runs short of memory (other programs use several GB). Claude Code then stops background commands, such as the keep-awake loop and the stack's shell. The stack itself usually survives: check its CDP port before restarting. Keep few browser tabs open.
- Test counts after the last fixes: Python 5172 passed (one recorder typing test fails only under parallel load and passes alone), runtime 1854 of 1854.
- Test data left behind: the Google Forms `QA-MD-MR1a` and `QA-MD-MR2a throwaway form`, the Jira field `QA-MD Story points`, the GitHub label `QA-MD-good first issue` and issue #24 on `QA-EZ-F4-W7-20261219114150-run3` (keep that repository until MR2c is done), many `QA-MD-...` workflows in the dev app, and the Easy test data in row 12 of the waiting list. Salesforce was put back and checked: "Prospecting" is active, "Prospecting (new)" is gone, and no `QA-MD-MR2b` opportunities are left.
- `conxa-cloud/backend/.env` holds production secrets, and the production database password from the first chat should be changed in Render.
