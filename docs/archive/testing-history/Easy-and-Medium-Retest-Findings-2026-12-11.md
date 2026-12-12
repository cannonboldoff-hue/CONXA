# Easy and Medium Retest Findings (round 2), 2026-12-11

**Status: IN PROGRESS. Updated after each phase.**

## Fix status (code, 2026-12-11, not yet released; see TODO.md RETEST-R2 for what is left)
| Item | Status |
|---|---|
| BUG-23 stuck lock | Fixed in code: a closed sign-in window ends the wait in the app; the busy message names a sign-in |
| BUG-19 value named after page furniture | Fixed in code: named for its table column, a menu's text never names a value |
| BUG-04 / BUG-03 one repo / empty forecast | New questions ("I meant the whole list", "the table under it"); old workflows need a rebuild |
| BUG-15 approved but never at the admin | Fixed in code: "not with your admin yet" after a sync that does not list it |
| BUG-22 chat ignores an exact name | Fixed in code: exact name matched by code when the AI gives no answer |
| BUG-20 table row by a typed name | Built: row found by another cell, cell by column header, question "the row for a name I type"; needs a live test |
| BUG-08 / BUG-12 / UX-09 / UX-11 | Partly: row word, redirects, release-box people count, audit wording; count mismatch still open |
| UX-14 / 15 / 18 / 20 / 07 | Fixed in code |
| UX-16 | Owner decision: the promise line stays |
| BUG-06 / BUG-21 / BUG-05 | Need a rebuild; BUG-21 still open |
| Others (BUG-13, 14, UX-01, 02, 04, 17, 19) | Open, see TODO.md RETEST-R2 |

## Header
- App version tested: **1.2.21** (Settings > About)
- Dashboard release: **7d49c2d** (shown bottom-left of the dashboard)
- Windows 11 · tester: Claude · date: 2026-12-11 (started 03:34 IST)
- Owner said fixed: **not given** (changelog skipped) -> every old bug treated as "claimed fixed"
- Choices made because fields were blank:
  - Build/changelog blank: tested all 18 bugs and 13 UX items.
  - Google Form: owner said "create your own with Claude in Chrome" -> WF-E2a will use a form I create (own Google account in Chrome).
  - Salesforce: none -> RC-E1c, RC-E2b blocked "no org".
  - Second non-admin person: only kirannandi01234@gmail.com (the employee, already a non-admin) -> access tests limited.
  - Hover item for RC-E3a, devtools, network limiter: not given -> decided case by case.
  - Permissions given: create conxa-qa-lists + CSVs, schedule list 3 min ahead, up to 10 Shopify drafts, delete my own test items at the end.
  - Round-1 leftovers: NOT deleted, owner wants them deleted too (3 GitHub repos qa-conxa-test-1211a/b/c, 5 Shopify drafts, Jira KAN-4..KAN-8, Downloads gh_* and eurofxref*).
  - Note: the audit shows runs and builds made today 01:40-02:49 IST by the employee account before this session started (Jira and Shopify workflows rebuilt, create-repo run 3 times). I did not make those.

## Section 1: Scoreboard

**Old bugs (BUG-01..18), 18 total:** Fixed 7 (01, 02, 09, 11, 16, 17, 18) | Partly 1 (07) | Still happens 8 (03, 04, 05, 06, 08, 10, 12, 15) | Can't prove 1 (13) | Can't test 1 (14, needs the Amazon bot-check page)
**Old UX (UX-01..13), 13 total:** Fixed 4 (05, 06, 08, 12) | Partly 5 (01, 03, 04, 09, 11) | Not checked 4 (02, 07, 10, 13, blocked: time)
**New problems this round:** BUG-19 (S1), BUG-20 (S2), BUG-21 (S3), BUG-22 (S2), **BUG-23 (S1)** | UX-14 to UX-20 (UX-18, 19, 20 are S3)
**Easy items passing 3 of 3:** 2 of 9 workflows (WF-E1a, WF-E1c). Failing: WF-E1b, WF-E2b, WF-E2c. Partial: WF-E3a (2 of 3), WF-E3c (1 of 3). Blocked: WF-E2a (not started, time), WF-E3b (BUG-15). Recovery RC-E1a..E3c: blocked (RC-E1c and RC-E2b need a Salesforce org the owner does not have; the others need a way to break a page or the network from outside, which I did not have)
**Medium (26 rows):** pass 2 (WF-M2a for one fixed cell only, CH-M2) | fail 0 | blocked 24: M3a-f and CH-M1 by BUG-22 (no usable list run), MB-1 by BUG-20, M1a-d, M2b-e, MB-2..8 and CH-M3 not reached (blocked: time)
**Wrong rows found: 0** (3 of 3 table runs returned the right cell, but only because the table order did not change)

### BUG-23 (S1, new): a stuck "Another workflow is running" lock
At about 04:23 I declined the final step of a Create repository run ("No, stop here", then Done), then opened the GitHub "Sign in" window from My applications and closed it. From then on every run, from the card or typed, answered "Didn't finish: Another workflow is running. Wait for it to finish." for 8+ minutes (I waited 45 s, 3 min and 8 min). Closing and reopening Conxa cleared it at once. A pilot user would be stuck with no hint what to do. I could not tell which of the two actions set the lock.

### Pilot-risk checks I could do
- Run lock after a declined confirm or a sign-in window: **fails** (BUG-23).
- Sign-in re-check: Google, Github, Jira stayed "Signed in" after 5+ minutes (now with a "Last checked" time) and after a restart. Shopify said "Could not confirm the sign-in. Check again, or sign in." after the restart, which is plain and honest. UX-08 is Fixed.
- "100% reliable" claims: none seen where I looked, but the About line "...the same way, every time" over-promises (UX-16).
- Money: `/usage#billing`, `/impact` and `/fleet` load. I did not compare the app's builds-left number with the dashboard (blocked: time). Access tests with a second non-admin account are blocked: the only other account is the employee itself.
- No page asked for a password during a run. I never typed a password and never clicked a bot check, Unlock or Subscribe button.

### Clean-up
| Item | Status |
|---|---|
| Shopify drafts (5 from round 1 + "QA-20261211-r2-1") | **Deleted**, all 6; the product list is now empty |
| Jira KAN-4..KAN-8 | **Deleted**; KAN-1..3 (original) are still there |
| GitHub repos qa-conxa-test-1211a/b/c and qa-20261211-r2-1 / r2-2-safe-to-delete | **Not deleted (blocked).** Chrome is signed into a different GitHub account and Conxa's own window shows only a password page, which I never type into. Owner step: sign in as kndemo9970 and delete these 5 repos |
| Builder workflows "QA r2 Search catalogue" and "QA r2 Table row lookup" | **Left in place**; I found no delete option in the dashboard. Owner step: remove them in the Builder if you do not want them |
| Downloads\Conxa\... files from today's runs (gh_2.106.1_checksums*, eurofxref*) | **Left in place**; I have no delete tool for your folders. Small and harmless |
| Test CSVs in Documents\conxa-qa-lists (4 files) | **Left in place** for you to keep or delete |
| Chrome tabs | The extra tab I opened is closed |

### Exit rule verdicts
- **Easy ready for pilots: NO.** BUG-03 (forecast table empty), BUG-04 (repo search wrong), BUG-06 (banner step fails) and BUG-15 (Jira workflow never arrives) are still open, only 2 of 9 workflows pass 3 of 3, and BUG-23 can leave a person stuck until they restart the app.
- **Medium ready for pilots: NO.** The recorder cannot turn a table row or a list into an input (BUG-20) and chat cannot run a list (BUG-22), so the core Medium jobs cannot be built. 24 of 26 Medium rows are blocked.

## Section 2: Part A (partial, in progress)

| ID | Verdict | What I did | What I saw | Evidence |
|---|---|---|---|---|
| BUG-09 | Fixed (Settings); sidebar/dashboard still to confirm | Opened Settings > Account | "Kiran Nandi" kirannandi01234@gmail.com; sidebar also "Kiran Nandi" | screenshot |
| BUG-10 | **Still happens** | Read `C:\Users\kiran\.conxa\logs` | recovery.log 175,664 bytes, last written 2026-12-10 11:20 UTC (round 1). Still holds 30 lines with `x.example`, 4 with `handover-loop`, 6 with `ask-missing`, slug `test-slug`. login_signals.log has keys `ws_unit`, `ws__app` from test runs. Not cleaned. No new lines since the update (cannot tell if the new build still writes fixtures) | log files |
| BUG-12 | **Still happens (Partly)** | Opened addresses | `/dashboard/people` and `/dashboard/audit` -> "404 This page could not be found."; `app.conxa.in` -> browser error page, no content. "github-raise-issue-77d1d57b" and "qa-jira-create-test-ticket-70dc0d49" appear on `/impact` (as "left out of totals") but are NOT in the Operations list (8 workflows) | screenshots |
| BUG-08 | **Still happens** | Compared dashboard, Operations group, /audit, /impact | "Github to Drive Upload": **Healthy**, Runs 1, Worked 0, Failed 1 (same bug as round 1). Dashboard home: 47 runs / 37 worked / 10 failed; Operations rows add to 41 / 35 / 9; /impact says "32 runs worked". Audit (latest 200 events) vs table: Download daily euro: audit 6 ok + 2 failed, table 6 ok + 1 failed; Download latest release: audit 7 ok, table 8 ok; Save 7-day: audit 6 ok, table 8 (audit cap hides older ones). Create repo: 3 ok + 3 failed both sides but audit shows 10 starts and 6 more "did not finish" lines. Good: "Trouble" + "Nothing needs you" contradiction is gone | screenshots, counts |
| UX-05 | Fixed | Dashboard home | "Trouble. 37 of 47 runs this week worked." then "Needs you: Success was 78% this week, under the 95% aim." with button "Open Workflows" | screenshot |
| UX-11 | **Partly** | /audit | Still 1 line with "Unknown computer" (Dec 10 1:56 AM). Percent label now reads "We know why 32% of these runs failed. By week (newest first): 32% · – · – · –" (better, still cryptic). Every run has a "Run Started" line | text |
| UX-12 | Fixed | Dashboard | "Dashboard release 7d49c2d" bottom-left of every page | screenshot |
| BUG-13 | Can't test yet (suspect) | Read audit | Ai Job lines are only on builds, but one "Ai Job" (build 827b4a83) sits at Dec 11 1:52 AM between "Run Started" and "Run Failed" of the big-diff run, same minute. Needs hand check of AI usage log | audit text |
| Money | Fixed (loads) | /usage#billing, /impact | Billing: "13 of 200 builds used", "2 of 50 computers", "AI use: 1%". Impact: 0.1 hours, $5, "32 runs worked". No more endless "Loading". /fleet loads. | text |
| BUG-15 | **Still happens (strong evidence)** | Audit | Jira build 70dc0d49 "Approved" at 2:16 AM with no Release event after it, and the workflow is missing from the Operations list. Shopify 75943609 got a "Release" 1 min after approval | audit text |
| About text | Changed | Settings > About | New wording: "Show it once. It runs on your computer, the same way, every time." Round 1 text was "Offline AI-native workflow recorder & compiler". "every time" sounds like a reliability claim (see rule: no "fixes itself every time") | screenshot |



### More Part A / B results (04:15 IST checkpoint)

| ID | Verdict | What I did | What I saw (exact words) |
|---|---|---|---|
| BUG-01 | **Fixed** (3 of 3) | Ran Download latest release file 3 times with File Explorer in front | All 3 ended "Download latest release file finished. Saved file: gh_2.106.1_checksums.txt / (2) / (3)". App stayed open. Files on disk: Downloads\Conxa\Download latest release file\ 3 files, 1,971 bytes each. Audit line check still to do |
| BUG-02 | **Fixed** | Left a failed card un-Done (search repos, `kubernetes`), then started the euro run | Euro run started at once ("Getting started...") and finished. No lock message |
| BUG-03 | **Still happens** (3 of 3, plus 3 earlier runs today) | Ran Save 7-day forecast table 3 times | Every run: "Save 7-day forecast table finished. Extended forecast for: Extended Forecast for". No table, no file, says "finished" |
| BUG-04 | **Still happens** | Ran Search repos with `markdown`, then `kubernetes` | `markdown`: "Search repos and read top names finished. Markdown it markdown it: markdown-it/markdown-it" (1 repo, doubled name, no stars). `kubernetes`: **Didn't finish**, step "Open the GitHub page listing repositories that match the" (name cut off), then "Reading a value": "What this step needs to click or fill wasn't found on the page." |
| BUG-06 | **Still happens** (4 of 4 incl. 3 in audit) | Ran Open a file far down a big GitHub diff | "Didn't finish ... Dismiss the banner at the top of the page ... What this step needs to click or fill wasn't found on the page." |
| BUG-07 | **Partly** | Ran Create repository, read confirm card and result | Confirm card is now one clean question ("...which can't be undone. Should it go ahead?"). New result: "Create repository with README finished." (no raw braces) but **no repo name or link**. Older runs from 2:45 and 2:49 AM and Shopify runs still show `Confirmed to continue: {"confirmed":true}` |
| BUG-18 | **Fixed** (3 of 3 clicks) | Create repo (twice) and Shopify draft, clicked Yes about 1-2 s after the card opened | Card shows "Please confirm" once. Step list has one "Confirm before ..." line. First Yes click worked every time. Text clean |
| BUG-11 | **Fixed** | Built QA r2 Table row lookup, ran Test it | Panel followed chat: Compile > Clarify > Review > Test "Ran - your check is needed" > Test "Passed", Approve "Approved" > "Approved - released" |
| BUG-14 | Can't test (time) | Not run; would need the Amazon bot-check page and Discard | - |
| BUG-15 | **Still happens** | Builder list + Fleet + Operations | "QA Jira create test ticket: Approved - waiting for release" and "Github raise issue: Approved - waiting for release" in the app; neither appears in Fleet "Waiting for release" or the Operations list (8 workflows). A NEW workflow (QA r2 Table row lookup) did arrive in Fleet ("Kiran Nandi approved QA r2 Table row lookup v1.0.0. It is waiting for you to release it.") and released fine. So only the two older ones are stuck |
| BUG-16 | **Fixed** (in new builds) | Recorded Open Library and the-internet table | One line per page. Step names whole in the built draft. Starting page after build: `openlibrary.org` and `the-internet.herokuapp.com`. But the recorder's first line still says "Recording started - www.google.com" and the failed run cards still cut step names ("...that match the") |
| BUG-17 | **Fixed** (2 of 2 builds) | Read build messages for Open Library and table | No "Couldn't write the summary" warning |
| BUG-05 | Can't test as written | The round-1 catalogue workflow is not in My workflows (only in Builder, "Search catalogue and r...: Latest test failed"). Re-recorded as "QA r2 Search catalogue" | See WF-E2c below |
| UX-01 | **Partly** | My workflows > Run, then Run now | Still two clicks (Run opens a card, Run now starts). But after Run now "Running ... Getting started..." shows at once |
| UX-04 | **Partly** | Read failed-build and failed-run messages | Plain first sentence and buttons (Edit the steps myself / Find the cause / Test it / Build again, Done / Run again). But the detail line still reads "Execution failed at step 2: Step 2 (click) failed: I couldn't confirm that ..." and repeats itself, cut off mid-word ("instead of re") |
| UX-06 | **Fixed** | Test card | "Look at the page and tick each one that really happened". "I checked - it worked" is greyed until the box is ticked |
| UX-09 | **Partly** | Fleet > Release... | Dialog: "Release QA r2 Table row lookup v1.0.0 to Operations? Every computer in the group gets it at its next sync." Names group and version. Does NOT say how many people or what changed |
| UX-03 | **Partly** | Released from admin, pressed Sync now once | Workflow showed "Approved - released" after one Sync. No "1 new workflow: <name>" message (author's own app) |
| UX-08 | Partly checked | My applications at start | Google, Github, Jira, Shopify all "Signed in" with Check and Sign in buttons. 5-minute and restart re-check still to do |
| UX-12 | **Fixed** | Dashboard | "Dashboard release 7d49c2d" bottom-left |
| Stuck status | **Still happens** | Builder | Header showed "Saving... this can take a minute", later "Still saving to the cloud. Your work is safe on this computer; we'll keep trying." and "Couldn't reach the cloud..." at times; footer "Syncing 19 of 19..." / "Syncing 18 of 19..." and "Syncing 2 of 19..." appeared during builds and cleared later |

### Part B so far
| ID | Round 1 | Round 2 | Runs | Notes |
|---|---|---|---|---|
| WF-E1a | pass 3/3 | **pass 3/3** | 3 of 3, about 45 s each | files on disk, 1,971 bytes each |
| WF-E1b | FAIL | **FAIL** | 0 of 3 correct | BUG-03 still happens |
| WF-E1c | pass 3/3 | **pass 3/3** (4 of 4 incl. the BUG-02 run) | 9-10 s each | eurofxref.zip, (2), (3), (4) saved |
| WF-E2b | pass w/ bug | **FAIL** | markdown: wrong (1 repo, doubled); kubernetes: didn't finish | BUG-04 + new failure |
| WF-E2c | FAIL | **FAIL** | 0 | Re-recorded as "QA r2 Search catalogue". Built fine (6 steps, good questions) but test failed twice at step 2 "Click the Search button on the page": Open Library donation pop-up covers the page, run stops "nothing confirmed it finished". Also built step 6 reads "Page status my books browse search log i" (page menu text) instead of the book details, shown as `page_status_my_books_browse_search_log_i` |
| WF-E3a | pass 3/3 | **pass 2 of 3 run** | 2 real runs + 1 stopped by me | repo qa-20261211-r2-1-safe-to-delete created and proven on GitHub (second try showed "already exists"); r2-2 created in a later run (not opened on GitHub). One run stopped by my own wrong click on No: my error, not a product bug |
| WF-E3c | pass 3/3 | **pass 1 of 1 so far** | ~1 min | draft "QA-20261211-r2-1 - safe to delete" created and shown in Shopify admin |
| WF-E3b | blocked (BUG-15) | not re-recorded (time) | | existing Jira workflow still stuck, BUG-15 |
| WF-E1b..: RC items | | see below | | |

### New findings so far
- **BUG-19 (S1)** Wrong value read: In the builds for Open Library and the table, the "read a value" step is named after page furniture ("Page status my books browse search log i", "Source code") instead of what I clicked. The table test happened to return the right cell ("Source code: fbach@yahoo.com"); the Open Library test never got that far. Found in: WF-E2c, WF-M2a. New.
- **BUG-20 (S2)** Medium: the recorder cannot turn a table row or a name into an input. The built draft says "No inputs - runs the same every time" and reads one cell by its place on the page. The product asks "Is it always in the same place?" and if you answer Yes it will read whatever sits at that place later (wrong-row risk, MB-1). So "find the row for a given name" (WF-M2a), list runs (WF-M3a-d) and the table break tests cannot be built in 1.2.21. Found in: WF-M2a.
- **BUG-21 (S3)** Pop-up on Open Library (donation) stops the Search click with no recovery. Found in: WF-E2c.
- **UX-14** Builder asks "Should someone approve it before it happens?" for a plain Search click that changes nothing. Over-asking trains people to answer without thinking. Found in: WF-E2c.
- **UX-15** After a passed test the card still shows "I couldn't confirm that 'Read the value shown in one table cell.' finished." next to "Passed" and "Approved". Mixed message. Found in: WF-M2a.
- **UX-16** About text changed to "Show it once. It runs on your computer, the same way, every time." Pilots should be told "every time" is a goal; the Search 7-day forecast and repo search still fail or return wrong results, so the line is not true today.
- **UX-17** Confirm card appears even when the page already shows "name already exists" (create repo with the same name): it asks "Should it go ahead?" for something that cannot succeed.

### More results (04:27 IST checkpoint 2)
**BUG-13 (AI during a run): can't prove either way.** The Dec 10 5:24-5:28 PM "github-to-drive-upload" run in the audit has only Run Started, Run Paused ("waiting for a decision", reason: decision) and Run Failed ("could not confirm the work finished", failed_step 11). No Ai Job line sits inside it. The earlier Dec 11 1:52 AM Ai Job (build 827b4a83) falls between the big-diff run's Run Started and Run Failed, so it may have been a coincidence with a build. Needs a hand check of AI usage against the clock. login_signals.log shows judge decisions in 90-114 ms, which looks like a local rule, not a model.

**Part D so far**
| ID | Result | Notes |
|---|---|---|
| WF-M2a (table row) | **Built and released; pass for a fixed cell only (3 of 3 runs)** | QA r2 Table row lookup returned "Source code: fbach@yahoo.com", which matches Bach/Frank on the-internet.herokuapp.com/tables. Chat card has no input box, so it can only ever read that one cell (BUG-20). Every run returned the same value, which is correct only while the table stays in that order. Wrong-row risk (MB-1) stays open |
| WF-M3a-f (lists) | **blocked: no way to run a list in 1.2.21** | CSV files were created in Documents\conxa-qa-lists (list-3-rows, list-empty, list-special, list-wrong-header). The chat's attach button works (chip "list-3-rows.csv" shows). With the file attached, typed requests were not understood 3 of 3 times ("I did not catch which workflow you mean"), even for the exact name "Run Search repos and read top names". The same exact-name request without a file works in a fresh chat. The workflow cards have no list option. See BUG-22 |
| CH-M2 (Auto approve) | **pass** | With "Auto approve" on, typed "Run QA r2 Table row lookup" ran at once (harmless). For Create repository the card says "This can do something that cannot be undone, so press Run now yourself. It will ask you once more just before that step", and the final Yes/No confirm still appears. Auto approve did not skip it |

**Part C edges (Create repository with README)**
| Test | Result |
|---|---|
| Blank repository name, press Run now | Nothing happens and no message is shown (UX-18) |
| Special characters in the name (accents, quotes, <b>, &amp;, Chinese, ../) | Typed into GitHub as given. GitHub then says it will create a different name ("qa-r2-un-x-b-amp-..."). The confirm card does not show the name GitHub will really use (UX-19). I pressed No, so nothing was created |
| Stop here at the final confirm | pass: "Stopped before the step that can't be undone. Nothing was done there." |

### More new findings
- **BUG-22 (S2)** In a chat that has a CSV attached, typing a workflow name is not understood (3 of 3 tries, 3 phrasings, including the exact name). Same words work in a fresh chat without a file. This blocks list runs and CH-M1. Found in: WF-M3, CH-M1.
- **UX-18 (S3)** Blank required input: Run now silently does nothing. It should say which box is empty.
- **UX-19 (S3)** The confirm card shows no name. When GitHub changes the typed name, nobody is told the real name before the irreversible step, and the finished message does not say which name was created.
- **UX-20 (S3)** After Conxa's file picker closes, File Explorer (showing the person's OneDrive personal files) jumps in front of Conxa. Easy to click or type into the wrong window. Found when attaching a CSV.
