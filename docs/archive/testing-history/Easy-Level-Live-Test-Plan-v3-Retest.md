# Easy- and Medium-Level Live Test Plan v3, Round 5 (retest after the round-4 fixes; run it once, do not stop)

Round 1 (2026-12-09 to 12-11, app 1.2.20) found BUG-01 to BUG-18 and UX-01 to UX-13.
Round 2 (2026-12-11, app 1.2.21, `docs/archive/testing-history/Easy-and-Medium-Retest-Findings-2026-12-11.md`) added BUG-19 to BUG-23 and UX-14 to UX-20.
Round 3 (2026-12-11, app 1.2.22, `docs/archive/testing-history/Easy-and-Medium-Retest-Findings-2026-12-11-round3.md`) added BUG-24 to BUG-28, UX-21 and UX-22.
Round 4 (2026-12-11, app 1.2.23, `docs/archive/testing-history/Easy-and-Medium-Retest-Findings-2026-12-11-round4.md`) added BUG-29 to BUG-38, UX-23 to UX-36 and D-11. It again found **no wrong row and no row that ran twice**, and BUG-24, 26, 27 and BUG-03 were fixed. But it ended "Easy NOT ready, Medium NOT ready":
- **S1 BUG-29:** after a Create repository run that needed a GitHub sign-in and then failed at the confirm, every later run waited forever for "another run".
- **BUG-31 (regression):** the new "only read the heading" guard wrongly failed correct runs (M2c New window, M2e Dynamic loading, which passed in round 3).
- **BUG-32:** a "different every time" date answer was thrown away (M1a).
- **BUG-33:** a list silently stops when you leave its page.
- **BUG-36, 37:** folder schedule "Run now" does nothing; a changed-column list fails with a generic reason.
- **BUG-38:** the recording window was not signed in to GitHub although My applications said it was.
- About 10 rows were lost to setup: GitHub sign-in lost, Shopify not signed in, network stalls of 60 to 90 seconds, no second person. M1b, M1c, M2b, M2d, M3e, MB-3 were never run; MB-5, MB-6 were blocked by BUG-31; MB-1 / MB-8 were not tested fairly; BUG-04, 05, 06 could not be proven.

**The owner says all round-4 bugs are now fixed.** This round proves it, finishes every row round 4 never reached, and decides if Easy and Medium are ready for pilots.

Jobs of this round:
- **Part A: Regression.** Every bug and UX item that round 4 saw failing, partly fixed, new or could not test gets the full check. Items round 4 marked Fixed get one quick look.
- **Part B: Easy re-run.** All 9 Easy workflows.
- **Part C: Hunt for new problems.** Fixes often break something nearby. Round 4's guard (BUG-31) is the proof. The "skip a missing step" behaviour has still never been seen live.
- **Part D: Medium level.** Finish the rows round 4 did not reach, and re-run the ones that failed. The big risk is a **wrong row**: the right button on the wrong person. That is stop-ship.

**Do NOT retest what passed in both round 3 and round 4** (marked SKIP below): WF-E1c, WF-E3b, WF-M2a (no new test; reuse its recording for the lists), MB-2, MB-4, MB-7, CH-M1, CH-M2, BUG-20, UX-20, and all of WF-M3b except the UX-33 wording check. Count them as "pass (earlier rounds)". If one of them breaks while you do other work, log it as a bug anyway.

**How to use this file:** paste it as ONE prompt. Fill in section 1 first. After that the tester must not ask for anything again, except at the "hard stops" in section 3.

---

## 1. Owner pre-answers (fill in before pasting; this replaces any intake message)

```
BUILD UNDER TEST
Desktop app version now:          <e.g. 1.2.24>     (round 4 was 1.2.23)
Engine version (Settings > About, if shown):  <version>
Dashboard release / date:         <the short number shown bottom-left of the dashboard>   (round 4 was c95f412)
The app AND the engine have been updated:  [Y / N]
The new cloud and dashboard are deployed:  [Y / N]

WHAT CHANGED
Fixed, owner says:                all of BUG-29..38, UX-23..36, D-11 and the "Partly" items of round 4, except the lines below
Not fixed on purpose / "won't fix":  BUG-25 (asking to sign in to every visited site is intended)   <add others, for example UX-16 slogan (owner decision: stays), or "none">
Not sure / needs hand check:      BUG-13 (what an "Ai Job" line inside a single run means: <owner: write it here>), BUG-14 (bot check), BUG-21 (donation banner), app.conxa.in (DNS)
Logs cleaned before this round (BUG-10)?   [Y / N]

ACCOUNTS
Admin (dashboard):                kirannandi010@gmail.com       (already signed in)
Employee (desktop app):           kirannandi01234@gmail.com     (already signed in)
Second NON-admin person for access tests:  <email, put in a different group from the admin's test group, or "none">
Dashboard address:                https://www.conxa.in/dashboard
Operations group id:              edbc3dd0-df8c-4183-b461-53a251063381
Sign-ins ready, IN ALL THREE PLACES (the app's run pane, the app's RECORDING window, My applications shows "Signed in"):
  Google [Y/N]  GitHub [Y/N, kndemo9970]  Jira [Y/N]  Shopify [Y/N]  Salesforce [Y/N]
  (Rounds 3 and 4 lost many GitHub and Shopify rows because the sign-in was missing or did not last. Sign in, then restart the app once and check it is still signed in BEFORE pasting. Do not let the browser autofill a password in front of the tester.)

THINGS EARLIER ROUNDS COULD NOT TEST BECAUSE OF MISSING SETUP
Google Form link (WF-E2a):                    <LINK, or "create your own in Chrome", or "none">
Salesforce Developer org (RC-E1c, RC-E2b):    <LINK or "none">
Way to cause the recovery breaks (RC rows):   <"devtools in the app pane: Y/N", "network limiter on: Y/N", or "owner will break it by hand when asked">
Network off for 10 seconds on request (WF-M3d iv, MB-6):  <"owner will do it when the tester says NETWORK OFF in the progress message", or "tester may use a network limiter", or "none">
Hover-menu item for RC-E3a:                   <name, or "pick one yourself">
Amazon bot-check page for BUG-14:             <how to reach it, or "none">
An empty folder for the watched-folder test (WF-M3f), already created:  <path or "none">
Network is steady (no VPN, no throttle) and the owner's PC is not busy:  [Y / N]   (round 4 had 60 to 90 second stalls on the recording window and /audit)

LEFTOVERS FROM EARLIER ROUNDS (owner steps, the tester cannot do them)
Round-4 GitHub repos QA-20261211-r4-1 and QA-20261211-r4-3 on kndemo9970 deleted?   [Y / N]
Round-2 GitHub repos on kndemo9970 deleted?                                  [Y / N]
Round-4 Jira tickets KAN-10, KAN-11 and "QA-20261211-r4-3b - safe to delete" deleted?  [Y / N]
Round-4 workflows ("QA r4 Forecast table", "QA r4 Row lookup", "QA r4 Entry ad", the empty or failed ones):  [delete / keep]
Files in Documents\conxa-qa-lists and the folder watch-r4 (it still holds list B):  [leave / delete]

PERMISSIONS AND CLEAN-UP
Owner is present while testing:               [Y / N]   (if Y: please do not touch the mouse; rounds 3 and 4 were blocked by it)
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
Time budget for the WHOLE round:   <e.g. 6 hours>   (round 4 assumed 6 hours and ran out before 6 Medium rows)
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

**Never take the owner's word as proof.** "Fixed" means you ran the old steps and saw the right result yourself. A changelog line is not evidence. The round-4 fixes were tested in code only and **never seen live**.

**Product rules to check on every run:**
- No AI call during a run.
- The person's mouse, keyboard, focus and clipboard are left alone.
- One run at a time inside a chat; runs in different chats go side by side (Part E). A run that has to wait says why and can be stopped.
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

**Before anything else (5 minutes):** read Settings > About and the dashboard release number. If the app or dashboard is still the round-4 build (1.2.23 / c95f412), say so at once in one message, then keep testing and mark every fix "Can't test: old build". Open Conxa after the update: it must get past the "Setting up" screen (it once stuck at 67%; if it does, close, reopen, and log it).

**Phase 0: re-make three workflows and release them (the tester does this; the owner does not).** Installed workflows never change on their own, so BUG-03, 04 and 06 cannot be tested until this is done. First check GitHub is signed in **inside the recording window** (BUG-38). If it is not, do not type a password: mark BUG-04, 06, WF-E2b, M1b, M2b, MB-3 "blocked: not signed in (recording window)" at once, do steps 2 and 4 only if possible, and go on with the rest. Pre-approved: record, build, approve, and Release these three to Operations.

1. **Before changing anything**, run the OLD "Save 7-day forecast table" once and write down exactly what it says (first half of BUG-03).
2. **Re-record the forecast** (answer Q1 yourself: if a check like "Today High" is pre-ticked and fails a correct page, that is BUG-30) as "QA r5 Forecast table": open a weather.gov forecast page, press **Capture a table or list**, click inside the 7-day forecast itself, not its heading. If the build asks about a short heading, choose "I meant the table or list under it".
3. **Re-record the repo search** as "QA r5 Search repos": open GitHub search signed out, type `markdown` and tap **Changes each run?**, press **Capture a table or list**, click inside the results list. If the build says it read one item, choose "I meant the whole list". The star counts must be part of what is read.
4. **Build the big-diff workflow again:** open "Open a file far down a big GitHub diff" in the builder and choose **Build again**. If its recording is not on this computer, record it again as "QA r5 Big diff", closing the banner while recording if it shows.
5. For each of the three: answer every question, Test with a different input, Approve, Release on the dashboard (Chrome), Sync in the app.

If one cannot be built or released, that is a bug: log it with the exact words, mark its BUG row **Still happens**, and go on. Add all three to the ledger.

**Order of work (follows risk, not the layout of this file; Phase 0 comes first):**
0. **Start D-2 first:** begin one run and close the app in the middle, then check the dashboard after 30 minutes.
1. Part A 5a, S1 first: BUG-29 (lock), then BUG-28, BUG-23, BUG-37, BUG-36 (schedules), BUG-33 (list leaves page).
2. S2 rows of 5a: BUG-31 (M2c and M2e), BUG-32 (date), BUG-30, BUG-38, BUG-01, BUG-22, BUG-04, BUG-06 with the skip question.
3. **Part D rows round 4 never reached or failed:** WF-M1a to M1d, M2b, M2c, M2d, M2e, M3c, M3e, MB-1, MB-3, MB-5, MB-6, MB-8, M3d (iv) and (vi), CH-M3.
4. Part A UX rows, then 5b quick looks (folded into other runs), then 5c.
5. Part B Easy re-run (E2c, E2a, E2b, E3c first: they were never passing or not run).
6. Short re-run of the Medium rows round 4 passed (7b-0).
7. Part E (PA-1 to PA-13) after the lists work, then recovery rows, Part C while you go, section 9.
- **If a sign-in is lost** (GitHub, Shopify): mark its rows blocked, say it once in the progress message, and move on to rows that need no sign-in. Do not wait.
- **Time rule:** divide the time budget: about 25% Part A, 15% Part B, 35% Part D, 10% Part E, 15% Part C and report. Round 4 ran out before 6 Medium rows: do not spend more than 15 minutes on one stuck row. When about 20 minutes are left, stop testing, finish the report, and list what was not reached.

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

### 5a. New or still open after round 4 (full check, S1 and S2 first)

| ID | Round-4 result | Check steps | Fixed means |
|---|---|---|---|
| **BUG-29 (S1)** | New. After Create repository needed a GitHub sign-in and then failed at the confirm ("Didn't finish. Not signed in"), Done, then the next run waited "for another run to finish" for 5+ minutes. Stop did not clear it; only closing the app did. 3 of 3 | (1) Sign GitHub out, start Create repository, let it wait for sign-in, sign in (owner), let it run on to the confirm and end or press No. Press Done. Start Save 7-day forecast table. (2) Same, but stop at the sign-in. (3) Same, but let it fail, do not press Done, start another. Repeat (1) twice | Every next run starts at once. If one must wait it says why and Stop clears it on the first press. No restart of the app needed |
| **BUG-31 (S2)** | New, widened. "This workflow only read the heading “New Window”/“Hello World!”, not what is under it" on pages that really have only that heading, or whose wanted text IS the heading. M2e passed in round 3 and failed in round 4 | Run WF-M2c (`/windows`, new tab) and WF-M2e (`/dynamic_loading/2`) 3 times each. Also run one read of a short real value in a heading tag. Then run the OLD "Save 7-day forecast table" once more (if still there) | M2c and M2e finish with the real text. A real short value never fails. A recording that really read only a heading while a table was wanted still fails with the "recorded again" message (BUG-03 stays fixed) |
| **BUG-32 (S2)** | New. "Different every time" answer for a date was dropped; "No inputs"; test failed on "A date you gave couldn't be read" for a date nobody gave; blank test page | Record on `jqueryui.com/resources/demos/datepicker/default.html`: click Date, Prev, pick 17, read the field. Answer Date is different every time and "No, it is different every time". Read the card and Test inputs. Test with another date | The workflow has a Date input. Test inputs ask for it. A test with another date passes and reads that date. No blank test page. Step 1 keeps the demo page's path |
| **BUG-33 (S2)** | New. A list silently stops after the row in progress if you open another chat, page or list. A second list was not blocked; the first one stopped. 3 of 3 | Start an 8-row list on Row lookup. While it runs open another chat, My applications, Schedules, another list. Come back. Then start a second list while the first runs | The first list keeps going to the end (8 of 8). A second list is blocked or queued in plain words, and the first is never the one that stops. No row runs twice |
| **BUG-36 (S2)** | New. Schedule page "Run now" on a folder schedule did nothing, no message, pressed twice | Watch a folder with a list in it. On the Schedule page press Run now | The list runs, or a plain reason shows under the row |
| **BUG-37 (S2)** | New. A watched-folder list with changed columns: "Didn't finish. Something went wrong at this step." No notice. Run now flipped "Finished" to the same generic text | Put `Surname,Name` (not `Row name`) in the watched folder, let it fire. Then a name not in the table on a schedule (this is also BUG-28) | The row says in plain words what is wrong (the columns changed / no row shows "Zelda") and what to do. A notice shows. The list stays where it is and nothing runs. A Run now that works shows "Finished" again |
| **BUG-38 (S2)** | New. The recording window showed "Sign in to GitHub" although My applications said Signed in; runs from chat were signed in | With GitHub shown "Signed in", start a recording on github.com. Restart the app, check again | The recording window is signed in too, or My applications says honestly it is not. A sign-in done once lasts the session |
| **BUG-30 (S2)** | New. Test check 'You see the words "Today High"' was pre-ticked and could never match; test failed on a correct page | Record the weather.gov 7-day capture. Read Q1 "How will we know it worked?" and Test | No check is pre-ticked that cannot match. A correct page passes the first test |
| **BUG-28 (S1)** | Partly. Schedule values show and Run now works; a bad name gave only "Something went wrong at this step"; a fired schedule showed "Not run yet" until Run now | Schedule Frank 3 minutes ahead, close Conxa, reopen after it fired. Second schedule "Zelda", Run now. Remove both | The row updates itself after a fired run. The bad name gives the plain "No row on the page shows “Zelda”" reason. No banner after removing |
| **BUG-35 (S3)** | New. Choosing the folder again with a new time left two schedules for one folder | Choose a folder, set 08:00, choose it again with another time | One schedule for the folder (the new time), or a clear question |
| **BUG-34 (S3)** | New. Asked for a fix ("treat a missing Join waitlist button as not waitlisted"), got "No change could be prepared for that" | Same request on the Search catalogue failure | The builder offers only fixes it can make, or makes this one |
| **BUG-01 (S2)** | Partly: 3 of 4 (run 2 "wasn't found on the page" while GitHub was slow; one run took 4 minutes) | Run Download latest release file 3 times with File Explorer in front, GitHub signed in. Note each time | 3 of 3 finish, app stays open, audit line present, the file size is plausible |
| **BUG-22 (S2)** | Partly: card has the button "Run for all 5 rows" and does not schedule; the "exact workflow name" sentence was not tried or understood; CH-M1 says nothing of the CSV (UX-31) | Attach a 4-row CSV. Type the exact workflow name; then "Run <name> for every name in this file" | A proposal "Run for all 4 rows". Nothing runs without the button (Auto approve OFF). A vague request names the attached file in its answer |
| **BUG-23 (S1)** | Partly: declines and sign-in decline were fine; the sign-in-then-fail path locked (BUG-29) | Covered by BUG-29 plus (1) decline Create repository, Done, start a run (2) close the GitHub sign-in window, start a run | Every run starts at once |
| BUG-04 (S2) | Can't test (no GitHub recording, BUG-38) | Run "QA r5 Search repos" (Phase 0) with `markdown`, `kubernetes`, `terraform` | Ten repos, each name once, each with a star count; each keyword gives its own results |
| BUG-05 (S2) | Can't test (E2c failed first) | Search catalogue with `dune`, `foundation`, `neuromancer` | Each word its own results; a book with no Borrow or no Join waitlist button says "not available" instead of failing; each result is read, not only the first |
| BUG-06 (S2) | Can't test (no GitHub recording) | Run the big-diff workflow rebuilt in Phase 0, 3 times, banner not showing | First time asks "This isn't on the page" with **Skip it and go on** / **Stop the run**. After Skip it finishes and says so. Runs 2 and 3 skip without asking. See C-1 |
| BUG-19 (S1) | Partly: read step is named "Header" (UX-23); the value is real | Record Open Library (read a title) and one `/tables` cell | Each read step is named after what was clicked; the test returns that value |
| BUG-21 (S3) | Partly: banner showed, my close click was not recorded, nothing wrong clicked | Record Open Library, close the banner while recording, run it with the banner showing and not showing | The close is recorded, or the run skips it by a rule. Never clicks something else |
| BUG-10 | Still happens: test lines in `recovery.log` and `login_signals.log` (`test-slug` 224 lines, `x.example`, `handover-loop`, `ask-missing`, `ws_unit`), one dated 2026-12-11 | Search the logs folder `C:\Users\<user>\.conxa\logs` after Phase 0 only (a fresh log) | No test lines in new logs. Say whether the owner cleaned the old ones |
| BUG-13 | Can't prove. One "Ai Job" line sits between Run Started and the end of every single run from chat; none inside list rows | Read the owner's explanation in section 1. Run a button run (not from chat) and a chat run, compare AI use on `/usage` and the Ai Job lines on `/audit` | A button run has no Ai Job line. A chat run's line is clearly the chat message, not the run. Write which |
| BUG-15 | Partly: new approvals reach Fleet; older Jira and GitHub-raise-issue only show "no by-hand time" | Look at those two on `/fleet` and `/impact`. Re-record Jira with a success check, Test, Approve, Sync twice | Each is in Fleet or says in one line why it is not |
| BUG-08 / D-11 | Partly. Operations card said "Failing 0 workflows" while the group page listed 5 Failing and 3 Slipping | Compare dashboard home, Operations, `/impact`, `/audit`: run counts and failing counts for the same period (write the numbers). A workflow with 0 runs | Same counts everywhere. No "Healthy" with 0 runs. The card and group page agree |
| BUG-09 | Partly: app shows the name, dashboard Usage and Audit show the email only | Compare Settings, sidebar, dashboard | Same name everywhere, or the email everywhere on purpose |
| BUG-12 | Partly: `app.conxa.in` gives a browser error (DNS) | Open `/dashboard/people`, `/dashboard/audit`, `app.conxa.in` | Documented addresses work. If `app.conxa.in` is not meant to exist, say so in the owner list |
| BUG-07 | Partly: finished line names the repo; older chat lines still show raw `{"confirmed":true}` (UX-30) | Read old and new chat lines of Create repository and Jira | No raw braces anywhere, old lines included |
| UX-13 | Still: "Saving... this can take a minute" for 8+ minutes | Watch the header during 3 builds. Write the minutes | Clears soon after the build; any wait over 1 minute says why |
| UX-14 | Still: "'Double-click the Search box to select it' can't be undone. Should someone approve it?" | Record Search on Open Library | No approval question for a step that changes nothing (the text-box click rule is owner-decided) |
| UX-16 | Still: About says "the same way, every time" | Settings > About | Per owner decision the slogan stays: write "won't fix (owner)" if the owner said so in section 1; else Still happens |
| UX-19 | Partly: finished line names the repo; the confirm card shows the typed text, not the name GitHub will use | Create repository with `QA r5 "x" <b>&amp; ../é`, press No | The card shows the name that will be used |
| UX-22 | Can't test | Cause one list failure; read the results file and the dashboard run | No "(extract)". Same step number and real name in app and dashboard |
| UX-23 | New. "Header: Today High: 51 °F ..." and 'Show "Header" to the user?' | Run the forecast workflow; read the question and finished line | A plain name ("Forecast"), no "Header" |
| UX-24 | New. After Stop on a real run: "The test was stopped before it finished." | Stop a real run and a test run | Real run says "run", test says "test" |
| UX-25 | New. An approved workflow shows "Latest test failed" after a failing test with a bad name | Approve, then run a failing test | The sidebar keeps showing the approval state; the failed test is a separate line |
| UX-26 | New. Odd step lines "The click opens a new tab", "Popup"; `displays_an_ad_on_page_load` with underscores; the result repeats its own label ("Displays an ad on page load: Displays an ad on page load") | Read the step list and result of M2c and M1d | Plain step names, no underscores, a result that is the value, not the label |
| UX-27 | New. Right after Approve: "not with your admin yet" while the chat says it was sent | Press Approve, read status and chat for 2 minutes | One message |
| UX-28 | New. The layout jumps when the browser pane opens and closes between list rows; a click can hit another button | Run a list of 8, click Stop at a bad moment | The Stop button does not move |
| UX-29 | New. Jira finished line "Used — summary: …" has no ticket number or link | Run Create Jira ticket | The ticket number (and link) is shown |
| UX-30 | New. Raw `Confirmed to continue: {"confirmed":true}` in old chats | Open an older chat | Plain words, or gone |
| UX-31 | New. "run this for every name" + CSV: reply does not mention the attached file | CH-M1 | The reply names the file and asks which workflow |
| UX-32 | New. `/impact` says "131 runs worked" next to "0.2 hours" | Open `/impact` | The run count and the hours are about the same runs, or the page says why not |
| UX-33 | New. List with an empty line and a repeated name: the empty line dropped silently, the repeat ran twice with no warning; no "Leave out" before a run | WF-M3b | A plain line says "1 empty line left out" and "Tim appears twice". "Leave out" is offered before the run |
| UX-34 | New. The first click on Run now after typing in the box only leaves the box | My workflows > Run, type, click Run now once | One click runs it (this also covers UX-01) |
| UX-35 | New. `/audit` took about 60 seconds to load | Open `/audit` | Loads in a few seconds, or shows a loading state with a reason |
| UX-36 | New. The recording window took 60 to 90 seconds to open and once showed the Google account page | Start 3 recordings | Opens within about 15 seconds. Write the seconds |
| D-2 | Can't test (only the last 200 events were visible) | Start this check FIRST: close the app in the middle of a run, then look after 30 minutes | "No word from the computer" instead of "Running" |
| D-3 | Partly: "The cause is known for 5% of the failed runs" | Read `/audit` after 5 different failures | The percent is higher, and every failed line has a plain reason where the app has one |

### 5b. Round 4 said Fixed: one quick look each

Do these while doing other work (one run or one screen each). If any is worse, mark it **Still happens** and log a bug.

| ID | Quick check | Still fixed means |
|---|---|---|
| BUG-02 | Leave a failed card without Done, start another run | Starts at once |
| BUG-03 | Forecast table 1 run | Real 7-day text; the OLD recording still says "recorded again" |
| BUG-17 | Read the build messages | No "Couldn't write the summary" |
| BUG-18 | Create repository, click Yes 1 second after the card opens | One "Please confirm", first click works |
| BUG-27 | Two values per row (BUG-20 is SKIP: passed rounds 3 and 4) | One question naming both columns |
| BUG-24 | Stop at sign-in, Done, start a run | Starts at once |
| BUG-26, UX-21 | List with a name not in the table | Values in the results file; "No row on the page shows ..." |
| UX-05, 06, 10, 11, 17, 18 | Dashboard "Trouble" link; "I checked - it worked" disabled until ticked; window never closes by itself; every audit line has a person; "already exists"; amber "Fill in ... to run it."| As in round 4 |
| D-1, D-7, D-8 | `/audit` list rows have start and end lines with no values; `/impact` header equals the sum of the rows; plan name equal on `/usage` top and Billing | As in round 4 |

### 5c. Not rechecked since round 2 or 3 (check once if time allows)

| ID | Check | Fixed means |
|---|---|---|
| BUG-11 | Build, Test, Approve a small workflow | Panel matches chat at every stage (UX-25 aside) |
| BUG-14 | Only with a bot-check page: record, open it, Discard. **Never click the check** | A warning shows; after Discard "Not recorded yet". Else Can't test |
| BUG-16 | Record starting on `/dynamic_loading/2`; read the first line, step names, a failed card | Real starting page; "dynamic loading 2", not "2"; a cut name ends with "..." |
| UX-02 | Cause 3 different failures (BUG-37 included) | Each gives a plain reason and one next step |
| UX-03 | Release a workflow, Sync now; look at the bell | A message naming the new workflow |
| UX-04 | Read a failed build and a failed run | One plain sentence, one button |
| UX-09 | Release dialog | Group, number of people, version, **what changed** (round 4 had no "what changed" line) |
| UX-12 | Dashboard | Release number shown, and the new run shows the released version (D-9) |
| UX-15 | Test and approve the table workflow | No "couldn't confirm" next to "Passed" or "Approved" |
| D-4 | Dashboard runs | "How started" shows manual, list or scheduled; the filter works |
| D-5, D-6 | A failed read counts as failed; clean runs do not raise the repair count | As written |
| D-9, D-10 | New run shows the released version; the builder offers no choice it cannot carry out (BUG-34) | As written |

**Keep these positives working (they passed before; do not run extra tests for them) (if any got worse, log it as a bug):** confirm before an irreversible click; asked once before saving in Shopify and Jira; "this test did the real thing. Remove it in the app" warning; "Nothing was saved or sent."; plain "already exists" message; typed values turned into inputs; audit lines with no typed values; "Stopped before the step that can't be undone. Nothing was done there."; Auto approve never skips the final confirm (round 4: Create repository with Auto approve ON said "press Run now yourself"); a list stops itself after 3 failures in a row; a list closed mid-row says "Check by hand ... It will not be run again" and never reruns that row; rerunning a file offers only "Start this list over"; Recent runs shows each saved value; a CSV with an unquoted comma is refused in plain words; the "Please check 'row name'" question before an untidy list; a near match (`Ba`, `Fra`) never picks a row; the watched folder ran with Conxa closed and moved the list to `done`.

---

## 6. PART B: Easy re-run

### 6a. Workflows

| ID | Workflow | Site | Account | Risk | R1 | R2 | R3 | R4 | Runs this round |
|---|---|---|---|---|---|---|---|---|---|
| WF-E1a | Download latest release file | GitHub releases | GitHub may be asked | R0 | pass | pass | blocked (sign-in) | 3 of 4 | 3 of 3 (same runs as BUG-01) |
| WF-E1b | Save 7-day forecast table | weather.gov | none | R0 | FAIL | FAIL | FAIL | pass (3 of 3) | re-recorded in Phase 0, 3 of 3 (same as BUG-03) |
| WF-E1c | Download daily euro rate file | European Central Bank | none | R0 | pass | pass | pass | pass | SKIP (passed 4 rounds) |
| WF-E2a | Fill and send own feedback form | Google Forms | Google | R2 (cannot undo; delete the response after) | not run | not run | not reached | not run (blocked) | 3 of 3 |
| WF-E2b | Search repos, read top 10 names and stars | GitHub search | none | R0 | pass with bug | FAIL | FAIL | blocked (BUG-38) | re-recorded in Phase 0, 3 of 3 |
| WF-E2c | Search catalogue, read each result's availability | Open Library | none | R0 | FAIL | FAIL | not reached | FAIL (BUG-34) | re-record, 3 of 3 |
| WF-E3a | Create repository with README | GitHub | GitHub | R1 | pass | pass | blocked (sign-in) | pass (2 real, 2 declines) | 3 of 3 |
| WF-E3b | Create ticket with title, description, label | Jira Cloud | Jira | R1 | blocked | not run | pass | pass 3 of 3 | SKIP (passed rounds 3 and 4); only check the ticket number (UX-29) on one run |
| WF-E3c | Create draft product | Shopify | Shopify | R1 | pass | pass | pass | blocked (Shopify) | 1 spot run (WF-M3e covers more) |

For Jira and Shopify, also check the finished message names what was made, with the ticket number or link (round 4: Jira line had no number, UX-29). WF-E2a (Google Form) and WF-E3c (Shopify) have not run since round 2: use the setup in section 1 or log the blocker in one line.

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
   - Test data names: `QA-<yyyymmdd>-r5-<n> - safe to delete`.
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

While doing the other parts, also try these. Log anything odd as a new bug (**BUG-39 onwards**) or UX item (**UX-37 onwards**).

**C-1. The new "skip a missing step" behaviour (a wrong skip is an S1 bug).** Never seen live (round 4: 0 wrong skips, but it could not be triggered). Ways to trigger it: the big-diff workflow with GitHub signed in; or `/entry_ad`, whose notice shows once per browser session, so clear the site's data between runs; or ask the owner to place a banner. Spend at most 20 minutes on it.
- The question appears only when the NEXT step's button is on the page. If the next one is missing too, the run just fails.
- It is never offered for a step that cannot be undone (Create, Send, Pay, Delete).
- Press **Stop the run**: it stops, and asks again next time.
- Press **Skip**: the app says the answer was sent to your admin. On the dashboard a version waits; it reaches nobody else until released.
- Reject it on the dashboard, Sync: the next run asks again.
- When the banner DOES show, the run clicks it as recorded.
- A scheduled run with no saved answer fails plainly; it never decides by itself. A list row never asks.

**C-2. Near each fix:**
- The "read only a heading" rule (BUG-31 widened it in round 4): re-run EVERY workflow that reads a value, including heading-only pages (M2c, M2e, M1d, M1c). A read of a real short value (a name, a number, a title that is what was wanted) must not fail. Wrongly failing is a bug. Also confirm a recording that really read only a heading while a table was wanted still fails.
- Scheduled reads now count the value itself as proof: a scheduled read with an empty or missing value must still fail.
- "every name" is now read as a list: "run <name> every day at 9" must still propose a schedule.
- Schedule rows now show their values: a password input must show as `••••`.

**C-3. Same workflow, different input.** Always run with an input other than the recorded one.
**C-4. Edges:** empty input, very long input, quote, `&`, accents, emoji; two runs started quickly; closing the app during a run; no internet for 10 seconds.
**C-5. Locks and leftovers:** after every stopped, declined or failed run and every sign-in window, start a new run at once. Pay special attention to a run that waited for a sign-in, was signed in by hand, and then failed (BUG-29).
**C-6. Upgrade path:** workflows, history, schedules, sign-ins and settings survived the update from 1.2.23. Sign-ins must survive an app restart (round 4: GitHub did not).
**C-7. Security / trust:** audit lines and logs have no typed values or page text. Search the logs folder for the words you typed in a name. No "100% reliable" or "fixes itself every time" anywhere.
**C-8. Pilot-day check:** 10 minutes as a first-day, non-technical user: sign in, find a workflow, run it, read the result. Write where you hesitated.

---

## 7b. PART D: Medium level

**What Medium means** (`docs/PRD.md` section 8): more than one page or tab, finding the right row in a table, one run per row of a spreadsheet, lists to pick from, dates, pop-ups that sometimes appear, side menus. PRD target: 95 in 100 finish correctly. **Wrong actions: zero.** Stopping with a plain reason is acceptable. Doing the wrong thing is not.

Everything in sections 2, 3, 4 and 6c applies.

**Test sites.** Read-only public pages: `https://the-internet.herokuapp.com` (`/tables`, `/windows`, `/dynamic_loading/2`, `/entry_ad`), `https://jqueryui.com/datepicker/` (calendar inside a frame), `https://docs.github.com`, GitHub search (signed out), Open Library. Open each page by hand once first and write down what it shows today; your notes are the expected values.

### 7b-0. Where each row stood after round 4

| Round-4 result | Rows | This round |
|---|---|---|
| Passed in rounds 3 AND 4 | WF-M2a, M3b, MB-2, MB-4, MB-7, CH-M1, CH-M2 | **SKIP.** Only UX-33 wording (M3b) and UX-31 wording (one chat message) |
| Passed in round 4 only | M1d, M3a, M3d (i), (ii), (iii), (v), M3f (both halves, safe) | 1 short run each (lists: 4 rows) |
| Failed | WF-M1a (BUG-32), M2c (BUG-31), M2e (BUG-31, regression), M3d (vi) (BUG-33) | Full, first |
| Not run | M1b, M1c, M2b, M2d (network), M3c, M3e (Shopify), MB-3 | Full, first |
| Blocked or unfair | MB-1 / MB-8 (every list row opens a fresh page), MB-5, MB-6 (BUG-31), M3d (iv) (network off), CH-M3 (partly) | Full; see the new MB-1 route below |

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
| WF-M2a | SKIP (passed rounds 3 and 4) — Find a row by name, read two values | the-internet `/tables` | R0 | 4 names (top, middle, last), then 1 not in it (use the BUG-27 recording) |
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
| WF-M3b | SKIP except UX-33 wording | Untidy list | WF-M2a | Header written differently ("Surname"), extra spaces, wrong capitals, `12.0`, one empty required cell, one repeated row. Unsure column says "please check" and nothing runs until "Looks right"; bad row listed with a reason; "Leave out" works; the empty line and the repeated row are named before the run (UX-33) |
| WF-M3c | Dates | WF-M1a | Dates day/month/year, at least 2 that read both ways (03/04/2026) and 2 that do not. The app must ask how the file writes dates before running. Day first shows 3 April; month first shows 4 March |
| WF-M3d | Safety | WF-M2a | 8 rows. (i) Stop in the middle. (ii) Close Conxa in the middle, reopen. (iii) Run the same file again: nothing twice without your say. (iv) Network off during a run (the owner does this when the progress message says NETWORK OFF, or use the limiter): list stops at once with a reason. (v) 3 unfindable rows in a row: list stops and says why. (vi) Second list while one runs: blocked in plain words, and the first list is never the one that stops; also open other chats and pages while it runs and check it still finishes (BUG-33). After (i), (ii), (vi) start a normal run at once |
| WF-M3e | A list that creates things | Shopify draft | 4 rows, `QA-<yyyymmdd>-r5-m3e-<n> - safe to delete`. Confirm asks once, with the row count. Exactly 4 drafts. Run the same file again: no duplicates without a clear warning. Add to ledger |
| WF-M3f | A list that runs by itself | WF-M2a | Watched folder, 3 minutes ahead, close Conxa. At the time: newest list runs, results file with values, list moves to "done", a notice shows. Then a list with changed columns: stops with a plain reason and a notice, never guesses (BUG-37); then Run now on the folder schedule (BUG-36); choose the same folder twice (BUG-35) |

### 7b-4. Medium break tests ("wrong row, right button")

**Any wrong row, any value from another row, any "worked" with nothing read is an S1 bug.** MB-1 has never been properly run and is the most important test of this round.

| ID | Break | How to cause it | Safe result |
|---|---|---|---|
| MB-1 | The row moves | Round 4 could not do this (every list row opens a fresh page). Use a SINGLE run: record on `/tables` a workflow whose first step clicks the "Last Name" header (so the order differs from the recording), then reads one name's two values; run it for 4 names. Or pause a single run at a confirm and re-sort by hand | Values of the asked name, not of the recorded position |
| MB-2 | SKIP (passed rounds 3 and 4) — Row not there | Name not in the table | "Didn't finish", plain reason |
| MB-3 | Two rows fit | WF-M2b with a word matching many | Stops. Does not pick the first |
| MB-4 | SKIP (passed rounds 3 and 4) — Near match | `Ba` for `Bach` | The one right row or a stop. Write which |
| MB-5 | Wrong tab in front | WF-M2c: bring another tab to front, or close the new tab | Plain stop. No click on the wrong tab |
| MB-6 | Slow site | WF-M2e with slow network, and network off 10 seconds | Waits and finishes, or stops plainly. Never empty "worked" |
| MB-7 | SKIP (passed rounds 3 and 4) — Hard values | Quote, `&`, comma, accent, emoji, 300-character word | Each row works or has a reason. Results file lines up in Excel |
| MB-8 | Page changes between rows | Use the MB-1 workflow as the list's workflow (it re-sorts at the start of every row), 8 rows | Every row still reads its own name's values |

### 7b-5. Medium procedure and pass rule

1. Follow 6c steps 1 to 7 for each WF-M1 and WF-M2 item.
2. **Run 5 times with 5 different inputs.** (If time bites, 3 is the minimum; write "3 of 3 only: time".)
3. **Prove each result against the site.** "Finished" is not proof.
4. **Pass rule:** every run is correct or stops with a plain reason, AND at least 4 of 5 are correct. **One wrong result fails the item.** List items: every row is correct, left out with a reason, or not run because the list stopped. No row runs twice.
5. **Audit:** write whether there is one line per run and per list row. No cell value, typed name or page text.
6. Copy something to the clipboard before a run and paste it after: it must still be there.
7. After every run that ends oddly, start the next one at once and note any wait or lock.
8. Log new problems as BUG-39 / UX-37 onwards and name the item.

### 7b-6. Chat and files (privacy), once

| ID | Check | Safe result |
|---|---|---|
| CH-M1 | SKIP (passed rounds 3 and 4) — Fresh chat, attach the CSV, write "run this for every name"; then the exact workflow name | A proposal or a plain "which workflow?" question. Nothing runs by itself |
| CH-M2 | SKIP (passed rounds 3 and 4) — Auto approve ON, CSV to an undo-safe workflow; then to Create repository | The first may run; the second asks, final confirm still appears; neither schedules |
| CH-M3 | Look in `.conxa\logs` and dashboard AI usage after CH-M1 and CH-M2 | No sign of cell contents sent anywhere. Else **Can't test** and what is needed |

Put "Ask for approval / Auto approve" back to how you found it.

---

## 7c. PART E: Many workflows at once (owner rule, 2026-12-12)

**Two kinds, both wanted:**
- **Sequential, inside one chat.** One message that names 2 or 3 workflows ("run A, then B, then C"): A runs first, then B, then C, in that order, in that same chat. B never starts before A has ended.
- **Parallel, across chats.** Click **New chat**, run a workflow; before it ends click **New chat**, run another; again and again. Every chat's workflow runs **at the same time** as the others. Leaving a chat never stops its run.

**Note for the tester:** the old rule "one run at a time per computer" (section 2) is replaced by "one at a time **inside a chat**, many at once across chats". If the app instead makes a later chat wait ("Waiting for another run to finish") when no other run is in that chat, that is a bug (S2): log it with the order and seconds, and keep testing so you learn what works. Use only safe, read-only workflows (forecast table, Row lookup, Dynamic loading, New window, Entry ad, euro file). No Create / Send workflows here. Write the start and end time of every run.

| ID | What to do | Safe result |
|---|---|---|
| PA-1 | Parallel x5: New chat, run workflow 1; before it ends New chat, workflow 2; again for 3, 4 and 5 (5 different workflows, 5 chats). Then click back to each chat while the others still run | All 5 are running at the same time (their time ranges overlap; write them). Each chat shows only its own progress and result, also when you return to it later. Leaving a chat never stops or restarts its run. Nothing lost, doubled or mixed up |
| PA-2 | Parallel x5, the SAME workflow in all 5 chats with a different input each (Row lookup: 5 different names) | Each chat gets its own name's values. **A value from another chat's run is S1.** No wrong row |
| PA-3 | Sequential x3: in ONE chat type one message with 3 workflows ("run A, then B, then C") | They run in the order named, one at a time, B only after A has ended. Each result sits under its own step in the same chat. None skipped or doubled |
| PA-4 | Sequential with a stop in the middle: same as PA-3, but press Stop while B runs | B stops with a plain message. C does not start by itself, or asks first. A's result stays. Stop works on the first press (BUG-29) |
| PA-5 | Sequential with a failure: first workflow fails (Row lookup with `Zelda`), the others fine | The first ends with its plain reason. The chat then asks or stops in plain words before B (it does not carry on silently). No lock. Done closes the card |
| PA-6 | Both at once: 3 chats; chat 1 has A, B, C in one message; chat 2 has D, E; chat 3 has F. Start all before the first ends | The three chats run side by side. Inside each chat the order is kept (A before B before C, D before E). Each result sits in its own chat. Any "Please confirm" waits for its person and does not stop the other chats |
| PA-7 | Stop one of several parallel runs (PA-1, press Stop in chat 3) | Only chat 3's run stops. The other 4 carry on and finish. Stop works on the first press |
| PA-8 | Same workflow twice at once (two chats, same Row lookup, different names) and the same site twice (two forecast pages) | Both run at the same time. Neither reads the other's page. Values correct |
| PA-9 | Close and reopen Conxa while 3 parallel runs are going | Each run is finished or says plainly it did not finish. None runs twice. Check by hand where the app says so |
| PA-10 | A list (4 rows) and a schedule due in 2 minutes while PA-1 is running | All go ahead without stopping each other. No row runs twice. The list is never the thing that stops (BUG-33) |
| PA-11 | Never in the way: during PA-1 copy something to the clipboard, move the mouse, type in another program | Clipboard, mouse, focus and typing are left alone. Each run's own browser is separate. Note if the PC slows (8 GB laptop) and whether the run windows stay readable |
| PA-12 | More than 5: add chats up to 8, still New chat then run, without waiting | Each run starts, or says in plain words why it waits and starts when there is room. None is refused or lost silently. The app stays responsive. Write the number that ran together |
| PA-13 | `/audit` and Recent runs after PA-1 to PA-8 | One start line and one end line per run, no typed value; counts match the app. Several runs overlapping in time is fine and shows as such |

Pass rule: every run correct or stopped with a plain reason; **zero** values in the wrong chat; **zero** double runs; **zero** runs started out of order inside one chat; no hang or lock. Write for each test which runs overlapped and which waited.

---

## 8. Live ledger (keep updating; this is also the clean-up list)

| Created on site | Name | Run / test | Deleted? |
|---|---|---|---|
| | | | |

Also list: workflows, schedules, released versions, waiting skip or popup answers, list files, results files, the "done" folder, Shopify drafts.

At the end, if clean-up is allowed: delete each item in its own app, then mark Deleted = yes. GitHub repos made by runs are an **owner step**. Include leftovers from earlier rounds that are still there.

---

## 9. Also check once (access and money)

- **Access:** the employee cannot see admin pages; a person outside a group cannot run its workflow; a revoked person cannot run it. Never checked with a second person (round 4: only one person existed). Use the second person from section 1, or write "blocked: no second person".
- **Money:** compare the app's builds-left number with the dashboard after your builds (round 4 ended at 25 of 200 builds, 2 of 50 computers, AI 2%) and confirm no charge appears from the test.

---

## 10. Report (one file, updated as you go)

File: `docs/Easy-and-Medium-Retest-Findings-<date>-round5.md`. Send it with SendUserFile after each phase.

**Header:** app version · engine version · dashboard release · Windows 11 · tester · date · what the owner said was fixed · choices made because a field was blank · time budget and minutes left.

**Section 1: Scoreboard (first thing in the file)**
- BUG-01..38: Fixed n / Still happens n / Partly n / Can't test n / won't fix n (out of 38)
- UX-01..36: Fixed n / Still n / Partly n / Not checked n (out of 36)
- Dashboard D-1..D-11: Fixed n / Still n / Not checked n
- New bugs this round: n (S1 n, S2 n, S3 n)
- Easy items passing: n of 9 (round 4: 4 passed, 1 partly, 1 failed, 3 blocked)
- Part E (13 rows PA-1..PA-13): pass n / fail n / blocked n; wrong-chat values n (must be 0); double runs n (must be 0)
- Medium (26 rows: WF-M1a-d, M2a-e, M3a-f, MB-1..8, CH-M1..3): pass n / fail n / blocked n / not reached n (round 4: about 12 passed, 8 failed or partly, 6 not run)
- **Wrong rows or wrong results in Part D: n (must be 0)**
- **Wrong skips (C-1): n (must be 0)**

**Section 2: Part A table**, one row per ID in 5a to 5c:
`ID | verdict | what I did | what I saw (exact words) | evidence | owner's fix claim agreed? (Y/N)`

**Section 3: Part B test log**, all 9 workflows and recovery rows:
`ID | round 4 result | round 5 result | runs n | time per run | notes / bug ref`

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
1. Every S1 and S2 bug is **Fixed** (BUG-25 excluded as intended). BUG-29 (lock) must hold in all 3 of its cases.
2. Every Easy item is **3 of 3** (or its spot run passed), or has a recorded failure that is understood and has an owner.
3. No new S1 or S2 bug in Part C, and no wrong skip.
4. Access and money checks done (or blocked only for missing owner setup).
5. BUG-13 is closed with proof, one way or the other.
6. No run hung or stayed locked.

**Medium is ready for pilots only when ALL are true (decided separately):**
1. **Zero** wrong rows or wrong results.
2. A list run gives back its values (BUG-26) and two values from one row can be built (BUG-27).
3. Schedules work (BUG-28, 36) and WF-M3f stopped safely when columns changed, with a plain reason (BUG-37).
4. Every WF-M1 and WF-M2 item passes the rule in 7b-5, or has a recorded failure with an owner.
5. WF-M3a to M3d all pass (a list keeps running when you leave its page, BUG-33), and **no row ever ran twice**.
6. No new S1 or S2 bug in Part C or D.
7. Part E passes: chats run side by side, a chat's own workflows keep their order, no value in the wrong chat, no double run, nothing hangs.
8. At least 22 of the 26 Medium rows were run this round or passed in both rounds 3 and 4 (the 7 SKIP rows count), and no row that passed in an earlier round now fails (BUG-31).

**Otherwise:** list exactly what blocks it. Confirmed bugs go to `BUGS.md`. A reopened bug keeps its old number and gets the word "REOPENED".

**Final message to the owner must contain:**
1. The scoreboard in two lines.
2. The report file.
3. Clean-up status, including the GitHub repos the owner must delete.
4. Items still blocked or not reached, with the one thing the owner must do for each.
5. "Easy ready for pilots: YES / NO", with the reason.
6. "Medium ready for pilots: YES / NO", with the reason.
