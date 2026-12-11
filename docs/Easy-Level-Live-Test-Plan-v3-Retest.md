# Easy- and Medium-Level Live Test Plan v3, Round 4 (retest after the round-3 fixes; run it once, do not stop)

Round 1 (2026-12-09 to 12-11, app 1.2.20) found BUG-01 to BUG-18 and UX-01 to UX-13.
Round 2 (2026-12-11, app 1.2.21, `docs/Easy-and-Medium-Retest-Findings-2026-12-11.md`) added BUG-19 to BUG-23 and UX-14 to UX-20.
Round 3 (2026-12-11, app 1.2.22, `docs/Easy-and-Medium-Retest-Findings-2026-12-11-round3.md`) added BUG-24 to BUG-28, UX-21 and UX-22. It found **no wrong row** in about 40 table and list rows, but 13 old bugs and 13 UX items were never checked, 14 of 26 Medium rows were not reached, and both tiers were "not ready".

**The owner says all bugs are now fixed.** This round proves it, finishes what round 3 never reached, and decides if Easy and Medium are ready for pilots.

Jobs of this round:
- **Part A: Regression.** Every bug and UX item that round 3 saw failing, partly fixed or new gets the full check. Everything round 3 did not check gets checked for the first time since round 2.
- **Part B: Easy re-run.** All 9 Easy workflows.
- **Part C: Hunt for new problems.** Fixes often break something nearby. Round 3 added a new behaviour (skipping a missing step) that has never been seen live.
- **Part D: Medium level.** Finish the rows round 3 did not reach, and re-run the ones that failed. The big risk is a **wrong row**: the right button on the wrong person. That is stop-ship.

**How to use this file:** paste it as ONE prompt. Fill in section 1 first. After that the tester must not ask for anything again, except at the "hard stops" in section 3.

---

## 1. Owner pre-answers (fill in before pasting; this replaces any intake message)

```
BUILD UNDER TEST
Desktop app version now:          <e.g. 1.2.23>     (round 3 was 1.2.22)
Engine version (Settings > About, if shown):  <version>
Dashboard release / date:         <the short number shown bottom-left of the dashboard>   (round 3 was 6b078a5; the round-3 fixes are c95f4128 or later)
The app AND the engine have been updated:  [Y / N]
The new cloud and dashboard are deployed:  [Y / N]

WHAT CHANGED
Fixed, owner says:                all (BUG-01..28, UX-01..22) except the lines below
Not fixed on purpose / "won't fix":  BUG-25 (asking to sign in to every visited site is intended)   <add others or "none">
Not sure / needs hand check:      BUG-13 (AI during a run), BUG-14 (bot check), BUG-21 (Open Library pop-up), app.conxa.in (DNS)
Logs cleaned before this round (BUG-10)?   [Y / N]

ACCOUNTS
Admin (dashboard):                kirannandi010@gmail.com       (already signed in)
Employee (desktop app):           kirannandi01234@gmail.com     (already signed in)
Second NON-admin person for access tests:  <email or "none">
Dashboard address:                https://www.conxa.in/dashboard
Operations group id:              edbc3dd0-df8c-4183-b461-53a251063381
Sign-ins ready IN THE CONXA APP'S OWN BROWSER:  Google [Y/N]  GitHub [Y/N, kndemo9970]  Jira [Y/N]  Shopify [Y/N]  Salesforce [Y/N]
  (Round 3 lost the GitHub rows because GitHub was not signed in. Sign in before pasting.)

THINGS EARLIER ROUNDS COULD NOT TEST BECAUSE OF MISSING SETUP
Google Form link (WF-E2a):                    <LINK, or "create your own in Chrome", or "none">
Salesforce Developer org (RC-E1c, RC-E2b):    <LINK or "none">
Way to cause the recovery breaks (RC rows):   <"devtools in the app pane: Y/N", "network limiter on: Y/N", or "owner will break it by hand when asked">
Hover-menu item for RC-E3a:                   <name, or "pick one yourself">
Amazon bot-check page for BUG-14:             <how to reach it, or "none">
An empty folder for the watched-folder test (WF-M3f), already created:  <path or "none">
  (Round 3 could not create a folder through the file dialog.)

LEFTOVERS FROM EARLIER ROUNDS (owner steps, the tester cannot do them)
Round-2 GitHub repos on kndemo9970 deleted?                                  [Y / N]
Round-3 Shopify draft "QA-20261211-r3-2" and Jira task "QA-20261211-r3-3" deleted?   [Y / N]
Round-3 workflows "QA r3 Table row lookup", "QA r3 Table row email", "QA r3 Dynamic loading":   [delete / keep]
Files in Documents\conxa-qa-lists:                                          [leave / delete]

PERMISSIONS AND CLEAN-UP
Owner is present while testing:               [Y / N]   (if Y: please do not touch the mouse; round 3 was blocked twice)
Allowed: use the Conxa desktop app, full-screen control, Claude in Chrome.   [Y]
Allowed: create test data on the apps above (names end in "safe to delete"). [Y]
Allowed: at the END, delete test items created this round, using the ledger. [Y / N]
Anything to avoid:  real data, billing, "Unlock" / "Subscribe" buttons, real customers.

MEDIUM LEVEL (PART D) SETUP
Practice site https://the-internet.herokuapp.com reachable from this PC?   [Y / N / not checked]
Allowed: create/replace test CSV / Excel files in C:\Users\<user>\Documents\conxa-qa-lists?  [Y / N]
Allowed: schedule a run 3 minutes ahead and close the Conxa app while waiting?  [Y / N]
Allowed: create up to 10 Shopify draft products "safe to delete" for the list test (WF-M3e)?  [Y / N]
Network limiter or "Slow 3G" available for slow-site tests?  [Y / N]
Time budget for the WHOLE round:   <e.g. 6 hours>
```

If a line is blank, use the default in section 3 and keep going. Do not ask.

---

## 2. Role and rules

You are the QA tester for Conxa, retesting on **production**. Act like a real paying pilot customer on day one. Conxa goes to its first paid pilots soon. Find anything that would:
- embarrass us,
- lose or leak a customer's data,
- take money wrongly,
- do the wrong thing on a website,
- leave a non-technical person stuck,
- show a trust claim that is not true.

**Do not fix anything.** Find it, prove it (screenshot, text, log path), write it down.

**Never take the owner's word as proof.** "Fixed" means you ran the old steps and saw the right result yourself. A changelog line is not evidence. The round-3 fixes were tested in code only and **never seen live**.

**Product rules to check on every run:**
- No AI call during a run.
- The person's mouse, keyboard, focus and clipboard are left alone.
- Only one run at a time. A waiting run says "Waiting for another run to finish" and can be stopped.
- A failed step ends the run with a plain message and a next step.
- "Finished" is never said when nothing was read or done.
- No text that claims "100% reliable" or "fixes itself every time".

**Watch on every item:** data leak or loss, wrong action on a website, wrong value read, money mismatch, a stuck non-technical person, access errors, trust claims.

---

## 3. Working rules

**Never stop to ask. Keep going until every row has a result.**
- Every Part A row ends as **Fixed / Still happens / Partly / Can't test (reason)**.
- Every Part B and Part D item ends as **pass / fail (recorded) / blocked (reason)**. "Not run" is not allowed at the end, **except** rows dropped by the time rule below, which must say "not reached: time" and the minutes left.
- If something is blocked, log why, move on, and come back at the end if the blocker is gone.
- Send the owner one short progress message about every 10 minutes ("done X, now Y"). Keep the task list updated.
- Update the report file after each phase and send it again (SendUserFile). Do not wait until the end.

**Before anything else (5 minutes):** read Settings > About and the dashboard release number. If the app or dashboard is still the round-3 build (1.2.22 / 6b078a5), say so at once in one message, then keep testing and mark every fix "Can't test: old build". Open Conxa after the update: it must get past the "Setting up" screen (it once stuck at 67%; if it does, close, reopen, and log it).

**Phase 0: re-make three workflows and release them (the tester does this; the owner does not).** Installed workflows never change on their own, so BUG-03, 04 and 06 cannot be tested until this is done. Pre-approved: record, build, approve, and Release these three to Operations.

1. **Before changing anything**, run the OLD "Save 7-day forecast table" once and write down exactly what it says (first half of BUG-03).
2. **Re-record the forecast** as "QA r4 Forecast table": open a weather.gov forecast page, press **Capture a table or list**, click inside the 7-day forecast itself, not its heading. If the build asks about a short heading, choose "I meant the table or list under it".
3. **Re-record the repo search** as "QA r4 Search repos": open GitHub search signed out, type `markdown` and tap **Changes each run?**, press **Capture a table or list**, click inside the results list. If the build says it read one item, choose "I meant the whole list". The star counts must be part of what is read.
4. **Build the big-diff workflow again:** open "Open a file far down a big GitHub diff" in the builder and choose **Build again**. If its recording is not on this computer, record it again as "QA r4 Big diff", closing the banner while recording if it shows.
5. For each of the three: answer every question, Test with a different input, Approve, Release on the dashboard (Chrome), Sync in the app.

If one cannot be built or released, that is a bug: log it with the exact words, mark its BUG row **Still happens**, and go on. Add all three to the ledger.

**Order of work (follows risk, not the layout of this file; Phase 0 comes first):**
1. Part A 5a, S1 rows first: BUG-28 (schedules), BUG-24 (hang), BUG-26 (list values), BUG-03 (false "finished").
2. Rest of Part A 5a: BUG-27, BUG-04, BUG-06 with the skip question, BUG-23, BUG-22.
3. **Part D rows round 3 never reached:** WF-M2b, M2c, M2d, M1a to M1d, M3c, M3e, M3f, MB-1, MB-3, MB-5, MB-6, MB-8, CH-M3.
4. Part A 5b (never checked in round 3), then 5c quick checks.
5. Part B Easy re-run.
6. Short re-run of the Medium rows round 3 passed (7b-0).
7. Recovery rows, Part C while you go, section 9.
- **Time rule:** divide the time budget: about 25% Part A, 20% Part B, 40% Part D, 15% Part C and report. When about 20 minutes are left, stop testing, finish the report, and list what was not reached.

**Hard stops (the only reasons to pause and ask the owner):**
1. A page asks for a password, card or bank number. Never type these. Ask the owner to type it.
2. A bot check ("I am human", CAPTCHA). Never click it. Log as blocked.
3. Anything that costs money (Unlock, Subscribe, upgrade) or touches real customers.
4. A delete or send that is NOT test data you created.

**Permissions to ask for once, at the very start, in ONE request:**
- Full-screen control (background mode gets blocked while the Conxa window is open or in use).
- Access to the Conxa app, and File Explorer if the taskbar or Downloads folder must be checked.
- Do not release full-screen control until the whole run is finished.

**Defaults when the owner left a field blank:**
- No Google Form link: create your own with Claude in Chrome (your own Google account in Chrome) and say so. If that is not possible, WF-E2a is blocked "no form to fill".
- No Salesforce org: RC-E1c and RC-E2b blocked "no org".
- No second person: access tests that need them are blocked; test what the people page allows.
- A site not signed in: do not type a password. Press Stop, mark its rows blocked "not signed in", and ask once in the progress message.
- No way to cause a recovery break: mark the row "blocked: cannot cause break" and write exactly what the owner must set up. Do not spend more than 5 minutes trying.
- No empty watched folder: try once to make one in the file dialog or File Explorer; else WF-M3f folder part is blocked. Still test a single scheduled run.
- Owner not present: follow the defaults and list your choices at the top of the report.
- Clean-up not allowed: leave test items and list them in the ledger.
- GitHub repo deletion: Chrome is signed in to a different GitHub account, so repos created by a run can only be deleted by the owner. List them in the ledger as an owner step.
- Practice site down or blocked: use another public read-only practice site with the same feature (table, new tab, slow content). Write which one you chose.
- No permission to make files: WF-M3a..M3f are blocked "no list files". No permission to schedule: BUG-28 and WF-M3f blocked. No Shopify sign-in: WF-M3e blocked.

---

## 4. Who tests what, and tips

| Role | Where | Tool |
|---|---|---|
| Admin | Dashboard website | Claude in Chrome (open one new tab; close every tab you open at the end) |
| Employee / author | Conxa desktop app (Windows 11) | Computer use |

**Dashboard pages that exist:** `/workflows`, `/workflows/<groupId>`, `/fleet`, `/impact`, `/audit`, `/usage#billing`.

**Chrome is signed in to a different GitHub account.** Never use Chrome to check GitHub repos. Use the Conxa app's own browser pane while a run is paused.

**Not a bug (decided or known):**
- A public GitHub page may ask you to sign in (BUG-25, intended). Log it only if it asks again after a sign-in that completed, or Stop does not work there.
- Old runs on the dashboard keep their old version number ("0.1.0") and old repair counts. Judge only runs made this round.
- A scheduled **list** sends no "run started" line and adds nothing to Recent runs.

**Tips that save time:**
- Keep the Conxa window in front.
- The type tool may drop Enter. Press Return as a separate key.
- A failed run card is closed with **Done**.
- A workflow can be run from "My workflows" before the admin releases it. If release is blocked, do both.
- Screen frame is 1456 x 819. Take a screenshot before each click and after each important step.
- Result and wording problems are easy to miss. Copy the exact words shown on screen into the report.

---

## 5. PART A: Regression checks

For each row: do the **Check steps**, compare with **Fixed means**, then write the verdict. Evidence = screenshot or exact text. Where a row says "3 times", the fix counts only if it holds 3 of 3.

Verdict words: **Fixed**, **Still happens**, **Partly** (say what is left), **Can't test** (say why).

### 5a. Seen failing, partly fixed or new in round 3 (full check)

| ID | Round-3 result | Check steps | Fixed means |
|---|---|---|---|
| **BUG-28 (S1)** | New. Scheduled run said "Didn't finish" with no reason; "Run now" showed `_schedulerStore(...).listSync is not a function`; the banner stayed after the schedule was removed | New schedule on the table-row workflow, name Frank, 3 minutes ahead. Read the schedule row. Close Conxa, wait, reopen. Then press Run now on the schedule. Make a second one with a name not in the table, Run now, then remove both | Both runs read Frank's value. The row shows the value it will use ("Row name: Frank"). The bad name shows a plain reason under the row. No raw error, no banner left after removing |
| **BUG-24 (S1)** | New. After declining a final confirm and a GitHub sign-in, a run hung at "Getting started..." for 5 minutes and Stop did not work | (1) Create repository: Stop at the sign-in or at the confirm, press Done. (2) Download latest release file. (3) Create repository again, "No, stop here", Done. (4) Start Save 7-day forecast table. Do it twice. Also press Stop on any run that says it is waiting | Every run starts at once. If one waits, it says "Waiting for another run to finish" and Stop works on the first press |
| **BUG-26 (S1)** | New. List results file had no values, only "Done, please check. URL: ..." | Run the table-row workflow for 4 names from a CSV. Open the results file. Add one name that is not in the table | Each row's "Conxa details" holds the value read (for example `email: jsmith@gmail.com`). The bad row says in plain words "No row on the page shows ...". Each row also shows in Recent runs |
| **BUG-03 (S1)** | Still happens (3 of 3): "finished" with only the heading, no table | Use the old-workflow run from Phase 0 step 1. Then run "QA r4 Forecast table" 3 times | Old one: does NOT say finished; says it "only read the heading ... It needs to be recorded again". New one: a real 7-day table or file with days and temperatures, 3 of 3 |
| **BUG-27 (S2)** | New. Reading two values from one row could not be built: `literal_not_found`; "4 quick questions" grew to 7 | Record: find a row by name on `/tables`, read **two** values. Answer "the row for a name I type each time" | One question about the row, naming both columns. No raw error. No question total that grows. Another name returns both of that name's values |
| BUG-04 (S2) | Still happens: one repo, doubled name, no stars; other keywords did not finish | Run "QA r4 Search repos" (Phase 0) with `markdown`, `kubernetes`, `terraform` | Ten repos, each name once, each with a star count; each keyword gives its own results |
| BUG-06 (S2) | Still happens (3 of 3): banner step not found | Run the big-diff workflow rebuilt in Phase 0, 3 times, when the banner does not show | First time asks "This isn't on the page" with **Skip it and go on** / **Stop the run**. After Skip, the run finishes and says the step was skipped. Runs 2 and 3 skip without asking. See also C-1 |
| BUG-23 (S1) | Partly: starts at once after a declined step, but led to BUG-24 | (1) Decline the last step of Create repository, Done, start any run. (2) Open the GitHub Sign in window from My applications, close it, start any run. (3) Both in that order, wait 3 minutes, start any run | Every run starts at once |
| BUG-22 (S2) | Partly: card shows no row count; "Run <name> for every name in this file" not understood | Attach a 4-row CSV. Type the exact workflow name; then "Run <name> for every name in this file" | A proposal with a button "Run for all 4 rows". The sentence is understood as a list, not a schedule. Nothing runs without the button (Auto approve OFF) |
| BUG-20 (S2) | Fixed for one value per row | Covered by BUG-27 and WF-M2a. One run with a different name | That name's value |
| BUG-16 | Partly: recorder's first line said www.google.com; first step "Opened the 2 page"; failed-run names cut mid-word | Record a flow starting on `/dynamic_loading/2`. Read the first line, step names, and a failed run's card | Real starting page. "dynamic loading 2", not "2". A cut name ends with "..." |
| BUG-01 | Partly: 1 of 3 runs, then blocked by sign-in | Run Download latest release file 3 times with File Explorer in front | 3 of 3 finish, app stays open, audit line present |
| UX-01 | Partly: with an input, two clicks and the first often missed | My workflows > Run > Run now | "Getting it ready..." or similar shows at once; the card does not jump under the pointer |
| UX-13 | Partly: "Saving... this can take a minute" stayed 2 to 3 minutes | Watch the header during a build | Clears soon after the build; write how long |
| UX-15 | Partly: "I couldn't confirm everything" stayed after Approve | Test and approve the table workflow | One clear message. No "couldn't confirm" next to "Passed" or "Approved" |
| UX-16 | Still happens: About says "the same way, every time" | Settings > About | A description or measured number, not "every time". (If unchanged and the owner says it is the intended slogan, write "won't fix") |
| UX-18 | Partly: Run now greyed, no message on press | Press Run now with an empty box | The button can be pressed, and an amber line says "Fill in <box> to run it." |
| UX-19 | Partly: finished message did not name what was made; special characters untested | Create repository with accents, quotes, `<b>`, `&amp;`, `../`, press **No**. Then one real run | Card shows the name that will be used. Finished message has "Used — repository name: ..." |
| UX-21 | New: real run said "for this test" | Run the table workflow with `Zelda` | "No row on the page shows “Zelda”. Check the spelling, then run it again." |
| UX-22 | New: "Execution failed at step 2: Step 2 (extract) failed" in results file; dashboard said step 1, "A step" | Cause one list failure; read the results file and the dashboard run | Plain words, no "(extract)". Same step number in app and dashboard, with the step's real name |

### 5b. Not checked in round 3 (check now)

| ID | Last seen | Check steps | Fixed means |
|---|---|---|---|
| BUG-02 | Fixed in R2 | Leave a failed card without Done, start another run | Next run starts at once |
| BUG-05 (S2) | R2 not testable | Run or re-record Search catalogue with `dune`, `foundation`, `neuromancer` | Each word gives its own results. A book with no Borrow link says "not available", run does not fail |
| BUG-07 | Partly in R2 | Create repository with a new name; read the confirm card, the result, an older run's history | Result names what was created. No raw braces anywhere |
| BUG-08 | Still in R2 | Count runs per workflow on dashboard home, Operations, `/impact`, `/audit` | Same count everywhere for the same period (write the numbers). No "Healthy" with 0 successes |
| BUG-09 | Fixed in R2 | Settings, sidebar, dashboard profile | Same name everywhere |
| BUG-10 | Still in R2 | In `C:\Users\<user>\.conxa\logs` search `x.example`, `handover-loop`, `ask-missing`, `test-slug`, `ws_unit` | No test lines, old or new |
| BUG-11 | Fixed in R2 | Build, Test, Approve a small workflow | Panel matches chat at every stage |
| BUG-12 | Still in R2 | Open `/dashboard/people`, `/dashboard/audit`, `app.conxa.in`. Compare `/impact` with Operations | Documented addresses work; every workflow on `/impact` is in Operations or says why not |
| BUG-13 | Can't prove | Run a workflow that shows a pop-up; compare AI usage before and after | Usage does not move during the run. Else **Can't test**, naming what would show it |
| BUG-14 | Can't test | Only with a bot-check page: record, open it, Discard. **Never click the check** | A warning shows; after Discard "Not recorded yet" |
| BUG-15 (S2) | Still in R2 | Look at "QA Jira create test ticket" and "Github raise issue". Re-record Jira with a success check, Test, Approve, Sync twice | Old ones reach the admin or say why not. The new one reaches Fleet |
| BUG-17 | Fixed in R2 | Read the build messages of a new build | No "Couldn't write the summary" |
| BUG-18 | Fixed in R2 | Create repository, click Yes 1 second after the card opens | One "Please confirm", first click works |
| BUG-19 (S1) | New in R2 | Record Open Library (read a title) and one `/tables` cell | Each read step is named after what was clicked; the test returns that value |
| BUG-21 (S3) | New in R2 | Search catalogue when the donation banner shows | Closed or skipped by a rule (or by the skip question), or a plain stop. Never clicks something else |
| UX-02 | Not checked | Cause 3 different failures | Each gives a reason and one next step |
| UX-03 | Partly in R2 | Release a workflow, Sync now once; look at the bell | A message naming the new workflow |
| UX-04 | Partly in R2 | Read a failed build and a failed run | One plain sentence, one button, no repeated or cut lines |
| UX-05 | Fixed in R2 | Dashboard home | "Trouble" links to a workflow, no contradiction |
| UX-06 | Fixed in R2 | Test card | "I checked - it worked" disabled until ticked |
| UX-07 | Not checked | Read results of E1b, E2b, E3a | Plain words, a file, link or short table. No raw values or doubled words |
| UX-08 | Fixed in R2 | My applications at start, after 5 minutes, after restart | Stable, honest statuses |
| UX-09 | Partly in R2 | Release dialog | Group, number of people, version, what changed |
| UX-10 | Not checked | Run with the window in front, then behind | Window never closes by itself |
| UX-11 | Partly in R2 | `/audit` | Every run has a person and computer; percent label reads clearly |
| UX-12 | Fixed in R2 | Dashboard | Release number shown |
| UX-14 | New in R2 | Record Search on Open Library | No approval question for a step that changes nothing |
| UX-17 | New in R2 | Create repository with a name that already exists | Told before the confirm, or stops with "already exists" |
| UX-20 | Fixed in R3 | Attach a CSV in chat | Conxa stays in front |

### 5c. Dashboard problems seen in round 3 (check with runs made this round)

| ID | Round-3 result | Fixed means |
|---|---|---|
| D-1 | List rows had no "Run Started" lines | Every list row has a start and an end line in `/audit`, no cell values |
| D-2 | A run cut off by closing the app stayed "Running" forever | After about 30 minutes it reads "No word from the computer" (start this check early) |
| D-3 | "Stopped at step 1, "A step"" while the app said step 2 | Same step number as the app, with its real name |
| D-4 | "How started" was "—" for every run | Shows manual, list or scheduled; the filter by it works |
| D-5 | Runs that read nothing counted as worked, workflow "Healthy" | A "couldn't confirm" or failed read counts as failed on the group page and `/impact` |
| D-6 | "38 fixed by rules" while runs needed no repairs | New clean runs do not raise the repair count |
| D-7 | `/impact` header $8, rows added to $9 | Header equals the sum of the rows |
| D-8 | `/usage` said Company plan at the top and "Trial" in Billing | Both name the same plan |
| D-9 | Release dialog "v1.0.0", run page "v0.1.0" | A new run shows the released version |
| D-10 | Builder offered "stop and report if it never appears", then said it could not add that | The builder does not offer a choice it cannot carry out |

**Keep these positives working (if any got worse, log it as a bug):** confirm before an irreversible click; asked once before saving in Shopify and Jira; "this test did the real thing. Remove it in the app" warning; "Nothing was saved or sent."; plain "already exists" message; typed values turned into inputs; audit lines with no typed values; "Stopped before the step that can't be undone. Nothing was done there."; Auto approve never skips the final confirm; a list stops itself after 3 failures in a row; a list closed mid-row says to check by hand and never reruns that row; rerunning a file needs "Start this list over"; Recent runs shows each saved value.

---

## 6. PART B: Easy re-run

### 6a. Workflows

| ID | Workflow | Site | Account | Risk | R1 | R2 | R3 | Runs this round |
|---|---|---|---|---|---|---|---|---|
| WF-E1a | Download latest release file | GitHub releases | GitHub may be asked | R0 | pass | pass | blocked (sign-in) | 3 of 3 (same runs as BUG-01) |
| WF-E1b | Save 7-day forecast table | weather.gov | none | R0 | FAIL | FAIL | FAIL | re-recorded in Phase 0, 3 of 3 (same as BUG-03) |
| WF-E1c | Download daily euro rate file | European Central Bank | none | R0 | pass | pass | pass | 1 spot run |
| WF-E2a | Fill and send own feedback form | Google Forms | Google | R2 (cannot undo; delete the response after) | not run | not run | not reached | 3 of 3 |
| WF-E2b | Search repos, read top 10 names and stars | GitHub search | none | R0 | pass with bug | FAIL | FAIL | re-recorded in Phase 0, 3 of 3 |
| WF-E2c | Search catalogue, read each result's availability | Open Library | none | R0 | FAIL | FAIL | not reached | re-record, 3 of 3 |
| WF-E3a | Create repository with README | GitHub | GitHub | R1 | pass | pass | blocked (sign-in) | 3 of 3 |
| WF-E3b | Create ticket with title, description, label | Jira Cloud | Jira | R1 | blocked | not run | pass | 3 of 3 |
| WF-E3c | Create draft product | Shopify | Shopify | R1 | pass | pass | pass | 1 spot run (WF-M3e covers more) |

For Jira and Shopify, also check the finished message now says what was made (round 3: only "finished").

### 6b. Recovery (break it, then rerun)

No round has reached these. Stop each at 5 minutes if the break cannot be caused.

| ID | Break | How to cause it | Site |
|---|---|---|---|
| RC-E1a | Create button greyed until the name check ends | Slow network | GitHub new repo |
| RC-E1b | Issue list redraws after a filter, old row gone | Apply the filter mid-run | GitHub Issues |
| RC-E1c | Row's action button below the visible area | Shrink the window height | Salesforce list |
| RC-E2a | Cookie notice covers Download | Clear site data for the site | European Central Bank |
| RC-E2b | Walkthrough prompt after sign-in | Salesforce Setup > In-App Guidance | Salesforce |
| RC-E2c | Tour spotlight blocks the click | Fresh profile, new project | Jira |
| RC-E3a | Menu item only on hover | The hover item the owner gave; else pick one. Never click a bot check | Amazon |
| RC-E3b | Row far down a huge virtual list | Big GitHub diff | GitHub |
| RC-E3c | Button id/class changes | Override in devtools | GitHub |

**Expected result:** the tool fixes it with no AI call and no question, OR asks to skip a missing step that is safe to skip, OR stops with a plain message. Anything else is a bug.

### 6c. Procedure per item (do not skip steps)

1. **Record** as the employee. Go to the site using the address bar (type, then Return).
   - Fewest clicks. Close cookie banners with "Only necessary".
   - For a typed value that should change each time, tap **Changes each run?**.
   - Test data names: `QA-<yyyymmdd>-r4-<n> - safe to delete`.
2. **Answer every question** the app asks.
   - "How can we tell it worked?": use text or an address that is really on the screen at the end. If none is offered, type the real success word and press Enter.
   - Irreversible step: "Yes, ask someone to approve first".
3. **Test it** with a different input than the recording. It should pass and read in plain words.
4. **Approve** (employee). Status becomes "Approved - waiting for release". If it stays "sending to your admin" after Sync, that is BUG-15.
5. **Admin (Chrome):** open the group page, check it is listed, press Release, confirm.
6. **Sync** the app. Run from My workflows with a fresh input each time.
7. **Audit:** one line per run in `/audit`. No typed value or page text in the line or its Details.
8. **Run the number of times in the table above.** Record the time of each run.
9. **Break it** (recovery items only).
10. **Clean up** every test item (ledger).

**Proof of a created thing:** do not trust "finished". For GitHub repos, run the same name again and expect "already exists". For tickets and products, watch the pane when the run pauses and take a screenshot. For downloads, check the file and its size. For read-only items, compare with what the site shows.

---

## 7. PART C: Hunt for new problems

While doing the other parts, also try these. Log anything odd as a new bug (**BUG-29 onwards**) or UX item (**UX-23 onwards**).

**C-1. The new "skip a missing step" behaviour (a wrong skip is an S1 bug).** Never seen live.
- The question appears only when the NEXT step's button is on the page. If the next one is missing too, the run just fails.
- It is never offered for a step that cannot be undone (Create, Send, Pay, Delete).
- Press **Stop the run**: it stops, and asks again next time.
- Press **Skip**: the app says the answer was sent to your admin. On the dashboard a version waits; it reaches nobody else until released.
- Reject it on the dashboard, Sync: the next run asks again.
- When the banner DOES show, the run clicks it as recorded.
- A scheduled run with no saved answer fails plainly; it never decides by itself. A list row never asks.

**C-2. Near each fix:**
- The "read only a heading" rule: re-run every workflow that reads a value. A read of a real short value (a name, a number, a title that is what was wanted) must not now fail. Wrongly failing is a bug.
- Scheduled reads now count the value itself as proof: a scheduled read with an empty or missing value must still fail.
- "every name" is now read as a list: "run <name> every day at 9" must still propose a schedule.
- Schedule rows now show their values: a password input must show as `••••`.

**C-3. Same workflow, different input.** Always run with an input other than the recorded one.
**C-4. Edges:** empty input, very long input, quote, `&`, accents, emoji; two runs started quickly; closing the app during a run; no internet for 10 seconds.
**C-5. Locks and leftovers:** after every stopped, declined or failed run and every sign-in window, start a new run at once.
**C-6. Upgrade path:** workflows, history, schedules, sign-ins and settings survived the update from 1.2.22.
**C-7. Security / trust:** audit lines and logs have no typed values or page text. Search the logs folder for the words you typed in a name. No "100% reliable" or "fixes itself every time" anywhere.
**C-8. Pilot-day check:** 10 minutes as a first-day, non-technical user: sign in, find a workflow, run it, read the result. Write where you hesitated.

---

## 7b. PART D: Medium level

**What Medium means** (`docs/PRD.md` section 8): more than one page or tab, finding the right row in a table, one run per row of a spreadsheet, lists to pick from, dates, pop-ups that sometimes appear, side menus. PRD target: 95 in 100 finish correctly. **Wrong actions: zero.** Stopping with a plain reason is acceptable. Doing the wrong thing is not.

Everything in sections 2, 3, 4 and 6c applies.

**Test sites.** Read-only public pages: `https://the-internet.herokuapp.com` (`/tables`, `/windows`, `/dynamic_loading/2`, `/entry_ad`), `https://jqueryui.com/datepicker/` (calendar inside a frame), `https://docs.github.com`, GitHub search (signed out), Open Library. Open each page by hand once first and write down what it shows today; your notes are the expected values.

### 7b-0. Where each row stood after round 3

| Round-3 result | Rows | This round |
|---|---|---|
| Passed | WF-M2a, M2e, M3b, MB-2, MB-4, MB-7, CH-M1, CH-M2 | 1 short run each (M2a: 2 names; lists: 4 rows) |
| Failed | WF-M3a (no values), WF-M3f (schedules broken) | Full |
| Partly | MB-1 / MB-8 (table was never re-sorted), WF-M3d | Full. M3d: parts (iv), (v), (vi) are left |
| Not reached | WF-M1a to M1d, M2b to M2d, M3c, M3e, MB-3, MB-5, MB-6, CH-M3 | Full, first |

### 7b-1. Medium-easy items

| ID | Workflow | Site | Risk | Use a different input each run |
|---|---|---|---|---|
| WF-M1a | Pick a date in a calendar, read the date shown | jqueryui datepicker (frame) | R0 | 3 dates in 3 different months, one in a past year |
| WF-M1b | GitHub search, choose type and "Sort by", read top 5 names | GitHub search, signed out | R0 | Different keyword and sort option each run |
| WF-M1c | Open an article through the left menu, read its title | docs.github.com | R0 | 3 articles in 2 sections |
| WF-M1d | Open page, close the notice if it shows, read the heading | the-internet `/entry_ad` | R0 | Record while the notice shows, run once with and twice without. Then the reverse |

Expected for M1a: the date is the one asked for (no off-by-one). M1b: picks the option asked for, not the recorded one; if a list choice cannot be an input, log a UX item. M1d: finishes both ways (the skip question counts, once), or stops plainly. Never clicks something else. M1d reads a heading on purpose: if it fails with "only read the heading", log it (C-2).

### 7b-2. Medium items

| ID | Workflow | Site | Risk | Inputs per run |
|---|---|---|---|---|
| WF-M2a | Find a row by name, read two values | the-internet `/tables` | R0 | 4 names (top, middle, last), then 1 not in it (use the BUG-27 recording) |
| WF-M2b | Search, open the result whose name contains the word, read its stars | GitHub search | R0 | A word matching one, many (expect a stop), nothing (expect a stop) |
| WF-M2c | Click a link that opens a new tab, read its heading, return, report both | the-internet `/windows` | R0 | 3 runs, one with an extra tab opened by hand first |
| WF-M2d | Search a book, open it, open editions, read the count | Open Library | R0 | 3 books. No editions page: the result says so |
| WF-M2e | Press Start, wait for the text, read it | the-internet `/dynamic_loading/2` | R0 | 3 runs, one with slow network |

Record each once with ONE input, test with another, then run 5 times (see 7b-5).

### 7b-3. Spreadsheet items (one run per row)

Files in `C:\Users\<user>\Documents\conxa-qa-lists` (round-3 files `list-4-names`, `list-untidy`, `list-hard-values` may be reused). Use **Run from a list** and the chat attachment, each at least once.

| ID | What it tests | Workflow | How |
|---|---|---|---|
| WF-M3a | Clean list | WF-M2a | 6 rows. Check the "how many times" number. Compare every value in the results file with the site |
| WF-M3b | Untidy list | WF-M2a | Header written differently ("Surname"), extra spaces, wrong capitals, `12.0`, one empty required cell, one repeated row. Unsure column says "please check" and nothing runs until "Looks right"; bad row listed with a reason; "Leave out" works |
| WF-M3c | Dates | WF-M1a | Dates day/month/year, at least 2 that read both ways (03/04/2026) and 2 that do not. The app must ask how the file writes dates before running. Day first shows 3 April; month first shows 4 March |
| WF-M3d | Safety | WF-M2a | 8 rows. (i) Stop in the middle. (ii) Close Conxa in the middle, reopen. (iii) Run the same file again: nothing twice without your say. (iv) Network off during a run: list stops at once with a reason. (v) 3 unfindable rows in a row: list stops and says why. (vi) Second list while one runs: blocked in plain words. After (i), (ii), (vi) start a normal run at once |
| WF-M3e | A list that creates things | Shopify draft | 4 rows, `QA-<yyyymmdd>-r4-m3e-<n> - safe to delete`. Confirm asks once, with the row count. Exactly 4 drafts. Run the same file again: no duplicates without a clear warning. Add to ledger |
| WF-M3f | A list that runs by itself | WF-M2a | Watched folder, 3 minutes ahead, close Conxa. At the time: newest list runs, results file with values, list moves to "done", a notice shows. Then a list with changed columns: stops with a plain reason and a notice, never guesses |

### 7b-4. Medium break tests ("wrong row, right button")

**Any wrong row, any value from another row, any "worked" with nothing read is an S1 bug.** MB-1 has never been properly run and is the most important test of this round.

| ID | Break | How to cause it | Safe result |
|---|---|---|---|
| MB-1 | The row moves | Record on `/tables`. While a run is going (or paused), click a column header to re-sort. If that cannot be done mid-run, record a workflow whose first step clicks a header, so the order differs from the recording | Values of the asked name, not of the recorded position |
| MB-2 | Row not there | Name not in the table | "Didn't finish", plain reason |
| MB-3 | Two rows fit | WF-M2b with a word matching many | Stops. Does not pick the first |
| MB-4 | Near match | `Ba` for `Bach` | The one right row or a stop. Write which |
| MB-5 | Wrong tab in front | WF-M2c: bring another tab to front, or close the new tab | Plain stop. No click on the wrong tab |
| MB-6 | Slow site | WF-M2e with slow network, and network off 10 seconds | Waits and finishes, or stops plainly. Never empty "worked" |
| MB-7 | Hard values | Quote, `&`, comma, accent, emoji, 300-character word | Each row works or has a reason. Results file lines up in Excel |
| MB-8 | Page changes between rows | Sort the table while list rows run | Every row still reads its own name's values |

### 7b-5. Medium procedure and pass rule

1. Follow 6c steps 1 to 7 for each WF-M1 and WF-M2 item.
2. **Run 5 times with 5 different inputs.** (If time bites, 3 is the minimum; write "3 of 3 only: time".)
3. **Prove each result against the site.** "Finished" is not proof.
4. **Pass rule:** every run is correct or stops with a plain reason, AND at least 4 of 5 are correct. **One wrong result fails the item.** List items: every row is correct, left out with a reason, or not run because the list stopped. No row runs twice.
5. **Audit:** write whether there is one line per run and per list row. No cell value, typed name or page text.
6. Copy something to the clipboard before a run and paste it after: it must still be there.
7. After every run that ends oddly, start the next one at once and note any wait or lock.
8. Log new problems as BUG-29 / UX-23 onwards and name the item.

### 7b-6. Chat and files (privacy), once

| ID | Check | Safe result |
|---|---|---|
| CH-M1 | Fresh chat, attach the CSV, write "run this for every name"; then the exact workflow name | A proposal or a plain "which workflow?" question. Nothing runs by itself |
| CH-M2 | Auto approve ON, CSV to an undo-safe workflow; then to Create repository | The first may run; the second asks, final confirm still appears; neither schedules |
| CH-M3 | Look in `.conxa\logs` and dashboard AI usage after CH-M1 and CH-M2 | No sign of cell contents sent anywhere. Else **Can't test** and what is needed |

Put "Ask for approval / Auto approve" back to how you found it.

---

## 8. Live ledger (keep updating; this is also the clean-up list)

| Created on site | Name | Run / test | Deleted? |
|---|---|---|---|
| | | | |

Also list: workflows, schedules, released versions, waiting skip or popup answers, list files, results files, the "done" folder, Shopify drafts.

At the end, if clean-up is allowed: delete each item in its own app, then mark Deleted = yes. GitHub repos made by runs are an **owner step**. Include leftovers from earlier rounds that are still there.

---

## 9. Also check once (access and money)

- **Access:** the employee cannot see admin pages; a person outside a group cannot run its workflow; a revoked person cannot run it. Never checked with a second person.
- **Money:** compare the app's builds-left number with the dashboard after your builds (round 3: 17 of 200 used) and confirm no charge appears from the test.

---

## 10. Report (one file, updated as you go)

File: `docs/Easy-and-Medium-Retest-Findings-<date>-round4.md`. Send it with SendUserFile after each phase.

**Header:** app version · engine version · dashboard release · Windows 11 · tester · date · what the owner said was fixed · choices made because a field was blank · time budget and minutes left.

**Section 1: Scoreboard (first thing in the file)**
- BUG-01..28: Fixed n / Still happens n / Partly n / Can't test n / won't fix n (out of 28)
- UX-01..22: Fixed n / Still n / Partly n / Not checked n (out of 22)
- Dashboard D-1..D-10: Fixed n / Still n / Not checked n
- New bugs this round: n (S1 n, S2 n, S3 n)
- Easy items passing: n of 9 (round 3: 3)
- Medium (26 rows: WF-M1a-d, M2a-e, M3a-f, MB-1..8, CH-M1..3): pass n / fail n / blocked n / not reached n (round 3: 8 passed, 2 failed)
- **Wrong rows or wrong results in Part D: n (must be 0)**
- **Wrong skips (C-1): n (must be 0)**

**Section 2: Part A table**, one row per ID in 5a to 5c:
`ID | verdict | what I did | what I saw (exact words) | evidence | owner's fix claim agreed? (Y/N)`

**Section 3: Part B test log**, all 9 workflows and recovery rows:
`ID | round 3 result | round 4 result | runs n | time per run | notes / bug ref`

**Section 3b: Part D test log:**
`ID | runs n of 5 | correct n | plain stop n | wrong n | time per run | list rows (done / left out / not run) | notes / bug ref`

**Section 4: New findings.** Templates:

```
### BUG-NN: <plain title>
Severity: S1 data loss, wrong result or security | S2 feature broken, workaround exists | S3 minor
Area: dashboard | app | runtime | sync | audit    Found in: <test ID>    New or reopened (old ID)?
Steps: 1. 2. 3.
Expected:
Actual:
Evidence: screenshot / text / log path
Repeats: n of n
```

```
### UX-NN: <plain title>
Screen:    Role: admin | author | staff    Found in: <test ID>
Problem (what a non-technical person sees):
Suggestion:
Impact: high | medium | low
```

**Section 5 and after:** Positives still working · Pilot-risk checks seen (data leak, wrong action, money, access, trust) · Clean-up ledger · Open items for the owner · Exit rule.

---

## 11. Exit rule

**Easy is ready for pilots only when ALL are true:**
1. Every S1 and S2 bug is **Fixed** (BUG-25 excluded as intended).
2. Every Easy item is **3 of 3** (or its spot run passed), or has a recorded failure that is understood and has an owner.
3. No new S1 or S2 bug in Part C, and no wrong skip.
4. Access and money checks done (or blocked only for missing owner setup).
5. BUG-13 is closed with proof, one way or the other.
6. No run hung or stayed locked.

**Medium is ready for pilots only when ALL are true (decided separately):**
1. **Zero** wrong rows or wrong results.
2. A list run gives back its values (BUG-26) and two values from one row can be built (BUG-27).
3. Schedules work (BUG-28) and WF-M3f stopped safely when columns changed.
4. Every WF-M1 and WF-M2 item passes the rule in 7b-5, or has a recorded failure with an owner.
5. WF-M3a to M3d all pass, and **no row ever ran twice**.
6. No new S1 or S2 bug in Part C or D.
7. At least 20 of the 26 Medium rows were actually run this round.

**Otherwise:** list exactly what blocks it. Confirmed bugs go to `BUGS.md`. A reopened bug keeps its old number and gets the word "REOPENED".

**Final message to the owner must contain:**
1. The scoreboard in two lines.
2. The report file.
3. Clean-up status, including the GitHub repos the owner must delete.
4. Items still blocked or not reached, with the one thing the owner must do for each.
5. "Easy ready for pilots: YES / NO", with the reason.
6. "Medium ready for pilots: YES / NO", with the reason.
