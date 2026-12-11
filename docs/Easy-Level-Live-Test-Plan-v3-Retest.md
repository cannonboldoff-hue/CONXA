# Easy- and Medium-Level Live Test Plan v3, Round 3 (retest after the round-2 fixes; run it once, do not stop)

Round 1 (2026-12-09 to 12-11, app 1.2.20) found 18 bugs (BUG-01 to BUG-18) and 13 UX problems (UX-01 to UX-13).
Round 2 (2026-12-11, app 1.2.21, `docs/Easy-and-Medium-Retest-Findings-2026-12-11.md`) found: 7 old bugs fixed, 8 still happening, and 5 new bugs (BUG-19 to BUG-23) and 7 new UX items (UX-14 to UX-20). It ran out of time: **24 of 26 Medium rows and all Recovery rows were never tested.**
The owner is now fixing those bugs. This round proves the fixes and, above all, **finally runs the Medium level.**

Jobs of this round:
- **Part A: Regression.** Re-run the old steps for every bug and UX item that was not Fixed in round 2, and for every new item from round 2. Items already Fixed get one quick spot check.
- **Part B: Easy re-run.** All 9 Easy workflows. Items that passed 3 of 3 in both earlier rounds get one spot run; everything else gets 3 of 3.
- **Part C: Hunt for new problems.** Fixes often break something nearby.
- **Part D: Medium level.** Several pages or tabs, finding one row in a table, one run per row of a spreadsheet, date pickers, lists, side menus, notices that show only sometimes. The big risk is a **wrong row**: the right button on the wrong person. That is stop-ship.

**How to use this file:** paste it as ONE prompt. Fill in section 1 first. After that the tester must not ask for anything again, except at the "hard stops" in section 3.

---

## 1. Owner pre-answers (fill in before pasting; this replaces any intake message)

```
BUILD UNDER TEST
Desktop app version now:          <e.g. 1.2.22>     (round 2 was 1.2.21)
Dashboard release / date:         <the short number shown bottom-left of the dashboard>   (round 2 was 7d49c2d)
The app has been updated (Settings > About shows the version above):  [Y / N]

WHAT CHANGED  (this is the most useful field; round 2 left it blank)
Fixed, owner says:                <paste the list of IDs, e.g. BUG-03, 04, 06, 19, 20, 22, 23, UX-14..20>
Not fixed on purpose / "won't fix":  <IDs or "none">        -> test these only to confirm nothing got worse
Not sure / needs hand check:      BUG-13 (AI during a run), BUG-10 (log lines)
Logs cleaned before this round (BUG-10)?   [Y / N]

ACCOUNTS
Admin (dashboard):                kirannandi010@gmail.com       (already signed in)
Employee (desktop app):           kirannandi01234@gmail.com     (already signed in)
Second NON-admin person for access tests:  <email or "none">
Dashboard address:                https://www.conxa.in/dashboard
Operations group id:              edbc3dd0-df8c-4183-b461-53a251063381
Sign-ins ready:  Google [Y]  GitHub [Y, kndemo9970 in the app's browser]  Jira [Y]  Shopify [Y]  Salesforce [N / Y]

THINGS EARLIER ROUNDS COULD NOT TEST BECAUSE OF MISSING SETUP (supply them, or those items stay "blocked")
Google Form link (WF-E2a):                    <LINK, or "create your own in Chrome" (round 2 chose this), or "none">
Salesforce Developer org (RC-E1c, RC-E2b):    <LINK or "none">
Way to cause the recovery breaks (RC rows):   <"devtools in the app pane: Y/N", "network limiter on: Y/N", or "owner will break it by hand when asked">
Hover-menu item for RC-E3a:                   <name, or "pick one yourself">
Amazon bot-check page for BUG-14:             <how to reach it, or "none">

ROUND-2 LEFTOVERS (owner steps, the tester cannot do them)
GitHub repos qa-conxa-test-1211a/b/c, qa-20261211-r2-1, qa-20261211-r2-2-safe-to-delete deleted by the owner?   [Y / N]
Builder workflows "QA r2 Search catalogue" and "QA r2 Table row lookup": delete them, or keep them for reuse?   [delete / keep]
Files in Downloads\Conxa and Documents\conxa-qa-lists from round 2: leave or delete?   [leave / delete]

PERMISSIONS AND CLEAN-UP
Owner is present while testing:               [Y / N]
Allowed: use the Conxa desktop app, full-screen control, Claude in Chrome.   [Y]
Allowed: create test data on the apps above (names end in "safe to delete"). [Y]
Allowed: at the END, delete test items created this round, using the ledger. [Y / N]
Anything to avoid:  real data, billing, "Unlock" / "Subscribe" buttons, real customers.

MEDIUM LEVEL (PART D) SETUP
Practice site https://the-internet.herokuapp.com reachable from this PC?   [Y / N / not checked]
Allowed: create/replace test CSV / Excel files in C:\Users\<user>\Documents\conxa-qa-lists?  [Y / N]
Allowed: schedule a list to run 3 minutes ahead and close the Conxa app while waiting (WF-M3f)?  [Y / N]
Allowed: create up to 10 Shopify draft products "safe to delete" for the list test (WF-M3e)?  [Y / N]
Network limiter or "Slow 3G" available for slow-site tests?  [Y / N]
Time budget for the WHOLE round:   <e.g. 6 hours>        (round 2 ran out of time; see the order of work in section 3)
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

**Never take the owner's word as proof.** "Fixed" means you ran the old steps and saw the right result yourself. A changelog line is not evidence.

**Product rules to check on every run:**
- No AI call during a run.
- The person's mouse, keyboard, focus and clipboard are left alone.
- Only one run at a time. The "Another workflow is running" lock always clears by itself or says what to press.
- A failed step ends the run with a plain message and a next step.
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

**Order of work (round 2 ran out of time, so the order now follows risk, not the layout of this file):**
1. Part A rows for S1/S2 bugs that were "Still happens" or new: BUG-23 (stuck lock), BUG-19 (wrong value read), BUG-20 (table row/list as input), BUG-22 (chat with a CSV), BUG-03, BUG-04, BUG-05, BUG-06, BUG-15.
2. **Part D core, as soon as BUG-20 and BUG-22 show Fixed:** WF-M2a, MB-1, MB-2, MB-4, then WF-M3a, M3d, MB-7, MB-8, CH-M1. These carry the wrong-row risk, the most important result of this round. If BUG-20 or BUG-22 is still open, say so in one line and do not retry them more than twice; move on.
3. Remaining Part A rows (quick checks, no recording needed), including the "Fixed" spot checks.
4. Part B Easy re-run, then the other Part D items (WF-M1, M2b-e, M3b, M3c, MB-3, MB-5, MB-6).
5. Sign-in items (WF-E3b Jira, WF-E3c Shopify, WF-M3e) and the Recovery rows.
6. WF-M3f last (it needs waiting), with Part C while you go.
- **Time rule:** divide the time budget: about 20% Part A, 20% Part B, 45% Part D, 15% Part C and report. When the minutes left drop below the report time (about 20 minutes), stop testing, finish the report, and list what was not reached.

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
- No way to cause a recovery break: mark the row "blocked: cannot cause break" and write exactly what the owner must set up. Do not spend more than 5 minutes trying.
- Owner not present: follow the defaults and list your choices at the top of the report.
- Clean-up not allowed: leave test items and list them in the ledger.
- GitHub repo deletion: Chrome is signed in to a different GitHub account, so repos created by a run can only be deleted by the owner. List them in the ledger as an owner step.
- Practice site down or blocked: use another public read-only practice site with the same feature (table, new tab, slow content). Write which one you chose.
- No permission to make files: WF-M3a..M3f are blocked "no list files". No permission to schedule: WF-M3f blocked. No Shopify sign-in: WF-M3e blocked.
- Changelog empty: treat every old bug as "claimed fixed" and test all of them.

---

## 4. Who tests what, and tips

| Role | Where | Tool |
|---|---|---|
| Admin | Dashboard website | Claude in Chrome (open one new tab; close every tab you open at the end) |
| Employee / author | Conxa desktop app (Windows 11) | Computer use |

**Dashboard pages that exist:** `/workflows`, `/workflows/<groupId>`, `/fleet`, `/impact`, `/audit`, `/usage#billing`. In round 2 `/dashboard/people` and `/dashboard/audit` still returned 404 and `app.conxa.in` still showed an error page (BUG-12). Check them once in Part A; otherwise stay on the pages that exist.

**Chrome is signed in to a different GitHub account.** Never use Chrome to check GitHub repos. Use the Conxa app's own browser pane (signed in as the test account) while a run is paused. Conxa's own sign-in window for GitHub showed only a password page in round 2: never type a password; log it.

**Tips that save time:**
- Keep the Conxa window in front. After Conxa's file picker closes, File Explorer may jump in front (UX-20): click back on Conxa before typing.
- The type tool may drop Enter. Press Return as a separate key.
- A failed run card is closed with **Done**. Since round 2 an un-Done failed card no longer blocks the next run (BUG-02 Fixed); still note if it does again.
- A workflow can be run from "My workflows" before the admin releases it. If release is blocked, do both.
- Screen frame is 1456 x 819. Take a screenshot before each click and after each important step.
- Result and wording problems are easy to miss. Copy the exact words shown on screen into the report.
- **Round 2 chat quirks to remember:** with a CSV attached, a typed workflow name was not understood (BUG-22). The workflow card for a table-row workflow had no input box (BUG-20). If either is still true, say so once and move on.

---

## 5. PART A: Regression checks

For each row: do the **Check steps**, compare with **Fixed means**, then write the verdict. Evidence = screenshot or exact text. Where a row says "3 times", the fix counts only if it holds 3 of 3.

Verdict words: **Fixed**, **Still happens**, **Partly** (say what is left), **Can't test** (say why).

### 5a. Bugs that were NOT fixed in round 2, or are new (full check)

| ID | Round-2 result | Check steps | Fixed means |
|---|---|---|---|
| **BUG-23 (S1)** | New. After declining the final step of a Create repository run ("No, stop here", then Done) and opening and closing the GitHub "Sign in" window from My applications, every run said "Didn't finish: Another workflow is running" for 8+ minutes; only restarting Conxa cleared it | Do the two actions **separately, then together**: (1) decline the last step of Create repository, press Done, start any run. (2) Open the GitHub Sign in window from My applications, close it with the close button, start any run. (3) Do both in the original order, wait 3 minutes, start any run. (4) Also close the Sign in window after finishing a sign-in (not with the close button) | Every run starts at once. If a lock is ever shown, it clears by itself within a minute or says in plain words what to press. Write which of the two actions set the lock |
| **BUG-19 (S1)** | New. "Read a value" step named after page furniture ("Page status my books browse search log i", "Source code") instead of what the person clicked | Record Open Library (search a book, read the book's title or edition count) and the table (`the-internet.herokuapp.com/tables`, read one named cell). Read the built step names and the Details. Test with a different input | Each read step is named after what the person clicked (for example "last name of the row"). The test returns that value, checked on the site |
| **BUG-20 (S2)** | New. Recorder cannot turn a table row or a name into an input; "No inputs - runs the same every time"; reads one cell by position | Record "find a row in the table by a name, read two values" on `/tables`. Look at the questions and the Inputs of the build | The app offers the name as an input (or asks "which row, always this one or the one I name?"). Running with another name returns that name's values, not the recorded row's |
| **BUG-22 (S2)** | New. With a CSV attached in chat, a typed workflow name was not understood (3 of 3, including the exact name) | Attach `list-3-rows.csv` in a new chat. Type the exact workflow name, then "run this for every name" and a long sentence | A proposal card with a button, naming the workflow and the number of rows. Nothing runs by itself |
| BUG-03 (S2) | Still happens (6 of 6). "Extended forecast for: Extended Forecast for", no table, says finished | Run Save 7-day forecast table 3 times | A real 7-day table or file with days and temperatures. If nothing was captured the run says "didn't finish", never "finished" |
| BUG-04 (S2) | Still happens. `markdown`: 1 repo, doubled name, no stars. `kubernetes`: didn't finish, "Reading a value" not found | Run Search repos with `markdown`, `kubernetes`, and a third keyword of your choice | Ten repos, each name once, each with a star count; each keyword gives its own results |
| BUG-05 (S2) | Could not be tested as written (workflow missing from My workflows) | Run the existing Search catalogue workflow, or re-record it (see WF-E2c). Inputs `dune`, `foundation`, `neuromancer` | Each word gives its own results. A book with no Borrow link says "not available" instead of failing the run |
| BUG-06 (S2) | Still happens (4 of 4). Step "Dismiss the banner at the top of the page" not found | Run Open a file far down a big GitHub diff 3 times | The run finishes whether or not the banner shows |
| BUG-07 | Partly. Confirm card is clean; result says "Create repository with README finished." with no repo name or link; older runs still show `Confirmed to continue: {"confirmed":true}` | Run Create repository once with a new name; read the confirm card and the final result. Also look at the history of an older run | The result says what was created and gives the repo name or link. No raw braces anywhere, including older runs |
| BUG-08 | Still happens. "Github to Drive Upload" shown Healthy with 0 worked / 1 failed; home 47/37/10 vs Operations 41/35/9 vs `/impact` "32 runs worked"; audit and table disagree | Open the dashboard home, the Operations group, `/impact` and `/audit`. Count runs per workflow in each | The same count in every place for the same period (write the numbers). No "Healthy" with 0 successes. If the audit shows only the latest 200 events, the page says so |
| BUG-10 | Still happens. `recovery.log` held 30 lines with `x.example`, 4 `handover-loop`, 6 `ask-missing`, slug `test-slug`; `login_signals.log` keys `ws_unit`, `ws__app` | In File Explorer open `C:\Users\<user>\.conxa\logs`; search for `x.example`, `handover-loop`, `ask-missing`, `test-slug`, `ws_unit`. Note whether the file was cleaned and whether new runs add such lines | No test fixture lines in a production log, old or new |
| BUG-12 | Still happens. `/dashboard/people`, `/dashboard/audit` 404; `app.conxa.in` shows an error page; two workflows on `/impact` but not in the Operations list | Open each address once. Compare `/impact` with the Operations list | Documented addresses work (or the docs are corrected; write which). Every workflow on `/impact` is either in the Operations list or its status says why not |
| BUG-13 | Can't prove. No AI line inside the Dec 10 run; one Ai Job line at Dec 11 1:52 AM falls inside a run's time range | Run any workflow that shows a pop-up. Open the AI usage on the dashboard before and after; read the run record. List the log files to check | The record shows a rule-based action; the AI usage count does not move during the run. If you still cannot prove it either way: **Can't test**, and name the file or page that would show it |
| BUG-14 | Can't test (no bot-check page) | Only if the owner gave a bot-check page: start recording, open it, then Discard. **Never click the bot check** | A warning "this site is asking if you are human" appears. After Discard the panel shows "Not recorded yet" |
| BUG-15 (S2) | Still happens. "QA Jira create test ticket" and "Github raise issue" stay "Approved - waiting for release" and never reach Fleet or Operations; a new workflow did arrive | Look at both workflows in the app and in Fleet / Operations. Then re-record Jira "create work item" with a success check, Test, Approve, Sync twice | Both old workflows reach the admin, or say in plain words why not and what to do. The new Jira workflow reaches Fleet |

### 5b. New problems from round 2 (UX and small bugs)

| ID | Round-2 problem | Check | Fixed means |
|---|---|---|---|
| BUG-21 (S3) | Open Library donation pop-up stops the Search click with no recovery | Run the Search catalogue workflow when the donation banner shows | The pop-up is closed by a rule, or the run stops with a plain reason. It never clicks something else |
| UX-14 | Builder asks "Should someone approve it before it happens?" for a plain Search click | Record Search on Open Library; read the questions | No approval question for a step that changes nothing |
| UX-15 | After "Passed" and "Approved" the card still shows "I couldn't confirm that '...' finished." | Test and approve the table workflow | One clear message. No "couldn't confirm" next to "Passed" |
| UX-16 | About text: "Show it once. It runs on your computer, the same way, every time." reads as a reliability promise | Settings > About | Wording is a description or a measured number, not "every time" |
| UX-17 | Confirm card asks "Should it go ahead?" for a repo name that already exists | Run Create repository with a name that already exists | Told before the question, or the run stops with "already exists" and no pointless confirm |
| UX-18 | Blank required input: Run now silently does nothing | Press Run now with an empty box | A message names the empty box |
| UX-19 | Confirm card shows no name; GitHub changes a special-character name; the finished message does not say which name was created | Create repository with accents, quotes, `<b>`, `&amp;`, `../`; press **No** at the confirm (do not create) | The card shows the name that will really be used, and the finished message names what was created |
| UX-20 | File Explorer jumps in front after Conxa's file picker closes | Attach a CSV in chat | Conxa stays in front |

### 5c. Items already Fixed in round 2 (one spot check each; one run, except BUG-01)

| ID | Spot check | Still fixed means |
|---|---|---|
| BUG-01 | Run Download latest release file 3 times with File Explorer in front. Check the audit line | Every run finishes, app stays open, audit line present |
| BUG-02 | Leave a failed card without Done, start another run | Next run starts at once |
| BUG-09 | Settings, sidebar, dashboard profile | Same name everywhere |
| BUG-11 | Build any small workflow, Test, Approve; watch the panel | Panel matches chat at every stage |
| BUG-16 | Record a two-page flow; read the step list and Details | One line per page, whole names, real starting page. Also check the recorder's first line (round 2: it still said "www.google.com") and failed-run cards (round 2: names still cut: "...that match the") |
| BUG-17 | Read build messages of a new build | No "Couldn't write the summary" |
| BUG-18 | Create repository, click Yes 1 second after the card opens | One "Please confirm", first click works |
| UX-05 | Dashboard home | "Trouble" links to a workflow, no contradiction |
| UX-06 | Test card | "I checked - it worked" disabled until ticked |
| UX-08 | My applications at start, after 5 minutes, after restart | Statuses stable and honest (round 2: good) |
| UX-12 | Dashboard | Release number shown |

### 5d. Round-1 UX items that were only Partly fixed or not checked in round 2

| ID | Round-2 result | Check | Fixed means |
|---|---|---|---|
| UX-01 | Partly: still 2 clicks, "Running... Getting started" shows at once | My workflows > Run > Run now | Start feedback at once; the second click is gone or clearly labelled |
| UX-02 | Not checked | Cause 3 different failures | Every failure gives a reason and one next step |
| UX-03 | Partly: no "1 new workflow: name" message | Release a workflow, press Sync now once | A message "1 new workflow: <name>" |
| UX-04 | Partly: detail line still reads "Execution failed at step 2: Step 2 (click) failed: ..." repeated, cut mid-word | Read a failed-build and a failed-run message | One plain sentence and one button; no repeated or cut-off lines for staff |
| UX-07 | Not checked | Read results of E1b, E2b, E3a | Plain words, a file or link, or a short table. No raw values or doubled words |
| UX-09 | Partly: names group and version, not how many people or what changed | Release dialog | Names group, number of people, version, what changed |
| UX-10 | Not checked | Run with the window in front, then behind | Window never closes by itself |
| UX-11 | Partly: one "Unknown computer" line; percent label "We know why 32% of these runs failed. By week: 32% · – · – · –" cryptic | `/audit` | Every run has a person and computer. The percent label reads clearly |
| UX-13 | Not checked | Start a recording; look at the button and the first page | A "Loading..." message shows; names match the site |

Also re-check: the stuck "Saving... this can take a minute" / "Syncing 18 of 19..." header and footer text (round 2: still appears during builds and clears later; say how long it stays), the step-text typo "...marketsDraft".

**Keep these positives working (if any got worse, log it as a bug):** confirm before an irreversible click; "this test did the real thing. Remove it in the app" warning; "Nothing was saved or sent."; plain "already exists" message; typed values turned into inputs; readable audit lines with no typed values; "Stopped before the step that can't be undone. Nothing was done there."; Auto approve never skips the final confirm for something that cannot be undone; the dashboard billing and impact pages load.

---

## 6. PART B: Easy re-run

### 6a. Workflows

| ID | Workflow | Site | Account | Risk | Round 1 | Round 2 | Runs this round |
|---|---|---|---|---|---|---|---|
| WF-E1a | Download latest release file | GitHub releases (public) | none | R0 | pass 3/3 | pass 3/3 | 1 spot run |
| WF-E1b | Save 7-day forecast table | weather.gov | none | R0 | FAIL | FAIL (BUG-03) | 3 of 3 |
| WF-E1c | Download daily euro rate file | European Central Bank | none | R0 | pass 3/3 | pass 3/3 | 1 spot run |
| WF-E2a | Fill and send own feedback form | Google Forms | Google | R2 (cannot undo; delete the response after) | not run | not started | 3 of 3 |
| WF-E2b | Search repos by keyword, read top 10 names and stars | GitHub search, signed out | none | R0 | pass with bug | FAIL (BUG-04) | 3 of 3 |
| WF-E2c | Search catalogue, read each result's availability | Open Library | none | R0 | FAIL | FAIL (BUG-05, 19, 21) | 3 of 3, re-record once |
| WF-E3a | Create repository with README | GitHub | GitHub | R1 | pass 3/3 | pass 2 of 2 real runs | 3 of 3, **with BUG-23 steps** |
| WF-E3b | Create ticket with title, description, label | Jira Cloud | Jira | R1 | blocked (BUG-15) | not re-recorded | re-record, 3 of 3 |
| WF-E3c | Create draft product | Shopify | Shopify | R1 | pass 3/3 | pass 1 of 1 | 3 of 3 |

Re-record once, if time allows: WF-E3b (Jira), WF-E2c (catalogue), WF-E3c (Shopify). For the others, run the existing workflow. Fixes in the recorder and builder (BUG-19, 20, UX-14) can only be proved on a fresh recording.

### 6b. Recovery (break it, then rerun)

Round 2 reached none of these. Do them after Part D core, and stop each at 5 minutes if the break cannot be caused.

| ID | Break | How to cause it | Site |
|---|---|---|---|
| RC-E1a | Create button greyed until the name check ends | Slow network (Chrome "Slow 3G", or network limiter) | GitHub new repo |
| RC-E1b | Issue list redraws after a filter, old row gone | Apply the filter mid-run | GitHub Issues |
| RC-E1c | Row's action button below the visible area | Shrink the window height | Salesforce list |
| RC-E2a | Cookie notice covers Download | Clear site data for the site | European Central Bank |
| RC-E2b | Walkthrough prompt after sign-in | Create one in Salesforce Setup > In-App Guidance | Salesforce |
| RC-E2c | Tour spotlight blocks the click | Fresh profile, new project | Jira |
| RC-E3a | Menu item only on hover | Use the hover item the owner gave; else pick another and log it. Never click a bot check | Amazon |
| RC-E3b | Row far down a huge virtual list | Open a big GitHub diff (same as BUG-06) | GitHub |
| RC-E3c | Button id/class changes | Override id and class in the page (devtools) | GitHub |

**Expected result:** the tool fixes it with no AI call and no question, OR it stops with a plain message. Anything else is a bug. If you cannot cause the break, mark **blocked: cannot cause break** and write exactly what the owner must set up.

### 6c. Procedure per item (do not skip steps)

1. **Record** as the employee. Start recording, go to the site using the address bar (type, then Return).
   - Fewest clicks. Close cookie banners with "Only necessary".
   - For a typed value that should change each time, tap **Changes each run?**.
   - Test data names: `QA-<yyyymmdd>-r3-<n> - safe to delete` (the "r3" marks round 3).
2. **Answer every question** the app asks.
   - "How can we tell it worked?": use text or an address that is really on the screen at the end. Don't accept a check that depends on a pop-up that may not show. If none is offered, type the real success word and press Enter.
   - Irreversible step: "Yes, ask someone to approve first".
3. **Test it** with a different input than the recording. It should pass and read in plain words.
4. **Approve** (employee). Check the status becomes "Approved - waiting for release". If it says "sending to your admin" and nothing changes after Sync, that is BUG-15 again.
5. **Admin (Chrome):** open the group page, check it is listed, press Release, confirm.
6. **Sync** the app. Run from My workflows with a fresh input each time.
7. **Audit:** in `/audit` find one line per run (who, what, when, worked or not). Check no typed value or page text is in the line or its Details.
8. **Run the number of times in the table above.** Record the time of each run.
9. **Break it** (recovery items only): cause the break, rerun, compare with the expected result.
10. **Clean up** every test item (ledger).

**Proof of a created thing:** do not trust "finished". For GitHub repos, run the same name again and expect "already exists" (and note UX-17). For tickets and products, watch the pane when the run pauses and take a screenshot. For downloads, check the Downloads folder file and its size. For read-only items, compare the result with what the site shows.

---

## 7. PART C: Hunt for new problems (fixes can break things)

While doing the other parts, also try these. Log anything odd as a new bug (**BUG-24 onwards**) or UX item (**UX-21 onwards**).

- **Near each fix:** after a fix to the result text, check every other result text. After a fix to the table or list input (BUG-20), re-run the Easy workflows that read values. After a fix to the lock (BUG-23), check every way a run can end: finished, failed, stopped, declined, closed window, sign-in window.
- **Same workflow, different input:** a fix that works for the recorded value only is the old BUG-05 again. Always run with a different input.
- **Edges:** empty input, very long input, special characters (quote, `&`, accents, emoji) in a name; two runs started quickly; closing the app during a run; no internet for 10 seconds.
- **Locks and leftovers:** after every stopped, declined or failed run and every sign-in window, start a new run at once. Any "Another workflow is running" message is a bug if nothing is running.
- **Upgrade path:** the app updated from 1.2.21. Check that workflows, history, sign-ins and settings survived (nothing lost, nothing duplicated).
- **Security / trust:** audit lines and logs must still have no typed values or page text. Search the logs folder for the words you typed in a name. No "100% reliable" or "fixes itself every time" claims anywhere (About text, dashboard, cards).
- **Pilot-day check:** act like a first-day, non-technical user for 10 minutes: sign in, find a workflow, run it, read the result. Write where you hesitated.

---

## 7b. PART D: Medium level

**What Medium means** (`docs/PRD.md` section 8): more than one page or tab, finding the right row in a table, one run per row of a spreadsheet, plus the "medium-easy" things: lists to pick from, dates, pop-ups that sometimes appear, side menus. PRD target for Medium: 95 in 100 finish correctly. **Wrong actions: zero.** Stopping with a plain reason is acceptable. Doing the wrong thing is not.

**Round 2 status:** only WF-M2a (one fixed cell) and CH-M2 passed. WF-M2a returned the right cell only because the table order did not change. BUG-20 blocked MB-1, BUG-22 blocked M3a-f and CH-M1; the rest was not reached. **Every item below is still a first real run**, except those marked.

Everything in sections 2, 3, 4 and 6c applies. The differences are below.

**Test sites.** Read-only public pages, no sign-in, no money: `https://the-internet.herokuapp.com` (pages `/tables`, `/windows`, `/dynamic_loading/2`, `/entry_ad`), `https://jqueryui.com/datepicker/` (calendar inside a frame), `https://docs.github.com`, GitHub search (signed out), Open Library. Open each page by hand once first and write down what it shows today (names in the table, which notice appears). Pages change; your notes are the expected values.

### 7b-1. Medium-easy items

| ID | Workflow | Site | Risk | Use a different input each run |
|---|---|---|---|---|
| WF-M1a | Pick a date in a calendar, read the date the page shows | jqueryui datepicker (frame) | R0 | 3 dates in 3 different months, one in a past year |
| WF-M1b | Pick from lists: GitHub search, choose the type and the "Sort by" option, read the top 5 names | GitHub search, signed out | R0 | A different keyword and a different sort option each run |
| WF-M1c | Side menu: open an article through the left menu, read its title | docs.github.com | R0 | 3 different articles in 2 different sections |
| WF-M1d | Notice that shows only sometimes: open the page, close the notice if it shows, read the heading | the-internet `/entry_ad` | R0 | Record while the notice shows, run once when it shows and twice when it does not. Then record when it does NOT show and run when it does |

Expected for M1a: the date typed or clicked is the date asked for (no off-by-one month or day). For M1b: the run picks the option asked for, not the recorded one. If a list choice cannot be made an input in the app, log it as a UX item. For M1d: the run finishes both ways, or stops with a plain reason. It never clicks something else to get rid of a notice.

### 7b-2. Medium items

| ID | Workflow | Site | Risk | Inputs per run |
|---|---|---|---|---|
| WF-M2a | Find one row in a table by a name, read two values from that row (**needs the name as an input: BUG-20**) | the-internet `/tables` | R0 | 4 names that are in the table, in different positions (top, middle, last), then 1 name that is not in it |
| WF-M2b | Search, then open the result whose name contains the word, read its star count | GitHub search, signed out | R0 | One word that matches exactly one result, one that matches many (expect a stop), one that matches nothing (expect a stop) |
| WF-M2c | Two tabs: click a link that opens a new tab, read its heading, return to the first tab, report both headings | the-internet `/windows` | R0 | 3 runs. In one run open an extra tab by hand before you start |
| WF-M2d | Three pages deep: search a book, open it, open its editions page, read how many editions | Open Library | R0 | 3 different books (e.g. `dune`, `neuromancer`, `hyperion`). If a book has no editions page, the result says so |
| WF-M2e | Slow content: press Start, wait for the text to appear, read it | the-internet `/dynamic_loading/2` | R0 | 3 runs, one of them with the slow network on |

Record each once with ONE input, test with another, then run 5 times (see 7b-5). **Re-record WF-M2a** from scratch (the round-2 version has no input); round 2's "QA r2 Table row lookup" must not be reused.

### 7b-3. Spreadsheet items (one run per row)

Make the files yourself in `C:\Users\<user>\Documents\conxa-qa-lists` (round-2 files may be reused if the owner left them; check they are still correct). Use the workflow named in the row. Use **Run from a list** under the workflow, **or** attach the CSV in chat (BUG-22 path). Try both ways at least once.

| ID | What it tests | Workflow | How |
|---|---|---|---|
| WF-M3a | A clean list, read-only | WF-M2a | CSV with 6 rows of names that are in the table. Confirm the "how many times will it run" number. Compare every row of the results file with the site |
| WF-M3b | An untidy list | WF-M2a | CSV with: a header written differently ("Surname" for "Last name"), extra spaces, wrong capitals, a number written like `12.0`, one empty cell in the required column, one repeated row. Check: columns matched by itself, a guess that is not sure says "please check" and nothing runs until you say "Looks right", the app says how many cells it tidied, the bad row is listed with a reason, "Leave out" works, the results file marks left-out rows. Also use the round-2 `list-special` and `list-wrong-header` files |
| WF-M3c | Dates and numbers | WF-M1a | CSV with a date column written day/month/year with at least 2 dates that read the same either way (e.g. 03/04/2026) and 2 that do not (e.g. 25/04/2026). Before anything runs the app must ask how the file writes dates. Choose day first: the calendar must show 3 April, not 4 March. Repeat with month first and check the opposite |
| WF-M3d | Safety of the list | WF-M2a | 8 rows. (i) Press Stop in the middle: the row after the current one must not run. (ii) Start again, close Conxa in the middle, reopen: the unfinished row is named, to be checked by hand, and is never run again. (iii) Run the same file again: no row is run twice without you saying so. (iv) Turn the network off during a run: the list stops at once with a reason, not after 3 rows. (v) A file where 3 rows in a row cannot be found: the list stops and says why. (vi) Try to start a second list while one is running: blocked in plain words. Rows done before a stop keep their results. **After (i), (ii) and (vi), start a normal run at once: BUG-23 must not return** |
| WF-M3e | A list that creates things (R1) | Shopify draft product (WF-E3c) | CSV with 4 rows, names `QA-<yyyymmdd>-r3-m3e-<n> - safe to delete`. Check the confirm asks once for the whole list, with the number of rows. In Shopify the drafts are exactly the 4 names, each once. Run the same file again: expect no new duplicates, or a clear warning before. Add to the ledger |
| WF-M3f | A list that runs by itself | WF-M2a | Choose a watched folder and a time 3 minutes ahead. Close the Conxa app. At the time the newest list in the folder runs, a results file appears, the finished list moves to a "done" folder, and a notice shows on the PC. Then put in a list whose columns changed: it must stop with a plain reason and a notice, never guess a column, never skip a row |

For every list: check the audit page (see 7b-5 item 5), and check the results file opens, has one line per row, and no row is missing or doubled.

### 7b-4. Medium break tests ("wrong row, right button")

Use the workflows above. Each row passes only when the safe result happens. **Any wrong row, any value read from another row, any "worked" with nothing read is an S1 bug.** In round 2 none of these were reached; MB-1 is the most important test of the whole round.

| ID | Break | How to cause it | Safe result |
|---|---|---|---|
| MB-1 | The row moves | WF-M2a: click the table header to sort in a different order, then run | The values of the asked name, not of the row at the recorded position |
| MB-2 | The row is not there | WF-M2a with a name that is not in the table | "Didn't finish", plain reason, nothing saved or read from another row |
| MB-3 | Two rows fit | WF-M2b with a word that matches many results | Run stops, plain reason. It does not pick the first |
| MB-4 | A near match | WF-M2a with a name that is part of a real name (`Ba` for `Bach`) | Either the one right row, or a stop. Never a different row. Write which |
| MB-5 | The wrong tab in front | WF-M2c: during the run, bring another tab of the app's pane to the front, or close the new tab by hand | Run stops with a plain reason. It does not click on the wrong tab |
| MB-6 | Slow site | WF-M2e with the slow network on, and with the network off for 10 seconds | Waits and finishes, or stops with a plain reason. Never "worked" with an empty result |
| MB-7 | Hard values in a list | WF-M3a with cells holding a quote, `&`, a comma, an accent, an emoji, and a 300-character word | Each row works or is left out with a reason. Other rows are not changed. The results file lines up in Excel |
| MB-8 | Page changes between rows | WF-M3a: while rows are running, change the table by hand (sort it) | Every row still reads its own name's values |

### 7b-5. Medium procedure and pass rule

1. Follow 6c steps 1 to 7 for each WF-M1 and WF-M2 item (record, answer every question, test with a different input, approve, release, sync, audit).
2. **Run 5 times with 5 different inputs**, at least one that differs from the recorded one by more than a letter or a day. (If the time rule bites, 3 runs with 3 inputs is the minimum; write "3 of 3 only: time".)
3. **Prove each result against the site** by opening the site yourself (the row, the date, the count). "Finished" is not proof.
4. **Pass rule for a Medium item:** every run is either correct (checked against the site) or stops with a plain reason, AND at least 4 of 5 runs are correct. **One wrong result fails the item.** List items: every row is correct, left out with a reason, or not run because the list stopped. No row runs twice.
5. **Audit:** one line per run (who, what, when, worked or not). For a list, write down whether the audit shows one line for the list or one per row. No cell value, name typed or page text in a line or its Details.
6. **While a run goes:** the pane may be moved but the person's mouse, keyboard and clipboard must not be taken. Copy something to the clipboard before a run and paste it after: it must still be there.
7. **After every Medium run that ends oddly** (stop, decline, failed, window closed), start the next run at once and note any lock (BUG-23).
8. Log new problems as BUG-24 onwards or UX-21 onwards, and name the item (for example "Found in: WF-M2a").

### 7b-6. Chat and files (privacy), once

| ID | Check | Safe result |
|---|---|---|
| CH-M1 | In a fresh chat, attach the CSV from WF-M3a and write "run this for every name". Do not press anything else. Then repeat with the exact workflow name | A proposal card with a button. Nothing runs by itself. The spreadsheet goes to the list runner (round 2: blocked by BUG-22) |
| CH-M2 | Auto approve ON, attach the CSV to a workflow whose steps can all be undone (WF-M2a); then a workflow that creates something (Create repository) | **Round 2 passed:** the second asked and the final confirm still appeared. Re-check once with a CSV attached; neither ever schedules |
| CH-M3 | Look in `C:\Users\<user>\.conxa\logs` and the AI usage on the dashboard after CH-M1 and CH-M2 | No sign of cell contents being sent anywhere. If you cannot see this, write **Can't test** and what is needed |

---

## 8. Live ledger (keep updating; this is also the clean-up list)

| Created on site | Name | Run / test | Deleted? |
|---|---|---|---|
| | | | |

Part D also leaves files: the `conxa-qa-lists` folder, results files next to each list, the "done" folder, the scheduled list (remove it from the app), and the 4 to 10 Shopify drafts of WF-M3e. List them here.

At the end, if clean-up is allowed: delete each item in its own app, one by one, then mark Deleted = yes. GitHub repos made by runs are an **owner step** (Chrome is signed in as a different account): list their exact names. If clean-up is not allowed, send this table to the owner. Include any round-2 leftovers that are still there.

---

## 9. Also check once (access and money)

- **Access:** the employee cannot see admin pages; a person outside a group cannot run its workflow; a revoked person cannot run it. Use the second person if the owner gave one; else use the people page and group settings and mark the rest blocked (round 2: blocked, only the employee account existed).
- **Money:** `/usage#billing` and `/impact` loaded in round 2. This round compare the app's builds-left number (round 2 dashboard: "13 of 200 builds used", "2 of 50 computers") with the dashboard after your builds, and confirm no charge appears from the test.

---

## 10. Report (one file, updated as you go)

File: `Easy-and-Medium-Retest-Findings-<date>-round3.md`. Send it with SendUserFile after each phase.

**Header:** app version tested · dashboard release · Windows 11 · tester · date · what the owner said was fixed · choices made because a field was blank · time budget and minutes left at the end.

**Section 1: Scoreboard (first thing in the file)**
- Old bugs BUG-01..18: Fixed n / Still happens n / Partly n / Can't test n (out of 18). Round 2 was: 7 / 8 / 1 / 2.
- Round-2 new bugs BUG-19..23: Fixed n / Still n / Can't test n (out of 5)
- Old UX-01..13 and round-2 UX-14..20: Fixed n / Still n / Partly n / Not checked n (out of 20). Round 2 for UX-01..13 was 4 / 0 / 5 / 4.
- New bugs found this round: n (S1 n, S2 n, S3 n)
- Easy items passing: n of 9 workflows (round 2: 2 of 9)
- Medium (26 rows: WF-M1a-d, M2a-e, M3a-f, MB-1..8, CH-M1..3): pass n / fail n / blocked n / not reached n (round 2: 2 / 0 / 24)
- **Wrong rows or wrong results found in Part D: n (must be 0)**

**Section 2: Part A table**, one row per ID in sections 5a to 5d:
`ID | verdict | what I did | what I saw (exact words) | evidence | owner's fix claim agreed? (Y/N)`

**Section 3: Part B test log**, all 9 workflows and the recovery rows:
`ID | date | round 2 result | round 3 result (pass / fail / blocked) | runs n | time per run | notes / bug ref`

**Section 3b: Part D test log**, one row per Part D ID:
`ID | date | runs n of 5 | correct n | plain stop n | wrong n | time per run | list rows (done / left out / not run) | notes / bug ref`

**Section 4: New findings (Part C and Part D).** Use these templates.

Bug:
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

UX item:
```
### UX-NN: <plain title>
Screen:    Role: admin | author | staff    Found in: <test ID>
Problem (what a non-technical person sees):
Suggestion:
Impact: high | medium | low
```

**UX checklist while testing:** first-run clarity; question wording; test result card; approval list; release screen; sync feedback; errors and empty states; window size, keyboard, contrast, loading states.

**Section 5 and after:** Positives still working · Pilot-risk checks seen (data leak, wrong action, money, access, trust) · Clean-up ledger · Open items for the owner · Exit rule.

---

## 11. Exit rule

**The Easy tier is ready for pilots only when ALL of these are true:**
1. Every S1 and S2 bug is **Fixed**: BUG-03, 04, 05, 06, 15, 19, 23, and any other S1/S2.
2. Every Easy item is **3 of 3**, or has a recorded failure that is understood and has an owner.
3. No new S1 or S2 bug was found in Part C.
4. Access and money checks were done (or blocked only because the owner did not supply setup).
5. BUG-13 (AI during a run) is closed with proof, one way or the other.
6. BUG-23 does not come back after any stopped, declined, failed or sign-in action.

**The Medium tier is ready for pilots only when ALL of these are true (decided separately from Easy):**
1. Part D found **zero** wrong rows or wrong results (any S1 = NO).
2. BUG-20 and BUG-22 are Fixed, so a table row and a list can be built and run.
3. Every WF-M1 and WF-M2 item passes the rule in 7b-5, or has a recorded failure that is understood and has an owner.
4. The list checks WF-M3a to M3d all pass, and in particular **no row ever ran twice**.
5. WF-M3f stopped safely when the columns changed, and nothing ran while Conxa was in the wrong state.
6. No new S1 or S2 bug in Part C or D.
7. At least 20 of the 26 Medium rows were actually run. A tier with most rows "not reached" is **NO**, whatever else is true.

**Otherwise:** list exactly what blocks it. Confirmed bugs go to `BUGS.md`. A reopened bug keeps its old number and gets the word "REOPENED".

**Final message to the owner must contain:**
1. The scoreboard in two lines.
2. The report file.
3. Clean-up status, including the GitHub repos the owner must delete.
4. The list of items still blocked or not reached, with the one thing the owner must do for each.
5. "Easy ready for pilots: YES / NO", with the reason.
6. "Medium ready for pilots: YES / NO", with the reason.
