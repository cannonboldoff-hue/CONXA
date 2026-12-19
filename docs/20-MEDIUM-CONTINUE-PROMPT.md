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

- A tester runs at most 3 cases and writes logs, evidence and test scripts under `docs/testing/tools/medium/`, never product code. A fixer fixes the bugs, then a reviewer checks any fix that touches a safety rule.
- Restart the stack after every fix. Never run two testers at once, and never run a tester while a fixer is editing.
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
- Subagents run with `model: "sonnet"`, except review subagents, which run on Opus. This overrides the "one tier below" rule.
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
