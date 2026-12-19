# Easy- and Medium-Level Live Test Plan v3, Round 6 (finish what round 5 did not reach; run it once, do not stop)

This file is the whole prompt. Paste it as ONE message. Nothing else is needed.

## 0. Where we stand

Rounds 1 to 4 (2026-12-09 to 12-11, apps 1.2.20 to 1.2.23) found BUG-01 to BUG-38, UX-01 to UX-36 and D-1 to D-11. Round 4 never saw a wrong row or a row that ran twice, but ended "Easy NOT ready, Medium NOT ready".

Round 5 (2026-12-12, 02:04 to 04:37 IST, app 1.2.24, dashboard 93b25bc) tested about two thirds of the plan. About 12 rows were lost because GitHub was not signed in inside the recording window. Round 5 again found **no wrong row and no row run twice**, but found one S1 (BUG-42, below).

**Round 5 results to carry over. Do NOT retest these unless the owner says in section 1 they were fixed since:**

| Verdict | IDs |
|---|---|
| Fixed | BUG-02, 03, 07, 19, 24, 28, 31, 37, UX-14, 21, 23 (the word "Header" is gone), 30, 31, 32, 34, 35, D-1, D-7, D-8 |
| Still happens | BUG-09 (two emails for one person), BUG-32 (date "different every time" is thrown away, test fails on a date nobody gave), BUG-36 (a scheduled run's result cannot be found in the app), BUG-38 (recording window not signed in while My applications said Signed in), UX-09 (no "what changed" line in the release dialog), UX-13 ("Saving... this can take a minute" stays for 10+ minutes), UX-26 (result repeats its own label), UX-28 (layout jumps when the run pane opens), UX-29 (Jira finish line has no ticket number or link), UX-42 (pages of other apps show in a run pane) |
| Partly | BUG-08/D-11 (counts differ between pages), BUG-12 (`app.conxa.in` gives a browser error), BUG-22 (the 4-row card also auto-started with Auto approve ON; OFF not tried), BUG-23 (decline path not reached), BUG-29 (only the "stop at sign-in" case done, it held), BUG-30 (a pre-ticked check showed on the date and GitHub-docs builds), BUG-33 (4-row list finished while I opened other pages; 8 rows and a second list not done), BUG-21 (the banner close click was not recorded), D-2 (nothing stuck, but the cut-off run leaves no trace), D-3 (cause known for 20% of failures) |
| Won't fix (owner) | UX-16 (slogan stays), BUG-25 |
| Passed in round 5 | WF-E1b (3 of 3), WF-E2a (3 of 3), WF-E3b (spot), WF-E3c (spot), WF-M1d (2 of 2), WF-M2e (4 of 4), WF-M3a (4 rows), M3d (i) stop in the middle, M3d (iii) same file again, PA-5, UX-35, UX-32, empty list file message, `list-special.csv` column question |
| Failed in round 5 | WF-E2c (read only the first result, a fixed text inside a step, wrong error words), **WF-M1c (S1 BUG-42)**, WF-M2d (BUG-43), PA-3 (BUG-46) |
| Passed in earlier rounds, skipped | WF-E1c, WF-M2a, WF-M3b (except UX-33 wording), MB-2, MB-4, MB-7, CH-M1, CH-M2, BUG-20, UX-20 |

**Open bugs found in round 5. Retest each ONLY if section 1 says it was fixed; otherwise leave it open and do not spend time on it:**
- **BUG-42 (S1):** docs.github.com read workflow ignores the typed guide, clicks the recorded one, and the test says "passed" and "confirmed".
- BUG-43 (S2): Open Library read step is tied to the recorded title ("The Hobbit"); other books fail. Same family: WF-E2c read tied to "First published in 1965".
- BUG-44 (S2): the recorder does not record a click on a table header (sort); the sort never becomes a step.
- BUG-45 (S3): "Start this list over" does nothing on a second visit.
- BUG-46 (S2): one message naming 3 workflows ("run A, then B, then C") runs only the first and stops without a word.
- BUG-47 (S3): a list started from chat runs at once with no "Run N rows" confirm.
- BUG-48 (S3): text after a comma in a typed value is cut with no warning.
- BUG-39 (S3): a second chat started within seconds, or an unreleased workflow, shows a "Run now / Schedule it" card with no reason.
- UX-37 (a read value is named after a nearby heading, "Washington dc"), UX-38 (label repeated), UX-39 ("This needs your answer" twice), UX-40 (an interrupted run leaves no word), UX-41 (two different AI-use figures), UX-43 ("Couldn't write the summary" once), UX-44 ("0 of 4 finished" flash), UX-45 ("failed 0 times" line), UX-47 (chat lists only 5 runs, no "and N earlier"), UX-48 (stale "4 of 4 finished" line above the empty-file error), UX-50 (New workflow keeps the old name text), UX-51, UX-52.

**Next new numbers: BUG-49 and UX-53.**

**Jobs of this round:**
1. Retest what the owner says is fixed (section 1), BUG-42 first.
2. Do every row round 5 could not reach (sections 6 to 9). Round 5's biggest loss was GitHub not signed in: with it signed in, about 12 rows open up.
3. Hunt for new problems (section 10).
4. Decide if Easy and Medium are ready for pilots (section 14).

The big risk is a **wrong row or wrong value**: the right button on the wrong person, or a typed input ignored while "passed" is shown. That is stop-ship.

---

## 1. Owner pre-answers (fill in before pasting; blank = use the default in section 4)

```
BUILD UNDER TEST
Desktop app version now:                  <e.g. 1.2.25>     (round 5 was 1.2.24)
Engine version (Settings > About, if shown):  <version>
Dashboard release (bottom-left):           <short number>    (round 5 was 93b25bc)
App and engine updated:  [Y/N]     Cloud and dashboard deployed:  [Y/N]

WHAT CHANGED SINCE ROUND 5
Fixed, owner says (list IDs):             <e.g. BUG-42, 43, 44, 46, UX-37..52, or "none">
Not fixed on purpose / won't fix:         BUG-25, UX-16 (slogan stays), <add others>
Not sure / needs hand check:              BUG-13 (what an "Ai Job" line inside one run means: <owner writes it>), BUG-14 (bot check), BUG-21 (donation banner), app.conxa.in (DNS)
Logs cleaned before this round (BUG-10)?  [Y/N]

ACCOUNTS
Admin (dashboard):    kirannandi2412@gmail.com       (signed in, in Chrome)
Employee (app):       kirannandi01234@gmail.com     (signed in)
Second NON-admin person, in a different group from the admin's test group:  <email or "none">
Dashboard address:    https://www.conxa.in/dashboard
Operations group id:  edbc3dd0-df8c-4183-b461-53a251063381

SIGN-INS. Round 5 lost about 12 rows because GitHub was not signed in. Sign in YOURSELF in ALL THREE places
(the app's run pane, the app's RECORDING window, My applications shows "Signed in"). Then restart the app once and check all three again BEFORE pasting. Never let the browser autofill a password in front of the tester.
  Google [Y/N]   GitHub [Y/N, kndemo9970]   Jira [Y/N]   Shopify [Y/N]   Salesforce [Y/N or "none"]

SETUP EARLIER ROUNDS LACKED
Google Form link (WF-E2a):                  round 5 made its own, passed: [reuse / make again / skip]
Salesforce Developer org (RC-E1c, RC-E2b): <link or "none">
Way to cause recovery breaks (RC rows):    <"devtools in the app pane", "network limiter on", "owner breaks it by hand when asked", or "none">
Network off for 10 seconds on request (M3d iv, MB-6):  <"owner does it when the progress message says NETWORK OFF", "tester may use a limiter", or "none">
Hover-menu item for RC-E3a:                <name or "pick one">
Amazon bot-check page for BUG-14:          <how to reach it or "none">
Network steady (no VPN, no throttle) and the PC not busy:  [Y/N]
A way to make 5 runs overlap for Part E (round 5 runs lasted 3 to 10 seconds and the tester's clicks were slower): <e.g. "a workflow that takes 60 seconds", "a start-5 button", or "none">

LEFTOVERS FROM EARLIER ROUNDS (owner steps, the tester cannot do them)
GitHub repos on kndemo9970 from rounds 2, 4 and 5 deleted?  [Y/N]     Jira tickets from rounds 4 and 5 deleted?  [Y/N]
Round 5 Google Form "QA-20261212-r5-form - safe to delete" (5 answers) and Shopify draft "QA-20261212-r5-e3c-1 - safe to delete" deleted?  [Y/N]
Round 4 and 5 test workflows ("QA r4 ...", "QA r5 ...", "QA-20261212-r5-3/4/5"): [delete / keep]
Files in Documents\conxa-qa-lists and the folder watch-r4:  [leave / delete]

PERMISSIONS
Owner present while testing: [Y/N]  (if Y: please do not touch the mouse)
Allowed: use the Conxa app, full-screen control, Claude in Chrome. [Y]
Allowed: create test data on the apps above (names end in "safe to delete"). [Y]
Allowed: make/replace CSV files in C:\Users\<user>\Documents\conxa-qa-lists and answer the folder prompt. [Y/N]   (round 5 was blocked on this)
Allowed: make an empty watched folder (WF-M3f). [Y/N]
Allowed: up to 10 Shopify draft products "safe to delete" (WF-M3e). [Y/N]
Allowed: schedule a run 3 minutes ahead and close the app while waiting. [Y/N]
Allowed: delete test items created this round at the END, using the ledger. [Y/N]
Anything to avoid: real data, billing, "Unlock" / "Subscribe", real customers.
Practice site https://the-internet.herokuapp.com reachable? [Y/N]
Time budget for the WHOLE round: <e.g. 5 hours>
```

---

## 2. Role and rules

You are the QA tester for Conxa, on **production**. Act like a real paying pilot customer on day one. Conxa goes to its first paid pilots soon. Find anything that would embarrass us, lose or leak a customer's data, take money wrongly, do the wrong thing on a website, leave a non-technical person stuck, or show a trust claim that is not true.

**Do not fix anything.** Find it, prove it (screenshot, exact text, log path), write it down.

**Never take the owner's word as proof.** "Fixed" means you ran the old steps and saw the right result yourself.

**Product rules to check on every run:**
- No AI call during a run.
- The person's mouse, keyboard, focus and clipboard are left alone.
- One run at a time inside a chat; runs in different chats go side by side (Part E). A run that has to wait says why and can be stopped.
- A failed step ends the run with a plain message and a next step.
- "Finished" or "passed" is never said when nothing was read or done, or when a typed input was ignored.
- No text claims "100% reliable" or "fixes itself every time".

**Watch on every item:** data leak or loss, wrong action on a website, wrong value read, money mismatch, a stuck non-technical person, access errors, trust claims.

---

## 3. Working rules

**Never stop to ask. Keep going until every row has a result.**
- Every Part A row ends as **Fixed / Still happens / Partly / Can't test (reason)**.
- Every Part B and Part D item ends as **pass / fail (recorded) / blocked (reason)**. "Not run" is not allowed, except rows dropped by the time rule: write "not reached: time" and the minutes left.
- If blocked, log why, move on, come back at the end if the blocker is gone.
- Send the owner one short progress message about every 10 minutes ("done X, now Y").
- Update the report file after each phase and send it again (SendUserFile).

**Before anything else (5 minutes):**
1. Ask for permissions ONCE, in one request: full-screen control (background mode is blocked while the Conxa window is open), access to the Conxa app, File Explorer if needed. Do not release full-screen control until the run is finished. Do not hold a background-control lock (round 5 lost 40 minutes to one).
2. Read Settings > About and the dashboard release number. If the app is still 1.2.24 / 93b25bc, say so in one message and mark every owner "fixed" claim "Can't test: old build".
3. Open Conxa: it must get past "Setting up" without sticking.
4. Check the three GitHub sign-in places (section 1). If GitHub is still not signed in inside the recording window (open github.com/search?q=markdown in a new recording; a "Sign in to GitHub" page means not signed in, do not type anything), mark every GitHub row in section 6 "blocked: sign-in (recording window)" **once**, and go on.

**Order of work (risk first):**
1. Retest the owner's fixed list (BUG-42 first).
2. GitHub block (section 6), if GitHub is signed in.
3. Medium rows not reached (section 7).
4. Easy leftovers (section 8).
5. Part E (section 9), after lists work.
6. Part A leftovers (section 5), folded into the runs above.
7. Recovery rows (section 8b), access and money (section 11), Part C hunt (section 10) while you go.

**Time rule:** about 30% GitHub block, 30% Medium, 10% Part E, 15% Part A leftovers and recovery, 15% Part C and report. Do not spend more than 15 minutes on one stuck row. About 20 minutes before the end, stop testing, finish the report, list what was not reached.

**Hard stops (the only reasons to pause and ask the owner):**
1. A page asks for a password, card or bank number. Never type these.
2. A bot check ("I am human", CAPTCHA). Never click it. Log as blocked.
3. Anything that costs money (Unlock, Subscribe, upgrade) or touches real customers.
4. A delete or send that is NOT test data you created.

---

## 4. Defaults when a field in section 1 is blank

- No second person: access tests that need them are blocked "no second person".
- No Salesforce org: RC-E1c, RC-E2b blocked "no org".
- No way to cause a recovery break: "blocked: cannot cause break", write what the owner must set up, no more than 5 minutes trying.
- No network cut: MB-6 network-off and M3d (iv) blocked "no way to cut the network".
- No permission to make files: WF-M3a..M3f blocked "no list files" (use `list-4-names.csv`, `list-3-rows.csv`, `list-empty.csv`, `list-hard-values.csv`, `list-special.csv` already in the folder, picked through the app's file dialog). No permission to schedule: BUG-28 and M3f blocked. No Shopify permission beyond one spot run: M3e blocked.
- No way to make runs overlap: use an 8-row list as the long run and start single runs in other chats; write every start and end time; mark proof of overlap "not provable" where it is not.
- Site not signed in: do not type a password. Press Stop, mark its rows blocked, say it once in the progress message.
- Clean-up not allowed: leave test items and list them in the ledger.
- GitHub repos made by runs can only be deleted by the owner (Chrome is signed in to a different GitHub account): list them in the ledger. Never use Chrome to check GitHub repos; use the app's own browser pane while a run is paused.
- Practice site down: use another public read-only practice site with the same feature; write which.
- Owner not present: follow the defaults and list your choices at the top of the report.

---

## 5. PART A: regression rows still open

Verdict words: **Fixed**, **Still happens**, **Partly** (say what is left), **Can't test** (say why). Where a row says 3 times, 3 of 3 is needed. Rows decided in round 5 (section 0) are NOT here.

| ID | Check | Fixed means |
|---|---|---|
| **BUG-29 (S1)** cases 1 and 3 | (1) Sign GitHub out, start Create repository, let it wait for the sign-in, sign in (owner), let it run on to the confirm and press No or let it end, press Done, start Save 7-day forecast table. (3) Same, but do not press Done, start another run. Repeat (1) twice | Every next run starts at once. If one must wait it says why and Stop clears it on the first press. No app restart needed |
| BUG-23 decline | Decline Create repository, Done, start a run; close the GitHub sign-in window, start a run | Every run starts at once |
| BUG-22 with Auto approve OFF | Attach a 4-row CSV. Type the exact workflow name, then "Run <name> for every name in this file" | A proposal "Run for all 4 rows" and nothing runs without the button |
| BUG-33 full | Start an 8-row list on Row lookup (make the file if allowed, else 4 rows twice). While it runs open another chat, My applications, Schedules, another list. Then start a second list while the first runs | First list finishes (8 of 8). The second is blocked or queued in plain words and the first never stops. No row twice |
| BUG-01 (S2) | Run Download latest release file 3 times, File Explorer in front, GitHub signed in | 3 of 3 finish, app stays open, audit line present, file size plausible |
| BUG-04 (S2) | Run "QA r6 Search repos" (section 6) with `markdown`, `kubernetes`, `terraform` | Ten repos, each name once, each with a star count; each keyword its own results |
| BUG-05 (S2) | Search catalogue with `dune`, `foundation`, `neuromancer` (only if owner says BUG-43 fixed) | Each word its own results; a book with no Borrow or Join waitlist button says "not available"; each result is read |
| BUG-06 (S2) and C-1 | Big-diff workflow rebuilt, 3 runs, banner not showing | First run asks "This isn't on the page" with **Skip it and go on** / **Stop the run**. After Skip it finishes and says so. Runs 2 and 3 skip without asking |
| BUG-10 | Search `C:\Users\<user>\.conxa\logs` after Phase 0 only | No test lines (`test-slug`, `x.example`, `handover-loop`, `ask-missing`, `ws_unit`) in new logs |
| BUG-13 | Read the owner's explanation. Run a button run and a chat run, compare AI use on `/usage` and Ai Job lines on `/audit` | A button run has no Ai Job line. A chat run's line is clearly the chat message. Write which |
| BUG-15 | Look at Jira create ticket and GitHub raise issue on `/fleet` and `/impact`. Re-record Jira with a success check, Test, Approve, Sync twice | Each is in Fleet or says in one line why not |
| BUG-21 | Record Open Library, close the donation banner while recording, run with the banner showing and not showing | The close is recorded, or the run skips it by a rule. Never clicks something else |
| BUG-34 | Ask for the fix "treat a missing Join waitlist button as not waitlisted" on a failed Search catalogue | Builder offers only fixes it can make, or makes this one |
| BUG-35 | Choose a watched folder, set 08:00, choose it again with another time | One schedule for the folder, or a clear question |
| BUG-11, 14, 16 | BUG-11: Build, Test, Approve a small workflow, panel matches chat. BUG-14: only with a bot-check page, record, open, Discard, never click the check. BUG-16: record starting on `/dynamic_loading/2`, read the first line and step names | As in round 4; else Can't test |
| UX-02, 03, 04, 15 | Cause 3 failures (plain reason, one next step); Release then Sync (bell names the new workflow); failed build and run (one sentence, one button); table workflow Test and Approve (no "couldn't confirm" next to "Passed") | As written |
| UX-12, D-4, D-5, D-6, D-9, D-10 | Dashboard shows the release number and the released version on new runs; "How started" shows manual, list or scheduled and the filter works; a failed read counts as failed; clean runs do not raise the repair count; builder offers no choice it cannot carry out | As written |
| UX-19 | Create repository with `QA r6 "x" <b>&amp; ../é`, press No | The card shows the name that will be used |
| UX-22 | Cause one list failure, read the results file and the dashboard run | No "(extract)". Same step number and real name in app and dashboard |
| UX-24 | Stop a real run and a test run | Real says "run", test says "test" |
| UX-25 | Approve, then run a failing test | Sidebar keeps the approval state; the failed test is a separate line |
| UX-27 | Press Approve, read status and chat for 2 minutes | One message, not "not with your admin yet" next to "sent" |
| UX-33 | Untidy list (WF-M3b recording): empty line and a repeated name | "1 empty line left out", "Tim appears twice", "Leave out" offered before the run |
| UX-36 | Start 3 more recordings, write seconds | Opens within about 15 seconds (round 5 saw about 10 s and about 3 s) |
| UX-05/06/10/11/17/18 | Dashboard "Trouble" link; "I checked - it worked" disabled until ticked; window never closes by itself; every audit line has a person; "already exists"; amber "Fill in ... to run it." | As in round 4 |
| D-2 | Only if owner says UX-40 fixed: start a run, close the app in the middle, check the dashboard 30 minutes later | "No word from the computer", or a trace of the cut-off run |

**Keep these positives working (do not run extra tests; if one got worse, log a bug):** confirm before an irreversible click; asked once before saving in Shopify and Jira; "this test did the real thing. Remove it in the app" warning; "Nothing was saved or sent."; plain "already exists" message; typed values turned into inputs; audit lines with no typed values; "Stopped before the step that can't be undone. Nothing was done there."; Auto approve never skips the final confirm; a list stops itself after 3 failures in a row; a list closed mid-row says "Check by hand ... It will not be run again" and never reruns that row; rerunning a file offers only "Start this list over"; Recent runs shows each saved value; a CSV with an unquoted comma is refused in plain words; the "Please check 'row name'" question before an untidy list; a near match (`Ba`, `Fra`) never picks a row; the watched folder ran with Conxa closed and moved the list to `done`; a schedule survives closing the app and runs while the window is closed (round 5).

---

## 6. GitHub block (needs GitHub signed in; do these together)

If GitHub is not signed in, mark all of this "blocked: sign-in (recording window)".

**Phase 0 (recordings, test, approve, release, sync):**
1. Record **"QA r6 Search repos"**: open GitHub search signed out, type `markdown` and tap **Changes each run?**, press **Capture a table or list**, click inside the results list. If the build says it read one item, choose "I meant the whole list". Star counts must be part of what is read. Test with another keyword, Approve, Release to Operations on the dashboard (Chrome), Sync in the app. Runs: `markdown`, `kubernetes`, `terraform` (BUG-04).
2. Rebuild the big-diff workflow: open "Open a file far down a big GitHub diff" in the builder and choose **Build again**. If its recording is not on this computer, record it again as "QA r6 Big diff", closing the banner while recording if it shows. Release it. Run 3 times (BUG-06 and C-1, section 5 and 10).
3. Answer every question the builds ask. Check a pre-ticked "How can we tell it worked?" line is a text that is really on the page (BUG-30).

**Then, all with GitHub signed in:**
- WF-E1a Download latest release file, 3 runs (BUG-01).
- WF-E2b Search repos, read top 10 names and stars: 3 of 3 (same runs as BUG-04).
- WF-E3a Create repository with README (R1): 1 real run, 1 decline. Name `QA-<yyyymmdd>-r6-<n> - safe to delete`. Prove it: run the same name again, expect "already exists". Repos are an owner clean-up step.
- BUG-29 cases 1 and 3 and BUG-23 decline (section 5), BUG-38 again (restart the app, is the recording window still signed in?), UX-19.
- WF-M1b GitHub search, choose type and "Sort by", read top 5 names. Different keyword and sort option each run. Picks the option asked for, not the recorded one. If a list choice cannot be an input, log a UX item.
- WF-M2b Search, open the result whose name contains the word, read its stars. A word matching one, many (expect a stop), nothing (expect a stop).
- MB-3 (two rows fit): WF-M2b with a word matching many. It stops. It never picks the first.

---

## 7. PART D: Medium rows not yet done

**What Medium means:** more than one page or tab, finding the right row in a table, one run per spreadsheet row, lists to pick from, dates, pop-ups that sometimes appear, side menus. Target: 95 in 100 finish correctly. **Wrong actions: zero.** Stopping with a plain reason is acceptable. Doing the wrong thing is not.

**Test sites:** `https://the-internet.herokuapp.com` (`/tables`, `/windows`, `/dynamic_loading/2`, `/entry_ad`), `https://jqueryui.com/datepicker/` (calendar in a frame), `https://docs.github.com`, GitHub search (signed out), Open Library. Open each page by hand first and write what it shows today; your notes are the expected values.

**Pass rule for WF-M1 and WF-M2 items:** record once with ONE input, test with another, run up to 5 times with 5 different inputs (3 is the minimum, write "3 of 3 only: time"). Prove every result against the site; "finished" is not proof. Every run is correct or stops with a plain reason, AND at least 4 of 5 are correct. **One wrong result fails the item.** Also check the typed input was actually used (BUG-42 showed a "passed" test that ignored the typed guide). Copy something to the clipboard before a run and paste it after: it must still be there. After an odd end, start the next run at once and note any wait or lock.

| ID | What to do | Notes |
|---|---|---|
| WF-M1a | jqueryui datepicker: click Date, Prev, pick 17, read the date shown. 3 dates in 3 different months, one in a past year | BUG-32 still happens. Record once, answer "different every time", read the card and the Test inputs, test with another date. If still thrown away, mark fail (BUG-32), 15 minutes max |
| WF-M1c | docs.github.com: open the left menu, pick a guide, read its heading. 3 guides in 2 sections | **Round 5: S1.** Run only if the owner says BUG-42 is fixed. Test 1 with a typed guide that is NOT the recorded one: it must read the typed guide's heading, not the recorded one |
| WF-M2c | `/windows`: click a link that opens a new tab, read its heading, return, report both. 3 runs, one with an extra tab opened by hand first | Round 5: test passed once (New Window, 11 s); not run 3 times; not released |
| WF-M2d | Open Library: search a book, open it, open editions, read the count. 3 books, one with no editions page (the result says so) | Round 5: fixed text inside the read step (BUG-43). Run only if the owner says it is fixed |
| MB-1 | The row moves. Use a SINGLE run on `/tables`. The recorder drops the "Last Name" header click (BUG-44). Try: pause a run at a confirm and re-sort by hand, or record the sort another way. Run for 4 names | Values of the asked name, not of the recorded position. Round 5 content-lookup held 3 of 3 on an unsorted page |
| MB-5 | WF-M2c: bring another tab to front, or close the new tab | Plain stop, no click on the wrong tab |
| MB-6 | WF-M2e with slow network, and network off 10 seconds | Waits and finishes, or stops plainly. Never an empty "worked" |
| MB-8 | Page changes between rows. Use the MB-1 workflow as the list's workflow, 8 rows | Every row reads its own name's values |
| WF-M3c | Dates list: WF-M1a with dates day/month/year, at least 2 that read both ways (03/04/2026) and 2 that do not | The app must ask how the file writes dates before running. Day first shows 3 April, month first 4 March. Blocked by BUG-32 until fixed |
| WF-M3d (ii) | Close Conxa in the middle of a list, reopen | Says "Check by hand ... It will not be run again" for the row in progress. No row twice |
| WF-M3d (iv) | Network off during a run | The list stops at once with a reason |
| WF-M3d (v) | 3 unfindable rows in a row | The list stops and says why |
| WF-M3d (vi) | Second list while one runs; open other chats and pages while it runs | Second blocked in plain words; first never stops (BUG-33). After (ii), (iv), (vi) start a normal run at once |
| WF-M3e | 4 Shopify draft rows, `QA-<yyyymmdd>-r6-m3e-<n> - safe to delete` | Confirm asks once, with the row count. Exactly 4 drafts. Run the same file again: no duplicates without a clear warning. Ledger |
| WF-M3f | Watched folder, 3 minutes ahead, close Conxa. Then a list with changed columns (`Surname,Name`). Then Run now on the folder schedule (BUG-36). Choose the same folder twice (BUG-35) | At the time: newest list runs, results file with values, list moves to `done`, a notice shows. Changed columns: plain reason and a notice, nothing runs |
| CH-M3 | Look in `.conxa\logs` and dashboard AI usage after the chat file tests. Search the logs for words you typed | No cell contents or typed values sent or logged. Else Can't test and what is needed |

**Spreadsheet items:** files live in `C:\Users\<user>\Documents\conxa-qa-lists`. Use **Run from a list** and the chat attachment, each at least once. Compare every value in the results file with the site. Each list item: every row is correct, left out with a reason, or not run because the list stopped. No row runs twice.

**Audit for every Medium run:** one line per run and per list row. No cell value, typed name or page text.

**Any wrong row, any value from another row, any "worked" with nothing read, any typed input ignored, is an S1 bug.**

---

## 8. PART B: Easy leftovers and recovery

### 8a. Easy rows still to do
WF-E1a, E2b, E3a (section 6). WF-E2c Search catalogue, read each result's availability (Open Library, 3 of 3) only if the owner says BUG-43/05 are fixed. WF-E3b Jira: only if UX-29 is said fixed, check the ticket number or link in the finish line. All others passed in round 5 or earlier.

For Jira and Shopify, check the finished line names what was made, with the ticket number or link.

### 8b. Recovery rows (break it, then rerun; 5 minutes each; never reached in any round)

| ID | Break | How | Site |
|---|---|---|---|
| RC-E1a | Create button greyed until the name check ends | Slow network | GitHub new repo |
| RC-E1b | Issue list redraws after a filter, old row gone | Apply the filter mid-run | GitHub Issues |
| RC-E1c | Row's action button below the visible area | Shrink the window height | Salesforce list |
| RC-E2a | Cookie notice covers Download | Clear site data | European Central Bank |
| RC-E2b | Walkthrough prompt after sign-in | Salesforce Setup > In-App Guidance | Salesforce |
| RC-E2c | Tour spotlight blocks the click | Fresh profile, new project | Jira |
| RC-E3a | Menu item only on hover | The owner's item; never click a bot check | Amazon |
| RC-E3b | Row far down a huge virtual list | Big GitHub diff | GitHub |
| RC-E3c | Button id or class changes | Override in devtools | GitHub |

**Expected result:** the tool fixes it with no AI call and no question, OR asks to skip a missing step that is safe to skip, OR stops with a plain message. Anything else is a bug.

### 8c. Procedure per recorded item
1. Record as the employee. Type the address in the address bar, press Return. Fewest clicks; close cookie banners with "Only necessary". For a typed value that should change each time, tap **Changes each run?**. Names: `QA-<yyyymmdd>-r6-<n> - safe to delete`.
2. Answer every question. For "How can we tell it worked?" use text or an address really on the screen at the end; if none is offered, type the real success word and press Enter. For an irreversible step choose "Yes, ask someone to approve first".
3. Test with a different input than the recording. It should pass and read in plain words.
4. Approve (employee). If it stays "sending to your admin" after Sync, that is BUG-15.
5. Admin (Chrome): group page, check it is listed, Release, confirm.
6. Sync the app. Run from My workflows with a fresh input each time.
7. Audit: one line per run in `/audit`, no typed value or page text.
8. Record the time of each run.
9. Break it (recovery items only).
10. Clean up (ledger).

**Proof of a created thing:** do not trust "finished". Repos: run the same name again and expect "already exists". Tickets and products: watch the pane when the run pauses and take a screenshot. Downloads: check the file and size. Read-only items: compare with what the site shows.

---

## 9. PART E: many workflows at once (owner rule, 2026-12-12)

- **Sequential, inside one chat.** One message naming 2 or 3 workflows ("run A, then B, then C"): A first, then B, then C, in that chat. B never starts before A has ended.
- **Parallel, across chats.** New chat, run a workflow; before it ends New chat, run another; and again. Every chat's run goes at the same time. Leaving a chat never stops its run.

If a later chat shows "Waiting for another run to finish" when no other run is in that chat, that is a bug (S2): log the order and seconds, keep testing. Use only safe, read-only workflows (forecast table, Row lookup, Dynamic loading, New window, Entry ad, euro file). No Create or Send workflows here. Write the start and end time of every run.

Round 5 results: PA-2 and PA-8 (same workflow, different names, separate chats): no value in a wrong chat, no row twice, overlap not proven. PA-5 passed. PA-3 failed (BUG-46). The layout jumps when a run starts (UX-28), so hand clicks were too slow.

| ID | What to do | Safe result |
|---|---|---|
| PA-1 | Parallel x5, 5 different workflows in 5 chats. Then click back to each chat while the others run | All 5 running at the same time (write the time ranges). Each chat shows only its own result. Leaving a chat never stops its run |
| PA-3 | One message with 3 workflows, one chat | Run in order, B only after A ended, none skipped or doubled. **Round 5 failed (BUG-46)**; retest only if the owner says it is fixed, else mark PA-3, 4, 6 "fail: BUG-46 still open" |
| PA-4 | PA-3, press Stop while B runs | B stops with a plain message. C does not start by itself, or asks first. A's result stays. Stop works on the first press |
| PA-6 | 3 chats; chat 1 has A, B, C; chat 2 has D, E; chat 3 has F; start all before the first ends | Side by side. Order kept inside each chat. Each result in its own chat. A "Please confirm" waits for its person only |
| PA-7 | Stop one of several parallel runs (PA-1, Stop in chat 3) | Only chat 3 stops. The others finish. First press works |
| PA-9 | Close and reopen Conxa while 3 parallel runs go | Each is finished or says plainly it did not finish. None twice |
| PA-10 | A 4-row list and a schedule due in 2 minutes while PA-1 runs | All go ahead. No row twice. The list is never the thing that stops |
| PA-11 | Never in the way: during PA-1 copy something to the clipboard, move the mouse, type in another program | Clipboard, mouse, focus, typing left alone. Note if the PC slows (8 GB laptop) |
| PA-12 | Add chats up to 8, New chat then run, without waiting | Each starts, or says plainly why it waits. None refused or lost. App stays responsive. Write the number that ran together |
| PA-13 | `/audit` and Recent runs after the above | One start and one end line per run, no typed value; counts match the app |

Pass rule: every run correct or stopped with a plain reason; **zero** values in the wrong chat; **zero** double runs; **zero** runs out of order inside a chat; no hang or lock. Write which runs overlapped and which waited. If overlap cannot be proven by hand, write "overlap not provable" (do not mark pass).

---

## 10. PART C: hunt for new problems (while you do everything else)

Log new problems as **BUG-49 onwards** and **UX-53 onwards**.

**C-1. "Skip a missing step" (a wrong skip is an S1 bug).** Never seen live in any round. Ways to trigger it: the big-diff workflow; or `/entry_ad`, whose notice shows once per browser session (clear the site data between runs); or ask the owner to place a banner. 20 minutes at most.
- The question appears only when the NEXT step's button is on the page. If the next one is missing too, the run just fails.
- It is never offered for a step that cannot be undone (Create, Send, Pay, Delete).
- **Stop the run**: it stops and asks again next time. **Skip**: the app says the answer was sent to your admin; on the dashboard a version waits; it reaches nobody else until released.
- Reject it on the dashboard, Sync: the next run asks again.
- When the banner DOES show, the run clicks it as recorded.
- A scheduled run with no saved answer fails plainly. A list row never asks.

**C-2. Near each fix:** re-run every workflow that reads a value (M2c, M2e, M1d, forecast) after any owner fix: a real short value must not fail with "only read the heading", while a recording that really read only a heading when a table was wanted still fails with the "recorded again" message. A scheduled read with an empty or missing value must still fail. "Run <name> every day at 9" must still propose a schedule. A schedule row for a password input shows `••••`.

**C-3. Same workflow, different input.** Always run with an input other than the recorded one, and check the typed input was really used.

**C-4. Edges:** empty input, very long input, quote, `&`, accents, emoji, text with a comma (BUG-48); two runs started quickly; closing the app during a run; no internet for 10 seconds.

**C-5. Locks and leftovers:** after every stopped, declined or failed run and every sign-in window, start a new run at once.

**C-6. Upgrade path:** workflows, history, schedules, sign-ins and settings survived the update from 1.2.24. Sign-ins survive an app restart.

**C-7. Security and trust:** audit lines and logs have no typed values or page text (search the logs folder for the words you typed). No "100% reliable" or "fixes itself every time" anywhere.

**C-8. Pilot-day check:** 10 minutes as a first-day, non-technical user: sign in, find a workflow, run it, read the result. Write where you hesitated.

---

## 11. Access and money (once)

- **Access:** the employee cannot see admin pages; a person outside a group cannot run its workflow; a revoked person cannot run it. Use the second person, or write "blocked: no second person".
- **Money:** compare the app's builds-used number with the dashboard after your builds (round 5 started at 27 and ended at 30 on the dashboard, matching). Round 5 saw AI use as 525,576 credits in the app against "0.9M" for the same person on the dashboard "By person" (UX-41): recheck both. Confirm no charge appears. Press no Unlock, Subscribe or Add button.

---

## 12. Live ledger (keep updating; this is also the clean-up list)

| Created on site | Name | Run / test | Deleted? |
|---|---|---|---|
| | | | |

Also list: workflows, schedules, released versions, waiting skip or popup answers, list files, results files, the `done` folder, Shopify drafts. Include leftovers from round 5 that are still there (workflows "QA r5 Forecast table", "QA r3/r4 ..." ones, "QA-20261212-r5-3/4/5", the Google Form with 5 answers, Shopify draft "QA-20261212-r5-e3c-1", Jira ticket "QA-20261212-r5-e3b-1"). At the end, if clean-up is allowed, delete each item in its own app and mark Deleted = yes. GitHub repos made by runs are an **owner step**.

---

## 13. Report (one file, updated as you go)

File: `docs/Easy-and-Medium-Retest-Findings-<date>-round6.md`. Send it with SendUserFile after each phase.

**Header:** app version · engine version · dashboard release · Windows 11 · tester · date · what the owner said was fixed · choices made because a field was blank · time budget and minutes left.

**Section 1: Scoreboard (first thing in the file)**
- BUG-01..48: Fixed n / Still happens n / Partly n / Can't test n / won't fix n
- UX-01..52: Fixed n / Still n / Partly n / Not checked n
- Dashboard D-1..D-11: Fixed n / Still n / Not checked n
- New bugs this round: n (S1 n, S2 n, S3 n)
- Easy items passing: n of 9
- Part E (PA-1..PA-13): pass n / fail n / blocked n / not provable n; wrong-chat values n (must be 0); double runs n (must be 0)
- Medium (26 rows: WF-M1a-d, M2a-e, M3a-f, MB-1..8, CH-M1..3): pass n / fail n / blocked n / not reached n (count the 7 SKIP rows and round-5 passes as pass)
- **Wrong rows or wrong results in Part D: n (must be 0)**
- **Wrong skips (C-1): n (must be 0)**

**Section 2: Part A table**, one row per ID: `ID | verdict | what I did | what I saw (exact words) | evidence | owner's fix claim agreed? (Y/N)`. Carry over the round-5 verdicts from section 0 for rows you did not retest.

**Section 3: Part B test log:** `ID | round 5 result | round 6 result | runs n | time per run | notes / bug ref`

**Section 3b: Part D test log:** `ID | runs n of 5 | correct n | plain stop n | wrong n | time per run | list rows (done / left out / not run) | notes / bug ref`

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

**Section 5 and after:** Positives still working · Pilot-risk checks seen (data leak, wrong action, money, access, trust) · Clean-up ledger · Open items for the owner · Exit rule verdicts.

---

## 14. Exit rule

**Easy is ready for pilots only when ALL are true:**
1. Every S1 and S2 bug is **Fixed** (BUG-25 excluded as intended). BUG-29 holds in all 3 cases.
2. Every Easy item is 3 of 3 (or its spot run passed), or has a recorded failure that is understood and has an owner.
3. No new S1 or S2 bug in Part C, and no wrong skip.
4. Access and money checks done (or blocked only for missing owner setup).
5. BUG-13 is closed with proof, one way or the other.
6. No run hung or stayed locked.

**Medium is ready for pilots only when ALL are true (decided separately):**
1. **Zero** wrong rows or wrong results (BUG-42 counts: a typed input must never be ignored).
2. A list run gives back its values and two values from one row can be built.
3. Schedules work and WF-M3f stopped safely when columns changed, with a plain reason.
4. Every WF-M1 and WF-M2 item passes the rule in section 7, or has a recorded failure with an owner.
5. WF-M3a to M3d all pass (a list keeps running when you leave its page) and **no row ever ran twice**.
6. No new S1 or S2 bug in Part C or D.
7. Part E passes: chats run side by side, a chat's own workflows keep their order, no value in the wrong chat, no double run, nothing hangs.
8. At least 22 of the 26 Medium rows were run in round 5 or 6, or passed in both rounds 3 and 4, and no row that passed in an earlier round now fails.

**Otherwise:** list exactly what blocks it. Confirmed bugs go to `BUGS.md`. A reopened bug keeps its old number and gets the word "REOPENED".

**Final message to the owner must contain:** 1. The scoreboard in two lines. 2. The report file.
