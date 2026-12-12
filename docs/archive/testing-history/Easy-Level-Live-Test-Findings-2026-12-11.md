# Easy-Level Live Test: Findings (2026-12-11, partial run)

Header: app version 1.2.20 · dashboard release not shown anywhere in the dashboard (see UX-12) · Windows 11 · tester Claude (QA) · date 2026-12-11, 01:30–01:57 IST

Admin: kirannandi010@gmail.com (dashboard at www.conxa.in). Employee: kirannandi01234@gmail.com (desktop app). The employee has Runs + Builds in Sales and Operations.

## How this run was done (read this first)

- I did **not** record new workflows. The workflows already existed in the app from earlier sessions (Dec 8-10). I used them as they were.
- For WF-E2b I did the full chain: test, approve, admin release, sync, run 3 times, audit check.
- WF-E1a/b/c were already released. I ran each 3 times from the staff side.
- Nothing needing a new recording or a fresh sign-in was tested: WF-E2a, E3b, E3c and all RC items except RC-E3b.
- During most runs the Conxa window was in front, because background control kept getting blocked (see BUG-01).
- Evidence is from screenshots taken during the run, the dashboard Audit page, and the file `~/.conxa/logs/recovery.log`.

## 4. Test log

| ID | Result | Runs | Notes |
|---|---|---|---|
| WF-E1a Download latest release file | **pass** (3 of 3, window in front) | 3 + 2 failed attempts | 12 s per run, file saved each time. The 2 failed attempts: see BUG-01. |
| WF-E1b Save 7-day forecast table | **fail (wrong result)** | 3 | Says "finished" 3 of 3, but the result is only "Extended forecast for: Extended Forecast for". No place, no table, no file. BUG-03. |
| WF-E1c Download daily euro rate file | **pass** | 3 of 3 | 7-9 s per run, `eurofxref.zip` saved each time. |
| WF-E2a Google Forms | not run | 0 | Needs a new recording. |
| WF-E2b Search repos, read top names | **pass with bug** | 3 of 3 | Full chain worked. Result is one repo only (BUG-04). |
| WF-E2c Search catalogue, read availability | **fail** | 2 tests | Test fails even with the recorded word "Dune". BUG-05. Cannot be approved. |
| WF-E3a Create repository with README | **partial** | 1 | Asked for a Confirm before the irreversible step (good). Reported "finished". Repo creation not verified; clean-up pending. BUG-07. |
| WF-E3b Jira ticket | not run | 0 | Needs a new recording. |
| WF-E3c Shopify draft product | not run | 0 | Needs a new recording. Shopify sign-in check stayed on "Checking sign-in". |
| RC-E1a, E1b, E1c | not run | 0 | |
| RC-E2a, E2b, E2c | not run | 0 | |
| WF-E3c Shopify draft product (new recording "QA Shopify draft product") | PASS 3 of 3 | 3 | Recorded 12 actions in 45 s, built 9 steps with 5 checks (page address changes, product title appears), tested with a different title, approved, admin released v1.0.0 to Operations, synced, ran 3 times (about 2 min each; titles "QA run1/2/3 draft"). Product pages showed "Product created / Added ... Draft". Result text is raw JSON again (BUG-07). Confirm-before-Save worked each time. |
| WF-E3b Jira ticket (local runs only) | 3 of 3 finished locally, NOT released | 3 | "QA Jira create test ticket" runs from My workflows even though the admin never got it (BUG-15). Tickets KAN-6, KAN-7 seen created; run 3 finished. Result text is raw JSON. |
| WF-E3a Create repository with README (repeat) | PASS 3 of 3 | 3 | Names qa-conxa-test-1211a, b, c. Run 2 verified: a later run with the same name stopped with "Didn't finish. The app says this already exists" (a good, plain message). Owner account shown is kndemo9970, visibility Private, README On. Run 1 and 3 repo pages were not viewed after creation. |
| WF-E3b Jira ticket (new recording "QA Jira create test ticket") | blocked at release | 1 test run | Recorded (13 actions, 47 s), built (8 steps, input "Summary"), tested with a different title (it was typed correctly), Test passed in 1 min 17 s, Approved. Confirm-before-create worked. It never reached the admin (see BUG-15), so no 3 of 3 runs. Created Jira tickets KAN-4 and KAN-5. |
| RC-E3a Amazon hover menu | blocked | 0 | Recorded for ~1 min at 02:04. The amazon.com menu (India view) has no "Best Sellers" item. After I clicked a menu item (Headphones) Amazon showed an "I am human" bot check. I did not tick it (rules: no bot-check bypass), so I discarded the recording. See BUG-14, UX-13. |
| RC-E3b Big GitHub diff | **fail** | 1 now + 2 earlier in audit | Fails at step 4 "Dismiss the banner". BUG-06. |
| RC-E3c | not run | 0 | |

## 5a. Bugs

Severity: S1 data loss, wrong result or security · S2 feature broken, workaround exists · S3 minor.

### BUG-01: A run can "not finish" with no reason, no audit line, and the app can end up closed
Severity: S2 (needs a second repro)   Area: app / audit   Found in: WF-E1a
Steps: 1. Staff app in the background (driven without the window in front). 2. My workflows > Run > Run now on "Download latest release file". 3. Press "Run again".
Expected: the run starts, or says why not.
Actual: card says "Didn't finish" with only Done / Run again. "Run again" shows no running state. Dashboard Audit has no line for either attempt (first audit line is the 1:40 AM run that worked). Later the Conxa window was minimized, then the app was found not running and had to be reopened. Same workflow then passed 3 of 3 with the window in front.
Evidence: screenshots; Audit page (no entries 1:37-1:39 AM); `~/.conxa/logs/` untouched since Dec 10.
Repeats: 2 of 2 in background, 0 of 3 in front. Caveat: the driving method may have contributed. Please repeat by hand with the window behind another app.

### BUG-02: A failed run keeps the app locked
Severity: S2   Area: app   Found in: WF-E1a / WF-E1b
Steps: 1. Let a run end with "Didn't finish". 2. Start another workflow.
Expected: new run starts, or a clear way forward.
Actual: "Another workflow is running. Stop it or press Done on it first." Nothing on that screen says which card or what "Done" does.
Evidence: screenshot. Repeats: 1 of 1.

### BUG-03: 7-day forecast "worked" but gave no forecast
Severity: S2   Area: runtime   Found in: WF-E1b
Steps: Run "Save 7-day forecast table" three times.
Expected: a readable result (place + table) or a saved file.
Actual: "finished" and "Extended forecast for: Extended Forecast for". Nothing saved. Dashboard counts it as 8 of 8 worked.
Evidence: screenshots; audit lines "Run Ok" at 1:42, 1:43, 1:44 AM.
Repeats: 3 of 3.

### BUG-04: "Top names" workflow returns one repo, with a doubled name
Severity: S2   Area: runtime   Found in: WF-E2b
Steps: Run "Search repos and read top names" with "markdown parser".
Expected: top 10 names and stars (plan).
Actual: only "Markdown it markdown it: markdown-it/markdown-it". The test card itself said "I couldn't confirm that 'Pick one repository from the search results list' finished", and still asked the person to tick it and approve.
Evidence: screenshots. Repeats: 3 of 3 runs.

### BUG-05: Catalogue search only works for the recorded word, and even that fails
Severity: S2   Area: runtime / compile   Found in: WF-E2c
Steps: Open the workflow in Builder, Test it with "foundation", then with "dune".
Expected: pass for any book.
Actual: Step 2 was recorded to look for the exact word "Dune". With "foundation" the step finds nothing. With "dune" it fails at "Take the Borrow link from the results page": "Couldn't tell which of several matching elements to use." Cannot be approved.
Evidence: screenshots of the app's own explanation and failed card. Repeats: 2 of 2.

### BUG-06: A missing banner stops the whole run
Severity: S2   Area: runtime   Found in: RC-E3b
Steps: Run "Open a file far down a big GitHub diff".
Expected: skip the banner step if no banner, and finish.
Actual: ends at step 4 "Dismiss the banner at the top of the page" with "What this step needs to click or fill wasn't found on the page." The Files changed page had already opened.
Evidence: screenshots; Audit shows the same failure twice on Dec 10. Repeats: 3 of 3.

### BUG-07: Create-repository result shows raw code, and confirm text has a typo
Severity: S3   Area: app   Found in: WF-E3a
Actual: result is `Confirmed to continue: {"confirmed":true}`. No repo name, no link. The confirm card reads "Should it go ahead?. Go ahead?". The repo was created as Private (visible step list), but I could not confirm it exists (see Open items).
Evidence: screenshots. Repeats: 1 of 1.

### BUG-08: Dashboard numbers do not match, and "Healthy" hides failures
Severity: S2   Area: dashboard   Found in: whole run
Actual: Operations shows every workflow "Healthy" while "Create repository with README" and "Open a file far down..." have 0 successful runs. Create repository shows "2 runs, 2 failed", but the Audit page lists 6 "Run Started" for it (Dec 9-10). The top page says "Trouble. 15 of 23 runs worked" and also "Nothing needs you right now." "Worked while the website did not change: 1%" appears for a workflow with 1 of 1 runs worked.
Evidence: screenshots of /workflows/…Operations and /dashboard; Audit rows.

### BUG-09: Account name differs between screens
Severity: S3   Area: app
Actual: sidebar says "Kiran Nandi", Settings > Account says "Cannon Bold" for the same email.

### BUG-10: Test-suite entries in the production log folder
Severity: S3   Area: runtime
Actual: `C:\Users\kiran\.conxa\logs\recovery.log` (175 KB) holds fixture lines such as slug `ask-missing-2`, `handover-loop`, tabs `https://x.example/2fa` and `https://app.test/upload`, dated Dec 10 11:19-11:20 UTC. Test runs appear to write into a real user's production folder.

### BUG-11: App lifecycle panel contradicts the chat
Severity: S3   Area: app   Found in: WF-E2b
Actual: after "Test finished", the right panel still said Test "Not tested yet" and Approve "Not approved".

### BUG-12: Documented dashboard address fails; one workflow looks stuck
Severity: S3   Area: dashboard / docs
Actual: `app.conxa.in` (in UI-UX-Brief) shows a browser error page. The working address is `www.conxa.in/dashboard`. `…/dashboard/people` and `…/dashboard/audit` give 404 (real pages are `/people`, `/audit`). In the app, "Github raise issue" has said "Approved · waiting for release" since Dec 8, but it is missing from the admin Operations list, and the Audit shows that build (77d1d57b) as "Archived" on Dec 9.

### BUG-13 (needs owner check): an older run says an AI answered a pop-up
Severity: S2 (possible rule break, not reproduced)   Area: runtime
Actual: in My workflows > Recent runs, the Dec 10, 5:28 PM run of "Github to Drive Upload" shows: The "Upload options" popup was answered with "Upload" by the assistant. Product rule says no AI during a run. I did not run this workflow.

### BUG-14: Recorder keeps going on a bot-check page, and the lifecycle panel is wrong after Discard
Where: Builder > Open Amazon Best Sellers from menu   Role: employee   Severity: S3
Steps: Start recording > open amazon.com > open All menu > Electronics > Headphones. Amazon shows "Check the box to continue / I am human".
Actual: the recorder logged "Clicked Headphones" as a normal step (8 actions captured) and kept recording; it gave no warning that the page is a bot wall. After Discard, the right panel shows "Record" with a green dot and "Compile: Ready to compile" even though "Nothing was saved". The list showed "Discarding the recording" for a while.
Should: warn "this site is asking if you are human", and show "Not recorded yet" after Discard.
Proof: screenshots at 02:05 (bot check) and 02:05 (lifecycle panel).

### BUG-15: A workflow can pass its test and be approved, but never reaches the admin
Where: Builder > QA Jira create test ticket   Role: employee + admin   Severity: S2
Steps: record Jira "create work item" > answer the 4 questions (I set the success check to the words "Created Task") > Test it (passed) > Approve.
Actual: chat says "Approved. It couldn't be sent to your admin just now (... can't be published yet. 'Click Create to make the work item' can't be undone, and nothing has shown how to tell it worked...)". Sidebar says "Approved - sending to your admin" and stays so after Sync now (sync reached 17 of 17, then "Up to date"). The test card's "What was checked" lists only "Click Create...: confirmed" (my own yes), not the "Created Task" text. Admin Operations page (7 workflows) does not list it, 5 minutes later. There is no button to fix it.
Should: after a pass, either show the success text as checked, or tell the person which step to re-test. Do not show "Test passed" and "Approved" if publishing is refused.
Proof: screenshots 02:16-02:17; admin page text at about 02:20.

### BUG-16: Recorder lists the same page 3 times and the build trims a step name
Where: Builder recording and step list   Severity: S3
Actual: the recording shows "Opened the for you page" 3 times in a row, and the built step 2 reads: Click "Only necessary" in the "Atlassian cookies and tracking notice, (opens new (cut off). "Starting page" in Details still says www.google.com though step 1 opens the Atlassian home page.

### BUG-17: "Couldn't write the summary of what was built" (Shopify recording)
Where: Builder > QA Shopify draft product   Severity: S3
Actual: after the first build the chat shows a yellow warning "Couldn't write the summary of what was built. The workflow and its questions are saved." No reason and no retry button. Later the build and test worked, so it is not blocking, but it is unexplained.

### BUG-18: Confirm is asked twice and the confirm text is garbled
Where: Chat run of Create repository and Shopify   Severity: S3
Actual: the step list shows "Confirm before ..." twice and the card says "...which can't be undone. Should it go ahead?. Go ahead?" (double question, stray ". "). The first "Yes" click can be lost if clicked before the card is drawn (Jira run 3 needed a second click).

## 5b. UI/UX improvements

### UX-01: Starting a run takes two clicks and gives no feedback on the first
Screen: My workflows > Run, then chat card "Run now"   Role: staff   Found in: WF-E1a
Problem: "Run" opens a chat with a second "Run now" button. On a failed first try there was no "running" sign at all.
Suggestion: show "Starting…" immediately after Run now, and say clearly when a run could not start.
Impact: high

### UX-02: "Didn't finish" is sometimes explained, sometimes not
Screen: run result card   Role: staff   Found in: WF-E1a vs RC-E3b
Problem: the big-diff run lists steps in plain words and says which one failed. The release-download run gave nothing.
Suggestion: always show the reason and one next step (try again / tell your admin).
Impact: high

### UX-03: New workflows arrive silently, and the first Sync now did nothing visible
Screen: app sidebar sync   Role: staff   Found in: WF-E2b
Problem: after an admin release, I pressed Sync now twice before the workflow showed up. No message said something new arrived.
Suggestion: show "1 new workflow: Search repos…" after sync.
Impact: medium

### UX-04: Failure advice uses builder words
Screen: Builder > Search catalogue   Role: author   Found in: WF-E2c
Problem: long paragraph, "Human Edit", "Technical details", "borrow-link step", "No fix I'm sure about".
Suggestion: lead with one sentence ("It only works for the book you recorded") and one button.
Impact: high

### UX-05: Dashboard says "Trouble" but also "Nothing needs you"
Screen: Dashboard home / Operations group   Role: admin
Problem: no next step for the 8 failed runs; groups show "Healthy".
Suggestion: link the failing workflow from the "Trouble" line and let "Healthy" reflect recent failures.
Impact: high

### UX-06: Test card asks for a tick while the button already looks ready
Screen: Builder test card   Role: author   Found in: WF-E2b
Problem: "I checked — it worked" is highlighted before the box is ticked. The card also says the tool could not confirm the step.
Suggestion: disable the button until ticked; show what to look at.
Impact: medium

### UX-07: Result texts are not for people
Screen: chat results   Role: staff   Found in: WF-E1b, E2b, E3a
Problem: "Extended forecast for: Extended Forecast for", "Markdown it markdown it:", `{"confirmed":true}`.
Suggestion: show the saved file/link or a short table; hide raw values.
Impact: high

### UX-08: My applications statuses are unstable
Screen: Chat > My applications   Role: staff
Problem: at start Google and Jira said "Signed in", GitHub and Shopify "Could not confirm the sign-in", and Salesforce was not listed. After the app restarted all four said "Not checked". GitHub's Sign in opened a signed-out login page even though runs use a saved GitHub login. Shopify showed "Checking sign-in…" for a long time.
Suggestion: keep the last result; word "Could not confirm" with what to do.
Impact: medium

### UX-09: Approval and release screens
Screen: Admin > Workflows   Role: admin   Found in: WF-E2b
Good: "Needs you (1)" and a "Waiting for release" tag; the release dialog says who gets it and when. Small gaps: dialog says "v1.0.0" and "every computer in the group", but not who (1 person) or what changed.
Impact: low

### UX-10: Window and size
Screen: app window   Role: staff
Problem: the window minimized/closed during a background run (BUG-01). Layouts at normal size looked fine.
Impact: medium

### UX-11: Audit page
Screen: Admin > Audit   Role: admin
Good: one line per run with who and when; no typed values or page text in the lines or Details (checked for E1a and E2b: only ids and "trigger: chat"). Gaps: one older run says "Unknown computer"; "28% have a known cause" is unclear; failed runs that never started leave no line (BUG-01).
Impact: medium

### UX-12: No version shown on the dashboard
Screen: dashboard   Role: admin
Problem: I could not find a dashboard release number for this report.
Impact: low

### UX-13: The recording step list and workflow name do not match the site
Screen: Builder   Role: employee
Problem: the workflow is named "Open Amazon Best Sellers from menu", but the Amazon menu a pilot sees (India delivery) has no Best Sellers entry. The "Start recording" button also stays dim for ~3 s with no message while the browser pane loads (it first showed Atlassian Home, then Google).
Impact: low

Positives worth keeping: Confirm before an irreversible click (create repository); "This one can do something that cannot be undone, so press Run now yourself"; plain step lists; "Nothing was saved or sent."; audit lines are readable.

Positives from the Jira run: the build asked to confirm before the irreversible "Create", it turned the typed title into an input, and its test card warned "this test did the real thing. Remove it in the app".

## Pilot-risk checks seen
- Data leak: none seen in Audit lines or Details for 12 successful runs.
- Wrong action: no double writes seen. Create repository was asked to Confirm first.
- Money: not tested (Usage & billing page showed "Loading" for By person/group/workflow; Impact page gave no readable text).
- Access: not tested (no second non-admin account).
- Trust: App description reads "Offline AI-native workflow recorder & compiler" (About). Please check it matches what pilots are told.

## Open items and clean-up
1. **Private repos `kndemo9970/qa-conxa-test-1211a`, `-1211b` and `-1211c` were created by WF-E3a.** The app's GitHub is now signed in as kndemo9970 (b is verified to exist). Please delete all three.
2. Downloaded test files in the Windows Downloads folder: `gh_2.106.1_checksums.txt` (+ "(2)", "(3)" and one more from the last run) and `eurofxref.zip` (+ "(2)", "(3)").
3. Not run, still needed: WF-E2a (no form link to fill and send); RC-E1a-c, E2a-c, E3c. These need new recordings and sign-ins (RC-E3a was tried and blocked by a bot check, see BUG-14). Salesforce is not in My applications at all, so RC-E1c and RC-E2b cannot start.
4. **Shopify store "My Store": 5 draft products** ("QA draft product - safe to delete", "QA draft product TWO...", "QA run1/run2/run3 draft...") need deleting.
4b. **Jira tickets KAN-4 to KAN-8** (project Team Astro, kirannandi010.atlassian.net; titles "QA test ticket..." and "QA run1/2/3 jira...", all "safe to delete") were created by my recording and runs. Please delete them.
5. Add confirmed bugs to `BUGS.md` after the owner re-checks BUG-01, BUG-08 and BUG-13.

## 6. Exit rule
The Easy tier is **not** passed. WF-E1a, WF-E1c, WF-E3a and WF-E3c show 3 of 3 with a correct result. WF-E3b ran 3 of 3 locally but cannot be released (BUG-15). WF-E1b, WF-E2b and WF-E2c have bugs. WF-E2a and the recovery items are not run.
