# Easy-Level Live Test: Results So Far (2026-12-09)

Production Conxa, tested end to end as the admin (dashboard in Chrome) and as the employee (desktop app). Nothing was fixed. This is an interim report: 3 of the 18 Easy items are fully done, and the rest are marked clearly below.

Header: app version 1.2.13 · dashboard release not shown anywhere in the dashboard · Windows 11 · tester Claude · date 2026-12-09 (02:41 to 03:20 IST)

Setup confirmed: employee kirannandi01234@gmail.com is in group Operations and group Sales, with run and build access in both. App shows the same person as "Cannon Bold"; dashboard shows "Kiran Nandi". Admin: kirannandi010@gmail.com.

## Test log

| ID | Result | Runs | Notes |
|---|---|---|---|
| WF-E1a | pass | 3 of 3 | Downloaded the small "checksums" file from the cli/cli latest release. Test took 46 s. Runs took 33 s, 10 s, 12 s. Release dialog and success toast were clear. See BUG-01, BUG-02, UX-01 to UX-05. |
| WF-E1b | fail (does not meet the goal) | 3 of 3 finished, 0 of 3 useful | Runs "finish" but give no forecast. See BUG-03. |
| WF-E1c | pass | 3 of 3 | ECB "CSV (.zip)" rates file saved each time. Test 14 s. Cookie notice was declined during recording. See BUG-01. |
| WF-E2b | partial, not approved | 0 | Recorder can read only one value, not a top-10 list with stars. Test ended with one step "could not be confirmed". Ran while the in-app browser was signed in to GitHub (plan says signed out). Not released. See UX-08, UX-09. |
| WF-E2a, E2c, E3a, E3b, E3c | not run | | Not reached in this session. Sign-ins for Google, GitHub, Jira, Shopify were approved by the owner but not used yet. |
| RC-E1a to RC-E3c (all 9) | not run | | Not reached. RC-E2a setup exists: the WF-E1c recording already declines the ECB cookie notice. The break (clear site data, rerun) is still to do. |

Checks done on every run that was made:
- No AI call during a run: the audit shows "Ai Job" lines only while building (compile), none during runs. Pass.
- One run at a time: pass.
- Mouse, keyboard, focus and clipboard untouched during runs: not verified.
- Data leak: the audit lines I could read show workflow names, versions, IDs and emails only, no typed values or page text. The "+2 / +3 / +5" extra fields on each line could not be opened, so that part is not fully proven.

## Bugs

### BUG-01 Worked/not-worked line missing for most runs
Severity: S2   Area: audit   Found in: WF-E1a, WF-E1c
Steps: 1. Run a released workflow from My workflows. 2. Open Audit in the dashboard.
Expected: each run has Run Started, Run Ok (or Run Failed) and Run Finished.
Actual: WF-E1a run 3 has a "Run Ok" line. WF-E1a runs 1 and 2, and all 3 WF-E1c runs, have only Run Started and Run Finished. The admin cannot tell from the audit whether those runs worked.
Evidence: dashboard Audit page; events evt_870041f8, evt_545bb0ff (Run Finished with no matching Run Ok); WF-E1c runs at 03:12 and 03:13 the same.
Repeats: 5 runs show the gap (WF-E1a runs 1 and 2, WF-E1c runs 1 to 3). I did not check again after waiting, so it may be a delay. WF-E1b runs were not checked.

### BUG-02 App keeps saying "Approved, waiting for release" after the admin released it
Severity: S2   Area: app / sync   Found in: WF-E1a, WF-E1b, WF-E1c
Steps: 1. Approve in the app. 2. Admin releases in the dashboard (toast "is released"). 3. Press Sync now. 4. Look at the sidebar.
Expected: status changes to released/live.
Actual: the workflow runs fine, but the sidebar still says "Approved · waiting for release" for every one of them, including after 3 successful runs. The older "Github to Drive Upload" shows the same, though the audit says it was released at 01:16 (evt_ce94eeb3). The employee cannot tell what is live.
Evidence: app sidebar screenshots; Audit "Release Succeeded" lines.
Repeats: 4 of 4.

### BUG-03 A run says "finished" but shows no result; the test "passed" on an empty result
Severity: S2   Area: runtime / app   Found in: WF-E1b
Steps: 1. Record: open the NYC forecast page and capture a value. 2. Test, approve, release. 3. Run it.
Expected: the person sees the 7-day forecast.
Actual: the test card says "extended forecast for: Extended Forecast for", which is only the page heading. The real run chat says only "Save 7-day forecast table finished." The heading text is hidden inside an expandable "Recent runs" row as raw text ("Outputs: extended_forecast_for: ...", run_id). The app gave no warning that the captured value was trivially short.
Evidence: test card and run chat screenshots at 03:03 and 03:05.
Repeats: 3 of 3.

### BUG-04 In-app browser address bar shows the wrong website
Severity: S2   Area: app   Found in: WF-E1a, WF-E1c, WF-E2b
Steps: 1. Start a new workflow and press Next. 2. Look at the address bar of the browser pane.
Expected: the address of the page shown.
Actual: the pane shows a GitHub dashboard but the address bar says myaccount.google.com. Once, typing an address ended as "https://myaccount.google.com/github.com/cli/cli/releases/latest". A person cannot trust which site they are recording on, and a look-alike address bar is a security risk.
Evidence: screenshots at 02:49 (first workflow) and 03:06 and 03:14 (later workflows).
Repeats: 3 of 3 new workflows.

### BUG-05 Question wording can describe an action that was not recorded
Severity: S3   Area: app (compile)   Found in: WF-E2b
Actual: I only read the first result's name. The summary says the workflow will "open one of them" and the step says "Pick one repository from the search results list". If it really opens a repository, that is a wrong action on a site. The test did not open one, but the text is wrong either way.

### BUG-06 Three different version numbers for one workflow
Severity: S3   Area: app / dashboard / audit   Found in: WF-E1a
Actual: app says "version 2", dashboard Fleet and Audit say "v1.0.0", run audit lines say "version: 0.1.0". Hard to say what is running.

### BUG-07 Dashboard says "All good" with a failed run and an offline computer
Severity: S3   Area: dashboard
Actual: Dashboard text: "All good. 2 of 3 runs this week worked... 1 computer is offline." Header and body disagree.

### BUG-08 Approvals page shows "People with access 0" while loading
Severity: S3   Area: dashboard
Actual: for a few seconds the page shows 0 people and an empty list, then the 2 real people appear. Looks like the company has nobody.

### BUG-09 Same person has two names
Severity: S3   Area: app / dashboard
Actual: app shows "Cannon Bold", dashboard shows "Kiran Nandi" for kirannandi01234@gmail.com.

### BUG-10 Docs point to a dashboard address that does not load
Severity: S3   Area: docs
Actual: UI-UX-Brief.md says the dashboard is at app.conxa.in. In Chrome that address shows an error page. The working address is www.conxa.in/dashboard.

## UI/UX improvements

### UX-01 "Done" button starts a run
Screen: app, run chat   Role: staff   Found in: WF-E1a
Problem: pressing Run opens a chat with buttons "Done" and "Schedule it". "Done" actually means "start". Test cards and chats also need two clicks ("Test it", then "Run test").
Suggestion: call it "Run now".
Impact: high

### UX-02 Live progress says "Clicking a button" three times
Screen: app, run chat   Role: staff
Problem: it does not say which button or what is happening.
Suggestion: use the same plain step names the workflow card shows ("Click the checksums file to download it").
Impact: medium

### UX-03 Run result shows a hidden technical path
Screen: app, run chat   Role: staff
Problem: "Saved file: C:\Users\kiran\.conxa-build-studio\accounts\personal_user_...\computer\data\runs\r_...\gh_2.106.1_checksums.txt". No "Open folder" button, file is not in Downloads, and the path includes the Windows user name.
Suggestion: show the file name and an "Open folder" button.
Impact: high

### UX-04 Questions show variable names and web-encoded text
Screen: app, clarify questions and test inputs   Role: author
Problem: examples: 'Show "extended_forecast_for" to the person using it', 'markdown_it_markdown_it', "The test will ask you for 'search query'", and the test box prefilled with "markdown+parser".
Suggestion: use everyday labels ("Forecast text") and show the search as typed ("markdown parser").
Impact: medium

### UX-05 "Always this one" is unclear for a "latest" page
Screen: app, clarify questions   Role: author   Found in: WF-E1a
Problem: the question says "You opened v2.106.1. Next time, always this page, or different each time?" I had opened the "latest release" address. A non-technical person cannot tell if "always this one" means "always latest" or "always version 2.106.1".
Suggestion: say "the latest release page" when the address is a "latest" link.
Impact: medium

### UX-06 Capture reads only one value, with no table or list option
Screen: app, recorder   Role: author   Found in: WF-E1b, WF-E2b
Problem: "Capture a value" reads one piece of text. A "7-day forecast table" or "top 10 repositories and stars" cannot be captured this way, and there is no warning when the captured text is just a heading.
Suggestion: offer "capture this whole table/list", and warn when a captured value is very short.
Impact: high

### UX-07 "Test finished, please check" asks to look at "the app"
Screen: app, test result   Role: author   Found in: WF-E2b
Problem: the card says "Look at the app and tick each one that really happened", but the browser it used is no longer visible.
Suggestion: show a screenshot or the page text next to the tick boxes.
Impact: medium

### UX-08 Admin cannot tell who approved or what changed
Screen: dashboard Fleet   Role: admin
Problem: "Someone approved Save 7-day forecast table v1.0.0. It is waiting for you to release it." Also the page called "Approvals" is really "add a person"; release approvals live under Fleet.
Suggestion: name the person, show the test result and what the workflow does, and move "add a person" to Team/People.
Impact: medium

### UX-09 Every run makes a new chat with the same name
Screen: app, sidebar   Role: staff
Problem: after 3 runs there are 3 chats called "Download latest release file".
Suggestion: reuse one chat per workflow, or add the time to the name.
Impact: low

### UX-10 Workflow card lists the same scroll step four times
Screen: app, workflow card   Role: author   Found in: WF-E1c
Problem: steps 3 to 6 are "Scroll down through the page", "Scroll further", "Keep scrolling", "Scroll until the download options are in view".
Suggestion: merge repeated scrolls into one step.
Impact: low

### UX-11 Leftover chat with a live "Done" button
Screen: app, chats   Role: staff
Problem: "Create GitHub Issue QA3" still shows a filled form (title Third, repo kndemo9970/Provider_Website) with a "Done" button that would create a real issue. I did not press it.
Suggestion: lock or expire old confirmation buttons.
Impact: medium

### UX-12 Audit headline numbers are confusing
Screen: dashboard Audit   Role: admin
Problem: "Failures of a known kind 0%" next to "1 runs did not finish".
Suggestion: one plain sentence ("1 run did not finish this week").
Impact: low

What worked well (keep): the questions after recording are in everyday language and have a good first guess filled in; the release dialog says exactly who gets it and when ("every computer in the group gets it at its next sync"); a success toast confirms the release; the audit page lists who did what and when with no page text visible.

## What is left

1. WF-E2c (Open Library), then WF-E2a, E3a, E3b, E3c with the approved throwaway accounts.
2. All nine recovery breaks (RC-E1a to RC-E3c). RC-E2a, RC-E3a and RC-E3b need no account.
3. Re-check the audit for BUG-01 after a longer wait, open the hidden "+2/+3" audit fields to finish the data-leak check, and confirm clipboard and focus were untouched during a run.
4. Add confirmed bugs to BUGS.md and give each an owner (exit rule).
