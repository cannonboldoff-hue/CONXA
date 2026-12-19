# Conxa Easy and Medium Retest, Round 6

App 1.2.25 · engine version not shown in About · dashboard release 747e066 · Windows 11 · tester: Claude · first pass 2026-12-12, about 20:53 to 22:25 IST; second pass 23:14 to 00:25 IST (section 6)

**Exit verdict: Easy NOT ready. Medium NOT ready.** The reasons that matter most: a search read that says "finished" with names missing (BUG-49), typing that lands in the browser a run is driving (BUG-50), a list whose dates read both ways starts without asking (BUG-53), and runs that wait their turn can be stuck, lost or never show their result (BUG-29, 54, 55).

**Section 1 of the plan was blank.** So I treated today's entries in FIX.md as the owner's fix claims. First pass defaults: no second person, no Salesforce, no network cut, no new list files, no scheduling, no clean-up. In the second pass the owner approved new list files, test schedules and the log folder.

**About evidence.** I looked at screens live and did not save screenshot files. The proof is the exact wording quoted here, the app's Recent runs, the dashboard Audit page, and `Documents\conxa-qa-lists\list-4-names - results.csv`. My typing and clicks were automated, so please hand-check BUG-50 and BUG-51 (about a minute each).

## 1. Scoreboard

| Group | Result |
|---|---|
| BUG-01..48 | Fixed 20 · Partly 9 · Still happens 6 · Can't test 7 · Won't fix or by design 2 · No row in this plan 4 |
| UX-01..52 | Fixed 24 · Partly 3 · Still 5 · Won't fix 1 · Not checked or can't test 14 · No row in this plan 5 |
| D-1..D-11 | Fixed 3 (1, 7, 8) · Partly 3 (2, 3, 11) · Not checked 5 (4, 5, 6, 9, 10) |
| New bugs | S1: 3 (BUG-49, 50, 53) · S2: 7 (BUG-51, 52, 54 to 58) · S3: 0 · reopened: BUG-29 (S1), BUG-43 (S2), UX-37 |
| New UX items | 19 (UX-53..71) |
| Easy items passing | **7 of 9** (WF-E2b fails; WF-E2c blocked by a bot check) |
| Part E | pass 3 · fail 7 · not provable 2 · not reached 1 · wrong-chat values seen 0 · double runs seen 0 |
| Medium 26 rows | pass 14 · fail 3 · partly 2 · blocked 6 · not provable 1 |
| Wrong rows or results in Part D | 0 (BUG-49 is a wrong result in the Easy part) |
| Wrong skips (C-1) | 0 |

**BUG verdicts**
- Fixed: 01, 02, 03, 07, 14, 19, 20, 22, 23, 24, 28, 31, 32, 37, 41, 42, 44, 45, 46, 48
- Partly: 06, 08, 13, 30, 33, 35, 36, 38, 39
- Still happens: 04, 09, 12, 21, 29, 43
- Can't test: 05, 10, 11, 15, 16, 34, 40
- Won't fix or by design: 25, 47
- No row in this plan: 17, 18, 26, 27

**UX verdicts**
- Fixed: 06, 11, 12, 14, 17, 18, 19, 20, 21, 23, 26, 28, 30, 31, 32, 34, 35, 36, 38, 41, 43, 44, 47, 50
- Partly: 09, 24, 40
- Still: 13, 29, 37, 42, 45
- Won't fix: 16
- Not checked or can't test: 02, 03, 04, 05, 10, 15, 22, 25, 27, 33, 39, 48, 51, 52
- No row in this plan: 01, 07, 08, 46, 49

## 2. Part A (rows tried this round; all others carry their round 5 verdict)

| ID | Verdict | What I did | What I saw | Fix claim agreed? |
|---|---|---|---|---|
| BUG-42 | Fixed | New docs guide workflow, tested and run with guides other than the recorded one | The typed guide's heading each time | Y |
| BUG-32 | Fixed | New date workflow, test plus 3 runs | 04/03/2026, 12/25/2024, 07/09/2025 for the dates asked | Y |
| BUG-44 | Fixed | Recorded a sort by column title | Step "Clicked "Last Name""; lookup after the sort read the right row | Y |
| BUG-46 | Fixed | One message naming 3 workflows | "All 3 finished, in the order you asked." | Y |
| BUG-48 | Fixed | Typed a value with a comma after it | Card waited: "Check name before you run..." (the value is still cut) | Y |
| BUG-45, UX-44 | Fixed | "Start this list over" twice | Worked both times; steady "0 of 4 finished, 4 still to run" | Y |
| BUG-23 | Fixed | Answered No at the create-repository confirm | "Stopped before the step that can't be undone. Nothing was done there." | - |
| BUG-22 | Fixed | Auto approve OFF, 4-row file | Nothing ran until "Run for all 4 rows" was pressed | - |
| BUG-01 | Fixed | Download 3 runs, File Explorer in front | 3 of 3, app stayed open, files saved | - |
| BUG-14 | Fixed | Discarded a recording on a bot-check page (never clicked the check) | "Nothing was saved" | - |
| BUG-41, UX-47 | Fixed | Asked "Did my workflows finish today?" | 5 runs, then "...and 26 earlier" | Y |
| UX-41 | Fixed | Compared app and dashboard usage | 37 builds in both; AI use 693,079 and 0.7M | Y |
| UX-43 | Fixed | Looked for the failed-run summary after Done | Summary stayed | Y |
| UX-26, UX-38 | Fixed | Ran QA r4 Entry ad | "Displays an ad on page load" once | Y |
| UX-28 | Fixed | Run pane opening in a chat | Side menu stayed put | Y |
| UX-36 | Fixed | Opened recording windows | About 10 to 12 s | Y |
| UX-50 | Fixed | New workflow | Name box empty | - |
| UX-19 | Fixed | Repository name with quotes, tags and `../` | Shown as typed text; answered No | - |
| BUG-06, C-1 | Partly | Big-diff workflow, 2 runs (plan asks 3) | Run 1 asked "isn't on the page", run 2 skipped and said so | - |
| BUG-43 | **Still happens (REOPENED)** | Read the first search result, tested with another word | Failed plainly: the step stays tied to the recorded result's name. Open Library half blocked | **N** |
| UX-37 | **Still happens (REOPENED)** | Two new builds | Values named "Global navigation menu" and "Younghz markdown" | **N** |
| BUG-04 | Still happens | See BUG-49 | Names missing | - |
| BUG-21 | Still happens | Closed the donation banner while recording | Two clicks did nothing and were not recorded | - |
| BUG-09 | Still happens | Dashboard People page | Several emails for one person | - |
| BUG-12 | Still happens | Opened app.conxa.in | No page loads | - |
| BUG-08, D-11 | Partly | Compared counts | Builds and runs agree. Audit says "5 runs" did not finish (latest 200 records only); Dashboard says 58 failed this week | - |
| BUG-13 | Partly | Read Ai Job lines on Audit | "for a chat message... This is not a run." is clear. Button run and chat run not compared | - |
| BUG-29 | **Still happens (REOPENED, S1)** | Second pass: a run waiting for a GitHub sign-in, Stop, 4 runs queued behind it | Queued runs did not start until "Done" was pressed on the stopped run | - |
| BUG-30 | Partly | 3 builds | No pre-ticked check. One build offered "You see the search github on the screen" | - |
| BUG-33 | Partly | 8-row lists while opening chats and pages; a second list | 24 rows in 3 lists, all correct, each once. The second list is not blocked in plain words (UX-64) | - |
| BUG-38 | Partly | Recorded on GitHub | Signed in this time; app restart not tried | by design |
| BUG-39 | Partly | Left a chat before the reply came | Card left at "Run now" with no reason; no waiting notice seen | N |
| UX-09 | Partly | Release dialogs | First releases fine. v1.0.1 says "nothing to compare yet" (see BUG-52) | partly |
| UX-40, D-2 | Partly | Closed the app during a download run, reopened | Recent runs: "This run was cut short when Conxa was closed. Nothing more was done." The chat only offers "Run now", as if it never ran. Audit 3 minutes later: "Run Started", no end line | partly |
| UX-24 | Partly | Stopped a real run | "You stopped this run". Test stop not tried | - |
| UX-13 | Still | Watched the save status | "Saving... this can take a minute" and "Syncing 20 of 50..." lasted many minutes | - |
| UX-42 | Still (worse) | Watched run panes | Google account page, Atlassian, Shopify and GitHub pages; tab title and address did not match the page | **N** |
| UX-45 | Still | Dashboard "Needs you" | "QA r4 Forecast table failed 0 times this week. Nobody has fixed it yet." | **N** |
| D-3 | Partly | Audit | Cause known for 20% of failed runs | - |

Can't test: BUG-05, 34 (Open Library shows "Verify you are human", never clicked) · BUG-10 (log folder read in the second pass: no new lines at all today, so not provable) · BUG-40 · BUG-11, 16 (not reached: time) · BUG-15 (Fleet no longer lists each workflow; Jira not recorded again).

Second pass: BUG-35 **partly** (same folder chosen twice with the same time stayed one schedule; a different time not tried). BUG-36 **partly** (a one-workflow schedule now shows in Recent runs; the folder-list run at 23:41 does not).

## 3. Part B (Easy) and Medium log

| ID | Round 5 | Round 6 | Runs | Notes |
|---|---|---|---|---|
| WF-E1a Download release file | not run | pass | 3 | 12 to 15 s each |
| WF-E1b, E1c | pass | carried | - | |
| WF-E2a Feedback form | pass | carried | - | |
| WF-E2b Search repos, top 10 | blocked | **fail** | 1 test + 4 | BUG-49 |
| WF-E2c Search catalogue | fail | blocked | - | bot check |
| WF-E3a Create repository | blocked | pass | 1 real, 1 decline, 1 same name | "already exists" shown |
| WF-E3b, E3c | pass (spot) | carried | - | |

Recovery rows: RC-E1c, E2b blocked (no Salesforce). RC-E3b not proven: the big diff run finished twice but I did not check which file it reached. All other RC rows blocked (no way to cause the break).

## 3b. Part D log

| ID | Result | Runs | Correct | Plain stop | Wrong | Notes |
|---|---|---|---|---|---|---|
| WF-M1a dates | pass | 4 | 4 | 0 | 0 | 3 different dates plus the test |
| WF-M1b sort and read | blocked | - | - | - | - | GitHub not signed in inside Conxa (second pass) |
| WF-M1c docs guide | pass (short) | 3 | 3 | 0 | 0 | only 2 different guides, 1 section |
| WF-M1d, M2a, M2e | pass (carried) | - | - | - | - | |
| WF-M2b search and open | blocked | - | - | - | - | GitHub not signed in |
| WF-M2c new tab | **partly** | 3 | 3 | 0 | 0 | 3 test runs read "New Window". Extra-tab run not done; "report both" not recorded; not approved |
| WF-M2d Open Library | fail (carried) | - | - | - | - | BUG-43; this round a bot check |
| WF-M3a list | pass | 4 rows | 4 | 0 | 0 | each row once |
| WF-M3b | pass (carried) | - | - | - | - | |
| WF-M3c dates list | **fail** | 6 rows | 4 | 0 | 0 | 4 clear rows correct. A file with only two-way dates started without asking (BUG-53) |
| WF-M3d list stops | **fail** | 6 | - | - | 0 | (ii) pass; (v) stops after 3 but gives no reason; (vi) first never stops, second not blocked in plain words; (iv) blocked |
| WF-M3e Shopify rows | blocked | - | - | - | - | Shopify not signed in inside Conxa |
| WF-M3f watched folder | **partly** | 3 | 2 rows | 1 | 0 | Ran with Conxa closed, both rows right, list moved to done; changed columns: plain reason, nothing ran. No notice either time |
| MB-1 row moves | pass | 4 | 4 | 0 | 0 | 4 names after a real sort by last name |
| MB-2, MB-4, MB-7 | pass (carried) | - | - | - | - | |
| MB-8 page changes between rows | pass | 8 rows | 8 | 0 | 0 | sorted table, each name its own email |
| MB-3, MB-5 | blocked | - | - | - | - | MB-3 needs GitHub; MB-5 needs the new-tab workflow approved |
| MB-6 network | blocked | - | - | - | - | needs the owner to cut the network |
| CH-M1, CH-M2 | pass (carried) | - | - | - | - | |
| CH-M3 logs | not provable | - | - | - | - | no typed values in the two log files, but nothing was written to them today; none on Audit |

List values (all correct, each row once): John jsmith@gmail.com $50.00 · Frank fbach@yahoo.com $51.00 · Jason jdoe@hotmail.com $100.00 · Tim tconway@earthlink.net $50.00.

**Part E:** pass PA-3, PA-4, PA-5 (carried) · fail PA-1, 6, 7, 9, 10, 11, 13 (section 6) · not provable PA-2, PA-8 · not reached PA-12.

## 4. New findings

### BUG-49: Search results read loses the repository names and still says "finished"
Severity: **S1** (wrong result) · Area: read step, table capture · Found in: WF-E2b
Steps: 1. Record GitHub repository search, "Capture a table or list", click in the results. 2. Choose "I meant the whole list". 3. Run with `markdown`, `kubernetes`, `terraform`, `python`.
Expected: 10 repository names, each with its stars.
Actual: each run "finished" with 10 rows, names mostly missing. Examples: "Markdown | markdown | 4.1k | · | on Jul 30, 2023 | Star"; terraform rows "terraform | Terraform"; python rows "Python | python". Columns are unlabelled ("Column 1..20") with junk (Star, Sponsor, Report abuse, links, blanks). Some kubernetes rows did have names.
Repeats: 4 of 4 runs.

### BUG-50: While a run's browser is open, typing goes into that web page, not the chat box
Severity: **S1** (wrong action possible) · Area: run pane focus · Found in: list run, PA-11
Steps: 1. Start a list run. 2. Open a new chat while the browser pane is beside it. 3. Click the message box and type "one ", wait 8 s, type "two three four".
Expected: all of it in the message box.
Actual: only "one" reached the box. The rest went to the page the run was driving (a signed-in GitHub dashboard). Twice more around the same time, Enter did not send or typing was lost.
Repeats: 3 times. A person's typing, including a password, could end up in the wrong site.

### BUG-51: My workflows cannot be scrolled
Severity: **S2** (workaround: search) · Area: My workflows
Steps: open My workflows with more than about 12 workflows; use the mouse wheel or End.
Actual: the page does not move, so lower workflows and "Recent runs" cannot be reached unless you filter by search. The chat points people to Recent runs. The side chat list scrolls fine.
Repeats: 2 of 2 (window maximised, 1456x819).

### BUG-52: The admin cannot see what a "skip this step" release changes, and it reads as "approved"
Severity: **S2** · Area: dashboard release · Found in: BUG-06
Steps: run the big-diff workflow, answer "Skip it and go on", open the dashboard.
Actual: "Open a file far down a big GitHub diff v1.0.1" waits for release, described as "Kiran Nandi approved ...", though nobody pressed Approve. The release box says "What changed: nothing to compare yet." It does not say a step will now be skipped on everyone's computer.
Expected: "Skips step 4 (Dismiss) when it is not on the page. From a person's answer during a run."
I did not release it.

### UX items
| ID | Screen | Role | Problem | Suggestion | Impact |
|---|---|---|---|---|---|
| UX-53 | Confirm before a step | staff | Steps read "Clicking a button", "Filling in a field" | Use the button or field name | medium |
| UX-54 | Create repository confirm | staff | GitHub will change an odd name; Conxa does not say so | Show the name that will be used | low |
| UX-55 | List card in chat | staff | "Run for all 4 rows" sits beside a one-name box and "Fill in row name to run it" | Show only the list choice when a file is attached | medium |
| UX-56 | List run | staff | Results are not posted back in the chat | Post a short table and a link to the file | medium |
| UX-57 | Chat with run pane | staff | New chat shows another run's browser; "Stop here" is cut off | Keep panes with their own chat; wrap buttons | medium |
| UX-58 | Builder cards | author | "Nothing else needs changing" beside a change; value named "Date 2"; step still says "Read one repository result" after "I meant the whole list" | Make the card match what was done | medium |
| UX-59 | Test card | author | "I checked - it worked" also approves and sends to the admin | Say so on the button | medium |
| UX-60 | Impact | admin | Internal names such as "github-raise-issue-77d1d57b"; "1 hours a day" | Use workflow names; fix the plural | low |
| UX-61 | Audit | admin | "Runs that did not finish: 5" counts only the latest 200 records | Say so, or count the week | medium |
| UX-62 | Recent runs | staff | A table result shows as code: `[{"Column 1":"terraform",...` | Show it as a table | medium |

## 5. Still working, pilot risks, clean-up, open items

**Still working:** confirm before a step that cannot be undone; Auto approve never skipped it; plain "already exists"; no typed values seen in audit lines; a row left mid-list says it will not be run again; workflows, chats and sign-ins survived the update; no "Setting up" screen.

**Pilot risks seen**
- Data leak: none seen. Unrelated signed-in pages (with a person's name) show in run panes (UX-42).
- Wrong action: BUG-50. Wrong result: BUG-49.
- Money: builds 32 to 37 (586,762 to 693,079 AI credits); app and dashboard agree. No Add, Unlock or Subscribe pressed.
- Access: not tested (no second person).
- Trust: BUG-52, UX-42, UX-45.
- No run hung. Stop worked within about 3 s.

**Clean-up ledger (nothing was deleted)**
- Workflows: "QA r6 Search repos", "QA r6 Docs guide", "QA r6 Date" (approved and released v1.0.1 to Operations); "QA r6 Sort" (approved in the second pass, waiting for your release); "QA r6 First repo" (test failed); "QA r6 Book", "QA r6 Search books" (discarded, empty entries). "QA r4 New window text" was tested 3 times and not approved.
- **A workflow that existed before was changed:** "Open a file far down a big GitHub diff" now has a saved "skip Dismiss" answer and a v1.0.1 waiting for release. Reject it on the dashboard if you do not want it.
- **GitHub repository to delete by hand:** `QA-20261212-r6-1-safe-to-delete` (private).
- 3 downloaded checksum files in `Downloads\Conxa`; the list results file was overwritten by my runs; several new chats.
- My BUG-50 test words were typed into the GitHub dashboard page inside a run pane; nothing was submitted that I saw.
- No Jira tickets, Shopify drafts or forms created.
- **Two schedules on "QA r4 Row lookup" are paused, not removed:** the watch-folder one (23:41) and the "Frank" one (00:15). Remove them on the Schedule page.
- Test files: `Documents\conxa-qa-lists\r6-*` (lists and results) and the `watch-r6` folder. Several test chats.
- A GitHub sign-in was left partway (the owner was signing in).

**Open items for the owner**
1. Sign in to GitHub and Shopify inside Conxa (WF-M1b, M2b, MB-3, M3e).
2. Turn the network off for about 15 seconds during a list when asked (MB-6, WF-M3d iv), and click the bot check on Open Library yourself (WF-E2c, M2d).
3. A second person for access tests. Say yes if I may press Approve on "QA r4 New window text" (WF-M2c extra tab, MB-5); my safety check blocked it.
4. Fill in section 1 next round, so fix claims are clear.

**Exit rule**
- **Easy: not ready.** S1 bugs 29 (reopened), 49 and 50; BUG-04, 09, 12, 21, 43 still happen; WF-E2b fails; access tests not done; BUG-13 not fully closed.
- **Medium: not ready.** S1 bugs 49, 50 and 53; 19 of the 26 rows have a pass, fail or partly result (22 needed); PA-1, 6, 7, 9, 10, 11 and 13 fail. No row ran twice.

## 6. Second pass (2026-12-12 23:14 to 2026-12-13 00:25)

The owner approved the blocked rows ("do everything now"). Values checked against results files in `Documents\conxa-qa-lists`, Recent runs and the Audit page. All values read were correct and no row ran twice.

### What passed
- **Lists while you move around:** three 8-row lists, 24 rows, all correct (8 of 8 each).
- **MB-1:** Tim, Bach, Jason, John on a table sorted by last name: 4 of 4.
- **MB-8:** the sorted-table workflow from a list: 8 of 8 emails right.
- **Dates:** 03/04/2026, 05/06/2025, 25/12/2024, 31/01/2025 (day first) entered correctly, 4 of 4.
- **Closed mid-list (M3d ii):** "Check by hand, Conxa closed while running row 4. It will not be run again." The other rows then ran once each.
- **Folder schedule:** ran at 23:41 with Conxa closed, 2 of 2 right, list moved to `done`. Changed columns: "has no column called "Row name" any more... Nothing was run."
- **A run cut short by closing Conxa** shows in Recent runs: "This run was cut short when Conxa was closed. Nothing more was done."
- No typed values seen in audit lines.

### BUG-53: A list whose dates can be read both ways starts without asking which way round
Severity: **S1** (wrong values possible) · Area: list run · Found in: WF-M3c
Steps: 1. Auto approve ON. 2. In a new chat attach a file with the column `date` and rows `03/04/2026`, `07/08/2025`. 3. Send "Run QA r6 Date from this list".
Expected: Conxa asks how the file writes dates, and waits.
Actual: "date is written: day / month / year" was already chosen and the rows ran at once, entering 04/03/2026 and 08/07/2025. A month-first file would be entered with day and month swapped.
Repeats: 1 of 1 from chat. From the list page the same choice was preselected with no question.

### BUG-29 (REOPENED): runs queued behind a stopped run do not start
Severity: **S1** · Area: run queue
Steps: 1. With GitHub signed out, start "Open a file far down a big GitHub diff" (it waits for sign-in). 2. Start 4 more runs in 4 new chats. 3. Press "Stop this run" on the first.
Expected: the next run starts at once.
Actual: the first showed "Didn't finish", but the 4 others kept waiting for about 3 minutes, saying they start when the first "has finished", with no Stop button. They ran about 10 s after "Done" was pressed on the stopped run. While it waited, the other chats never said it was waiting for a sign-in.
Repeats: 1 of 1. Caveat: the owner was signing in in that window at the time, which may also have held the queue.

### BUG-54: A chat whose run had to wait never shows the result, and a line of workflows stops after the first
Severity: **S2** · Area: chat and queue · Found in: PA-1, PA-6
Steps: start runs in several chats one after another, then stay away from the earlier ones.
Actual: (a) 3 of 4 queued chats still said "Waiting for its turn" after their runs had finished with correct values; only the last chat showed its result. (b) "Run QA r6 Sort..., then QA r4 Row lookup..." ran the first, never ran the second, and stayed on "Running them in the order you asked" with a spinner.
Repeats: 2 of 2.

### BUG-55: Runs waiting their turn vanish when Conxa is closed
Severity: **S2** · Area: queue · Found in: PA-9
Steps: start 3 runs in 3 chats, close Conxa at once, reopen.
Actual: the running one shows as cut short in Recent runs. The two waiting ones are gone: one chat shows a "Run now" card as if never asked, the other chat is empty. Nothing in Recent runs.
Repeats: 1 of 1.

### BUG-56: "Run now" on a schedule stops a list that is running
Severity: **S2** · Area: schedule and list · Found in: PA-10
Steps: start an 8-row list, open Schedule, press "Run now" on a one-workflow schedule.
Actual: the scheduled run works; the list stops ("1 of 8 finished", later 3 of 8) and gives no reason.
Repeats: 2 of 2.

### BUG-57: The list page does not update after the list runs
Severity: **S2** (workaround: press "Check the list") · Area: list run
Actual: after a list finished, the page still said "0 of N finished" with a "Run N rows" button that seemed to do nothing.
Repeats: at least 4.

### BUG-58: Test runs are logged as "A computer with no one signed in"
Severity: **S2** (audit trail) · Area: Audit · Found in: PA-13
Actual: 3 of 3 test runs of "QA r4 New window text" read "A computer with no one signed in's run ... worked", while the author was signed in.
Also for PA-13: scheduled runs have a "Run Ok" line with no "Run Started", and runs cut short by closing Conxa have a start line and no end line.

### More UX items
| ID | Screen | Role | Problem | Suggestion | Impact |
|---|---|---|---|---|---|
| UX-63 | List run | staff | Stops after 3 failures and does not say why it stopped | Say "stopped after 3 rows in a row failed" | medium |
| UX-64 | List run | staff | A second list shows its own file name with the first list's progress | Say it is waiting for the first | medium |
| UX-65 | Chat | staff | "Run QA r6 Date for every date in this file" got "I did not catch which workflow you mean" (once) | Match the exact name | medium |
| UX-66 | Test card | author | Says to turn on "Show the browser"; there is no such switch | Add it or change the words | low |
| UX-67 | Recent runs | staff | Scheduled runs show "NaN:NaN" as the time taken | Show the time or nothing | low |
| UX-68 | Schedule | staff | A folder schedule does not say it runs a list, or from which folder | Show both | medium |
| UX-69 | Schedule | staff | No Windows notice when the folder list ran or could not run (Do not disturb was on; nothing in the notification list) | Post a notice | medium |
| UX-70 | Schedule | staff | "Run now" about 20 s after a file arrived did nothing and the row still said "Finished" | Say why nothing ran | medium |
| UX-71 | List run | staff | A new file with the same rows as an earlier one shows "8 of 8 finished" and points to the earlier file's results | Say these rows were already run | medium |

Also seen once: My applications said GitHub "Signed in" at 23:14, and a run at 23:47 found it signed out.
