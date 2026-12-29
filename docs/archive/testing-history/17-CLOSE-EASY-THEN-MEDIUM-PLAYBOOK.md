# Close Easy, then do the same for Medium (playbook)

Written 2026-12-17 from the Easy dev loop (`16-EASY-DEV-LOOP-LOG.md`). Use it as the prompt and checklist for the next two runs of the loop:

- **Part A** finishes the Easy level: it fixes what is still open and runs one clean pass of all 18 cases.
- **Part B** repeats the whole method for the Medium level: 9 workflow cases and 9 recovery cases.

This is a dev-stack loop. It never touches production. It is a run of a few tries per case, not a measured reliability number, and it must be described that way in every report.

---

## 0. Where Easy stands (2026-12-17)

All 18 Easy cases passed on their last run, but no single pass of all 18 ran on the final code, so Easy is not closed yet.

Cases that passed only in a weaker form:

- **W8** (Jira ticket): the last recording made tickets with no label, and the test still said "passed" (EZ-64). The earlier recording had the label.
- **R7** (hover menu): passed on the local fixture `http://127.0.0.1:8099/hover-fixture.html`. Amazon itself stays blocked by its human-check page, which is never bypassed.
- **R8** (long file list): passed as a safe stop (nothing clicked), not as a self-fix. Real list virtualization could not be reproduced.
- **R3** (window height): the synthetic spacer was used. A shorter window cannot be tested, because the run stops first when the page is not at its normal size.
- **W4** (Google Form): proved only by the thank-you page. The form belongs to another Google account than the saved one, so the Responses tab could not be opened.

Bugs still open (see the log for each entry): EZ-01, EZ-45 (by design, owner), EZ-46, EZ-47, EZ-54 (lost "Changes each run?" press), EZ-56 (column alignment), EZ-59 (not exercised on a step that cannot be undone), EZ-63, EZ-64.

Owner decisions still open: EZ-24a (public page that needs a sign-in check), EZ-32b (tracker rule and 60 s wait), whether a ticked proof option counts as the agreed check (EZ-59), EZ-45.

Data still left by the loop: 20 `QA-EZ-*` repositories in the GitHub account `kndemo9970` (GitHub asked for an email confirmation before it would delete one), about 14 `QA-EZ` responses in the Google Form "QA- Pilot intake" (cannot be deleted by us), and the dev workflows (names are in the log's Cleanup section).

---

## 1. Rules that apply to both parts

These come from the original task prompt and from what the owner decided during the loop.

**Roles**

- The orchestrator (main session) never reads screenshots, large logs or session files. It starts and stops the stack, launches agents one at a time, and keeps the log.
- The loop is test, then fix, then review, then retest (owner, 2026-12-23). Testers run with `model: "sonnet"`; the fixer and the reviewer run with `model: "opus"`.
- **Tester:** at most 3 cases per agent. A round runs one tester per batch of 3, one after another, until every case not yet passed has been tried; then all its bugs go to the fixer at once (owner, 2026-12-23). Writes evidence and the log. Returns one line per case: id, PASS / FAIL / BLOCKED, bug id.
- **Fixer (Opus):** takes the bugs of one round. For each it finds the root cause, writes the cause and the plan into the bug's log entry, then implements the fix with a test that fails first. Before finishing it tries to break its own fix (wrong element, wrong value, a repeated step that cannot be undone). Returns the cause in two lines per bug, files changed, test results, and what to restart.
- **Reviewer (Opus):** reads the fixer's diff and reports only real problems. Retesting waits until it says the change is safe.
- Never run two testers at once. Never run a tester while the fixer is editing. The stack must not change under a test. Restart the stack after every fix (see section 2).

**Method**

1. Round 1: test every case of the level.
2. Fix every FAIL at its root cause in shared code. Never write a rule for one site or one element name. Add a test. Add a FIX.md entry (plain words, per CLAUDE.md). Put new unfixed work in TODO.md.
3. Retest only the failed or blocked cases. Repeat.
4. Final pass: all cases again from a fresh stack start, with no code change during the pass. If code changes mid-pass, the cases run before the change are not counted; run them again.
5. Done only when one complete final pass has no FAIL.

**What counts as a pass**

- *Workflow case:* record it, answer every question, build, test, approve (with an agreed "How can we tell it worked?" check where the app asks), then run 3 times. All 3 runs finish. The result really exists on the site or in the file (check it yourself, never trust "success"). No AI is used during the runs (0 recovery or AI events in the run record). A test that says "passed" but leaves the result incomplete is a FAIL of the check, not a pass (EZ-64).
- *Recovery case:* a passing workflow, then cause the break from the Recovery map, then run again. The run fixes itself in the same run, asks nothing (apart from the normal "Yes, go ahead" before a step that cannot be undone), clicks nothing wrong, and the result is real. If the break did not actually happen, the case is not passed. Slow network and page overrides done through the browser debugging connection are marked SYNTHETIC in the log.

**Never**

- Never type a password, never get past a CAPTCHA, never make a payment. If a site asks for a sign-in, the agent stops and the orchestrator asks the owner.
- No `git commit`, `git push`, branch or worktree. Do not undo uncommitted work. Stop only programs this session started.
- Never read or edit `.env` files. Dev settings live in `conxa-cloud/backend/.env.dev`; `.env` holds production secrets.
- Throwaway accounts and fake data only. Name everything `QA-EZ-...` for Easy and `QA-MD-...` for Medium. List every created item in the log under "Created data". Delete them when the loop ends, and put back every label, field or setting changed on a test site.
- Google Forms: only the owner's own test form; it asks before sending; Approve needs an agreed check.
- A fix that would break a CLAUDE.md invariant, or needs a product decision, is not made: stop and ask the owner.

**Stop and ask the owner when**

- the same bug survives 3 fix rounds,
- a fix needs a product decision or would break an invariant,
- only BLOCKED cases are left,
- a site asks for a sign-in, a code, or access confirmation (GitHub "Confirm access" by email, Salesforce, Jira, Google).

---

## 2. Dev stack recipe (what worked)

- Set `CONXA_DISABLE_VISION_ANCHORS=0`.
- Start: `powershell -NoProfile -File scripts\e2e-up.ps1 > <scratch>\up.out 2>&1` (redirect, never pipe). The last line must read `CDP=<port> backend=200 fixtures=200`. Add `-SkipRuntimeBuild` only when nothing under `runtime/` changed.
- Restart after every fix: runtime or app change means run `e2e-up.ps1` again; a cloud or `conxa_core` change means restart the backend. The CDP port changes at each start; read it from the last line of `up.out`.
- Drive the app with `docs/archive/testing-history/tools/studio_driver.mjs <port> <cmd>`. `docs/archive/testing-history/tools/tailmain.mjs <cdp>` prints the end of the chat text. Recording with a real mouse uses `rec.mjs` (`PX0=765 PY0=150 OSK=1.27`, `osinput.ps1 focus`).
- Run the tests before and after a fix: `cd conxa-cloud && SKILL_DATABASE_URL= pytest -q -n auto tests` and `cd runtime && npm test` (about 8 minutes; redirect its output to a file). Under load a few timing tests fail and pass when re-run alone; list them, never weaken them. Electron: `cd conxa-builder/electron && npm test`. Renderer type check when the renderer changed.
- The dev account holds a read-only copy of the owner's sign-ins (GitHub, Jira, Salesforce, Google). They can expire; when they do the owner signs in again under "My applications" while no tester is running (a tester using the real mouse clashes with a person signing in).

**Tester facts that saved time**

- The Studio window should sit at screen x=160, y=0 (restore it from maximized first). It can hide behind the owner's editor; set it topmost for real clicks, then undo that.
- "New workflow": press New workflow, type the name, press `button[aria-label=Send]`, then the first "Operations" button (there are two).
- "Capture a table or list" needs the real mouse. To include a Read/Borrow-style link-button column, press one such button inside a row while picking the list (EZ-53 fix).
- "Yes, go ahead" button text carries a sub-label: match it with `startsWith`. Press "Run now" once. One run per shell call (120 s limit). A "Run ..." chat message works only from `#/chat`.
- Kill any earlier CDP injector or watcher script before starting a new one; they keep injecting into later run pages.
- Do not take `page.screenshot` of a run page during a run (it trips the page-size guard).
- On Salesforce Lightning use Playwright locators (shadow DOM).
- Jira REST (list or delete tickets and spaces) works from a recording-browser page that is open on atlassian.net. `scratchpad\jspace.mjs` did this.

---

## 3. Part A: close Easy

Do these in order. Between steps restart the stack.

1. **Owner decisions first** (one short question each, ask in a batch): EZ-24a, EZ-32b, ticked proof options (EZ-59), EZ-45. Do not guess them.
2. **Fixers** (one at a time, on Opus):
   - EZ-64: a test that says "passed" while the recorded label is missing. The check must cover every field the person set, not only the title.
   - EZ-59: retest on a workflow whose Create step is judged "cannot be undone" (a GitHub issue or the Google Form): a tick-only answer to "How can we tell it worked?" is refused up front with a plain message; typed words are accepted.
   - EZ-54: the lost "Changes each run?" press for a ticket title (reproduce first; it needs the live app).
   - EZ-46, EZ-47, EZ-56, EZ-63: fix when small and safe; otherwise leave them in TODO.md with a reason.
3. **Close the data left behind:** ask the owner to confirm GitHub access (email) once, then have a tester delete the 20 `QA-EZ-*` repositories; the owner removes the Google Form responses by hand (Responses tab).
4. **Clean final pass.** Fresh stack, no code change during the pass. Six testers, three cases each, one after another:
   - W1, W2, W3; W4, W5, W6; W7, W8, W9; R1, R2, R3; R4, R5, R6; R7, R8, R9.
   - Re-record each workflow from scratch (`QA-EZ-F2-W#`, `QA-EZ-F2-R#`) so no old build hides a fault. Recovery cases may reuse the passing workflow recorded in this same pass.
   - Where a case could only pass in a weaker form (section 0), try the real thing again once (R7 on Amazon only if it does not show a human check; R8 virtualization; W4 Responses tab if the owner can open it). If it still cannot be done, record it as a named limit in the report. Do not hide it.
5. **Closing.** If any case fails, fix and retest it, then repeat step 4 from a fresh stack. Easy is closed only when one complete pass shows no FAIL. Then clean up all `QA-EZ` data, rotate FIX.md, move finished TODO items to Done.md, and write the report (section 5).

---

## 4. Part B: the Medium level

Start only after Easy is closed or the owner says to go on. Same roles, rules, method and stack recipe as above. Use the names `QA-MD-...`, the log `docs/archive/testing-history/18-MEDIUM-DEV-LOOP-LOG.md` and the evidence folder `docs/testing/evidence/MD-DEV/` (create them from the Easy log's layout: case table, bug entries `MD-01...`, created data list, sign-ins, stack notes). Take the briefs from the Easy loop (`tester-brief.md` and `fixer-brief.md` style: rules, "latest facts", return format) and update the case ids.

### 4.1 The 18 Medium cases

Workflow cases (rows `M1`, `M2`, `M3` of `docs/testing/Workflow-Complexity-Map.md`; the three examples of each row are the three cases):

| Case | Task | Site | Sign-in |
|---|---|---|---|
| MW1a | Pick two cities and a date, read the cheapest fare | Google Flights | none |
| MW1b | Create an event with the date and time pickers and guest suggestions (invite nobody) | Google Calendar | Google |
| MW1c | Set a date range and dependent filters, export the report | Google Analytics demo account | Google |
| MW2a | Find one issue by title across many pages of a big repository, copy its number | GitHub, large public repository | none |
| MW2b | Find an account in a list, open it in a new tab, copy one field | Salesforce Developer org | Salesforce |
| MW2c | Find the message from one sender in a long inbox, download its attachment (seed about 100 messages first) | Gmail | Google |
| MW3a | Create one issue for every row of a spreadsheet | GitHub, test repository | GitHub |
| MW3b | Create one lead for every row of a spreadsheet | Salesforce Developer org | Salesforce |
| MW3c | Read the star count of every repository in a list | GitHub, public pages | none |

Recovery cases (rows `M1`, `M2`, `M3` of `docs/testing/Recovery-Complexity-Map.md`):

| Case | Break | How to cause it | Site |
|---|---|---|---|
| MR1a | The question "Your name" becomes "Your full name" | Admin change: edit the question | Google Forms |
| MR1b | The field "Phone" becomes "Phone number" | Admin change: Setup, Object Manager, rename the label | Salesforce |
| MR1c | The custom field "Story points" becomes "Story point estimate" | Admin change: rename it in Jira settings | Jira Cloud |
| MR2a | The option "Yes, definitely" becomes "Yes, absolutely" | Admin change: edit the option | Google Forms |
| MR2b | The stage "Prospecting" becomes "Prospecting (new)" | Admin change: edit the picklist value | Salesforce |
| MR2c | The label "good first issue" becomes "good-first-issue" during an unwatched run | Admin change: rename the label, then run on a schedule | GitHub |
| MR3a | The session ends in the middle of a run | Browser control: delete the site's cookies while it runs | GitHub |
| MR3b | The session ends after a short idle | Admin change: shortest session timeout in Setup, Session Settings | Salesforce |
| MR3c | The person is signed out by another tab | Browser control: sign out in a second tab | Google |

What "pass" means for the Medium recovery rows differs from Easy. Read the table's "What the tool does" column before each case:

- **MR1, MR2:** the tool finds a near match; when unsure, a watched run asks with the candidates and "None of these", and a run nobody watches stops. A near match below score 0.90 is never clicked unasked. For an unwatched run the correct result is a clean stop and an alert, not a guess. Check both: the watched run asks the right question, the unwatched run stops with nothing clicked.
- **MR3:** the run fails fast on the sign-in page, the person signs in (the tester stops and asks the owner), then the run starts again. The tester never signs in.
- A change to a test site (renamed question, field, option, label, picklist value, session timeout) is put back at the end of the case and listed under "Created data / changes made".

### 4.2 Extra rules for Medium

- **Lists (MW3a, MW3b, MW3c).** Check the list rules in CLAUDE.md: every row is checked before the first one runs; a row is written to its journal before it runs and never runs twice; a "confirm before" step asks one yes before the first row, naming the step and the row count. Use a small spreadsheet (3 to 5 rows, fake data) and put one deliberately bad row in it to confirm that one bad row does not spoil the rest. Verify each created issue or lead on the site, and that no row ran twice.
- **Salesforce leads and GitHub issues** are real records in the owner's accounts: create few, name them `QA-MD-...`, and delete them at the end.
- **Google Flights and Google Analytics demo:** read-only; nothing to delete. Google Calendar: invite nobody; delete the event afterward.
- **Gmail (MW2c):** needs a seeded inbox of about 100 messages. Seeding sends real mail, so ask the owner before sending anything, and use a throwaway sender. If seeding cannot be done safely, mark the case BLOCKED with the reason, do not fake it.
- **Dates, suggestions and calendars (MW1):** the check for each step must really answer differently if the step did nothing (the proof rule in CLAUDE.md). Typed-words checks are acceptable for a step that cannot be undone.
- **Anything that asks for a code, a password, a device check or a CAPTCHA:** stop and ask the owner.

### 4.3 Order of work

1. Create the log, evidence folder and briefs. Start the stack. Ask the owner for the sign-ins needed (Google, GitHub, Jira, Salesforce) before round 1, in one message, and have them sign in while no tester runs.
2. Round 1: testers in this order (3 cases each): MW1a, MW1b, MW1c; MW2a, MW2b, MW2c; MW3a, MW3b, MW3c; MR1a, MR1b, MR1c; MR2a, MR2b, MR2c; MR3a, MR3b, MR3c.
3. Fix (Opus), review (Opus), restart, retest only failures (Sonnet). Repeat. Apply the stop rules.
4. Clean final pass of all 18 on a fresh stack, no code change during it.
5. Cleanup of every `QA-MD` item and every changed site setting, then the report.

---

## 5. Final report (both parts)

A table of every case with its result and any caveat; bugs found and fixed (ids and one line each); what is open or blocked and why; test counts (cloud, runtime, Electron) and which timing tests failed only under load; what was left behind and why; owner decisions still needed. State plainly that this is a dev run of a few tries per case and not a measured reliability number.

Also tell the owner, every time, that `conxa-cloud/backend/.env` holds production secrets, and that the production database password from the first chat should be changed in Render.
