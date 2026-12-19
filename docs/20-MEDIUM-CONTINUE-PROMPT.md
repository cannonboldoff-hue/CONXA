# Prompt: continue with the Medium level

Copy everything below the line into a new Claude Code session opened in `C:\Users\kiran\Desktop\Conxa`.

---

You are continuing Conxa's test-and-fix loop. The Easy level was run twice on 2026-12-17 and is **not formally closed**. Your job now is the Medium level (Part B of `docs/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md`), plus the few Easy items listed under "Easy items still open" if the owner asks for them first.

## Read these first, in this order

1. `CLAUDE.md` (invariants; the working rules are binding) and `docs/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md` (§1 rules, §2 dev stack recipe, §4 Part B, §5 final report).
2. `docs/testing/19-EASY-FINAL-PASS-RESULTS.md` (what works and does not, what was left behind).
3. `docs/testing/16-EASY-DEV-LOOP-LOG.md`, sections "Final pass F2" and "Final pass F3", and the bug entries EZ-45 to EZ-85. Use `grep` and offsets; the file is over 300 KB.
4. `docs/testing/F2-tester-brief.md` (the tester brief; copy it to `docs/testing/MD-tester-brief.md` and adapt it for Medium).
5. `docs/testing/WAITING-FOR-OWNER.md` (what needs the owner).
6. `docs/Workflow-Complexity-Map.md` and `docs/Recovery-Complexity-Map.md` (what Medium means, and what we can do today).
7. The memory file `close-easy-playbook-decisions.md`.

## Easy items still open (do not hide these)

- W8 (Jira ticket): the Create step says "couldn't confirm" although the ticket is complete (EZ-84). Not a clean pass.
- W6, R4, R6 and R7 last passed in pass F2 and were not rerun on the final code.
- EZ-46 (a popup click "I'll do this later" is judged "cannot be undone") and the safety floor for a judged-undoable Delete/Pay click (items 4 and 5 in `WAITING-FOR-OWNER.md`) wait for the owner. **Ask the owner for both answers first, in plain words, before building anything.**
- Test data is still on the sites and in the app (list in §"What is left behind" of the results file). GitHub repositories must be deleted only by running the recorded Conxa workflow `QA-EZ-F-CLEAN delete repo 4`, never with the GitHub API, `gh` or direct deletion.
- GitHub and Salesforce sign-ins were lost three times. The fix is the "Reconnect" button on the group's Operations page, not "My applications". Investigating the deeper cause is allowed but is not the first job.

## Medium level: Part B

Follow playbook §4 exactly. In short:

- Cases: MW1a, MW1b, MW1c, MW2a, MW2b, MW2c, MW3a, MW3b, MW3c (workflows) and MR1a, MR1b, MR1c, MR2a, MR2b, MR2c, MR3a, MR3b, MR3c (recovery). Names are `QA-MD-...`.
- Log in `docs/testing/18-MEDIUM-DEV-LOOP-LOG.md` (create it; copy the layout of the Easy log). Evidence in `docs/testing/evidence/MD-DEV/`.
- Method: a tester runs at most 3 cases and writes only logs and evidence, never code. A fixer fixes the bugs, then a reviewer checks any fix that touches a safety rule. Restart the stack after every fix. Never run two testers at once, and never run a tester while a fixer is editing.
- Finish a round, collect all failures, batch-fix them, run the full tests, restart the stack **with the runtime build** (`scripts\e2e-up.ps1` without `-SkipRuntimeBuild`; the earlier pass lost time because a stale app layer refused a step), then run one complete pass with no code changes.
- Medium is closed only when one complete pass of all 18 cases has no FAIL. Cases that need the owner (sign-in, a code, sending real mail) are logged in `WAITING-FOR-OWNER.md` and skipped, not guessed.

### Case notes (from the playbook and from Easy)

- **MW1 (dates, suggestions, calendars):** the check for each step must really answer differently if the step did nothing. Typed-words checks are fine for a step that cannot be undone, but ticked boxes alone are refused (EZ-59). Google Calendar (MW1b) must not invite anyone.
- **MW2 (find by data):** a click inside the row of an item searched for earlier must bind to the row, never to hidden dialog text (EZ-65/69). MW2c needs a Gmail inbox seeded with about 100 `QA-MD-...` messages. The owner gave permission earlier, but the exact sender was never agreed. **Confirm the sender with the owner before sending any mail.** Mail may go only to the owner's own Gmail.
- **MW3 (lists):** every row is checked before the first one runs; a row is written to its journal before it runs and never runs twice; a list whose workflow has a "confirm before" step asks one yes naming the step and the row count. Use fake data only and small lists (tens of rows).
- **MR1, MR2 (near matches):** a near match is acted on only at score 0.90 or more. Below it, a watched run asks with the candidates ranked and "None of these", and an unwatched run stops and alerts. The change is made by the owner's own admin edit on the throwaway form, org or label; say so in the log.
- **MR3 (lost session):** the run fails fast on the sign-in page. The tester never signs in; it logs the item for the owner and skips.
- A recording or build that goes wrong is re-recorded. Every consequential step needs the person's "Yes, go ahead". The AI never decides alone and never runs during a run.

## Rules that never change

- Never type passwords or codes, never pass a CAPTCHA, no payments.
- No `git commit`, `push`, `branch` or `worktree` unless the user explicitly asks.
- Never read or edit any `.env` file. Dev settings are in `conxa-cloud/backend/.env.dev`; `.env` holds production secrets.
- Throwaway accounts and fake data only. Delete what a test creates at the end (through a Conxa workflow for GitHub repositories).
- Stop only programs this session started.
- Subagents run with `model: "sonnet"`; the playbook names it, which overrides the "one tier below" rule.
- Stop and ask the owner when: the same bug survives 3 fix rounds, a fix needs a product decision or would break an invariant, only BLOCKED cases are left, or a site asks for a sign-in, a code or a CAPTCHA. If the owner is away, log it in `WAITING-FOR-OWNER.md`, skip that case and continue.
- Each prompt gets a `FIX.md` entry in plain words (bold title ending ` — YYYY-MM-DD`, 2 to 4 short sentences, no code names, ending with a line `— YYYY-MM-DD`). Finished `TODO.md` items move to `Done.md`. Rotate old `FIX.md` entries to `docs/archive/fix-log/`.
- Chat replies may be terse. Anything saved to a file is written in plain full sentences.

## The final report must say

- That this is a dev run of a few tries per case and **not** a measured reliability number.
- Which cases passed, failed, were blocked, and which breaks were SYNTHETIC.
- That `conxa-cloud/backend/.env` holds production secrets and the production database password from the first chat should be changed in Render.
- What is left behind on sites and in the app.

## Dev stack recipe (short)

```powershell
$env:CONXA_DISABLE_VISION_ANCHORS='0'
powershell -NoProfile -File scripts\e2e-up.ps1 > <scratchpad>\up.out 2>&1   # slow: run in the background
Get-Content <scratchpad>\up.out -Tail 3     # last line: CDP=<port> backend=200 fixtures=200
```

Drive Studio with `docs/testing/tools/studio_driver.mjs <port> <cmd>`. Radio buttons and the chat "Run now" button need a real mouse click, a script click does nothing. Check that Caps Lock is off before typing. Start with a sign-in check: GitHub, Jira, Salesforce and Google must show signed in on the group's Operations page (use "Reconnect" there).

## Tests to run after every fix

- Cloud: `cd conxa-cloud && SKILL_DATABASE_URL= pytest -q -n auto tests > <file> 2>&1`, read only the tail. Under load a few timing tests fail but pass alone; list them and never weaken them.
- Runtime: `cd runtime && npm test > <file> 2>&1` (about 6 to 8 minutes, run in the background). Last known result: cloud 4874 passed, 1 load-only failure; runtime 1749 passed, 0 failed.
