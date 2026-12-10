# Easy-Level Live Test: Findings (run on 2026-12-10, production Conxa)

Header: app version 1.2.5 (taken from the audit page, Dec 7; I did not see an About screen) · dashboard release: not shown on any page I opened · Windows 11 · tester: Claude · date: 2026-12-10, 00:40 to 02:00 (IST)

Admin: kirannandi010@gmail.com (dashboard at www.conxa.in). Employee: kirannandi01234@gmail.com (group "Sales and Operations", run and build). Throwaway GitHub account used by the app browser.

**This is a partial run.** Six Easy workflows were already recorded and released before I started, so I ran those. I did not record anything new. Recording, test, approve, admin release and sync (plan steps 1 to 6) were only checked through the audit trail and one test run. Nothing was recorded for WF-E2a, E3b, E3c or any RC item.

## 1. Test log

| ID | Result | Runs | Notes |
|---|---|---|---|
| WF-E1a Download latest release file | pass (after BUG-01/02) | 3 of 3 passed, 1:49 to 1:51 AM, about 30 s each. First attempt at 12:46 AM got stuck | Plain-language progress steps shown. Saved file gh_2.106.1_checksums.txt |
| WF-E1b Save 7-day forecast table | **fail** | 3 of 3 finished in 5 to 7 s, but the result is wrong | BUG-04 |
| WF-E1c Download daily euro rate file | pass (after BUG-01/02) | 3 of 3 passed (1:37, 1:47, 1:48 AM), 11 s to 47 s | First attempt at 12:52 AM waited on a GitHub sign-in and was marked failed after 10 min 11 s |
| WF-E2a Google Forms feedback | not run | 0 | Not recorded. Needs recording and a Google sign-in done by you |
| WF-E2b Search repos, top 10 names and stars | **fail** | 2 tests (not approved) | BUG-06. Not released, so not runnable by staff |
| WF-E2c Search catalogue, read availability | not run | 0 | App shows "Latest test failed". I did not re-test it |
| WF-E3a Create repository with README | **fail** | 0 of 3 today, plus 3 failures on Dec 9 | BUG-05. No repository was created on GitHub |
| WF-E3b Jira ticket | not run | 0 | Not recorded |
| WF-E3c Shopify draft product | not run | 0 | Not recorded |
| RC-E1a, E1b | not run | 0 | Need recorded GitHub workflows |
| RC-E1c, RC-E2b | blocked | 0 | No Salesforce account given |
| RC-E2a, E2c, E3a, E3b, E3c | not run | 0 | Need recorded workflows first |

## 2. Bugs

Severity: S1 data loss, wrong result or security · S2 feature broken, workaround exists · S3 minor.

### BUG-01: A run waiting on a sign-in cannot be stopped and silently blocks every other run
Severity: S2   Area: app, runtime   Found in: WF-E1a, WF-E1c
Steps: 1. In My workflows, press Run, then Run now on "Download latest release file". 2. The run stays on "Getting started…" with a GitHub sign-in page. 3. Press "Stop this run". 4. Open another workflow and press Run now.
Expected: Stop ends the run. A second run either queues or says "another run is in progress".
Actual: Stop did nothing, 5 clicks in total (3 before the restart, 2 after). A second "Run now" on the euro workflow did nothing for 16 s and showed no message. I had to close and reopen the app. The old request then showed "This request is old", which is a good message, but only after the restart.
Evidence: screenshots at 12:47 to 12:51 AM. Audit event for run r_mxgie7mi_kkroq.
Repeats: Stop failed 5 of 5 times; the block was seen once.

### BUG-02: Runs that need a sign-in show "Getting started…" and no instruction. The ECB workflow opened GitHub
Severity: S2   Area: app, runtime   Found in: WF-E1a, WF-E1c
Steps: Run "Download daily euro rate file" (European Central Bank, no account needed) while the GitHub session in the app browser is expired.
Expected: Either no sign-in is needed, or the card says in plain words: "Sign in to GitHub in the window on the right, then the run continues."
Actual: The app browser opened a Google Account page, then a GitHub sign-in page. The card kept saying "Getting started…". After about 10 minutes the run was marked failed (run list: 12:52:26 AM, failed, 10:11). When you signed in, a later run finished at 1:37 AM. The ECB workflow should not need GitHub at all.
Evidence: screenshots at 12:46 and 12:52 AM. Run list in the app, entry 12:52:26 AM.
Repeats: 2 of 2 attempts before sign-in.

### BUG-03: The app and the dashboard disagree about a stuck run
Severity: S2   Area: audit, app   Found in: WF-E1a
Actual: The audit logged "Run Failed" (kind: unknown, reason: unknown) at 12:46 AM, within the same minute the run started. The app still said "Running" for over 5 minutes, and the run never appeared in the app's "Recent runs" list.
Evidence: audit event evt_9df912687573462db23c5af5ddabf8b6; screenshots at 12:46 to 12:50 AM.
Repeats: 1 of 1.

### BUG-04: "Save 7-day forecast table" saves no table
Severity: S2   Area: runtime, workflow content   Found in: WF-E1b
Steps: Run the workflow 3 times.
Expected: A 7-day forecast table saved or shown in plain words.
Actual: Every run says "Done" in 5 to 7 s and the result is only "Extended forecast for: Extended Forecast for". The run details show the page address, a raw output name "extended_forecast_for" and a run id. The location is fixed to New York (lat 40.7146, lon -74.0071) and nothing asks which place.
Evidence: Recent runs list entries 1:51:45, 1:52:23, 1:52:58 AM.
Repeats: 3 of 3.

### BUG-05: "Create repository with README" can never finish, yet is shown as "Approved · released"
Severity: S2   Area: runtime   Found in: WF-E3a
Steps: Run it with a repository name (I used conxa-qa-test-1210a), in both "Auto approve" and "Ask for approval" mode.
Expected: The card says it will "ask you once more just before that step", then the repository is created after I confirm.
Actual: The run opens GitHub, types the name, picks Private, and stops at "Confirm before 'Click Create repository to finish making it'" with "Didn't finish… Something went wrong at this step." No confirmation question was shown at any point. The Builder list still shows a green "Approved · released" for this workflow. The audit shows these runs as "Run Finished" with an empty outcome, not "Run Failed".
Evidence: screenshots 1:54 and 1:55 AM. Audit runs at 1:53, 1:54, 1:55 AM. Earlier failures on Dec 9 at 8:02, 8:03, 8:04 PM.
Repeats: 3 of 3 today (6 of 6 including Dec 9). Safe failure: nothing was created. No clean-up needed.

### BUG-06: The test card lets you tick "I checked, it worked" on a result that does not match the workflow
Severity: S3   Area: app   Found in: WF-E2b
Actual: The workflow "Search repos and read top names" reads one repository (markdown-it/markdown-it), not the top 10 with stars. The test card says "I couldn't confirm that 'Pick one repository from the search results list' finished", but still offers "I checked, it worked". I did not press it. A person could approve this and send it to the admin.
Evidence: screenshots 1:56 and 1:57 AM.
Repeats: 2 of 2 tests.

### BUG-07: Audit lines do not reliably say "worked or not"
Severity: S3   Area: audit   Found in: all runs
Actual: Failed create-repository runs on Dec 10 appear only as "Run Started" and "Run Finished" with an empty "kind:". Earlier failures appeared as "Run Failed" with "reason: unknown". A test run of an unreleased workflow is logged as "Run Ok", version 1.0.0, actor "Unknown computer", outcome "done_please_check". Each run produces 2 to 3 lines, not one.
Evidence: audit page at www.conxa.in/audit, events from Dec 10, 1:53 to 1:56 AM.
Repeats: seen on every run checked.

### To check (not confirmed)
- **Plan and renewal.** Usage & billing says "Company plan · Renews Jan 7, 2027" and "Current plan" at ₹19,999 a month. The company was created on Dec 7. The page says nothing about a free trial or a payment. If you did not pay, this is a money problem (S1). Please confirm.
- **AI during a run.** On Dec 8 at 8:25 PM the audit shows an "Ai Job … job: chat, calls: 2" entry between "Run Started" and "Run Failed" for github-raise-issue. It may be the app's chat answering about the failure, but the plan says no AI during a run. No AI entries appeared during my runs today.
- **Builds count.** Billing says "10 of 200 builds used". I count 11 workflows created in the audit (one deleted). I could not reconcile this.
- **Docs.** The project docs give the dashboard as app.conxa.in. It does not load. The real address is www.conxa.in.

### Pilot-risk areas: what I saw
- Data leak: I searched the audit page text for the repository name I typed, file names and page text. None appeared. The metadata chips that say "+3" were hidden, so this is only what the page shows.
- Wrong action on a website: none seen. The create-repository run stopped before the irreversible click.
- Access: the employee sees only the app. The admin pages loaded only for the admin account. I did not test a revoked person or an employee opening admin pages.
- Trust: no "100% reliable" or "fixes itself every time" text on the pages I read. The dashboard says "Mostly good" for 5 of 8 runs worked, 3 failed (see UX-06).
- One run at a time and no clipboard or focus taking: not checked on my own (my own clicks were used throughout).

## 3. UI/UX improvements

### UX-01: Waiting for a person
Screen: app, run card   Role: staff   Found in: WF-E1a, WF-E1c
Problem: "Getting started…" for 10 minutes with a sign-in page is a dead end.
Suggestion: Say "Waiting for you: sign in to GitHub on the right. The run will carry on." Add a countdown and a working Stop button.
Impact: high

### BUG-08 (S2): Builder test says "passed" but the released workflow fails at the same kind of pop-up
Found in: WF-E3b-style GitHub test, recorded by me as "Open a file far down a big GitHub diff" (React pull request 10783, Files changed tab). Matches the recovery idea RC-E3b / RC-E2c (a pop-up that sometimes appears).
What happened, step by step:
1. I recorded: open github.com, open a pull request, click "Not now" on a GitHub promo pop-up, open Files changed, close the "Welcome to the upgraded Files Changed" banner, open a file.
2. First Builder test failed at "Close the pop-up with Not now": the pop-up only shows the first time, so on the second visit there was nothing to click.
3. The app's own helper suggested dropping that step. I pressed Apply. Draft 3 then passed the Builder test (6 steps, 30 s), I approved it, and I released it in the dashboard (v1.0.0 to Operations).
4. Staff runs on 10 Dec at 2:13 AM (0:39) and 2:14 AM (0:34) both FAILED at "Dismiss the banner at the top of the page": same one-time pop-up problem, "What this step needs to click or fill wasn't found on the page."
Result: 0 of 2 (3 of 3 is not possible).
Why it matters: a customer sees "Test passed" and "Approved · released", then every real run fails. The helper fixed only the first one-time pop-up and did not warn that the next step (dismissing a banner) has the same weakness. A required step that is really optional is the most common reason runs break on real websites.
Suggestion: when a step is a pop-up or banner dismissal, mark it "optional, skip if not there" by default at compile time. Make the test run twice (or from a profile that has already seen the pop-ups) before it can say "Test passed".
Proof: Builder test card "Test failed at Close the pop-up with Not now" (2:09 AM), "Test passed" (2:11 AM), Recent runs list in the app (2:13 and 2:14 AM, both red), run card "Didn't finish – Dismiss the banner at the top of the page".

### UX-09: Dashboard says "Released" before the release
Screen: dashboard, workflow page   Role: admin
Problem: Before I pressed Release, the page already read "Released to Operations (1 people) · 1 computers on this version", next to the status "Waiting for release" and a Release button. Both cannot be true.
Suggestion: Show "Not released yet" until the admin confirms.
Impact: medium

### UX-10: The one-time pop-up question is never asked while recording
Screen: app, Builder, after Finish and save   Role: employee
Problem: The clarify step asked about "always this one or a different one each time" and about success checks, but never asked "this pop-up may not always appear, skip it if missing?".
Suggestion: Ask it for every dismiss or close click.
Impact: high

### UX-11: Greyed "Run now" gives no sign
Screen: app, chat card   Role: staff
Problem: After a failed run, a new "Run now" card appeared, but my click on it did nothing and no run was created (no entry in Recent runs). The button looked greyed out with no message. (I may have clicked the old card first; it needs a re-check.)
Suggestion: Show "Starting…" or a reason when a run is blocked.
Impact: medium

### UX-12: "Not saved to the cloud yet. We'll keep trying." with no reason
Screen: app, top right, right after Finish and save   Role: employee
Problem: A short message that it was not saved; it later turned to "Saved" on its own. Fine, but a pilot customer will wonder if their recording is lost.
Suggestion: Say "Saving… this can take a minute" and show the final "Saved".
Impact: low

### UX-02: Run starts in two clicks and makes a new chat every time
Screen: app, My workflows   Role: staff
Problem: "Run" on the list opens a chat with another "Run now" button. Every run adds another chat with the same name ("Download daily euro rate file" appears 3 times).
Suggestion: Run straight from the list, or reuse one chat per workflow.
Impact: medium

### UX-03: Saved files go to a hidden technical folder
Screen: app, "Show in folder"   Role: staff   Found in: WF-E1c
Problem: The folder is …\personal_user_…\computer\data\runs\r_mxgkm6gg_8rmjw. A non-technical person will not find it again.
Suggestion: Save to Downloads or a folder named after the workflow.
Impact: medium

### UX-04: Jargon in run details
Screen: app, Recent runs   Role: staff   Found in: WF-E1b
Problem: "Outputs: extended_forecast_for", "(run_id: r_mxgkruvs_…)", full page address.
Suggestion: Show the result in words; keep ids behind a "Details" link.
Impact: medium

### UX-05: Audit page is hard to read
Screen: dashboard, Audit   Role: admin
Problem: Rows show "kind: unknown", "reason: unknown", times like "at: 1796843781020", event ids like evt_9df9….
Suggestion: One plain sentence per row: "Kiran's run of 'Download latest release file' failed: waited for a GitHub sign-in."
Impact: high

### UX-06: Dashboard headline is mixed
Screen: dashboard, Dashboard   Role: admin
Problem: "Mostly good. 5 of 8 runs this week worked. Too few runs to judge yet." sits above "Failed 3".
Suggestion: Say "3 of 8 runs failed" first; drop "Mostly good" until there are enough runs.
Impact: medium

### UX-07: Default is "Auto approve"
Screen: app, chat box   Role: staff
Problem: New chats default to "Auto approve". In "Ask for approval" mode the card no longer shows the line "This one can do something that cannot be undone".
Suggestion: Default to "Ask for approval" for the pilot. Keep the warning line in both modes.
Impact: medium

### UX-08: Small things
- Chat times show only "2:57 AM", with no date, so old and new messages look mixed.
- With the Browser pane open, the chat column is squeezed to a few words per line.
- The first start of the app showed "This can take up to 30 seconds" and took about 2 minutes (the window was minimized at the time, so this may be partly my setup). Later starts took under 30 s.
- The dashboard does not show which release you are on.
- People page says group "Sales and Operations"; Workflows page lists "Operations" and "Sales" separately.
Impact: low

### What worked well
- Run cards list their steps in plain words ("Open github.com", "Scroll down to the list of downloadable files").
- The "This request is old. Start a new run so you know what it will do" message after a restart.
- The warning on the repository card before an undoable step.

## 4. Exit rule

Update (10 Dec, 2:20 AM): RC-E3a (Amazon menu) is BLOCKED by Amazon's "I am human" check; I did not solve it. A new GitHub workflow (BUG-08) was recorded, approved and released, but 0 of 2 staff runs worked. Still not done: E2a (Google Forms), E3b (Jira), E3c (Shopify) need the user to sign in first; recovery items RC-E1a, E1b, E2a, E2c, E3b, E3c are not tested.

The Easy tier is **not** passed. 2 of 9 workflows pass 3 of 3 (WF-E1a and WF-E1c, and only after a sign-in problem); WF-E1b, WF-E2b and WF-E3a fail; 4 workflows (E2a, E2c, E3b, E3c) have no result; all 9 recovery items have no result (2 are blocked). Add BUG-01 to BUG-07 to BUGS.md and give each an owner.
