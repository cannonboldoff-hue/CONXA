# Conxa Easy and Medium Retest, Round 5 (in progress)

Header: app 1.2.24 (Settings > About) · engine version not shown in About · dashboard release 93b25bc · Windows 11 · tester: Claude · date 2026-12-12 (started 02:04 IST)
Owner said fixed: all of BUG-29..38, UX-23..36, D-11 and the "Partly" items. Not fixed on purpose: BUG-25. UX-16 slogan stays (owner decision per plan).
Choices because the section 1 form was blank: no second person, no Google Form link, no Salesforce org (the app's My applications list has no Salesforce row), no way to cause recovery breaks, no list folder, no Shopify permission to draft products given: all treated as the section 3 defaults. Time budget not given.
Time lost: about 40 minutes at the start to a tool lock (my own mistake: a background-control hold blocked the full-screen tools until released). Round-4-style "not reached: time" rows are possible.

Build check: both app (1.2.24) and dashboard (93b25bc) are NEW builds (round 4 was 1.2.23 / c95f412). App opened and got past "Setting up" without sticking.

## Phase 0 so far

| Step | Result |
|---|---|
| 1. Old "Save 7-day forecast table" run once | Failed in 11 s with plain words: "This workflow only read the heading “Extended Forecast for”, not what is under it. It needs to be recorded again." Step shown as "Reading a value". Offered Done / Run again. OLD recording still refuses (BUG-03 half one: good). |
| 2. Re-record "QA r5 Forecast table" | Recording window opened in about 10 s (UX-36 looks good, 1 of 3 so far). Capture a table or list, click inside forecast: step read "This Afternoon High: 52 °F Slight Chance Rain T..." (the table, not the heading). No "short heading" question appeared. Only one build question was asked ("same place every time or different?"), then "Should we show “Washington dc” to the user when it finishes?" (step is named after the heading near the table, not what was read: see UX-37). Test inputs: "No inputs". No "How will we know it worked?" question at all, so no pre-ticked check (BUG-30 could not occur; see note). Test passed in 27 s with the real 7-day text. Approved, released to Operations (v1.0.0, dialog: "Release ... to Operations? 1 person gets it on their computers at the next sync." no "what changed" line: UX-09 still), Synced. |
| Run from app 3 times | 3 of 3 finished in about 30 s each with the same real text: "Washington dc: Tonight Low: 32 °F Clear Saturday High: 50 °F Sunny ..." matching what weather.gov showed. |

## Findings so far

### UX-37: read step named after a nearby heading, not what was read
Screen: Builder question after compile. Role: author. Found in: Phase 0 (forecast).
Problem: the question says 'Should we show "Washington dc" to the user' although the value is the whole 7-day forecast; the result is labelled "Washington dc:" in lower case; the stored name shows as "washington_dc" with an underscore.
Suggestion: name it "7-day forecast" (what the person asked for) and never show underscores.
Impact: low to medium.

## Part A rows decided so far
| ID | Verdict | Evidence |
|---|---|---|
| BUG-03 | Fixed (new recording 3 of 3, old recording refuses with the "recorded again" words) | runs above |
| WF-E1b | pass 3 of 3 | runs above |
| UX-23 | Fixed for "Header" (no "Header" anywhere). Replaced by the odd name in UX-37 (Partly) | question text above |
| UX-16 | won't fix (owner): About still says "Show it once. It runs on your computer, the same way, every time." | Settings > About |
| UX-13 | Partly: header said "Saving... this can take a minute" at 02:47 and "Saved" within about 40 s; builds took about 1.5 min to compile. Not 8+ minutes. Measure again on the other builds. | |
| UX-09 | Still: release dialog has group, people count, version, no "what changed" line | |
| UX-36 | 1 of 3 recordings opened in about 10 s so far | |

## Update at 03:17 (about 70 minutes in)

### Blocker: GitHub not signed in
- Recording window: github.com/search?q=markdown redirected to "Sign in to GitHub" (screenshot taken). The recording "QA r5 Search repos" was discarded ("Nothing was saved."). Phase 0 steps 3 and 4 (repo search, big-diff rebuild) therefore NOT done.
- Run window: "Create repository with README" waited for "sign in to Github in the window on the right" and showed a GitHub login page, although My applications had shown GitHub "Signed in" (last checked 02:05). After the run, My applications changed GitHub to "Could not confirm the sign-in. Check again, or sign in" (honest, but only after a failed run).
- Blocked because of it: BUG-04, BUG-06, WF-E2b, WF-M1b, WF-M2b, MB-3, WF-E3a, BUG-01/WF-E1a (not run: needs sign-in, see C-5), the full BUG-29 path (sign in by hand, then fail at the confirm), C-1 skip question via the big diff.

### Part A / B rows decided
| ID | Verdict | What I did / saw |
|---|---|---|
| BUG-38 | Still happens (1 of 1) | Recording window showed the GitHub login page while My applications said "Signed in" at 02:05. After a failed run My applications now says "Could not confirm the sign-in", which is honest, but the first status was stale. Counts as Partly at best. |
| BUG-29 | Partly. Stop at the sign-in wait (case 2): Stop worked on the first press, card said "Didn't finish / Not signed in / You stopped this run before it started."; without pressing Done, the next run ("Run QA r5 Forecast table") started at once and finished. Cases 1 and 3 (sign in, then fail at confirm) Can't test: GitHub sign-in needs the owner. | |
| BUG-24, BUG-02 | Still fixed (same observation as BUG-29 case 2) | |
| BUG-23 | Partly: Stop at sign-in then new run: OK. Decline path not reached (no GitHub). | |
| UX-34 | Fixed (1 of 1): typed a repo name, clicked "Run now" once, run started. | |
| BUG-31 | Fixed on the three that failed in round 4: M2e "QA r3 Dynamic loading" 3 of 3 plus 1 in a parallel chat finished with "Hello world: Hello World!"; M2c "QA r4 New window text" test passed ("New Window", 11 s, 5 steps, 3 test runs; I saw 2 cards clearly); M1d "QA r4 Entry ad" finished twice ("Displays an ad on page load"). The old "Save 7-day forecast table" still refuses with the heading message (BUG-03 intact). | |
| BUG-32 | STILL HAPPENS (S2, 1 of 1) | Recorded jqueryui datepicker (Date, Prev, 17, read field). Answered "Date:" to the check question, Date was ticked as different each time (Q2), answered "No, it is different every time" (Q3, which the chat echoed as "Whoever uses it still fills it in"). The finished card still said "No inputs - runs the same every time." The Test inputs card said "This workflow has no inputs to fill in." Run test failed at "Pick a date in the calendar": "A date you gave couldn't be read. Write it like 2026-09-25." (a date nobody gave) with a blank test page screenshot. This is the round-4 behaviour unchanged. WF-M1a and WF-M3c are blocked by it. |
| BUG-30 | Can't reproduce | The forecast build asked no "How will we know it worked?" question and pre-ticked nothing; test passed. (The date recording did ask it; I typed my own words.) |
| UX-31 | Fixed (1 of 1) | "run this for every name" + list-4-names.csv: reply "I did not catch which workflow you mean... I see you attached list-4-names.csv. Nothing was run. Say which workflow to run it with." |
| BUG-22 | Partly | With the file attached in the same message and the exact workflow name, the chat showed a card with "Run for all 4 rows" plus a one-name box and Run now / Schedule it. With Auto approve ON the 4-row list also started by itself 4 seconds after the message (15:15:33). Auto approve was ON when I found it; I did not test OFF. Without an attachment in the message, the card is the single-name form (expected). |
| BUG-33 | Partly (1 of 1, short list) | List of 4 on Row lookup started at 03:15:33; while it ran I opened My applications and another chat. It finished 4 of 4 by 03:15:56. Values (all correct against the-internet /tables): jsmith@gmail.com $50.00, fbach@yahoo.com $51.00, jdoe@hotmail.com $100.00, tconway@earthlink.net $50.00; each row once. Not tested: 8-row list, a second list while one runs. |
| WF-M3a (4 rows, not 6) | pass (4 of 4 correct) | as above; used list-4-names.csv |
| WF-M2e | pass 4 of 4 | |
| WF-M1d | pass 2 of 2 (the notice was not showing either time, so the skip question was not triggered) | |
| WF-M2c | pass (test runs) | not released, so not runnable from chat: "I did not catch which workflow you mean" |

### Part E first attempt (PA-1, partial)
Started 4 chats within about 10 seconds (forecast, Dynamic loading, Entry ad, euro file) and a 5th (Row lookup for Bach) when the layout allowed. Forecast ran at once and finished. The Dynamic loading, Entry ad and euro-file chats instead showed a card with "Run now / Schedule it" and no reason (chats 2 and 3 are workflows that auto-ran when started alone at 03:04 and 03:09). Pressing Run now ran them; they finished correctly ("Hello world: Hello World!", "Displays an ad on page load"). Row lookup for Bach finished correctly (fbach@yahoo.com, Due $51.00). No value showed up in the wrong chat. I could not prove that two runs were running at the same moment: my own clicks are slower than the 10 to 30 second runs, and opening a browser pane changes the layout. Treat PA-1 as "no wrong chat, no double run seen, overlap not proven".

### New findings
**BUG-39 (S3): a second chat started within seconds asks for "Run now" instead of running.** Area: app. Found in: PA-1. Steps: start a run in a chat; within 5 seconds open New chat and type "Run QA r3 Dynamic loading". Expected: the run starts (it does when started alone), or a plain line says it waits. Actual: a card with only "Run now" / "Schedule it" and no reason. Repeats: 2 of 2 (Dynamic loading, Entry ad).

**UX-38 (low): result repeats its label** ("Hello world: Hello World!", "Displays an ad on page load: Displays an ad on page load" - UX-26 partly still there); "Washington dc:" has odd capitals (UX-37).

**UX-39 (low): the Builder shows "This needs your answer" twice** for the same message on the failed "QA r4 New window text" test card.

### Rows blocked by no list files / folder access
The owner's section 1 left "create or replace test CSV files" blank and my folder-access request on conxa-qa-lists got no answer. Existing files in that folder (seen in the Open dialog): list-3-rows.csv, list-4-names.csv, list-empty.csv, list-hard-values.csv, list-special.csv and the watch-r4 folder. I used list-4-names.csv through the app's own file dialog. New files (8-row list, dates, Shopify drafts) cannot be made: WF-M3c, WF-M3e, the 8-row M3d versions are blocked "no list files".

## Update at 03:29 (schedules, money check, close-the-app check)

### Schedules (BUG-28 / 35 / 36 / 37)
| ID | Verdict | What I did / saw |
|---|---|---|
| BUG-28 (schedule runs by itself) | Fixed (1 of 1) | Made "QA r5 Forecast table, every day at 03:22" at 03:18. At 03:23 the Schedule page said "Finished". The dashboard also counted the run ("last run 1 min ago", 7 runs, 7 worked). |
| BUG-36 (result of a schedule is findable) | Still happens (S3) | The 03:22 run is NOT in My workflows > Recent runs (the top entry stayed 03:15:56) and NOT in the chat answer to "Did my workflows finish today?" (it lists only Row lookup and Forecast runs up to 03:15:56, and leaves out the 03:12 and 03:18 runs I did). I could not see the forecast text of the scheduled run anywhere in the app. "Run now" on the schedule row says "Started. The result shows here when it ends." but after 35 s and a page revisit it only says "Finished" with no text. |
| BUG-37 (schedule survives closing the app) | Fixed for the "kept" part (1 of 1) | Closed the app at 03:24 and reopened at 03:25; the schedule was still there, still "every day at 03:22 - Finished". The missed-run part is being tested with a 03:31 schedule (app closed at 03:28). |
| Pause / Resume / Remove | Pass | Pause showed "every day at 03:22 - Paused", Run now greyed out, Resume appeared. Remove asked "Remove this schedule? ... will stop running by itself. Nothing else changes." and removed it. |

### D-2 (close the app in the middle of a run)
Started "Run QA r3 Dynamic loading" at 03:25 (Run now), closed the app about 5 seconds later (the run window was at "Getting started...", with an unrelated "Atlassian Home" page in the browser pane). Reopened at 03:26. The chat for that run shows the old "I can run QA r3 Dynamic loading for you / Run now / Schedule it" card again, with no word that a run was cut short (NEW finding UX-40). The dashboard shows Dynamic loading "last ran just now" with the count unchanged at 7 runs (5 worked, 2 failed). Re-check at about 03:56 for a run stuck as "running".

### Access and money checks (section 9)
- Money: the app (Settings > Usage) says Builds you used 27, AI credits you used 525,576. The dashboard (Usage & billing) says "27 of 200 builds used" and "AI use: 2% of this period's allowance". Builds MATCH. The dashboard also lists "Kiran Nandi 0.9M" in "By person", which does not match 525,576 (or 2% of 25M = 0.5M). Logged as UX-41 (S3): two different AI-use figures on one page. No Unlock / Subscribe / Add button was pressed.
- Access (second person): can't test, no second person.

### New findings
**BUG-40 (S3)** = the BUG-36 row above (schedule result cannot be found in the app).
**BUG-41 (S3)**: "Did my workflows finish today?" answers with only 5 runs and misses runs I did at 03:12 (Dynamic loading) and 03:18 (Entry ad). Probably the same cause as UX-38 or an unreleased-workflow filter.
**UX-40**: after an interrupted run the chat shows the "Run now" card again, no "didn't finish" line.
**UX-41**: see money check.
**BUG-39 update**: the "Run now / Schedule it" card appears for "Run QA r3 Dynamic loading" and "Run QA r4 Entry ad" even when sent alone (03:24, Dynamic loading) - these two are "Waiting for release", so the card may simply be the rule for unreleased workflows. The released "QA r5 Forecast table" always ran at once. Whether that rule is wanted is for the owner to say; the card gives no reason.

## Update at 03:41

### BUG-37 final: Fixed (1 of 1)
Schedule "QA r5 Forecast table, every day at 03:31" was made at 03:26. I closed the app window at 03:28 and left it closed. The dashboard showed 2 more runs at 03:32 (9 runs, 9 worked; one was my "Run now" at 03:27, the other the 03:31 schedule). When I reopened the app at 03:33 the schedule said "Finished". So the schedule ran with the window closed. Both test schedules were removed afterwards (clean-up done).

### WF-M1c (docs.github.com, pick a guide from the left menu) - S1 WRONG VALUE (BUG-42)
Workflow "QA-20261212-r5-3 - safe to delete" (not approved, not released).
- Recording: opened docs.github.com/en/get-started, clicked "Onboarding" in the left menu, clicked "Getting started with GitHub Team", captured the page heading. 4 actions.
- Build asked: "Do you want this exact guide each time, or whichever guide fits your team?" I chose "Whichever guide fits". The card said: Input "Onboarding guide"; steps 1 Open docs.github.com, 2 Click Onboarding in the sidebar menu, 3 Click "onboarding guide" guide, 4 Read the guide's heading on the page. Two checks 2a and 3a "Check that the onboarding guide you entered appears".
- Test 1: input "Getting started with your GitHub account". Result: Test passed. "What the run read back: Getting started with GitHub Team". "What was checked": all four lines "confirmed", including 'Click "onboarding guide" guide: confirmed'.
- Test 2: input "Getting started with the GitHub Enterprise Cloud trial". Result: Test passed, read back again "Getting started with GitHub Team".
- So 2 of 2 tests clicked the recorded guide and ignored the typed guide, and still said "passed" and "confirmed". Wrong value shown as success = S1 (Medium: stops shipping). Checks 2a/3a did not catch it.
- Related: the "How can we tell it worked?" question showed two identical pre-ticked lines ('You see the words "onboarding guide" on the screen' twice). The words are the placeholder name, not what a page shows - the same family as BUG-30. Verdict BUG-30: Partly (not reproduced on the forecast build, but the date build and this build both showed pre-ticked checks I had not asked for). Also: "Starting page" in the sidebar first said www.google.com, then docs.github.com after the build (UX).
- The test run opened a github.com "Sign in to GitHub" page in the browser pane next to the docs page (I did not type anything). docs.github.com is public and needs no sign-in, so this page should not appear (UX-42).
- WF-M1c verdict: FAIL (S1).

## Update at 03:53

### WF-M2d (Open Library, search a book, read a result) - FAIL, honest stop (BUG-43)
Workflow "QA-20261212-r5-4 - safe to delete" (not released). Recorded: open openlibrary.org, click Search, type "the hobbit" (marked "Changes each run"), press Enter, read the first result title "The Hobbit". Build said "Couldn't write the summary of what was built" once (UX-43) but still saved (draft 3). The final card: input "Search books and authors" (clear name "Book title" appeared in the test box), step 6 'Read "The Hobbit"'.
Test with "Dune": FAILED: 'Read "The Hobbit"' could not be found. The app's explanation says the read step was tied to the exact recorded title and proposes making the title an input. A wrong value was NOT shown (good), but the recorded title was fixed inside the read step and the clarify questions never asked about it. A user cannot use this for any other book without the fix (BUG-43, S2). Editions page / count part: not reached.
Banner: openlibrary.org showed a donation banner while recording. My click on its X was not recorded as a step (the banner stayed), so the skip-a-missing-step question (C-1) did not come up here.

### MB-1 (the row moves) - partly tested, pass on what could be tested (3 of 3), plus a recorder gap (BUG-44)
Workflow "QA-20261212-r5-5 - safe to delete". On /tables I clicked the "Last Name" header (the table sorted ascending, then descending on a second click), then captured the Email and Due of the Bach row. The recorder did NOT list either header click as a step (still "2 actions captured" after both clicks; only Navigate and the two reads), so the sort never became part of the workflow (BUG-44, S2: a click that changes the page is lost). The build understood it as "reads the Email and Due of the row that shows 'Frank'" and asked "Should it always read the row with 'Frank'?"; I chose "the row for a name I type each time" (input "Row name"). Stop-if-missing: I chose "Stop and show an error".
Tests (all unsorted page, which differs from the recorded sorted order):
- Tim: tconway@earthlink.net / $50.00 - correct.
- Jason: jdoe@hotmail.com / $100.00 - correct.
- Zed (not in the table): "No row on the page shows "Zed". Check the spelling, then run it again." - plain stop, nothing sent.
So content-based lookup held 3 of 3, but the true "the order changes between runs" case was not exercised because the sort step is missing from the recording. MB-1 verdict: Partly (cannot say Pass).

## Update at 03:59

### D-2 (close the app mid-run, dashboard 30 minutes later)
Started 03:25, checked at 03:53 (28 minutes). The dashboard shows "QA r3 Dynamic loading" Healthy, last run "27 min ago", 7 runs / 5 worked / 2 failed - the same counts as before I closed the app. So the cut-off run is not stuck as "running" (good), but it is also not counted anywhere (not as failed, not as "needed a person"), and the app has no trace of it (UX-40). Verdict: Partly (nothing stuck; the interrupted run is invisible). The same is true for the run I stopped at the GitHub sign-in: "Create repository with README" stayed at 11 runs.

### Easy rows
| ID | Verdict | What I saw |
|---|---|---|
| WF-E3c Shopify draft | Pass (1 of 1, spot run as planned) | Chat card said "This one can do something that cannot be undone, so press Run now yourself. It will ask you once more just before that step." Run now, then "Please confirm" with the title in the form (Draft). Yes, go ahead -> Shopify showed "Added QA-20261212-r5-e3c-1 - safe to delete". Final chat line: "QA Shopify draft product finished. Used - product title: QA-20261212-r5-e3c-1 - safe to delete". |
| WF-E3b Jira (only UX-29 check) | UX-29 STILL HAPPENS | Run asked the same way, confirm shown once, ticket created ("QA-20261212-r5-e3b-1 - safe to delete" showed in the Jira form). Finished line: "QA Jira create test ticket finished. Used - summary: QA-20261212-r5-e3b-1 - safe to delete". No ticket number (KAN-nn) and no link. |
| WF-E1a Download latest release file | Blocked (not signed in) | Started at once (no Run-now card). The run window showed github.com "Sign in to GitHub" and "Waiting for you: sign in to Github in the window on the right." I pressed Stop once: "Didn't finish / Not signed in / You stopped this run before it started." Stop worked on the first press again (2 of 2). No password typed. |
| BUG-39 refinement | The "Run now / Schedule it" card now has an explanation for undoable-looking workflows ("cannot be undone, so press Run now yourself"). The cards for Dynamic loading and Entry ad (unreleased, read-only) still show no reason. |

### Blocked by missing setup (my choices when the owner left blanks)
- WF-M3a (6 rows), M3c, M3d (8 rows), M3e (4 Shopify rows): no permission given to make list files and no Shopify permission beyond the single spot run. I used the existing list-4-names.csv (4 rows) for M3a/BUG-33.
- WF-M3f folder run: needs a watched folder; not made.
- MB-6 slow site / network off, M3d (iv): no network limiter and no owner help given: blocked "no way to cut the network".
- RC-E1c, RC-E2b: no Salesforce org. WF-E2a: no form made.
- Clean-up: the owner left "allowed to delete" blank, so by the plan's default I did NOT delete anything; every item is in the ledger.

## Update at 04:08

### Lists (WF-M3d, BUG-33, BUG-22) with list-4-names.csv (4 rows; no 8-row file exists)
| Check | Verdict | What I saw |
|---|---|---|
| M3d (iii) run the same file again | Pass (1 of 1) | The file attached to "Run QA r4 Row lookup for every name in this file" opened the list page showing "4 of 4 finished" and ran nothing. "Start this list over" then showed "0 of 4 finished, 4 still to run. This runs QA r4 Row lookup 4 times, one after another. Anything it sends or saves happens 4 times." with a "Run 4 rows" button: nothing runs without my say. |
| M3d (i) Stop in the middle | Pass (1 of 1) | Pressed "Stop after this row" after the 1st row: it stopped at "2 of 4 finished, 2 still to run" with a "Run 2 rows" button. Pressing it ran exactly the 2 rows left. The four runs of 04:00 in Recent runs: jsmith@gmail.com $50.00, fbach@yahoo.com $51.00, jdoe@hotmail.com $100.00, tconway@earthlink.net $50.00. Each name once, all correct. |
| M3d (i) display glitch | UX-44 | Right after "Run 2 rows" the page showed "0 of 4 finished, 4 still to run" for a few seconds, then 4 of 4. Worrying wording, though no row ran twice. |
| UX-28 (layout jumps when the browser pane opens) | Still happens | Opening/closing of the right pane flips the sidebar between wide and icon mode while the list runs; 5 of my clicks landed on the wrong item (a chat in the sidebar, "New chat" instead of the message box) because the layout changed between my screenshot and my click. |
| BUG-45 (S3) "Start this list over" does nothing on the second visit | New | The first time it worked at once. On a later visit (page showing "4 of 4 finished") I pressed "Start this list over" 4 times with a pause between: nothing changed and no message. A reload through the file-attach message brought it back. |
| M3d (ii) close the app mid-list, (v) 3 unfindable rows, (vi) second list while one runs, (iv) network off | Not reached / blocked | (ii)/(vi) could not be timed because the 4-row list is over in about 30 seconds and my clicks take longer; (v) needs a list with 3 unfindable names (no file); (iv) no way to cut the network. BUG-33 verdict stays Partly (1 of 1 short list finished while I opened other pages; 8-row and 3 of 3 not done). |

### Part E (parallel and sequential) - few rows reached
| ID | Verdict | What I saw |
|---|---|---|
| PA-3 (3 workflows in one message) | FAIL (S2), BUG-46 | One message: "Run QA r5 Forecast table, then run QA r4 Row lookup for Bach, then run QA r4 Row lookup for Conway". The chat named itself "Run QA r5 and r4 lookups", ran only the first, said "QA r5 Forecast table finished." and stopped. Nothing about the other two, no question. After 60 seconds still nothing. |
| PA-4, PA-5, PA-6 | Not reached: depend on PA-3 | |
| PA-2 / PA-8 (same workflow, different names, separate chats) | Partly | Four chats started 2 to 3 seconds apart by hand: Smith, Bach, Doe, Conway. Each chat showed only its own values (Doe: jdoe@hotmail.com $100.00; Conway after Run now: tconway@earthlink.net $50.00; Bach and Smith earlier). No value in a wrong chat, no row twice. A run takes 6 to 9 seconds and my hand takes longer, so I could not prove two runs overlap in time. The second chat started within a few seconds (Conway) showed the "Run now / Schedule it" card with no reason (BUG-39 again, 3 of 4 later chats). |
| PA-1, PA-7, PA-9 to PA-13 | Not reached or not provable by hand (no overlap proof); PA-13 audit not checked |

## Update at 04:15

### Dashboard checks (Chrome, 04:08 to 04:12)
| ID | Verdict | What I saw |
|---|---|---|
| UX-35 `/audit` load time | Fixed | Loaded in under 5 seconds (200 events). |
| D-3 cause known | Partly | "The cause is known for 20% of the failed runs" (was 5%). Better, still low. |
| D-1 audit rows | Pass | Run Started / Run Ok lines carry no values. |
| UX-32 `/impact` | Fixed | "192 runs counted (10 more worked but have no by-hand time set)", 6.8 hours, $442. The run count and hours now speak about the same runs, and the page says why 10 are left out. |
| D-7 `/impact` header = rows | Pass | 6.8 h Operations = header. |
| D-8 plan name | Pass | "Company" on `/usage` top and on Billing. Builds "30 of 200" (27 at the start plus my 3 builds M1c, M2d, MB-1: correct). |
| BUG-08 / D-11 counts | Partly | Home: 257 runs, 202 worked, 3 needed a person, 52 failed (adds up). Operations group rows add to 246 runs, 192 worked, 51 failed, 3 needed a person; the missing 11 runs are the 2 workflows on `/impact` (GitHub raise issue, Jira create ticket) which are not listed in the group page. Dashboard "Needs you" says "QA r4 Forecast table failed 0 times this week. Nobody has fixed it yet." (0 failed, 3 'needed a person'): a confusing line (UX-45, S3). "Healthy" is shown for QA r3 Dynamic loading with 2 failed of 7 while "Slipping" is shown for Save 7-day forecast table with 2 failed of 17: no stated rule. |
| BUG-12 addresses | Partly | `/dashboard/people` and `/dashboard/audit` open. `app.conxa.in` still gives a browser error (nothing loads). |
| BUG-09 names | Still happens | People page: "kirannandi010@gmail.com You - Admin" and "Kiran Nandi / kirannandi01234@gmail.com"; sidebar bottom shows "kirannandi010". Audit rows: name plus a different email. Usage "By person": name plus email. Two different emails for one person, no explanation. |
| UX-05/06/10/11/17/18, D-4 | Not looked at in detail | |

### App checks (04:08 to 04:14)
| ID | Verdict | What I saw |
|---|---|---|
| PA-5 failure then next run (Zelda then Bach) | Pass (1 of 1) | "Didn't finish ... No row on the page shows "Zelda". Check the spelling, then run it again." with Done / Run again. I did NOT press Done. A new chat then ran Bach at once: "fbach@yahoo.com, Due: $51.00". BUG-02 holds (1 of 1). |
| BUG-41 correction | Corrected | The chat answer to "Did my workflows finish today?" lists only the 5 newest runs (4:10, 4:09, 4:09, 4:06, 4:05), with no "and N earlier" line. The dashboard and the Recent runs list do have the 03:12 / 03:13 runs, so I withdraw the claim that those runs were missing. The 5-run cut with no hint stays a S3 (UX-47). |
| UX-30 / BUG-07 | Fixed | Opened the oldest Create repository chat (Dec 11 9:44 PM to 10:36 PM, 6 runs). No raw braces. Plain "The app says this already exists: "QA-20261211-r4-1 already exists in this account"" and "You stopped this run before it started." |
| UX-26 | Still happens | QA r4 Entry ad finished: "Displays an ad on page load: Displays an ad on page load." The result repeats its own label. No underscores any more. |
| Empty list file (list-empty.csv, header only) | Pass | "The file needs a row of column names and at least one row under it." (plain, red). But the page above it still showed the OLD "4 of 4 finished. Results: ...list-4-names - results.csv" (stale line, UX-48 S3). |
| list-special.csv (2 rows, column "name") | Partly | Column was matched with an amber line: "Please check "row name": Conxa picked "name" from a similar name. Looks right" (good, plain). Buttons "Check the list" (pressed 2 times) and "Looks right" did nothing for 12 s (same dead-button state as BUG-45). After I pressed "Run from a list" the list started AT ONCE, with no "Run 2 rows" confirm (BUG-47, S3: for a list that was asked from chat, M3d(iii) showed a confirm only for re-runs). Result: "0 of 2 finished, 2 did not." The names are example strings that are not in the table, so a miss is right, but the page gives NO reason per row (UX-22 / BUG-26 need the results file; I could not read the file because the folder prompt was not answered: Can't test). |
| UX-42 | Still happens | While Row lookup and Dynamic loading ran, the pane showed github.com home, Atlassian Home and a Shopify "Welcome to Shopify" page: pages of other apps that the workflow does not use. |

### Part E overlap
A run takes 3 to 10 seconds and my clicks take longer than that, and the sidebar jumps between wide and icon mode when a run starts (UX-28). So PA-1 (x5 at once), PA-7 (stop one of several), PA-9, PA-10, PA-11, PA-12 (8 chats) and PA-13 are **Not provable by hand** here. I need a "start 5" button or a longer workflow. Owner step in the open items.

## Update at 04:37

### WF-E2a Fill and send own feedback form: PASS 3 of 3 (plus 1 test run)
- Setup: I made my own Google Form in Chrome (form "QA-20261212-r5-form - safe to delete", one question "Name", link: anyone can answer). The recording window opened in about 3 seconds and was signed in to Google already.
- Workflow "qa R4 NEW window text QA r5 Send feedback form" (odd name: see UX-50). Build asked 4 good questions, offered "Yes, ask someone to approve it first" for the Submit step, and added a confirm step before "Click Submit".
- Test run (name form-2): the confirm card "About to run "Click Submit to send the form", which can't be undone. Should it go ahead?" appeared, I said Yes; "Test passed ... Because you let the last steps run, this test did the real thing. Remove it in the app if it was test data." Good.
- 3 real runs from My workflows and from chat, each with one Run now click (UX-34 holds): form-3, form-4, form-5. Each asked "Yes, go ahead / No, stop here" before Submit. Finished lines: "Used - name: QA-20261212-r5-form-3 safe to delete / Your response has been recorded: Your response has been recorded."
- Google shows 5 responses (1 recording, 1 test, 3 runs). No run twice, no wrong value in a wrong place.
- Findings from this row:
  - UX-50 (S3): "New workflow" does not clear the name box when I typed a name earlier: the box still held my earlier duplicate-name test text, so the new workflow was named "qa R4 NEW window text QA r5 Send feedback form" (the two names glued together). The earlier test also showed that duplicate names are refused in plain words (pass).
  - BUG-48 (S3): typing `Send feedback form with name QA-20261212-r5-form-5, "x" safe to delete` filled the name box with only `QA-20261212-r5-form-5`. The part after the comma was cut with no warning. The confirm card did show the cut value, so the person can notice.
  - UX-51 (S3): the finished line repeats its own label ("Your response has been recorded: Your response has been recorded", same as UX-26), and a check ticked by default said "what you entered now shows up on the page" although the Google thank-you page does not show it; the test still passed, so the check does not check what it says.
  - Header "Saving... this can take a minute" / "Still saving to the cloud. Your work is safe on this computer; we'll keep trying." was on screen for most of the builds (UX-13 Still happens, not cleared after 10+ minutes).

### WF-E2c Search catalogue (Open Library): FAIL (S2), BUG-05 / BUG-34-class still happens
- I recorded: search box, `dune`, Enter, "Capture a table or list" (pressed twice; no visible mode change; both times my click was saved as a single "Will read ..." value), then Finish.
- Build: "I'll assume: you read the first book result in the list." The finished workflow has 6 steps and reads ONLY the first result (step 4 "Read the first book result in the list", step 6 "Read book publication details"). It does not read each result's availability.
- Test with `foundation` (recording had `dune`): "Read book publication details" failed: the card said "The try-out couldn't find the search term on the page. Did you type the right thing?" The step read a fixed text tied to the Dune result ("First published in 1965 ..."), the same fixed-text problem as BUG-43. The message blames the search term, not the step that failed (UX-52, S3).
- Not run: neuromancer (the test already fails for a second word). E2c = 0 of 3.
- UX-14 (approval question for a step that changes nothing): Fixed. In both Open Library recordings (M2d and this one) there was no "can't be undone" question for the Search box click.
- BUG-19 names: Fixed. Steps are named "Click into the Search box", "Read the first book result in the list", "Read book publication details".

(Report continues as testing goes.)
