# Easy and Medium Live Test, 2026-12-13 

App 1.2.27 · engine version not shown in About · dashboard release f5c168a · Windows · tester: Claude · started 09:02 IST · time budget 6 h. Afternoon round 14:19 to about 15:40, after the owner signed in to more sites; it ran about 40 minutes over the budget. Second afternoon round 15:50 to about 17:40, asked for by the owner: Salesforce, email, list and break rows, Google Analytics left out. Third round from 17:40: blocked rows, after the owner signed in to Salesforce

**Choices made because a field was blank (owner answered in chat):** list files, renaming fields, scheduling with app closed, and clean-up were allowed. No second person. No setup links given. GitHub rows were skipped in the morning (signed out) and run in the afternoon, signed in, including the rows the plan writes as signed out. I do not type card or UPI details, even test ones, on the live site.

**Clean slate:** before seeing that the repo copy of this plan asks for a clean slate, I read BUGS.md, FIX.md and the round 6 report. Findings below are only from what I saw today.

**Starting numbers:** builds 41 of 200; AI use 3% (app: 735,076 credits; dashboard 0.7M); computers 2 of 50; 392 runs this week, 327 worked, 4 needed a person, 61 failed.

## 1. Scoreboard
**Verdict: Easy is NOT ready. Medium is NOT ready.**

| Measure | Result |
|---|---|
| Easy workflows (of 9) | 5 pass · 4 fail · 0 blocked |
| Medium workflows (of 9) | 2 pass · 6 fail · 1 blocked · 0 not reached |
| Easy breaks (of 9) | 1 worked (on a smaller case than asked) · 1 stopped (before the window was shrunk) · 0 wrong · 6 blocked · 1 not reached yet |
| Medium breaks (of 9) | 3 as expected (one alert and one rerun not confirmed) · 2 stopped with the wrong reason · 0 wrong · 3 blocked · 1 not reached yet |
| Runs counted in section 2 (chat asks not counted) | 101 total · 60 correct · 38 stopped or failed · 3 saved but reported as unsure |
| Wrong results (must be 0) | 0 |
| Double runs (must be 0) | 0 |
| Bugs | 54 (S1 1, S2 29, S3 24) |
| UI/UX improvements | 55 (high 15, medium 31, low 9) |

**The one to fix first:** T-BUG-17. A run can paste whatever is on the person's clipboard into a website.

## 2. Test log
| ID | runs | correct | plain stop | wrong | time | notes |
|---|---|---|---|---|---|---|
| E1-1 (latest release file) | 3 + 4 tests | 3 (+2 tests) | 2 tests | 0 | about 20 s | FAIL. v0.75.0, today's latest, was downloaded right all three times, but the workflow cannot find the newest release by itself: it asks for the version and keeps the file name fixed (T-BUG-35, 36) |
| E1-2 | 3 | 3 | 0 | 0 | under 30 s | PASS. New York, all 9 periods matched the page (T-UX-04, 05) |
| E1-3 | 3 | 3 | 0 | 0 | 9-14 s | FAIL on building: a fresh recording could not be approved (T-BUG-01, 02). The 3 runs are of the already released euro-file workflow; file opens, 11 December 2026 rates, USD 1.0820 as on the page |
| E2-1 (own Google Form) | 3 + test | 3 (+1 test) | 1 (decline) | 0 | about 40 s + approval | PASS. Declined send: nothing sent. Form holds exactly the typed values, with quotes, &, <b>, accent and emoji. A made-up rating stopped plainly, nothing sent. Released as v1.0.1 (T-UX-22 to 24) |
| E2-2 (GitHub search, signed in) | 3 + 1 test | 3 (+1 test) | 0 | 0 | 13-20 s | PASS. Top 10 names and stars for "rust cli" and "go http router" matched the GitHub page. Table with Save as spreadsheet; in chat it is hard to read (T-UX-42) |
| E3-1 (create a GitHub repository) | 3 + 2 tests | 3 (+1 test) | 1 (name already taken, as it should) | 0 | about 7 s + approval | PASS. A taken name stopped before anything was made. Each run asked first. qa13-safedel-a to -e exist once each, all private (T-UX-45) |
| RM1-1 (field "Your name" renamed to "Your full name", run on the E2-1 form, watched only) | 3 | 0 | 3 | 0 | - | Asked "Is this the right one?" (good). "None of these": stopped, wrong reason (T-BUG-13). Right field confirmed: failed at typing, twice (T-BUG-12). Nothing sent. Field restored |
| RM2-1 (rating "Okay" renamed to "Average", watched only) | 1 | 0 | 1 | 0 | 45 s | Stopped before sending; reason given is wrong (T-BUG-15). Option restored, then the run worked again (stopped by me before sending) |
| E2-3 (Open Library titles) | 5 | 4 (Dracula in test, Moby Dick, Emma, Frankenstein) | 1 (a title that matches nothing) | 0 | about 25 s | PASS on first result and author. The whole results list comes back as one block and availability cannot be read from it (T-UX-02, 27). Three titles in one chat message ran in order. But every run also pastes the clipboard into the site (T-BUG-17) |
| E3-2 (Jira ticket) | 0 (3 tests) | 0 | 3 | 0 | - | FAIL. The recording made a real ticket (KAN-14), but all 3 tests stopped at the description box with Jira's "Your changes won't be saved" box (T-BUG-19, 20; T-UX-28 to 30). Not approved. No test made a ticket |
| E3-3 (Shopify draft product) | 0 (3 tests) | 0 | 0 | 0 (values typed were right) | about 1.5 min + approval | FAIL. All 3 tests saved the draft, but each ended "couldn't confirm" (T-BUG-21, 22). It asked before saving each time. Not approved |
| RE1-1 (Create greyed on a slow network) | 0 | - | - | - | - | blocked: the network cannot be slowed for Conxa's browser alone without cutting the tester's own connection |
| RE1-2 (issue list redraws) | 0 | - | - | - | - | blocked: a redraw cannot be forced at the right moment |
| RE3-2 (file far down a change) | 1 | 1 | 0 | 0 | 39 s | Worked: the end address is that of the recorded file (ReactChildFiber.js). The change has 10 files, so not the very large one the plan asks for. An optional banner step was skipped, with a note. The end page itself could not be viewed (T-UX-50) |
| RE3-3 (button id or class changes) | 0 | - | - | - | - | blocked: the page cannot be altered from outside in Conxa's browser |
| RE1-3 (row button below the visible area) | 1 test | 0 | 1 | 0 | 23 s | The first test stopped on an unchanged page: it could not tell the rows' action buttons apart (T-BUG-54). Shrinking the window was therefore not tried |
| RE2-2 (Salesforce help prompt) | 0 | - | - | - | - | not reached yet |
| RE2-1 (ECB cookie notice) | 0 | - | - | - | - | blocked: the app has no way to clear one website's data, so the notice could not be brought back |
| RE2-3 (Jira tour spotlight) | 0 | - | - | - | - | blocked: a tour cannot be made to appear, and the Jira workflow does not pass its test |
| RE3-1 (Amazon hover menu) | 0 | - | - | - | - | blocked: the hover menu would not open with the tester's mouse tool, and it is not known whether the tool or Conxa's browser is the cause. Recording discarded cleanly. Please hover by hand during a recording |
| M1-1 (Google Flights cheapest fare) | 0 (test refused to start) | 0 | 0 | 0 | - | FAIL. 3 real values became 12 inputs, one a hidden "Secret sig" that is required and empty, so the test cannot run (T-BUG-25, 26, 28) |
| M1-2 (Google Calendar event) | 0 (3 tests) | 0 | 3 | 0 (no event was saved by any test) | about 1 min | FAIL. Recording made a correct event with pickers and guest suggestions, inviting nobody; 3 inputs; asks before Save. No test got past the second menu click (T-BUG-29 to 31). Not approved |
| Lists (on QA r6 Date, a public date picker) | 10 rows | 10 | - | 0 wrong, 0 twice | 12-15 s a row | Run from a list, chat with Auto approve on and off. Empty value and 31/02 stopped the list before anything ran; empty line left out; repeat warned; wrong column name asked; header-only file refused; same file again ran nothing; Conxa closed mid-list: that row marked "check by hand", not rerun. Not tested: network cut (it would cut the tester's own connection) |
| Chat | 4 asks | 4 | 1 | 0 | - | Unknown workflow: asked which. Three in one message: ran in order, stopped at the failed one, did not start the third, asked. Junk date (words, tags, emoji): refused plainly |

| Schedules | 3 | 1 | 0 | 0 | 10-20 s | E1-2 forecast ran on time with Conxa closed, values correct. QA r6 Date failed both times it ran from a schedule (T-BUG-08); the same date run by hand passed. Both test schedules removed |
| Release loop | 1 | 1 | - | - | - | E1-2 released from the dashboard (v1.0.1), app synced |
| Audit | - | - | - | - | - | Runs, stops and schedules are logged; no typed value appears. The row cut off by closing Conxa has a "started" line and no end line |
| Payments | 1 | 0 | - | - | - | Add-on Small: server error before any checkout (T-BUG-09). Nothing was charged and no payment details entered. Cancel and downgrade not tried: undoing them needs a new payment |
| M1-3 (Google Analytics demo export) | 0 | - | - | - | - | blocked: no Analytics account on this Google sign-in; the owner then asked to leave it out. Recording discarded |
| M2-1 (issue number by title) | 3 + 3 tests | 2 (+1 test) | 4 (2 tests with a bad title, 1 run stuck waiting and stopped by me, 1 run with a bad title) | 0 | about 20-40 s | PASS. #2 and #1 were right. A title matching both issues, or neither, made it ask instead of pick (the no-match one in test only). The reason given after "None of these" is wrong (T-BUG-13, 39; T-UX-43, 44) |
| M3-1 (issues from a spreadsheet) | 3 rows + 1 test | 1 test | 3 rows | 0 | 10-53 s a row | FAIL. Every row stopped at the ask-first step, which a list never shows (T-BUG-37, 38). The list stopped itself after 3. No issue was made by any row (checked on GitHub), so none twice. Chat attachment opened the same list screen (T-BUG-40). Stop mid-list and rerun could not be tried |
| M3-3 (star counts for 10 repositories) | 2 tests + 4 rows | 2 | 4 | 0 | 22-26 s | FAIL. Only the repository it was recorded on works; the other three tried stopped, and the list stopped itself after 3 (T-BUG-41, 42). No wrong number was reported |
| M2-2 (copy a field from an account in a new tab) | 2 tests | 1 | 1 | 0 | - | FAIL. The account to open was not made something you can change; the one passing test read the recorded account's phone, correctly (T-BUG-43, 44, 45, 49). Not approved |
| M3-2 (a Salesforce lead per spreadsheet row) | 1 test + 7 rows | 6 | 2 (a name too long; a row cut off by closing Conxa) | 0 | 20-35 s a row | PASS, with one departure: the author answered "No, just do it", as a list cannot ask (T-BUG-37). Stop after this row left 3 undone; Conxa closed mid-row: that row marked "check by hand", not rerun, and it had not been created; blank name stopped before anything ran; no lead twice. Not tested: network cut (T-BUG-50, 51) |
| M2-3 (Gmail attachment) | 2 tests | 0 | 2 (one as it should: a sender with no message) | 0 | up to 3 min | FAIL. No file was ever downloaded, and "a different message each time" was dropped (T-BUG-46 to 48). Not approved |
| RM1-2 (field "Phone" renamed to "Phone number", watched) | 1 test + 1 | 2 | 0 | 0 | about 45 s | As expected: it asked "Is this the right one?" with "Phone number" and "None of these", and finished once confirmed (T-UX-55). The form was cancelled, so nothing was saved |
| RM2-2 (stage renamed) | 0 | - | - | - | - | not reached yet |
| RM3-2 (Salesforce session ends) | 1 | 0 | 1 | 0 | about 40 s | Signed out by the logout page, not by an idle timeout. Stopped on the sign-in page with "Not signed in"; no lead made. Messages contradict each other (T-BUG-53). A new run after signing in is NOT checked |
| RM2-3 (label "good first issue" renamed, scheduled) | 1 test + 2 | 1 | 2 | 0 | 8-29 s | Stopped as expected: no other label was clicked. No alert was left behind (T-BUG-52). Run by hand afterwards it asked to go ahead, then stopped, and offered no choices (T-BUG-03, 51). Label put back, schedule removed |
| RM3-1 (cookies deleted mid-run) | 0 | - | - | - | - | blocked: cookies cannot be deleted in Conxa's browser while a run is going |
| RM1-3 | 0 | - | - | - | - | blocked: the Jira workflow does not pass its test |
| RM3-3 (Google signed out in another tab) | 0 | - | - | - | - | blocked: no approved workflow depends on the Google sign-in (the Gmail and Calendar ones failed their tests) |
| Double-click Run (E1-2) | 1 | 1 | 0 | 0 | - | Two chat requests appeared, only one run started; the other says the request is old |
| Two chats at once (E1-2 and E2-3) | 2 | 2 | 0 | 0 | - | Ran side by side, with a plain "is running in another chat" line |
| Stop on the first step, then Run again (E1-2) | 3 | 2 | 1 (stopped by me) | 0 | 7-10 s | "You stopped this run before it finished." Run again then worked (T-UX-40) |
| Admin Reject (E2-3 v1.0.1) | - | - | - | - | - | Audit shows "Release Reject". Dashboard then says released and the author is not told (T-BUG-32, 33) |
| Keyboard and small window | - | - | - | - | - | Tab shows a clear focus outline. At the smallest window width the lists still fit. 150% scaling was not changed |
| Privacy search | - | - | - | - | - | Audit: no typed values. The two files in .conxa\logs were last written on Dec 11 and hold none of today's words, so today's local logs are NOT checked |
| Employee opening admin pages | - | - | - | - | - | blocked: it needs the employee signed in to the website with a password |

## 3. Bugs

### T-BUG-17: A run pastes whatever is on the person's clipboard into the website
Severity: S1 (security) · Area: app (build) and runtime · Found in: E2-3, proved on a throwaway copy
Steps: 1. Record on openlibrary.org: click Search, paste a title with Ctrl+V, press Enter. The recording keeps "Pressed a key" and "Typed" as two steps; the built workflow has "Paste book title into search" (key combo Control+V) before "Type the book title". 2. Copy something else (I copied the marker MARK7731). 3. To keep the paste visible, I removed the two later typing and cursor steps in Human Edit and pressed Test changes.
Expected: a run never reads or uses the person's clipboard; a paste during recording becomes the typed value.
Actual: the run typed MARK7731, my clipboard, into Open Library's search box and searched for it. In the unedited workflow the next step overwrites it, but the site's field has already received it. A password or account number copied a minute earlier would go the same way, also from a scheduled run. The failure screenshot with that text was then used by the AI to suggest a fix.
Evidence: test of 11:56, step list "Paste book title into search box", screenshot shows MARK7731 in the box and "No matching books or authors". The shortcut step in runtime/app/handlers.js presses the recorded key combo as it is.
Repeats: 1 of 1 watched test. The same paste step is in the approved E2-3 workflow.

### T-BUG-01: A download workflow passes its test, then Approve is refused
Severity: S2 · Area: app (build) · Found in: E1-3
Steps: 1. Record: open the ECB rates page, refuse cookies, scroll, click "CSV (.zip)". 2. Answer "Always the CSV file" and "No, just do it". 3. Test (passes: "It works. Approve it"). 4. Press Approve.
Expected: approved, or the question it needs is shown.
Actual: nothing changes; a small notice that goes away after a few seconds: "Not approved yet. A step that can't be undone has no way to tell it worked. Answer "How can we tell it worked?"..." That question was never asked. The builder chat first said the download itself is the proof and it could not add a check. Only a second message ("please treat that click as safe") produced a change to apply.
Repeats: 2 of 2 presses.

### T-BUG-02: The same download check passes in one test and fails in the next
Severity: S2 · Area: runtime · Found in: E1-3
Actual: test 1 lists the click as "confirmed". Test 2 (after applying the change) fails on that click; Conxa explains that its "page must change" check cannot pass for a download.
Repeats: 1 of 2 tests.

### T-BUG-03: Downloading a file is treated as something that "can't be undone"
Severity: S3 (causes T-BUG-01) · Area: app · Found in: E1-3
Actual: asks for approval before the download; says the workflow "does something that cannot be undone" and suggests reading a ticket number; after the test says "this test did the real thing. Remove it in the app". In test 2 the change had been applied, yet it still paused "before a step that can't be undone", with that click already listed as passed.
Seen again: opening an account link in Salesforce and clicking a label filter on GitHub were flagged the same way. On the GitHub one the author answered "No, just do it", and a later run still asked, so it could not offer the renamed label as a choice.

### T-BUG-04: The builder chat says things that are not so
Severity: S3 · Area: app · Found in: E1-3
Actual: after the question was answered it still said "I have one quick question before you test it". After test 2 it said "I've proposed exactly that one change" while the card above said "No fix I'm sure about" and there was no change to apply.

### T-BUG-05: A run shows another run's sign-in page beside it
Severity: S3 · Area: app (run pane) · Found in: E1-2
Steps: 1. Run Download latest release file (waits on GitHub sign-in). 2. Stop it. 3. Run Save 7-day forecast table.
Actual: the forecast chat shows GitHub's "Sign in" page on the right. A person may sign in thinking this run needs it.

### T-BUG-06: Usage page describes outside AI agents
Severity: S3 · Area: dashboard · Found in: billing look
Actual: "AI agents such as Claude use your own AI subscription, so their runs use no Conxa tokens." Conxa connects to no outside AI app, and "tokens" is used nowhere else on the page.

### T-BUG-07: The run window shows other apps' pages during a run
Severity: S3 · Area: app (run pane) · Found in: list runs
Actual: while running QA r6 Date (a public date picker), the pane beside it first showed github.com, Atlassian Home, a "Welcome to Shopify" page and myaccount.google.com. A person watching would think their accounts are being opened.
Repeats: 4 of 4 starts watched.

### T-BUG-08: A workflow that works by hand fails when a schedule runs it
Severity: S2 · Area: runtime · Found in: schedules
Steps: 1. Schedule QA r6 Date with date 01/20/2026. 2. Wait for the time, or press "Run now" on the schedule. 3. Run the same date from chat.
Expected: all three pass.
Actual: both schedule runs stop at "Pick the date in the calendar popup" ("I couldn't confirm that ... finished"). Chat run: finished, date 01/20/2026. The Schedule page only says "Something went wrong at this step."
Evidence: Recent runs, 10:58:07 and 10:59:52 failed, 11:00:53 worked (run r_mxlekm5h_70216 for the first).
Repeats: 2 of 2.

### T-BUG-09: Buying an add-on fails and the page shows nothing
Severity: S2 · Area: dashboard (billing) · Found in: payments
Steps: Usage & billing > Add-on Small > Add.
Expected: a test checkout, or a plain message.
Actual: POST /api/v1/subscriptions/addons/subscribe answers 500. The page does not change, so a buyer presses again. Medium, Large and Data privacy were not tried.
Repeats: 2 presses, 1 captured 500, no checkout either time.

### T-BUG-10: Asking chat for a time today gives a yearly or daily schedule at another time
Severity: S2 · Area: app (chat) · Found in: schedules
Steps: chat "schedule QA r6 Date for 01/20/2026 today at 11:00 AM", press "Schedule it".
Actual: chat says it "would run on the schedule 0 11 13 12 *" (that code means every 13 December). The form that opens shows 08:00 and repeats daily; the asked time is lost. Saving without looking runs it at the wrong time, every day.
Repeats: 1 of 1.

### T-BUG-11: Workflows that mostly fail are shown as "Healthy"
Severity: S3 · Area: dashboard · Found in: release loop
Actual: "Open a file far down a big GitHub diff" shows 9 runs, 2 worked, 7 failed, and "Healthy". "Search repos and read top names", 3 of 9 failed, also "Healthy".

### T-BUG-12: Confirming a renamed field does not rescue the run
Severity: S2 · Area: runtime · Found in: RM1-1
Steps: 1. Rename the form question "Your name" to "Your full name". 2. Run E2-1. 3. At "Is this the right one?" choose "Your full name". 4. Run again.
Expected: clicks and types into that field, then asks before sending.
Actual: the click passes, the typing step fails: "What this step needs to click or fill wasn't found on the page." The next run does not ask again ("Your name is now Your full name, as you chose last time") and fails the same way. The person cannot fix it by answering. Nothing was sent.
Repeats: 2 of 2.

### T-BUG-13: "None of these" is reported as an unexplained popup
Severity: S3 · Area: app/runtime · Found in: RM1-1
Actual: after choosing "None of these, stop the run": "A popup showed up that asks a question this workflow has no answer for, so the test stopped instead of guessing." There was no popup, and it was a run, not a test.
Repeats: 2 of 2 (again in M2-1, title "qa13 issue").

### T-BUG-14: The last run's failure appears under the next run
Severity: S3 · Area: app (chat) · Found in: E2-1 breaks
Steps: let a run fail, then start the same workflow again from My workflows.
Actual: the old failed card turns into a message placed below the new run card. It reads as if the new run failed, and for another reason.
Repeats: 2 of 2 seen.

### T-BUG-15: A removed choice is reported as a slow page
Severity: S3 · Area: runtime · Found in: RM2-1
Actual: with "Okay" renamed on the form, the run stops with "The page didn't respond in time." The page had loaded; the choice is gone. A made-up value on an unchanged form gives the right message.
Repeats: 1 of 1.

### T-BUG-16: Dashboard counts computers that have not synced
Severity: S3 · Area: dashboard · Found in: release loop
Actual: seconds after Release, the workflow page says "2 computers on this version", before the app had synced, while the dashboard showed 1 of 2 computers online.
Repeats: 2 of 2 releases.

### T-BUG-18: The builder describes things the recording never did
Severity: S3 · Area: app (build) · Found in: clipboard check
Actual: "searches Open Library for a book and opens the first result" and a step named "Press Enter to open the first book result". No result was ever opened. Same family as T-BUG-04.
Repeats: 1 of 1.

### T-BUG-19: A new Jira "create ticket" workflow cannot pass its own test
Severity: S2
Area: app, runtime. Found in: E3-2
Steps: record creating a ticket (title, description, label), answer the questions, test with other values.
Expected: the ticket is filled in, the person is asked before Create.
Actual: at "Click the description box" Jira shows "Your changes won't be saved". The run stops. The failure card says earlier steps (opening Create, picking "Work item") "may have changed something", though nothing was saved.
Evidence: seen on screen in the test window. No new ticket in Jira.
Repeats: 3 of 3

### T-BUG-20: The suggested fix caused the same popup it was meant to clear
Severity: S2
Area: app. Found in: E3-2
Steps: after T-BUG-19, apply the first proposed change (a step that closes a popup), test again.
Expected: the test gets further.
Actual: the added step pressed Escape, which itself raises Jira's discard box. A watched run asked Close Modal / Go back / Discard. Conxa then said its own step caused this and proposed removing it. After removal the run failed at the same place as before.
Evidence: builder chat in the E3-2 workflow.
Repeats: 1 of 1

### T-BUG-21: A saved Shopify product is reported as "couldn't confirm"
Severity: S2
Area: app, runtime. Found in: E3-3
Steps: record adding a draft product titled "QA13 shirt A", keep the offered success check and also tick "the screen shows what you typed for Product title", test with another title.
Expected: the run says it worked.
Actual: the product is saved (Shopify shows "Added QA13 B - safe to delete") but the run says it couldn't confirm. The offered check waited for the word "shirt", taken from the recording's title, and for the blank new-product address. The typed-title check cannot pass either: Conxa itself said the title sits inside a text box, not in page text.
Evidence: Conxa's explanations in the builder chat, 12:24 and 12:27.
Repeats: 3 of 3

### T-BUG-22: Fixes go in a circle, and every retest saves another product
Severity: S2
Area: app. Found in: E3-3
Steps: after T-BUG-21, apply each fix Conxa proposes.
Expected: the fix works, or Conxa says it can't and nothing is saved again.
Actual: Apply starts a new test at once with the same values, so each approval makes another product with the same name. The approval box does not warn of this, although Conxa had warned once in chat. The second fix removed the title check; the third proposes putting back the check the second called impossible.
Evidence: three "Added QA13 B - safe to delete" banners; builder chat 12:28 and 12:31.
Repeats: 3 tests, 3 copies

### T-BUG-23: Dashboard shows the computer in use as offline
Severity: S3
Area: dashboard. Found in: access and money checks
Steps: use the app (recording, testing, syncing), open Fleet > Computers.
Expected: this computer is online.
Actual: "Offline", last seen 46 minutes ago; the front page says "2 computers are offline".
Evidence: dashboard, about 12:34.
Repeats: 1 of 1

### T-BUG-24: What looks like one computer is listed and counted twice
Severity: S3
Area: dashboard, sync. Found in: access and money checks
Steps: open Fleet > Computers.
Expected: one line for one computer.
Actual: two "Lenovo" lines for the same person (versions 1.2.3 and 1.2.2), counted as 2 of 50. Not proven to be one machine: please confirm.
Evidence: dashboard.
Repeats: 1 of 1

### T-BUG-25: A Google Flights recording cannot be tested or run at all
Severity: S2
Area: app (building). Found in: M1-1
Steps: record one-way Mumbai to New Delhi on 20 December and capture the cheapest fare, answer the questions, test.
Expected: three inputs (from, to, date).
Actual: 12 inputs, including "Secret sig (Hidden, required)", three "Departure city" boxes and three destination boxes with repeated names. Run test refuses: "Required - the workflow types this in." The person never typed it.
Evidence: test form, 12:55.
Repeats: 1 of 1

### T-BUG-26: The departure date is saved as a day number plus that day's price
Severity: S2
Area: app (building). Found in: M1-1
Steps: pick 20 December in the Flights calendar.
Expected: a date the person can change.
Actual: the "Departure date" box holds "20 ₹7,370". Prices change every day and the month is missing, so another date cannot be typed sensibly and a later run could not find it.
Evidence: test form.
Repeats: 1 of 1

### T-BUG-27: While chat is replying, the same message is posted again and again
Severity: S3
Area: app (builder chat). Found in: M1-1
Steps: ask in the builder chat "Only ask me for three things... Remove the other inputs".
Expected: one reply, or a plain "can't".
Actual: "That's everything. Here's the workflow as it stands" and the full draft card were posted again at 12:51, 12:52 and 12:53. No answer after more than 3 minutes. After Stop: "The AI is not answering right now."
Evidence: builder chat.
Repeats: 1 of 1

### T-BUG-28: Half of a typed answer is dropped and the question counts as answered
Severity: S3
Area: app (questions). Found in: M1-1
Steps: at "Which of these are different every time?", type "Only three things change: from city, to city and departure date. Ticket type is always One way."
Expected: the inputs are cut to three, or Conxa says it cannot.
Actual: only the ticket-type part was offered as a change. The question was marked answered and all the city inputs stayed.
Evidence: builder chat.
Repeats: 1 of 1

### T-BUG-29: A test leaves the app's site because of a stray "go back" step
Severity: S2
Area: app, runtime. Found in: M1-2
Steps: record a Calendar event, closing the one-time "dark mode" notice first; test.
Expected: the run stays in Calendar.
Actual: the recording added "Went back" and "Went forward" lines the person never did. The test went back to the person's Google Account page and then looked for "Create" there. Conxa's fix removed "go back"; "History forward" stayed.
Evidence: test window showed myaccount.google.com.
Repeats: 1 of 1

### T-BUG-30: A menu click is given a check that fails although the click worked
Severity: S2
Area: app, runtime. Found in: M1-2
Steps: keep the offered check "After Choose Event from the menu, the app confirms it received it", test; then untick it and test again.
Expected: a menu that opens an editor counts as done; unticking removes the check.
Actual: both tests stopped "couldn't confirm" at that click, with the event editor visibly open. After unticking, the draft still had a check on that step ("Check that the page changes").
Evidence: test results at 13:09 and 13:16.
Repeats: 2 of 2

### T-BUG-31: "Find the cause" does nothing
Severity: S3
Area: app (builder chat). Found in: M1-2
Steps: after a "couldn't confirm" result, press "Find the cause" twice.
Expected: an explanation, or a visible "working".
Actual: nothing appeared in over 90 seconds each time.
Evidence: builder chat, 13:10 to 13:12.
Repeats: 2 of 2

### T-BUG-32: After Reject, the dashboard says a never-released workflow is released
Severity: S2 · Area: dashboard · Found in: admin loop
Steps: 1. As admin, open QA-20261213-E2-3 (approved, never released; header "Not released yet"). 2. Versions & fixes, v1.0.1, Reject, confirm.
Expected: "Rejected", not released, and a way to see what happens next.
Actual: the header now reads "Released to Operations (1 person) ... 2 computers on this version". No version is marked Live (both say "Earlier"), the Release button is gone and the "Waiting for release" badge is gone. No release event is in the audit, only "Release Reject" at 1:25 PM. An admin would believe staff have the rejected version. I could not check what a second person's computer receives.
Evidence: workflow page before and after; same after a reload; compare QA-20261213-E1-2, where v1.0.1 is marked "Live".
Repeats: 1 of 1

### T-BUG-33: The author is never told their version was rejected
Severity: S2 · Area: app and sync · Found in: admin loop
Steps: 1. After the Reject above, press Sync now in the app and wait. 2. Open the workflow in Builder.
Expected: "Your admin rejected this", with a reason and what to do.
Actual: Builder still shows "Approved · waiting for release", and the chat still says it goes live when the admin releases it. The workflow still runs from My workflows. The Reject box also asks for no reason.
Evidence: Builder after sync, 1:28 PM.
Repeats: 1 of 1

### T-BUG-34: Version history shows the wrong date and no name
Severity: S3 · Area: dashboard · Found in: admin loop
Steps: Open Versions & fixes on QA-20261213-E1-2 or E2-3.
Expected: today's date and time, and who recorded it.
Actual: every version reads "Jan 22, 12:42 AM" although all were made on Dec 13, and "Recorded by" has no name after it. My guess at the cause, not checked in code: a time in seconds read as milliseconds.
Evidence: both Versions pages.
Repeats: 2 of 2 workflows

### T-BUG-35: "The newest one each time" still asks for a version, and a typed value is ignored
Severity: S2 · Area: app (build) · Found in: E1-1
Steps: 1. Record: open a repository's latest release and click the checksums file. 2. At "exact version or newest each time?" answer newest, and "this same file". 3. Test with v0.70.0. 4. Press Apply on the proposed change and test again with the matching file name.
Expected: the newest release is found without typing anything; every input typed is used.
Actual: the option "The newest one each time" says below it "Whoever uses it types or picks it" and makes a required version box. With v0.70.0 the click still looked for the 0.75.0 file name (the failure message was clear). The fix added a "Checksums file" box; the run ignored it, looked for 0.75.0 again and proposed the same fix. The next release of that project will break the workflow.
Repeats: 2 of 2 tests.

### T-BUG-36: Approve does nothing while an older proposed change is waiting
Severity: S3 · Area: app (build) · Found in: E1-1
Actual: after a passed test, Approve did nothing and said nothing. It worked only after both old "proposed change" cards were dismissed.
Repeats: seen once.

### T-BUG-37: A workflow that asks before a step fails on every row of a list
Severity: S2 · Area: runtime, app (lists) · Found in: M3-1
Steps: 1. Record creating a GitHub issue; answer "Yes, ask for approval first". 2. Test (asks, passes), approve. 3. Run a 5-row list; press "Run 5 rows".
Expected: it asks (once, or per row) and creates the issues, or says before starting that this workflow cannot run from a list.
Actual: it says "Anything it sends or saves happens 5 times", then no question ever appears. Rows A, B and C: "did not finish", "Something went wrong at this step." Then "3 rows in a row did not finish. Something may be wrong for all of them." D and E not run. Every workflow that writes something and asks first is affected. The safe answer the builder recommends is the one that breaks lists.
Evidence: qa13-m31 - results.csv; GitHub shows no issue from the list; run history 3:11-3:13 PM.
Repeats: 3 of 3 rows.

### T-BUG-38: The run history shows instructions written for an AI
Severity: S3 · Area: app (run history) · Found in: M3-1
Actual: opening a failed row shows "Execution paused at step 4 for an agent span", "call execute_skill again", raw action code, the workflow's internal name and a folder path, and a list of page elements. The person is not told that it wanted their yes or no.
Repeats: 1 of 1 opened.

### T-BUG-39: A run waits for "another run" when none can be seen
Severity: S2 · Area: app (run queue) · Found in: M2-1, after the failed M3-1 list
Steps: run M2-1 from chat about 12 minutes after the list stopped.
Expected: it starts, or says which run it is waiting for.
Actual: "Waiting for another run to finish" for more than 3 minutes. No run was visible anywhere. After "Stop this run" and "Run again" it finished normally. The cause is not known.
Repeats: 1 of 1.

### T-BUG-40: Chat does not know which workflow you mean, even in that workflow's own chat
Severity: S3 · Area: app (chat) · Found in: M3-1
Actual: in the chat just opened for QA-20261213-M3-1, with the list attached, "run for this" and "Run QA-20261213-M3-1 for each row of that file" both got "I did not catch which workflow you mean". Only the full name including " - safe to delete" worked. The attached file was gone from the message box after the first try and had to be attached again.
Repeats: 2 of 2.

### T-BUG-41: "Capture a value" reads something other than what was clicked
Severity: S2 · Area: app (recorder) · Found in: M3-3
Steps: record on github.com/psf/requests, press Capture a value, click the star count.
Expected: the number that was clicked.
Actual: clicking "54.8k stars" under About captured the whole page heading ("requests Public Sponsor Watch 1358 ... Fork ..."); clicking the number beside Star captured "Star psf/requests".
Evidence: the captured text shown in the recording list.
Repeats: 3 of 3. Capturing from the search results page worked.

### T-BUG-42: A value read for one item cannot be read for any other
Severity: S2 · Area: app (compile) and runtime · Found in: M3-3
Steps: record a star count for psf/requests from search results, with the repository as the input. Test with pallets/flask, then run a list of 10.
Expected: the count of whichever repository was asked for.
Actual: the read step stays tied to the recorded repository ("kept words from the recording"). flask, vue and django all stopped: "What this step needs to click or fill wasn't found". The offered repair said "No fix I'm sure about".
Evidence: list results, test and list, 17:03 to 17:04.
Repeats: 4 of 4 other repositories.

### T-BUG-43: The account that differs each time is not asked about, and chat cannot add it
Severity: S2 · Area: app (build and chat) · Found in: M2-2
Steps: record: right-click the account "QA13 Alpha" in the list, open it in a new tab, capture the phone. Finish. Then type in the builder chat: "The account name is different every time. Ask me for it when I run this."
Expected: a question while building, or the chat adds the input.
Actual: built as "No inputs — runs the same every time" with QA13 Alpha fixed. Chat: no change could be prepared, use "Edit the steps myself".
Evidence: the builder chat.
Repeats: 1 of 1.

### T-BUG-44: A right-click on the chosen account ignores the input
Severity: S2 · Area: app (compile) · Found in: M2-2
Steps: record with a search for the account, then right-click its link and open it in a new tab. Test with "QA13 Beta".
Expected: Beta's link.
Actual: stopped at "Right-click the account link", which still looked for QA13 Alpha.
Evidence: test step list and its diagnosis.
Repeats: 1 of 1.

### T-BUG-45: A run's right-click menu appears on top of the Conxa window
Severity: S2 · Area: runtime · Found in: M2-2
Steps: test the workflow that right-clicks a link.
Expected: nothing from a run appears over the person's screen.
Actual: the menu "Open link in new tab / Copy link address" popped up over the builder.
Evidence: screen during the clean test.
Repeats: 1 of 1 watched test.

### T-BUG-46: "A different one each time" for the picked email is dropped
Severity: S2 · Area: app (build) · Found in: M2-3
Steps: record: search Gmail for a sender, open the message, download the attachment. Answer that the message is different every time.
Expected: the message follows the input.
Actual: "couldn't make ... change each run". The search click and typing also appeared twice, and one question was asked again.
Evidence: the builder chat.
Repeats: 1 of 1.

### T-BUG-47: A Gmail attachment download never finishes
Severity: S2 · Area: runtime · Found in: M2-3
Steps: test the same workflow with the sender that has one message with a CSV file.
Expected: the file is downloaded.
Actual: after 2 min 57 s, "A file downloads — took too long". No file. While it waited, the step not yet done was shown green, like a passed one.
Evidence: test result and the Downloads folder.
Repeats: 1 of 1.

### T-BUG-48: The explanation of that stop describes the wrong page
Severity: S3 · Area: app (diagnosis) · Found in: M2-3
Steps: ask for the cause after T-BUG-47.
Expected: a short, true reason.
Actual: a long technical text saying the page was still the search results.
Evidence: the builder chat.
Repeats: 1 of 1.

### T-BUG-49: Ctrl-click and middle-click cannot be used to open a new tab while recording
Severity: S3 · Area: app (recorder) · Found in: M2-2
Steps: while recording, Ctrl-click a link; then middle-click one.
Expected: a new tab, recorded as such.
Actual: Ctrl-click opened no tab and was recorded as a plain click; middle-click did nothing and was not recorded. Right-click and "Open link in new tab" worked.
Evidence: the recording list.
Repeats: 1 of 1 each.

### T-BUG-50: "Start this list over" forgets finished rows with no warning
Severity: S2 · Area: app (lists) · Found in: M3-2
Steps: on a list with 4 of 5 rows finished, press "Start this list over".
Expected: a warning that the finished rows would be made again, and a confirm.
Actual: it reset at once to "0 of 5 finished ... Run 5 rows". One more click would create the same leads again. I did not press it.
Evidence: list screen before and after.
Repeats: 1 of 1.

### T-BUG-51: "No, just do it" is not what the run then says or does
Severity: S3 · Area: app (chat run) · Found in: M3-2, RM2-3
Steps: answer "No, just do it" to the ask-first question, approve, run from chat.
Expected: no talk of asking, and no asking.
Actual: both chat cards say it "will ask you once more". The label run did ask. List rows of M3-2 did not ask.
Evidence: run cards.
Repeats: 2 workflows.

### T-BUG-52: A scheduled run that fails leaves no alert to find later
Severity: S2 · Area: runtime (alerts) · Found in: RM2-3
Steps: rename the label the workflow clicks, schedule it for 17:23, look at 17:25.
Expected: an alert that is still there when the person comes back.
Actual: the Schedule page said "Didn't finish", but the Windows notification list held nothing from Conxa. The code shows one 10-second pop-up (runtime/app/desktop_notify.js); Do not disturb was on, which hides pop-ups. I did not see whether one flashed.
Evidence: notification list at 17:25.
Repeats: 1 of 1.

### T-BUG-53: A signed-out run says both "didn't finish" and "carries on by itself"
Severity: S3 · Area: app (run) · Found in: RM3-2
Steps: sign Salesforce out, run the lead workflow.
Expected: one message: sign in, then run again.
Actual: the card said "Didn't finish · Not signed in · Something went wrong at this step", while a bar over the browser said to sign in and the run would carry on by itself. "Open the Leads list" was marked done though the page was the login page. The bar was gone about a minute later; nothing resumed.
Evidence: screen at 17:31 and 17:32.
Repeats: 1 of 1.

### T-BUG-54: A row's "Show Actions" button cannot be replayed
Severity: S2 · Area: app (compile) and runtime · Found in: RE1-3
Steps: on the Salesforce Accounts list, record: open the actions menu of the last row (QA13 Beta), Edit, type a phone number, Cancel. Test at once.
Expected: the menu of QA13 Beta.
Actual: stopped at "Click Show Actions on the account row": "Couldn't tell which of several matching elements to use". It did not guess. The builder had marked the step "less certain".
Evidence: test result at 17:49, 4 accounts in the list.
Repeats: 1 of 1.

## 4. UI/UX improvements

### T-UX-01: A read value gets a nonsense name
Screen: build questions · Role: author · E1-2 · Problem: the forecast is called "New york ny" ("Show "New york ny" to the user?"). Suggestion: name it from the task ("7-day forecast"). Impact: high · Effort: small

### T-UX-02: The saved table is one run-on paragraph
Afternoon note: when the builder asks and the author picks "every result", the run does give rows with "Save as spreadsheet" (E2-2). The problem is the single-block case, and chat.
Screen: run result · Role: staff · E1-2 · Problem: nine forecast periods in one block; no table, file or copy button. Suggestion: show rows, offer Copy and Save as CSV. Impact: high · Effort: medium

### T-UX-03: A leftover "Run now" card stays after the run has run
Screen: chat · Role: staff · E1-2 · Problem: running from My workflows leaves an empty box with "Run now / Schedule it". Pressing it ran the workflow again. Suggestion: remove the card once its run starts. Impact: high · Effort: small

### T-UX-04: My workflows changes its order between visits
Screen: My workflows · Role: staff · E1-2 · Problem: the same position holds a different workflow next time. Suggestion: a fixed order (name), with recent ones in their own section. Impact: medium · Effort: small

### T-UX-05: Recording steps are noisy and technical
Screen: recording, review · Role: author · E1-2, E1-3 · Problem: "Opened the MapClick.php page", "Opened the index.en.html page", one step per scroll, review numbered 1, 2, 3, 7, 8. Suggestion: use the page title, fold scrolls, number in order. Impact: medium · Effort: small

### T-UX-06: The browser jumps to an unrelated Google page
Screen: build · Role: author · E1-2, E1-3 · Problem: after Finish and save the pane shows a Google Account page; before the build, Details says the starting page is www.google.com. Suggestion: keep the last recorded page or close the pane. Impact: medium · Effort: small

### T-UX-07: A test shows no progress
Screen: test · Role: author · E1-3 · Problem: "0 steps so far" for about a minute, nothing else visible. Suggestion: name the step being done. Impact: medium · Effort: small

### T-UX-08: The test does not say where the downloaded file went
Screen: test result · Role: author · E1-3 · Problem: "The exchange rates file downloads to the computer: confirmed", but I found no new file in Downloads\Conxa after the test. Suggestion: show the file name and "Show in folder", as runs do. Impact: medium · Effort: small

### T-UX-09: A public download asks for a GitHub sign-in
Screen: run · Role: staff · E1-1 · Suggestion: ask only when a page really needs it. Impact: medium · Effort: medium

### T-UX-10: Sidebar notice is cut off
Screen: all · Problem: "1 item changed by two ..." cannot be read and offers only "Sync now". Suggestion: show the whole sentence and what to do. Impact: medium · Effort: small

### T-UX-11: About does not show the engine version
Screen: Settings > About · Problem: the screen says to quote it to support. Impact: low · Effort: small

### T-UX-12: With Auto approve on, a list runs before you can see how it was read
Screen: chat · Role: staff · Lists · Problem: the card shows only the file name, and all rows run at once. A date like 03/04/2026 is read month first and the person never sees that. Auto approve is on by default. With "Ask for approval" the column and date choices are shown first. Suggestion: always show column and date reading for a list before the first run. Impact: high · Effort: small

### T-UX-13: Stop gives no sign it was pressed
Screen: list run · Role: staff · Problem: "Stop after this row" looks the same after a press. My first press did not stop the list (probably missed; the second worked) and I could not tell. Suggestion: change it to "Stopping after this row". Impact: medium · Effort: small

### T-UX-14: Closing Conxa during a list gives no warning
Screen: window close · Role: staff · Problem: it closes at once and, on reopening, says nothing until the same file is picked again. The row is then correctly marked "check by hand". Suggestion: warn before closing; on start, say a list was cut off. Impact: high · Effort: small

### T-UX-15: List screen wording and leftovers
Screen: Run from a list · Problem: "1 rows", "1 times"; "3 of 5 finished." after reopening drops "2 left out by you", so it reads as 2 failures; row numbers skip empty lines, so they differ from the spreadsheet's; after a refused file, the previous file's form stays on screen. Impact: medium · Effort: small

### T-UX-16: Every Run adds another card to the same chat
Screen: chat · Role: staff · Problem: My workflows > Run stacks "This request is old" cards and needs more clicks to reach Run from a list. Suggestion: open the workflow's run screen directly. Impact: medium · Effort: small

### T-UX-17: A failed run offers a button called "Done"
Screen: run card · Problem: "Didn't finish" with "Done" reads as if it worked. Suggestion: "Close". Impact: low · Effort: small

### T-UX-18: Audit log shows internal ids, not workflow names
Screen: dashboard Audit · Role: admin · Problem: "qa-r6-date-36ba9624"; schedule lines name no workflow. Suggestion: show the workflow name. Impact: medium · Effort: small

### T-UX-19: A failed run's details are written for developers
Screen: Recent runs · Role: staff · Problem: "Recovery ceiling Tier 2", a code block, a run id. Suggestion: one plain sentence, the rest behind "Details". Impact: medium · Effort: small

### T-UX-20: Schedules can only repeat daily
Screen: New schedule · Problem: no "once" or date; a person who wants one run later today gets a daily one. Suggestion: add "Once", with a date. Impact: high · Effort: medium

### T-UX-21: Schedule page and window size
Screen: Schedule · Problem: "Not run yet" stays until you leave the page and come back; Conxa reopens as a small window each time. Impact: low · Effort: small

### T-UX-22: The rating is a blank box called "choice"
Screen: run form · Role: staff · E2-1 · Problem: the test form offers a dropdown called "Rating"; the run form has a text box called "choice" with no allowed values. The error for a wrong value does not list them either and says "then test again". Suggestion: the same dropdown everywhere, named after the question on the page. Impact: high · Effort: medium

### T-UX-23: Chat's check-your-values warning is hard to read and fired on complete values
Screen: chat run form · Role: staff · E2-1 · Problem: "your message went on after it, and the AI may have kept only the first part" while all three values were complete. Suggestion: warn only when text was really dropped, and show what was dropped. Impact: medium · Effort: small

### T-UX-24: Approval and success wording promise more or other than what happens
Screen: build questions, test result, confirm card · Role: author and staff · E2-1 · Problem: the suggested success check says the typed values will show on the page afterwards, but Google Forms only says the response was recorded; the result just says "confirmed" without saying what was seen; the confirm choice for sending a form reads "Changes or removes data". Suggestion: word the check from what was actually seen, show that text in the result, and say "Sends this" for a send. Impact: high · Effort: medium

### T-UX-25: A paste is recorded as an unexplained "Pressed a key" step
Screen: recording, review · Role: author · E2-3 · Problem: the person sees "Pressed a key" and, in the run, "Clicking a button"; nothing says it pastes their clipboard. The step's description in Human Edit is a page selector ("target html.client-js > body > ol-search-modal"). Suggestion: fold a paste into the typed value and never show selectors in the description. Impact: high · Effort: small

### T-UX-26: A search with no match does not say so
Screen: run result · Role: staff · E2-3 · Problem: "Stop and report it" was chosen, but the report is "What this step needs to click or fill wasn't found on the page". Suggestion: "No book matched zzqxv". Impact: medium · Effort: small

### T-UX-27: "Capture a table or list" gives no preview and returns one long paragraph
Screen: recording, run result · Role: author and staff · E2-3 · Problem: after pointing at the list there is nothing to check what will be read. The result is 20 books run together, with button words (Read, Borrow, Learn More) falling between one book and the next, so availability cannot be told. Suggestion: show a preview of rows and columns before finishing; return rows. Impact: high · Effort: medium

### T-UX-28: An input is called "Loading"
Screen: questions and draft after recording, Role: author, Found in: E3-2
Problem: the label box was named from a spinner. Questions said "a different loading" and "Loading (qa13)", and the description was not offered as a value that changes.
Suggestion: never name a step or input from loading text; use the field's label, and list every typed value in "Which change each time".
Impact: high, Effort medium
Evidence: seen in the E3-2 questions. Builder chat fixed the names when asked.

### T-UX-29: A success message is asked about as a popup
Screen: questions, Role: author, Found in: E3-2
Problem: "A small window popped up at Click Create... close whenever?" was Jira's "created" notice, which the same question round also uses as proof of success.
Suggestion: do not ask about a notice already chosen as the success check.
Impact: medium, Effort small

### T-UX-30: A stray click becomes an empty typing step
Screen: recording, Role: author, Found in: E3-2
Problem: clicking Create only closed an open list, and the recording shows 'Typed "" into qa13'.
Suggestion: drop clicks and typing that changed nothing, and name steps in plain words.
Impact: low, Effort medium

### T-UX-31: The approval box does not show what will be saved
Screen: run approval, Role: author and staff, Found in: E3-3
Problem: the question promised it "will show what is about to happen", but it shows only step names, not the title, price or Draft status.
Suggestion: list the values about to be saved, and say if the same values were saved a moment ago.
Impact: high, Effort medium

### T-UX-32: Proposed changes are shown as web-address patterns
Screen: builder chat, Role: author, Found in: E3-3
Problem: the change card reads like code ("^https://admin\.shopify\.com/store/...").
Suggestion: say it in words ("check that the new product's page opened") and keep the pattern under "Show exact change".
Impact: medium, Effort small

### T-UX-33: Step names and questions read as nonsense
Screen: draft and questions, Role: author, Found in: E3-3
Problem: steps are called 'Type into "made by QA test"' and 'Click "Not visible on selected sales channels or marketsDraft"'. One question asked whether the "Products" menu item is different each time.
Suggestion: name steps from the field or menu label ("Type the description", "Choose Draft"), and never ask about fixed menu items.
Impact: medium, Effort medium

### T-UX-34: "Conxa version" on the dashboard does not match the app's version
Screen: Fleet > Computers, Role: admin, Found in: access checks
Problem: the app says 1.2.27, the dashboard says 1.2.3 for the same computer.
Suggestion: show the app version, and label any other version by what it is.
Impact: low, Effort small

### T-UX-35: A short task is recorded as many steps
Screen: recording, Role: author, Found in: M1-1
Problem: choosing trip type, two cities and a date showed as 27 actions, with repeated "Opened the flights page" and "Choose" lines.
Suggestion: show one line per thing the person did.
Impact: medium, Effort medium

### T-UX-36: Run test seems to do nothing when a box higher up is missing
Screen: test form, Role: author, Found in: M1-1
Problem: the red message sits above the visible area, so pressing Run test appears to have no effect.
Suggestion: scroll to the first missing box, or repeat the message beside the button.
Impact: medium, Effort small

### T-UX-37: A calendar is called a popup
Screen: questions, Role: author, Found in: M1-1
Problem: "A small window popped up at Click Done to confirm the date... close whenever it shows up?" The window was the date picker the person opened.
Suggestion: never ask about a panel the person's own click opened.
Impact: medium, Effort small

### T-UX-38: An answered question stays pinned over the conversation
Screen: builder chat, Role: author, Found in: M1-2
Problem: the "How can we tell it worked?" card stayed on screen after it was answered and covered half the window, including the test form and results.
Suggestion: collapse a question once answered; keep one line with an edit button.
Impact: high, Effort small

### T-UX-39: A harmless menu click is called impossible to undo
Screen: questions, Role: author, Found in: M1-2
Problem: "Choose Event from the menu can't be undone" (it only opens a form). Asking for approval here teaches people to press yes without reading.
Suggestion: treat opening menus and forms as undoable.
Impact: medium, Effort medium

### T-UX-40: Progress and Stop appear inside an old card, above newer messages
Screen: Chat · Role: staff · Found in: Stop check
Problem: pressing "Run now" on an earlier card runs inside that card, above later results, so Stop can be off screen while the message says "Press Stop on its card". After "Run again", the stopped run disappears from the chat.
Suggestion: add each new run at the bottom of the chat, and keep the stopped one as history.
Impact: medium, Effort small
Evidence: run card above the 1:21 PM result.

### T-UX-41: The chat is squeezed beside the browser pane
Screen: Chat with Browser open · Role: staff · Found in: Stop check
Problem: the chat column gets about a quarter of the window, old cards wrap one word per line and a sideways scroll bar appears.
Suggestion: give the chat a minimum width and stack card text above its button.
Impact: medium, Effort small
Evidence: screenshot of the E1-2 chat at 1:21 PM.

### T-UX-42: A results table is unreadable in chat
Screen: chat, run result · Role: staff · E2-2
Problem: ten repositories show as text full of "| |" marks, with "Sponsor" and "Report abuse" mixed in. In the table view the headings are "Column 1" to "Column 6" and the star count lands in a different column on different rows. The list is called "K results".
Suggestion: show the same table in chat, name the columns, drop page button words.
Impact: high, Effort medium

### T-UX-43: The "Is this the right one?" card gives the wrong reason
Screen: test and run · Role: author and staff · M2-1
Problem: it says the page "no longer shows" the typed title, when two items match or none does. For a title that matches nothing it still offers two unrelated issues and says the answer is kept for next time. The builder calls it a "popup", and in a test there is no "None of these".
Suggestion: say "2 issues match" or "No issue matches"; offer no saved answer when nothing matches.
Impact: medium, Effort small

### T-UX-44: The builder shows another workflow's half-filled form
Screen: builder browser pane · Role: author · M2-1
Problem: while building the lookup, the pane showed the list run's "Create new issue" page with "qa13 m31 row C" typed and a live Create button. A click there would make a real issue.
Suggestion: close or blank the page when a run ends or another workflow opens.
Impact: medium, Effort small

### T-UX-45: A correct stop is titled "This needs your answer"
Screen: test result · Role: author · E3-1
Problem: the message "already exists" is clear, but the card asks no question and offers only "Edit the steps myself".
Suggestion: title it "Stopped: that name is taken" and offer "Test with another name".
Impact: low, Effort small

### T-UX-46: A raw placeholder is shown in the test form
Screen: test inputs · Role: author · M2-2
Problem: the "Account" box showed {{search_this_list}}.
Suggestion: show the recorded value or an empty box.
Impact: medium, Effort small

### T-UX-47: Read values are named wrongly or not at all
Screen: build · Role: author · M2-2
Problem: Phone was captured, and Conxa said it reads "account number"; elsewhere the value is "Extracted value".
Suggestion: name it from the field's own label, and let the author rename it there.
Impact: medium, Effort small

### T-UX-48: One thing is asked for twice
Screen: test inputs · Role: author · M2-2
Problem: the account name became two inputs, "Search this list" and "Account".
Suggestion: join inputs that had the same recorded value.
Impact: medium, Effort medium

### T-UX-49: A schedule can only repeat
Screen: Schedule · Role: staff · RM2-3
Problem: only every day or weekdays; no "once, today at".
Suggestion: add "Once".
Impact: low, Effort small

### T-UX-50: Where a run ended cannot be seen
Screen: chat · Role: staff · RE3-2
Problem: when a run finishes the Browser button is off, so "finished" cannot be checked. The history shows only a long web address.
Suggestion: keep a last picture of the page on the run card.
Impact: medium, Effort small

### T-UX-51: Closing Conxa in the middle of a list is silent, both ways
Screen: close, then chat · Role: staff · M3-2
Problem: no warning on closing; after reopening, the chat says nothing about the list. The excellent "check by hand" line shows only if the same file is attached again.
Suggestion: warn before closing, and post what finished and what to check when Conxa reopens.
Impact: high, Effort small

### T-UX-52: A part-done list still offers "all rows"
Screen: chat · Role: staff · M3-2
Problem: with 3 of 5 done, attaching the file again offers "Run for all 5 rows".
Suggestion: "Run the 2 that are left".
Impact: medium, Effort small

### T-UX-53: List messages use inside words
Screen: list check and results · Role: staff · M3-2
Problem: "nothing in last_name", "runs ... 1 times", and for a name that is too long, "the page didn't end up where it should have".
Suggestion: use the column's plain name, fix the plural, and pass on the site's own error text.
Impact: medium, Effort small

### T-UX-54: A skipped banner is explained as an input problem
Screen: run history · Role: staff · RE3-2
Problem: "Skipped because an input was empty or different: step 4 (not on the page)", on a workflow with no inputs, next to a run ID.
Suggestion: "Skipped: the banner was not there this time."
Impact: low, Effort small

### T-UX-55: A first-time choice is described as made "last time"
Screen: run result · Role: staff · RM1-2
Problem: the note says "Phone" is now "Phone number", "as you chose last time", for a choice made seconds earlier in the same run, once for each of two steps.
Suggestion: "as you chose", said once.
Impact: low, Effort small

## 5. Top 10 improvements
1. Never replay a recorded paste. Turn Ctrl+V while recording into a typed value or an input (T-BUG-17, T-UX-25).
2. Make what a workflow picks and reads follow the input: the chosen account, email or repository, and the value captured from it (T-BUG-41 to 44, 46).
3. Make workflows that ask before a step work from a list, or say up front that they cannot; warn before "Start this list over" (T-BUG-37, 38, 50).
4. Judge a save by its result, so a saved item is not reported "couldn't confirm" and then saved again (T-BUG-21, 22, T-UX-29).
5. Make inputs only from what the person changed, never a hidden page value, and make "newest" mean newest (T-BUG-25, 26, 28, 35, T-UX-28).
6. Keep stray clicks, "go back" and menu clicks from becoming steps with checks of their own (T-BUG-29, 30, T-UX-35).
7. Make Release and Reject tell the truth, and tell the author what happened (T-BUG-32, 33).
8. Give the real reason for a stop, once: renamed field, missing choice, no match, signed out (T-BUG-12, 13, 15, 53, T-UX-43).
9. Show results as a named table with Copy and Save as CSV, and keep each run readable with its Stop button at the bottom of the chat (T-UX-02, 27, 40 to 42).
10. Make unattended runs trustworthy: behave like hand runs and leave an alert that stays; warn about and report an interrupted list (T-BUG-08, 10, 52, T-UX-51).

## Works well
- Double-clicking Run started one run, not two. Two chats ran side by side and said so.
- A taken repository name stopped the run before anything was made. Creating asked first every time, and the builder asked the right questions (same repository or a new name, what to do if it exists).
- A title matching two issues made Conxa ask, with "None of these, stop the run", instead of picking one. It warned honestly that it could only find the number by its place on the page.
- When every list row failed, the list stopped itself after three and made nothing.
- "Every result on the page" gave a row table with "Save as spreadsheet".
- Stop on the first step stopped at once with a plain sentence, and Run again worked.
- Calendar: the date and time became ordinary inputs, "10 days after today" was offered, and it asked before Save. Its first diagnosis of the go-back failure was right and clear.
- Usage matches: app and dashboard both show 48 builds and about 1.0M AI credits for this person.
- "Discard" during a recording saves nothing.
List checks before anything runs, and never runs a row twice; junk dates are refused in plain words; several requests run in order and stop at the first failure. A declined send says nothing was done, and nothing was; the approval card lists the values about to be sent; chat filled three inputs correctly from one sentence. A renamed field made the run ask, not guess. Stop on a waiting run stopped at once with a plain reason; "Saved file" plus "Show in folder" after a download; the old broken forecast workflow stopped with a plain reason and claimed nothing.

Second afternoon round: after Conxa was closed mid-list, the cut-off row read "Check by hand ... It will not be run again", and it had indeed not been created. "Stop after this row" worked. A blank row was caught before anything ran, and no lead was made twice. The builder asked what to do when a search matches nothing and offered "Stop and report it". A sender with no email stopped plainly. A renamed label was not replaced by a guess, and a signed-out run made nothing.

## Ledger (clean-up list)
| Created or changed | Name | Row | Deleted or put back? |
|---|---|---|---|
| Workflow (approved, not released) | QA-20261213-E1-2 - safe to delete | E1-2 | no |
| Workflow (test failed) | QA-20261213-E1-3 - safe to delete | E1-3 | no |
| Downloaded files | eurofxref (8), (9), (10).zip | E1-3 | no |
| Chats | E1-2, euro file, release file, forecast runs, list and chat tests | - | no |
| Schedules (2) | QA r6 Date 10:58, E1-2 11:06 | schedules | yes, removed |
| Release | E1-2 v1.0.1 to Operations | release loop | no |
| Google Form and its 5 responses (admin account) | QA-20261213 feedback - safe to delete | E2-1 | no |
| Form changes | name question renamed; "Okay" option renamed | RM1-1, RM2-1 | yes, both put back |
| Workflow (released v1.0.1) | QA-20261213-E2-1 - safe to delete | E2-1 | no |
| Workflow (approved, not released) | QA-20261213-E2-3 - safe to delete | E2-3 | no |
| Workflow (test failed, steps removed, proposed change not applied) | QA-20261213-paste - safe to delete | clipboard check | no |
| Clipboard | overwritten with "Dracula", then the marker MARK7731; the tester's typing also used it | E2-3 | cannot be restored |
| Saved answer on this computer | "Your name" means "Your full name" for E2-1 | RM1-1 | goes with the workflow |
| Test list files and their results | qa13-*.csv in Documents\conxa-qa-lists | lists | no |
| Jira ticket KAN-14 "QA13 safe A", label qa13 (name does not end "safe to delete") | kirannandi010.atlassian.net | E3-2 recording | no |
| Workflow QA-20261213-E3-2 (not approved) | Conxa, Operations | E3-2 | no |
| Shopify draft products: "QA13 shirt A" (1) and "QA13 B - safe to delete" (3) | My Store | E3-3 | no |
| Workflow QA-20261213-E3-3 (not approved, a proposed change left waiting) | Conxa, Operations | E3-3 | no |
| Empty or discarded workflows QA-20261213-RE3-1 and M1-1 | Conxa, Operations | RE3-1, M1-1 | no |
| Workflow QA-20261213-M1-1b (draft 6, cannot be tested) | Conxa, Operations | M1-1 | no |
| Calendar event "QA13 meet A", 23 December 3 pm, no guests (name does not end "safe to delete") | kirannandi01234 Google Calendar | M1-2 recording | no |
| Workflow QA-20261213-M1-2 (test failed, not approved) | Conxa, Operations | M1-2 | no |
- QA-20261213-M1-3 (recording discarded). E2-3 v1.0.1 rejected by the admin. Today's extra chats from the double-click, two-chat and Stop checks.

Added in the afternoon (all still to be deleted or kept by you):

| Created or changed | Name | Row | Deleted or put back? |
|---|---|---|---|
| Workflows (approved, not released) | QA-20261213-E1-1, E2-2, E3-1, M2-1, M3-1, all "- safe to delete" | those rows | no |
| Private GitHub repositories (account kndemo9970) | qa13-safedel-a, -b, -c, -d, -e | E3-1 | no |
| Issues in qa13-safedel-a (names do not end "safe to delete") | #1 "qa13 issue seed", #2 "qa13 issue two" | M3-1, M2-1 | no; they go with the repository |
| Test list and results | qa13-m31.csv, qa13-m31 - results.csv | M3-1 | no |
| Downloaded files | several copies of fzf_0.75.0_checksums.txt | E1-1 | no |
| Chats | today's E1-1, E2-2, E3-1, M2-1, M3-1 chats | - | no |

Added in the second afternoon round:

| Created or changed | Name | Row | Deleted or put back? |
|---|---|---|---|
| Salesforce accounts (names do not end "safe to delete") | QA13 Alpha, QA13 Beta, QA13 Alpha West, in orgfarm-d9b2a0da27 | M2-2 | no |
| Salesforce leads | QA13 Lead A, B, C, D, F, G, T | M3-2 | no |
| Workflows | QA-20261213-M3-2, M3-3, RM2-3 (approved); M2-2, M2-2b, M2-3 (not approved); check (empty) | those rows | no |
| Email from the admin to the employee account | "QA13 invoice file - safe to delete" with qa13-attachment.csv | M2-3 | no |
| Test list files and results | qa13-m32, m32b, m32c, m32d, m33 in Documents\conxa-qa-lists | M3-2, M3-3 | no |
| GitHub label on qa13-safedel-a | "good first issue" renamed to "good-first-issue" | RM2-3 | yes, put back |
| Schedule | QA-20261213-RM2-3, daily 17:23 | RM2-3 | yes, removed |
| Salesforce sign-in in Conxa's browser | signed out by the tester | RM3-2 | yes, you signed in again |
| Chats | the afternoon rows' chats | - | no |
| Workflows | QA-20261213-RE13 (test failed), QA-20261213-RM12 (approved, not released) | RE1-3, RM1-2 | no |
| Salesforce field label on Accounts | "Phone" renamed to "Phone number" | RM1-2 | NOT confirmed put back (open item) |
| Saved answer on this computer | "Phone" means "Phone number" for RM12 | RM1-2 | goes with the workflow |

## Data, money, access and trust risks
- **Data:** the clipboard paste (T-BUG-17) can send a copied password, number or message to a website.
- **Money:** buying an add-on fails with no message (T-BUG-09). One computer may be counted twice, which would use up a plan's computer limit early (T-BUG-24).
- **Duplicates:** "couldn't confirm" after a real save invites a person to run again and save it twice (T-BUG-21, 22).
- **Lists:** a workflow that asks before writing cannot be used from a list at all (T-BUG-37).
- **Lists:** "Start this list over" needs no confirmation, so finished rows can be made twice (T-BUG-50).
- **Wrong value:** "Capture a value" can pick up something else (T-BUG-41); an author who does not read it would ship it.
- **Unattended:** a failed scheduled run may go unnoticed (T-BUG-52).
- **Trust:** the dashboard says a rejected version is released (T-BUG-32), and failing workflows show as "Healthy" (T-BUG-11).
- **Access:** not tested. Nobody signed in to the website as the employee, so "staff cannot see admin or billing pages" is unproven.

## Open items for the owner
1. M1-3 (Google Analytics export) was left out at your request. A Salesforce report export is planned as a stand-in; not run yet.
2. Hover the Amazon menu by hand during a recording (RE3-1 was blocked, cause unknown).
3. Check whether the two "Lenovo" computers are one machine.
4. Check the Salesforce Accounts label: it may still read "Phone number" (Setup, Rename Tabs and Labels, Accounts, Reset).
5. By hand: while recording, click something on a site that opens a confirm box (Salesforce "Reset"). Twice the Conxa window vanished from my view. My screen tool may be the cause, so it is not counted as a bug.
6. Payments: type the test card yourself at each checkout, after the add-on server error is fixed.
7. Check on a second person's computer what arrives after a Reject.
8. Sign in to the website as the employee and try the admin and billing pages.
9. Decide what to do with the change waiting on the E3-3 and paste test workflows (both are on the clean-up list).

## Exit rule
- **Easy: NOT ready.** E1-1, E1-3, E3-2 and E3-3 fail. Only one Easy break could be tried, on a smaller case than the plan asks. Open S1 and S2 problems touch Easy rows and money.
- **Medium: NOT ready.** M1-1, M1-2, M2-2, M2-3, M3-1 and M3-3 fail, M1-3 is blocked, and four of nine breaks have not been run. No run saved a wrong row or value, and no list row ran twice.
- Blocked and not-reached rows are not counted as passed.
