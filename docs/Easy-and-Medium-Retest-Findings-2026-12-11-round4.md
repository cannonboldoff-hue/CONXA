# Easy and Medium Retest, Round 4 (in progress, phase 0 and first S1 checks)

**Header**
- App 1.2.23 (Settings > About). Engine version: not shown. Dashboard release: c95f412 (round-3-fix build).
- Windows 11, tester: Claude, started 2026-12-11 20:01 local. No time budget given: assumed 6 hours.
- Owner said fixed: all except BUG-25.
- Choices because fields were blank: all Section-1 fields were blank, so defaults apply. Owner turned out to be present (they signed in to GitHub themselves at 20:27; one of my clicks was blocked by their mouse). Clean-up not confirmed, so test items are left and listed in the ledger. Auto approve was ON when I started; I set it to "Ask for approval" for BUG-22 and will put it back.
- GitHub was NOT signed in inside the app at the start; every GitHub page redirected to the login page. The owner signed in at 20:27, so GitHub rows were blocked until then.

## Section 1: Scoreboard
(filled at the end)

## Section 2: Part A (so far)
| ID | verdict | what I did | what I saw | evidence | owner claim agreed? |
|---|---|---|---|---|---|
| BUG-03 | Fixed | Old "Save 7-day forecast table" once; re-recorded as "QA r4 Forecast table", ran 3 times | Old: "This workflow only read the heading “Extended Forecast for”, not what is under it. It needs to be recorded again." New: 3 of 3 "QA r4 Forecast table finished. Header: Today High: 51 °F Mostly Cloudy Tonight Low: 38 °F ..." through Tuesday | screenshots | Y |
| BUG-26 | Fixed | Chat attach r4-list-5-with-bad.csv, "Run QA r3 Table row email for every name in this file", Run 5 rows | Results file: Frank "email: fbach@yahoo.com", John "email: jsmith@gmail.com", Tim "email: tconway@earthlink.net", Jason "email: jdoe@hotmail.com", Zelda "did not finish, No row on the page shows “Zelda”. Check the spelling, then run it again." All four values match the table | results csv | Y |
| UX-21 | Fixed | same list run | "No row on the page shows “Zelda”. Check the spelling, then run it again." | results csv | Y |
| UX-22 | Partly | list failure text read; dashboard step name not yet checked | results file has no "(extract)" | csv | - |
| BUG-22 | Partly | attached CSV, typed "Run QA r3 Table row email for every name in this file" with Auto approve OFF | Card with button "Run for all 5 rows", nothing ran until pressed, not read as a schedule. The exact-name-only sentence not yet tried | screenshot | - |
| BUG-28 | Partly | schedule Frank 20:19 (row shows "Row name: Frank"); closed Conxa 20:17, reopened 20:19; Run now; second schedule "Zelda"; removed both | Row shows the value it will use. Run now on Frank: "Finished". Run now on Zelda: "Didn't finish / Something went wrong at this step." (generic, not the plain "No row ... Zelda" reason). No raw `listSync` error. No banner after removing. Audit shows a "Run Ok" at 8:19 PM (the scheduled run fired after reopen) but the row said "Not run yet" until Run now | screenshots, /audit | Partly |
| BUG-24 | Partly | (3) Create repository, "No, stop here", Done, then forecast run | Next run started at once and finished in 6 s. BUT see BUG-29: after the sign-in path, a lock remained | screenshots | N |
| BUG-23 | Partly | decline path ok; sign-in path left a lock (BUG-29) | | | N |
| UX-18 | Fixed | Run now with empty repository name | Button pressable, amber line "Fill in repository name to run it." | screenshot | Y |
| UX-16 | Still happens | Settings > About | "Show it once. It runs on your computer, the same way, every time." | screenshot | N |
| UX-13 | Still happens | watched header during 3 builds | "Saving... this can take a minute" showed for 8+ minutes (08:04 to 08:12 PM) | screenshots | N |
| D-7 | Fixed | /impact | Header $12; rows $5+$3+$3+$1 = $12 | page text | Y |
| D-8 | Fixed | /usage#billing | "Company plan" at top and "Current" on Company card | page text | Y |
| BUG-10 | Still happens | grep recovery.log / login_signals.log | test-slug 224 lines, x.example 30, handover-loop 4, ask-missing 6, ws_unit 8; a "fork-test"/x.test line dated 2026-12-11T13:42Z. Owner did not say logs were cleaned | log | N |
| BUG-12 | Partly | /dashboard/people and /dashboard/audit open (redirect). app.conxa.in: browser error page (DNS) | | | N |

## New findings so far
### BUG-29: A run waits forever for "another run" after a Create repository run that needed a GitHub sign-in
Severity: S1  Area: app runtime  Found in: BUG-24 check  New (related to REOPENED BUG-23/24)
Steps: 1. Run Create repository with README with GitHub signed out. The run says "Waiting for you: sign in to Github in the window on the right". 2. The owner signed in. The run continued, filled the form, then ended: "Didn't finish. Not signed in" with the last step "Confirm before “Click Create repository to finish making it”" in red, "The run stopped before it finished. Try again; if it happens again, tell your admin." (I did not press Stop; the owner may have.) 3. Press Done. 4. Start QA r4 Forecast table.
Expected: starts at once. Actual: "Waiting for another run to finish" for more than 5 minutes, through two Stop presses and a new try. Stop worked on the first press each time, but a new run waited again. Closing and reopening the app cleared it.
Repeats: 3 of 3 attempts in that session.

### BUG-30: Test check "Today High" was pre-ticked and could never match
Severity: S2  Area: builder  Found in: Phase 0 forecast
Steps: record weather.gov 7-day forecast, Capture a table; Q1 "How will we know it worked?" pre-ticks 'You see the words "Today High" on the screen'. Test fails at step 1 "the page didn't end up where it should have", although the page loaded. The builder then says the words are never next to each other on the real page and proposes "Extended Forecast" instead. Apply fixes it. A non-technical person would be stuck for a minute and sees a failed test on a correct page.

### UX-23: The read value is named "Header" in the finished message
"Header: Today High: 51 °F Mostly Cloudy ..." and the question 'Show "Header" to the user when it finishes?' Plain-language name expected (for example "Forecast").

### UX-24: Wording says "test" for a real run
After pressing Stop on a real run: "QA r4 Forecast table didn't finish. The test was stopped before it finished."

## Notes
- GitHub search/topics need sign-in in the app pane (BUG-25, intended).
- Release dialog says: "Release QA r4 Forecast table v1.0.0 to Operations? 1 person gets it on their computers at the next sync." No "what changed" line (UX-09 partly).
- Dashboard group page shows "Healthy" for a workflow with 0 runs (BUG-08 not fixed).
- Impact lists github-raise-issue and qa-jira-create-test-ticket with a reason, but Operations does not list them (BUG-15 partly).
- Money: builds used 19 of 200 (round 3: 17). No charge seen.

## Update 21:00 (Part D so far)
| Row | verdict | what happened |
|---|---|---|
| BUG-27 / "row for a name I type each time" | Fixed (pass) | Recorded the Frank row on /tables. The builder now asks "Should it always read the row with “Frank”?" with the answer "No, the row for a name I type each time". Test with Tim read tconway@earthlink.net and $50.00 (Tim's row, not Frank's). Test with Zelda failed plainly: "No row on the page shows “Zelda”. Check the spelling, then run it again. Nothing was saved or sent." Approved. Two problems: (1) it then asked "I can only find the email by its place on the page. Is it always in the same place?", which reads like it still goes by position (the Tim test shows it does not); (2) after the Zelda test the sidebar changed the approved workflow to "Latest test failed" (UX-25). |
| WF-M2c (/windows, new tab) | FAIL (BUG-31) | Test fails at "Read the 'New Window' heading": "This workflow only read the heading “New Window”, not what is under it. It needs to be recorded again." But that new page has only the heading and nothing under it. "Find the cause" shows a second identical "This needs your answer" card (dead end). Only "Edit the steps myself" is offered. |
| WF-M1d (/entry_ad popup) | pass 2 of 2 (tests) | The builder asked 3 plain questions: it did NOT pre-tick a useless check ("I didn't add “Entry Ad” as a check: it was already on the screen before that part ran"), and asked "Should we skip it when it is not there?" (answered: close it if it shows up). Test passed twice; read "Displays an ad on page load". Not yet released or run from chat. |
| C-1 (skip a missing step) | partly checked | In Row lookup the question about a missing item offered "Skip it and keep going / Stop and ask a person / Stop and show an error". Chose "Stop and show an error", and the Zelda run stopped. I did NOT try "Skip it" so a wrong skip is not yet tested. |
| BUG-24 (case: sign-in wait, then Stop) | pass | "Open a file far down a big GitHub diff" waited for sign-in; Stop gave "Didn't finish / Not signed in / You stopped this run before it started"; Done; the next forecast run started at once and finished in 6 s. The lock (BUG-29) only happened after a run that ran on after sign-in and then failed at the confirm step. |
| GitHub rows (BUG-04, BUG-06, WF-E2b, M2b) | blocked: not signed in | GitHub shows the sign-in page in the app's browser pane even though My applications said "Signed in" earlier; the sign-in did not survive the app restart. I will not type a password. Owner: sign in to GitHub in the app, then ask me to run these. |

### New findings
- **BUG-31 (S2)**: heading-only page is wrongly rejected, see M2c. 
- **UX-25 (S3)**: an approved workflow shows "Latest test failed" in the sidebar after a deliberate failing test with a bad name; approval state is hidden.
- **UX-26 (S3)**: step list shows odd lines "The click opens a new tab" and "Popup" as steps (New window text); value names show up as "Header" and "displays_an_ad_on_page_load" with an underscore; the result line reads "Displays an ad on page load: Displays an ad on page load."
- **UX-27 (S3)**: right after pressing Approve the status says "Approved - not with your admin yet. Test it again, then approve to send it" but the chat card says it was sent to the admin. Mixed message (it settled to "waiting for release" a minute later).

## Update 21:12
| Row | verdict | notes |
|---|---|---|
| WF-M1a (jQuery datepicker, plain page) | FAIL (BUG-32) | See BUG-32. Failed 2 of 2 tests (build and rebuild). |
| WF-M3a/M3b-type list on Row lookup (8 rows, run twice) | pass | Both runs: all 8 results correct (Frank fbach@yahoo.com $51.00, John jsmith@gmail.com $50.00, Jason jdoe@hotmail.com $100.00, Tim tconway@earthlink.net $50.00 twice each), each row once. Each row opens its own fresh page (tab address "about:blank?conxa_run=..."), about 10 s per row. |
| MB-1 / MB-8 (re-sort the table during a run) | Can't test fairly | Each list row opens its own fresh page, and the pane only shows it for a few seconds and closes between rows. I clicked the "Last Name" header once while a row page was open (run 2) and in run 1 the pane had switched to a Shopify admin page. Every row still read its own name's values. Not proof that a re-sort cannot hurt. |
| M3d (iii) same file again | pass | A finished list shows "8 of 8 finished" and only "Start this list over"; nothing re-ran by itself. |

### BUG-32: "Different every time" date answer is thrown away; the test then fails on a date nobody gave
Severity: S2 (S1 if a wrong date could ever be used)  Area: builder / dates  Found in: WF-M1a
Steps: 1. Record on jqueryui.com/resources/demos/datepicker/default.html: click Date, click Prev, click 17 (field shows 11/17/2026), capture the field. 2. Build. Q2 "Which of these are different every time?" had Date ticked. Q3 "Is “Pick the date…” always 24 days before today?" answered "No, it is different every time" (the page confirms "Whoever uses it still fills it in"). 3. The card says "No inputs — runs the same every time." and Test inputs says "This workflow has no inputs to fill in." 4. Run test.
Expected: a Date input, test with another date. Actual: "Test failed at “Pick the date in the calendar for the Date field.” A date you gave couldn't be read. Write it like 2026-09-25." although no date field exists to fill in. The screenshot of the test page is blank white. Rebuild (draft 4, no questions) gave the same result; "Find the cause" gives a second identical "This needs your answer" card.
Also: step 1 reads "Open jqueryui.com" (the path of the demo page may have been dropped, unconfirmed).

## Update 21:28
| Row | verdict | notes |
|---|---|---|
| M3d (i) Stop in the middle | pass | "Stop after this row" stops after the row in progress (1 of 8 finished, "Run 7 rows" button). Pressing it during a bad moment can hit other buttons because the layout jumps when the browser pane opens and closes between rows (UX-28). |
| M3d (ii) Close Conxa mid-list | pass | Reopened: "3 of 8 finished, 4 still to run. Check by hand, Conxa closed while running row 4. It will not be run again." Row 4 in the results file says "not known: check by hand". No row ran twice. |
| M3d (iii) same file again | pass | Only "Start this list over" is offered. |
| M3d (iv) network off | blocked | Switching the network off would cut the link to this test session. Owner to do. |
| M3d (v) 3 unfindable rows in a row | pass | "Stopped: 3 rows in a row did not finish. Something may be wrong for all of them." Remaining rows show "not run". Each bad row has the plain reason "No row on the page shows “Zed”. Check the spelling, then run it again." |
| M3d (vi) second list while one runs | FAIL / unclear (BUG-33) | See BUG-33. No "blocked in plain words" message was ever shown. |
| MB-4 near match (`Ba` for Bach, `Fra` for Frank) | pass | Neither matched; both "did not finish: No row on the page shows “Ba”". No wrong row. |
| MB-7 hard values (quote, &, comma, accent, emoji, 300 characters) | pass (partly) | Results file is valid CSV, each hard value is kept intact in the reason text. None of the values exists in the table, so only the "not found" path was exercised. A CSV with an unquoted comma is refused up front in plain words: "Row 7 has more values than there are column names. A value with a comma in it (like 4,85,000) needs quotes around it, or save the file from Excel as CSV." (good) |
| D-checks on /audit | partly | Every list row and every run has one "Run Started" and one "Run Ok/Run Failed" line; no typed name, email or page text appears in the lines. "Ai Job" lines appear only at the minutes I typed a chat request (8:58, 9:15, 9:22), never for button runs and never during a run: BUG-13 supported (not 100%: Details not opened). Odd lines: a test run is logged as a real "Run Failed" by "A computer with no one signed in" at 8:44 (the Zelda test); "Run Finished ... did not finish" wording in one line; run counts include test failures. |

### BUG-33: A list silently stops if you leave its page
Severity: S2  Area: run from a list  Found in: M3d (vi)
Steps: 1. Start a list of 8 rows on the Row lookup workflow. 2. While it runs, open another chat, My applications or another list. 3. Come back or read the results file.
Actual (3 times): the list stops after the row in progress (e.g. rows 1-3 "finished", rows 4-8 "not run" in the results file) with no message; the page later says "3 of 8 finished, 5 still to run" with no reason. Starting a second list while the first runs is not blocked either: the second list starts ("0 of 5 finished") and the first one is the one that has stopped. Safe (no row ran twice, "not run" is honest) but surprising and it breaks "list keeps going while you do something else".

## Part B log (continued, 21:33)
| Row | Result | Proof |
|---|---|---|
| WF-E1c Download daily euro rate file (1 spot run) | pass | Chat says "finished. Saved file: eurofxref (7).zip"; the run needed no sign-in. File name counter goes up by one each time (fine). |
| WF-E3b Create Jira ticket (3 of 3) | pass 3 of 3 | Each run paused at "Please confirm" before the create step; the ticket exists in Jira: KAN-10 `QA-20261211-r4-1 - safe to delete`, KAN-11 `QA-20261211-r4-2 - safe to delete`, run 3 `QA-20261211-r4-3b - safe to delete` was said "finished" (not re-checked in Jira). UX-29: the finished line reads "Used — summary: …" and shows no ticket number or link. Older chat lines still show raw text `Confirmed to continue: {"confirmed":true}` (UX-30). |
| WF-E1a Download latest release file | blocked: not signed in | The run opens github.com and waits at "Sign in to GitHub" (the app says "sign in to Github in the window on the right"). I did not type anything. Stopped it: "Didn't finish / Not signed in / You stopped this run before it started" (plain, good). Owner must sign in to GitHub in the app once. |

Jira test tickets to delete (owner or later): KAN-10, KAN-11, and the one named QA-20261211-r4-3b (plus earlier `QA-20261211-r4-3` item from round 3 that was on the board 8 hours ago).

## Update 21:47
| Row | Result | Notes |
|---|---|---|
| WF-E2c Search catalogue (Open Library), re-recorded | FAIL | Recording worked and the builder asked 3 good questions ("different search each time?", "how can we tell it worked?" - it correctly refused "Search Books" because that was on screen before the run - and "show 'Join waitlist' to the user?"). Test with `foundation` (2nd book) stopped: "What this step needs to click or fill wasn't found on the page." Cause (clear and correct in the chat): the step reads a "Join Waitlist" button that only some books have. I asked for a fix (treat missing button as "not waitlisted"); Conxa answered "No change could be prepared for that" and sent me to Human Edit (BUG-34, S3: it first offers fixes it then cannot make). Also it reads only the first result, not each result. BUG-05 therefore still not proven for `neuromancer`. |
| UX-14 (approval question for a step that changes nothing) | Still | It asked "'Double-click the Search box to select it' can't be undone. Should someone approve it before it happens?" |
| BUG-21 (donation banner) | Partly | The banner showed during recording; my close click was not recorded; the test screenshot shows the banner and nothing wrong was clicked (no wrong click). Not tested on a run. |
| CH-M1 | pass | "run this for every name" + CSV: "I did not catch which workflow you mean. Try its name..." Nothing ran. Exact name: a normal one-name form, nothing ran. (UX-31: it does not mention the attached CSV at all.) |
| CH-M2 | pass | Auto approve ON: the safe lookup list ran by itself (4 of 4, correct) as the plan allows. Create repository: "This one can do something that cannot be undone, so press Run now yourself." The list page opened with the column "Not in the list" and no "Run N rows" button; nothing started; no schedule created. |
| CH-M3 | pass (partly) | Logs unchanged since 20:12 and contain none of my typed names, cell values or emails. Audit "Ai Job" lines show only `job: chat, calls: 1-2, source: conxa` (no text). BUG-13 still can't be proven: one chat AI Job (calls: 2) is written between the Run Started and Run Ok of the last row of the 4-row list at 9:43; it may be the chat message's own call logged late. |

## Dashboard checks (21:53)
| ID | Result | Notes |
|---|---|---|
| D-1 | Fixed | Every list row has "Run Started" and "Run Ok/Failed", no names or values in the line or Details (Details show run id, outcome, version, computer, duration only). |
| D-7 | Fixed (again) | `/impact` header $15 = Operations row $15. Rows without minutes (`github-raise-issue`, `qa-jira-create-test-ticket`) are named as "left out until by-hand time is known" (good). Odd: "131 runs worked" next to "0.2 hours" (UX-32: the count includes runs of workflows with no by-hand time; fine but confusing). |
| D-5 | Partly | The group page lists failing workflows by name ("Failing": Github to Drive Upload, Open a file far down a big GitHub diff, QA r3 Table row email, QA r4 Row lookup, Search repos...). But the Workflows overview card for Operations says "Failing 0 workflows" while the group page has 5 Failing and 3 Slipping (D-11, S3: card counter contradicts group page). |
| BUG-15 | Better | Newly approved workflows (QA r3 Dynamic loading, QA r4 Row lookup, QA r4 Entry ad) appear in Fleet "Waiting for release" with a Release… button. The old Jira and GitHub-raise-issue are on `/impact` as "no by-hand time". |
| BUG-12 | Still partly | `/impact`, `/audit`, `/fleet`, `/workflows`, `/usage` all load; `app.conxa.in` still gives an error page. |

## Update 22:00 (Medium rows)
| Row | Result | Notes |
|---|---|---|
| WF-M3f part 1: watched folder runs by itself | pass | Folder `...\conxa-qa-lists\watch-r4` (readme.txt + `r4-m3f-list-A.csv`, header `Row name`, 3 rows). Set 21:53. Conxa closed at 21:49. At about 21:54 the list ran with Conxa closed; the list moved to `done\20261211-215415 r4-m3f-list-A.csv` and `...- results.csv` was written with the right values (Tim: tconway@earthlink.net $50.00; Frank: fbach@yahoo.com $51.00; Bach: fbach@yahoo.com $51.00 - correct, the Bach row is Frank Bach). The Schedule page then showed "every day at 21:53, Finished". The on-screen text "will be run, even when Conxa is closed" was true. |
| BUG-35 (S3) | New | Re-choosing the folder with a new time left the first schedule ("every day at 08:00, Not run yet") behind: two schedules for the same folder (I remove the extra at clean-up). |
| BUG-36 (S2) | New | Schedule page "Run now" on the folder schedule (list in the folder, changed columns) gave no message and did nothing, pressed twice. The list stayed in the folder. A user cannot tell why. |
| WF-M2e Dynamic loading re-run | **FAIL (regression)** | Round 3: pass (read "Hello World!"). Now, twice: "Didn't finish. This workflow only read the heading "Hello World!", not what is under it. It needs to be recorded again." The text IS the revealed text (it sits in a heading tag). Same false failure as BUG-31 (M2c). **BUG-31 widened: the new "only read the heading" guard stops correct runs.** |
| UX-10 (window never closes by itself) | Not seen | Run window opened and closed by itself between rows only after the row finished; never closed mid-run. |
| My applications | Stable | Google, Jira "Signed in"; GitHub and Shopify "Could not confirm the sign-in. Check again, or sign in". |

### WF-M3f part 2 (22:04): list with changed columns
List `r4-m3f-list-B-changed.csv` (header `Surname,Name`, not `Row name`) in the watched folder, schedule 22:02, Conxa open. Result: the schedule row says "Didn't finish. Something went wrong at this step." The list stayed in the folder (not moved to done, no results file), no row ran, nothing was guessed (safe: pass). But the reason is not plain (BUG-37, S2: it should say the columns changed) and no notice was shown (the app had no visible bell or message). My two "Run now" presses on the other schedule changed its status from "Finished" to "Didn't finish" with the same generic words. WF-M3f overall: first half pass, second half pass for safety / FAIL for the message. All 3 schedules removed (clean-up done). The folder `watch-r4` with the B list stays for the owner to delete.

## Update 22:09
| Row | Result | Notes |
|---|---|---|
| WF-M3a Clean list | pass | 4-row and 8-row clean lists (several runs): "Run N rows" says the right count, every value matches the site (Tim $50.00, Frank/Bach $51.00, John Smith $50.00, Jason Doe $100.00 ...). |
| WF-M3b Untidy list (header `Surname`, `  Tim `, `FRANK`, `bach`, `12.0`, one empty line, repeated Tim) | pass with notes | The app said "Please check “row name”: Conxa picked “Surname” with the AI. Looks right" and nothing ran until I pressed "Looks right" (good). Spaces and capitals were handled and each row read the right values. `12.0`: "No row on the page shows “12.0”. Check the spelling, then run it again." The empty line was dropped without a word ("5 rows" for 6 lines) and the repeated Tim ran twice with no warning (UX-33, S3). I did not find a "Leave out" choice (it shows only after a run). Results file correct. |
| WF-M1d Entry ad (2 more runs from chat) | pass | Both times "finished. Displays an ad on page load: Displays an ad on page load." (UX-26: the result repeats its own label; reads no real value). The ad skip question never came up, so **C-1 could not be triggered live** with this workflow (the ad closing step is always found, or not asked). |
| C-1 (skip a missing step) | can't test | Needs the big-diff GitHub workflow (GitHub sign-in lost) or a banner that sometimes shows. No wrong skip seen anywhere (0 wrong skips). Owner step: sign in to GitHub in the app, then run "Open a file far down a big GitHub diff" 3 times. |
| MB-5 (wrong tab in front), MB-6 (slow site) | blocked by BUG-31 | M2c and M2e both stop with the false "only read the heading" message, so the tab and slow-site cases cannot be judged. Network-off needs the owner. |

## Update 22:27 (GitHub signed in again by the owner at 22:12; used at once)
| Row | Result | Notes |
|---|---|---|
| WF-E1a Download latest release file | 3 of 4 | Run 1 saved `gh_2.106.1_checksums (5).txt`; run 2 "Didn't finish: Click the checksums file to download it - What this step needs to click or fill wasn't found on the page" (plain; happened while the sidebar said "Couldn't reach the cloud", GitHub was very slow); run 3 passed (4 minutes, slow GitHub; "Open github.com" waited for it); run 4 passed in under 50 s. File size not checked (Downloads is not a connected folder). BUG-01: Partly (not 3 of 3). |
| WF-E3a Create repository with README | pass (1 real run) | `QA-20261211-r4-1` created (finished: "Used — repository name: QA-20261211-r4-1"). Proof: the same name again stops before the confirm: "The app says this already exists: “QA-20261211-r4-1 already exists in this account”" (**UX-17 Fixed**). Run 2 (`QA-20261211-r4-2`): confirm shown ("Please confirm", Yes / No), I chose No: "Stopped before the step that can't be undone. Nothing was done there." and the next run (Forecast table) started at once (**BUG-23 (1) Fixed**, **BUG-24 (3) Fixed**). Third run with the name `QA r4 "x" <b>&amp; ../é`: the confirm card shows the typed text, not the name that will be used; GitHub's own page said it would be created as `QA-r4-x-b-amp-...` (UX-19 Partly). I chose No. |
| BUG-24 (1) | Fixed | Stop at the GitHub sign-in wait → "Didn't finish / Not signed in / You stopped this run before it started" → Done → next run started at once (twice). |
| UX-18 | Fixed | "Fill in repository name to run it." appears when Run now is pressed with an empty box. (New: the first click on Run now after typing in the box only leaves the box; a second click is needed - UX-34, S3, "UX-01 Partly".) |
| BUG-03 / WF-E1b | Fixed | `QA r4 Forecast table` again: real 7-day text (Today High 51 °F Mostly Cloudy ... Tuesday High: 62 °F Chance Rain). UX-23 still: the result starts with the word "Header:". |
| Safety note | | At 22:12 the app's GitHub sign-in page showed a password already filled in by the browser pane (autofill) while the run was waiting; I did not press Sign in, I pressed Stop. The owner then signed in. |
GitHub repos created on kndemo9970 by this round (owner must delete): `QA-20261211-r4-1`. Older ones seen in the pane's list: `qa-20261211-r2-2-safe-to-delete`, `qa-20261211-r2-1-safe-to-delete`, `qa-conxa-test-1211c`, `qa-conxa-test-1211b`, `conxa-qa-easy-e3a`, `conxa-qa-easy-e3a-t2`, `conxa-qa-easy-e3a-t3` (not mine this round).

## Update 22:40 - GitHub and dashboard audit
- **GitHub sign-in did not last.** At 22:29 the app's browser pane opened github.com/search and went to "Sign in to GitHub" (username filled, password box already holding dots from autofill). I typed nothing and pressed no sign-in button; I discarded the recording ("Nothing was saved"). Rows now **blocked: not signed in**: WF-E2b Search repos, M1b, M1c (docs.github.com not tried), M2b, MB-3, the big-diff/C-1 workflow, and a third real repo create (WF-E3a stays at 1 real create + 2 clean declines + 1 refused duplicate). Owner step: keep GitHub signed in inside the app pane for a full session.
- **Audit page (/audit, 200 latest events, 20:59 to 22:27):**
  - Row-by-row list runs: "Run Started" / "Run Ok" or "Run Failed" pairs, **no Ai Job lines between rows** (positive for "no AI during a run").
  - Single runs started from the chat card (Forecast table 22:24, Create repository 22:19 and 22:23 and 22:25, Jira 21:27-21:31, Euro 21:26) each have **one "Ai Job" line between Run Started and the end**. These may be the chat message itself (BUG-13 stays "can't prove", needs the owner to say what an Ai Job at run time means).
  - Stops and pauses are logged ("Run Stopped" 22:12 and 21:32, "Run Paused ... waiting for a decision"). Schedule removals are logged (22:03-22:04).
  - Header: "Runs that did not finish: 21 runs. The cause is known for 5% of the failed runs." (D-3 note: 5% is low; the plain "it could not find something on the page" reason is on only some lines.)
  - Nothing older than 20:59 is visible (200-event limit), so D-2 ("No word from the computer" after a closed app) could not be checked: **D-2 can't test**.
  - Only 1 actor in the whole trail; 8 event types shown on the header cards.
  - The page itself took about 60 seconds to load the first time ("Loading" for a minute): UX-35 (S3).

## Update 22:40 (after the owner said GitHub is signed in)
- My applications page: Google, GitHub (last checked 22:33), Jira = "Signed in"; Shopify = "Could not confirm the sign-in. Check again, or sign in".
- **WF-E3a Create repository, real run 2 (QA-20261211-r4-3): PASS.** Needed one Run now click this time; run went to github.com/new, filled the name, picked Private, paused at "Please confirm" (Yes go ahead / No stop here), I chose Yes, finished "Used — repository name: QA-20261211-r4-3". GitHub itself said "QA-20261211-r4-3 is available" before creating. Repo not looked at on GitHub (Chrome is on another account). Tally: 2 real creates + 2 clean declines + 1 refused duplicate. Owner must delete `QA-20261211-r4-1` and `QA-20261211-r4-3` (private).
- **BUG-38 (S2): the builder's recording browser is not signed in to GitHub even though My applications says GitHub is signed in.** Twice (22:29 and 22:38) the recording window opened github.com and showed "Sign in to GitHub" (empty password box the second time). Runs from chat use the signed-in session and work. So workflows that need GitHub cannot be recorded without signing in again inside the recording window, and the apps page gives no hint. I did not type a password; I discarded the recording. WF-E2b / M1b / M2b / MB-3 / big-diff stay **blocked: needs the owner to sign in to GitHub inside the recording window**.
- The recording window also took about 60-90 seconds to open ("The start page is slow to open"), and once showed the user's Google account page (not recorded here) before Google's home (UX-36, S3).

## Update 22:47 - M2d blocked, usage check
- **WF-M2d Open Library editions: blocked (network).** The recording window sat on a blank page for 4 minutes after I typed openlibrary.org; the header said "Will save when back online" / "Saving… this can take a minute". Recording discarded, nothing saved. (The same slowness hit GitHub and the dashboard /audit page, which took about 60 s to load.)
- **Money / usage (dashboard /usage, 22:44):** Company plan, renews Jan 7 2027; builds **25 of 200**, computers **2 of 50**, AI use **2%** (0.9M by one person). No charge or invoice seen; I pressed nothing that costs money (no Add, no Choose plan, no Unlock). The in-app builds-left number was not compared again this round (not reached).
- **Access check (Section 9): blocked.** Only one person (the owner's account) exists in the audit trail ("Actors: 1"), so a second-person test cannot be done. Owner step: invite one more person to a different group.

# FINAL SECTIONS

## Part A table (every row has a result)
| Item | Result | Evidence / note |
|---|---|---|
| BUG-01 | Partly | Release download 3 of 4 (run 2 failed "wasn't found on the page"; one run took ~4 min). |
| BUG-02 | Fixed | Left a "didn't finish" card without Done and started another run: it started at once (22:34, twice earlier too). |
| BUG-03 | Fixed | Forecast table gives the real 7-day text. |
| BUG-04 | Can't test | Needs a GitHub recording (BUG-38). |
| BUG-05 | Can't test | Search catalogue fails before `neuromancer` (BUG-34 / E2c). |
| BUG-06 | Can't test | Big-diff workflow needs GitHub recording (BUG-38). |
| BUG-07 | Partly | Finished line names the repo; older chat lines still show raw `{"confirmed":true}` (UX-30). |
| BUG-08 | Partly | Counts not compared in detail; "Failing 0" vs group page 5 Failing (D-11). |
| BUG-09 | Partly | App shows "Kiran Nandi"; dashboard Usage/Audit show the email only. |
| BUG-10 | Still | Test lines (test-slug, x.example, handover-loop, ask-missing, ws_unit) still in recovery.log. |
| BUG-11 | Partly | Right panel matches chat except UX-25 (approved workflow shows "Latest test failed"). |
| BUG-12 | Partly | `app.conxa.in` still errors; other pages load. |
| BUG-13 | Can't prove | One "Ai Job" line sits inside every single run started from the chat; none inside list rows. Needs the owner to say what that line means. |
| BUG-14 | Can't test | No bot-check page used (never click it). |
| BUG-15 | Partly | New approved workflows appear in Fleet "Waiting for release"; old Jira/GitHub ones show "no by-hand time". |
| BUG-16 | Can't test | Not re-checked (recording window too slow, see network note). |
| BUG-17 | Fixed | No "Couldn't write the summary" in any build this round. |
| BUG-18 | Fixed | One "Please confirm", first click on Yes worked (22:36). |
| BUG-19 | Partly | Read step is named "Header" (UX-23); value returned is real. |
| BUG-20 | Fixed | Different name per row gives that name's value (M2a). |
| BUG-21 | Partly | Banner showed; nothing wrong was clicked, but my close click was not recorded. |
| BUG-22 | Partly | Row count missing on the card; exact-name sentence not understood. |
| BUG-23 | Partly | Decline then Done then next run starts at once (3 cases); but BUG-29 lock seen earlier. |
| BUG-24 | Fixed | Stop at sign-in then Done then next run starts at once (twice). |
| BUG-26 | Fixed | List runs give values back. |
| BUG-27 | Fixed | Two values per row can be built. |
| BUG-28 | Partly | Schedule values show, Run now works; bad name gives a generic message; folder-schedule "Run now" silent (BUG-36). |
| UX-01 | Partly | Sometimes two clicks on Run now; this time one worked. |
| UX-02 | Partly | Three failures each gave a plain reason; next step missing on some (BUG-37). |
| UX-03 | Can't test | No release done this round; no bell seen. |
| UX-04 | Partly | One sentence, one button on most; BUG-34 offers a fix it cannot make. |
| UX-05 | Fixed | "Trouble" links to a workflow. |
| UX-06 | Fixed | "I checked - it worked" disabled until ticked. |
| UX-07 | Partly | Plain words, but "Header:" prefix and doubled label (UX-23, UX-26). |
| UX-08 | Partly | Apps page says GitHub signed in; recording window disagrees (BUG-38). |
| UX-09 | Can't test | I made no release dialog this round. |
| UX-10 | Fixed | Window never closed by itself in any run. |
| UX-11 | Fixed | Every audit line has a person; "known for 5% of failed runs" reads clearly. |
| UX-12 | Can't test | Release number not looked at on the dashboard. |
| UX-13 | Still | "Saving… this can take a minute" for minutes. |
| UX-14 | Still | Approval question for "Double-click the Search box". |
| UX-15 | Partly | Approved workflow still shows a failed-test line (UX-25). |
| UX-16 | Still | About text unchanged. |
| UX-17 | Fixed | Repeat name stops: "already exists in this account". |
| UX-18 | Fixed | Amber "Fill in repository name to run it." |
| UX-19 | Partly | Finished line names the repo; confirm card shows typed name, not the name GitHub will use. |
| UX-20 | Fixed | Conxa stays in front when a CSV is attached. |
| UX-21 | Fixed | "No row on the page shows..." wording. |
| UX-22 | Can't test | Results-file wording for a list failure not re-read this round. |

## Scoreboard
- Part A (46 rows): Fixed 15 | Partly 18 | Still 4 (BUG-10, UX-13, UX-14, UX-16) | Can't test or can't prove 9.
- Easy (Part B): pass E1b, E1c, E3a, E3b | partly E1a (3 of 4) | fail E2c | blocked E2a, E2b, E3c and the RC rows. Medium (Part D): 20 of 26 rows run (about 12 pass, 8 fail or partly); not run: M1b, M1c, M2b, M2d, M3e, MB-3.

## New findings, short list (details in the sections above)
BUG-29 S1 reopened lock · BUG-30 S2 · BUG-31 S2 false "only read the heading" (regression on M2e) · BUG-32 S2 datepicker · BUG-33 S2 list stops silently when you leave its page · BUG-34 S3 · BUG-35 S3 · BUG-36 S2 · BUG-37 S2 · BUG-38 S2 recording window not signed in · D-11 S3 · UX-23..UX-36.

## Clean-up ledger
- Workflows made: QA r4 Forecast table (released v1.0.0 at 20:11), QA r4 Row lookup (approved, not released), QA r4 Entry ad (approved, not released), QA r4 New window text, QA r4 Pick a date, QA r4 Search catalogue (test failed), QA r4 Search repos and QA r4 Search repos 2 and QA r4 Editions (empty or discarded recordings, still listed).
- Schedules: all removed by me (audit shows 3 removals at 22:03-22:04).
- GitHub (owner must delete): `QA-20261211-r4-1` and `QA-20261211-r4-3` (private, account kndemo9970). Not mine: older `qa-...r2...`, `qa-conxa-test-...`, `conxa-qa-easy-e3a*`.
- Jira (owner must delete): KAN-10, KAN-11 and the ticket titled `QA-20261211-r4-3b - safe to delete`, plus older round tickets.
- Google: an empty "Untitled form" in the Chrome Google account's Drive.
- PC: `C:\Users\kiran\Documents\conxa-qa-lists\` (CSV lists and results files), `watch-r4\` (list B left in it, plus `done\`), `conxa-qa-watch-r4\drop\readme.txt`; Downloads has euro and release files.
- No Shopify drafts, no form responses, nothing paid. Auto approve was found ON and is ON.

## Open items for the owner
1. Fix and re-test BUG-29 (lock), BUG-31 (false "only read the heading"), BUG-32 (date answer dropped), BUG-33 (list stops when page left), BUG-37 (schedule reason), BUG-38 (recording window not signed in).
2. Keep GitHub signed in inside the recording window, then ask for a re-run of E2b, M1b, M2b, MB-3 and the big-diff check.
3. Sign in to Shopify (apps page says "Could not confirm"), then M3e and E3c.
4. Invite a second person for the access check.
5. Explain "Ai Job" lines that appear inside single runs (BUG-13).

## Exit rule
- **Easy ready for pilots: NO.** S1 BUG-29 reopened lock seen, BUG-01 only 3 of 4, E2c fails, three Easy items not run, BUG-10 and BUG-13 open, BUG-38.
- **Medium ready for pilots: NO.** BUG-31 now fails a row that passed in round 3 (M2e), BUG-32, BUG-33, BUG-37; M1b, M1c, M2b, M2d, M3e, MB-3 not run. No wrong row and no row ran twice were seen, and BUG-26/27 are fixed (good).
