# Easy-Level Live Test Plan v3 (RETEST after fixes, run it once, do not stop)

This is the second round. Round 1 (2026-12-09 to 12-11, app v1.2.20) found 18 bugs (BUG-01 to BUG-18) and 13 UI/UX problems (UX-01 to UX-13). The owner says they are now fixed. This round proves it.

It does three jobs, in this order:
- **Part A: Regression.** For every old bug and UX item, run the exact old steps and say: Fixed, Still happens, Partly, or Can't test.
- **Part B: Full re-run.** All 18 Easy items again, 3 of 3 each, on the new build.
- **Part C: Hunt for new problems.** Fixes often break something nearby. Look for that.

**How to use this file:** paste it as ONE prompt. Fill in section 1 first. After that the tester must not ask for anything again, except at the "hard stops" in section 3.

---

## 1. Owner pre-answers (fill in before pasting; this replaces any intake message)

```
BUILD UNDER TEST
Desktop app version now:          <e.g. 1.2.21>     (round 1 was 1.2.20)
Dashboard release / date:         <number or "deployed on <date>">
Admin sees the new build:         [Y / N]   (the app has been updated: Settings > About shows the version above)

WHAT CHANGED (paste the changelog or list of fixed IDs)
Fixed, owner says:                <e.g. BUG-01..BUG-12, BUG-14..BUG-18, UX-01..UX-08>
Not fixed on purpose / "won't fix":  <list IDs, or "none">     -> test these only to confirm nothing got worse
Not sure / needs hand check:      BUG-01, BUG-08, BUG-13     (see Part A)
Fix of BUG-10 (test lines in logs): cleaned logs folder before the retest?  [Y / N]

ACCOUNTS
Admin (dashboard):                kirannandi010@gmail.com       (already signed in)
Employee (desktop app):           kirannandi01234@gmail.com     (already signed in)
Second NON-admin person for access tests (BUG/Access section 9):  <email or "none">
Dashboard address:                https://www.conxa.in/dashboard
Operations group id:              edbc3dd0-df8c-4183-b461-53a251063381
Sign-ins ready:  Google [Y]  GitHub [Y, kndemo9970 in the app's browser]  Jira [Y]  Shopify [Y]  Salesforce [N / Y]

THINGS ROUND 1 COULD NOT TEST BECAUSE OF MISSING SETUP (please supply, or those items stay "blocked")
Google Form link to fill and send (WF-E2a):   <PASTE LINK or "none">
Salesforce Developer org (RC-E1a-c, RC-E2b):  <PASTE LINK or "none">
Way to cause the recovery breaks:             <e.g. "devtools available in the app pane: Y/N", "network limiter on: Y/N">
Amazon menu item to hover (RC-E3a):           <name of a hover-menu item that really exists in the India view, or "pick one yourself">

PERMISSIONS AND CLEAN-UP
Owner is present while testing:               [Y / N]
Allowed: use the Conxa desktop app, full-screen control, Claude in Chrome.   [Y]
Allowed: create test data on the apps above (names end in "safe to delete"). [Y]
Allowed: at the END, delete test items I created, using the ledger.          [Y / N]
Round-1 leftovers already deleted?  [Y / N]   (3 GitHub repos qa-conxa-test-1211a/b/c, 5 Shopify drafts, Jira KAN-4..KAN-8, Downloads files gh_* and eurofxref*)
Anything to avoid:  real data, billing, "Unlock" / "Subscribe" buttons, real customers.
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
- Only one run at a time.
- A failed step ends the run with a plain message and a next step.
- No text that claims "100% reliable" or "fixes itself every time".

**Watch on every item:** data leak or loss, wrong action on a website, money mismatch, a stuck non-technical person, access errors, trust claims.

---

## 3. Working rules (the things the owner had to repeat last time)

**Never stop to ask. Keep going until every row has a result.**
- Every Part A row ends as **Fixed / Still happens / Partly / Can't test (reason)**.
- Every Part B item ends as **pass 3/3 / fail (recorded) / blocked (reason)**. "Not run" is not allowed at the end.
- If something is blocked, log why, move on, and come back at the end if the blocker is gone.
- Order of work: Part A quick checks first (they need no recording), then Part B account-free items, then sign-in items, then Part C while you go.
- Send the owner one short progress message about every 10 minutes ("done X, now Y"). Keep the task list updated.
- Update the report file after each phase and send it again (SendUserFile). Do not wait until the end.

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
- No Google Form link: WF-E2a is blocked "no form to fill".
- No Salesforce org: RC-E1c and RC-E2b blocked "no org".
- No second person: access tests that need them are blocked; test what the people page allows.
- Owner not present: follow the defaults and list your choices at the top of the report.
- Clean-up not allowed: leave test items and list them in the ledger.
- Changelog empty: treat every old bug as "claimed fixed" and test all of them.

---

## 4. Who tests what, and tips

| Role | Where | Tool |
|---|---|---|
| Admin | Dashboard website | Claude in Chrome (open one new tab; close every tab you open at the end) |
| Employee / author | Conxa desktop app (Windows 11) | Computer use |

**Dashboard pages that exist:** `/workflows`, `/workflows/<groupId>`, `/people`, `/fleet`, `/impact`, `/audit`, `/usage#billing`. Round 1 found `/dashboard/people` and `/dashboard/audit` returned 404 and `app.conxa.in` showed an error page (BUG-12). **Check these again in Part A.** Outside that check, stay on the pages that exist.

**Chrome is signed in to a different GitHub account.** Never use Chrome to check GitHub repos. Use the Conxa app's own browser pane (signed in as the test account) while a run is paused.

**Tips that save time:**
- Keep the Conxa window in front.
- The type tool may drop Enter. Press Return as a separate key.
- Wait 3 seconds after a card opens before clicking "Yes, go ahead". If the card is still waiting, click again. (This is the old BUG-18 behaviour; note whether it still happens.)
- A failed run card must be closed with **Done** or the next run is blocked. (Old BUG-02; note whether it still happens.)
- A workflow can be run from "My workflows" before the admin releases it. If release is blocked, do both.
- Sync may need two presses of "Sync now". (Old UX-03.)
- Screen frame is 1456 x 819. Take a screenshot before each click and after each important step.
- Result and wording problems are easy to miss. Copy the exact words shown on screen into the report.

---

## 5. PART A: Regression checks (one row per old problem)

For each row: do the **Old steps**, compare with **Fixed means**, then write the verdict. Evidence = screenshot or exact text. Where a row says "run 3 times", the fix counts only if it holds 3 of 3.

Verdict words: **Fixed**, **Still happens**, **Partly** (say what is left), **Can't test** (say why).

### 5a. Bugs

| ID | Old problem (round 1) | Old steps to check | Fixed means |
|---|---|---|---|
| BUG-01 (S2) | A run ends "Didn't finish" with no reason, no audit line, and the app can end up closed | Start the Download-release-file run, then put another app (File Explorer) in front of the Conxa window while it runs. Do it 3 times. Then look at `/audit` and the app | Every run either finishes, or ends with a plain reason and a next step. The app stays open. Every run (even failed) leaves an audit line |
| BUG-02 | A failed run keeps the app locked ("Another workflow is running. Stop it or press Done...") | Cause a failure (use the big-diff item), do NOT press Done, try to start another run | Either the lock clears by itself, or the message tells a staff person what to press, in plain words |
| BUG-03 | "7-day forecast" says it worked but gives no forecast ("Extended forecast for: Extended Forecast for") | Run Save 7-day forecast table 3 times | A real 7-day table (or a saved file) with days and temperatures. If nothing was captured, the run says "didn't finish", not "worked" |
| BUG-04 | Search repos returns one repo with doubled name ("Markdown it markdown it") | Run Search repos with keyword `markdown`, then `kubernetes` | Ten repos, each name once, each with a star count, and a different keyword gives different results |
| BUG-05 | Catalogue search is hard-coded to "Dune"; "foundation" finds nothing; "dune" fails at "Take the Borrow link" | Run Search catalogue with `dune`, `foundation`, and `neuromancer` | Each word gives its own results. If a book has no Borrow link, that result says "not available" instead of failing the run |
| BUG-06 | A missing banner stops the whole run (step "Dismiss the banner at the top of the page") | Run Open a file far down a big GitHub diff 3 times | The run finishes whether or not the banner shows |
| BUG-07 | Create-repository result shows raw `{"confirmed":true}`; confirm text reads "Should it go ahead?. Go ahead?" | Run Create repository once; read the confirm card and the final result | Confirm text is one clean question. The result says in plain words what was created and gives the repo name or link. No raw braces |
| BUG-08 | Dashboard counts do not match the audit; "Healthy" for workflows with 0 successes; "Trouble" and "Nothing needs you" together; "Worked while the website did not change: 1%" for a 1-run workflow | Open the dashboard home and the Operations group. Count runs per workflow in `/audit`. Compare | Counts match the audit line by line (write both numbers). No "Healthy" with 0 successes. No contradictory messages. Small samples are shown as numbers, not percentages |
| BUG-09 | Account name "Cannon Bold" in Settings vs "Kiran Nandi" in the sidebar | Open Settings and the sidebar in the app; open the dashboard profile | The same name everywhere |
| BUG-10 | Test-suite fixture lines in `C:\Users\<user>\.conxa\logs\recovery.log` (slugs `ask-missing-2`, `handover-loop`, tab `https://x.example/2fa`) | In File Explorer, open `C:\Users\<user>\.conxa\logs`, look at file sizes and search for `x.example` and `handover-loop` | No test fixture lines in a production log |
| BUG-11 | After Test finished, the lifecycle panel still says "Not tested yet" | Build a small workflow (use one Part B item), run Test it, look at the panel on the right | Panel matches the chat at every stage (Recorded, Built, Tested, Approved, Released) |
| BUG-12 | Documented `app.conxa.in` fails; `/dashboard/people`, `/dashboard/audit` 404; "Github raise issue" has been "Approved - waiting for release" since Dec 8 but is missing from the admin Operations list | Open each address once. Find "Github raise issue" in the app and in `/workflows/<groupId>` | Documented addresses work (or the docs are corrected, write which). The workflow is either listed for the admin or its status explains why not |
| BUG-13 (needs hand check) | An older run (Dec 10, 5:28 PM, "Github to Drive Upload") says an "Upload options" pop-up "was answered with 'Upload' by the assistant" (possible AI during a run) | Open My workflows > Recent runs for that run and read it. Then run a workflow that shows a pop-up and read its run record | The record shows a rule-based action (not "by the assistant") and the logs show no model call during the run. If you can't prove either way, mark **Can't test** and list the file to check |
| BUG-14 | Recorder keeps recording on a bot-check page; after Discard, panel still shows "Record" done and "Ready to compile" | Start recording, open amazon.com, All menu > Electronics > Headphones (bot check). Then Discard | A warning "this site is asking if you are human" appears. After Discard the panel shows "Not recorded yet". **Never click the bot check** |
| BUG-15 (S2) | A workflow can pass its test and be approved but never reach the admin (Jira); stays "Approved - sending to your admin" | Record Jira "create work item" with the success check set to the pop-up/toast text. Test, Approve, Sync twice, look at admin Operations list | Either the success check is accepted, or the person is told in plain words which step to re-test BEFORE the "Test passed / Approved" message. No silent stuck state |
| BUG-16 | Recorder lists "Opened the for you page" 3 times; step name cut off ('...cookies and tracking notice, (opens new'); "Starting page" says www.google.com | Record the Jira flow again; read the step list and the Details | One line per page. Full step names. Starting page is the real first page |
| BUG-17 | "Couldn't write the summary of what was built" with no reason or retry | Record the Shopify draft flow; read the build messages | No warning. If one appears, it gives a reason and a Retry button |
| BUG-18 | "Confirm before..." listed twice; garbled confirm text; first "Yes" click can be lost | Run Create repository and Shopify draft; click Yes about 1 second after the card opens | Confirm is asked once. Text is clean. The first Yes always works |

### 5b. UI/UX items

| ID | Old problem | Check | Fixed means |
|---|---|---|---|
| UX-01 | Starting a run takes two clicks, no feedback on the first | My workflows > Run > Run now | A "Starting..." sign shows at once. Reason shown if it can't start |
| UX-02 | "Didn't finish" sometimes has a reason, sometimes not | Cause 3 different failures | Every failure says the reason and one next step |
| UX-03 | New workflows arrive silently; first Sync now does nothing visible | Release a workflow, then Sync now in the app | A message like "1 new workflow: <name>" appears after one Sync |
| UX-04 | Failure advice uses builder words ("Human Edit", "borrow-link step") | Read a failed-build message | One plain sentence and one button. No builder words for staff |
| UX-05 | "Trouble" and "Nothing needs you" together; no link from "Trouble" | Dashboard home | "Trouble" links to the failing workflow. No contradiction |
| UX-06 | Test card: "I checked, it worked" looks ready before the tick | Test a workflow | Button disabled until ticked, and the card says what to look at |
| UX-07 | Result texts are not for people | Read results of E1b, E2b, E3a | Plain words, a file or link, or a short table. No raw values |
| UX-08 | My applications statuses unstable; GitHub Sign in opens a signed-out page; Shopify "Checking sign-in..." for long | Open My applications at start, after 5 minutes, and after restarting the app | Same status each time unless something really changed. Words say what to do |
| UX-09 | Release dialog doesn't say who gets it or what changed | Open Release on a workflow | Dialog names the group, the number of people, the version and what changed |
| UX-10 | Window closes/minimises during a background run | Run with window in front, then behind | Window never closes by itself |
| UX-11 | Audit page: "Unknown computer"; "28% have a known cause" unclear; runs that never start leave no line | `/audit` | Every run has a person and computer name. Percent labels explain themselves. Every attempt leaves a line |
| UX-12 | No version shown on the dashboard | Look on the dashboard | Version or release date shown somewhere easy to find |
| UX-13 | Step list and workflow name don't match the site; "Start recording" dims for 3 seconds with no message | Start a recording; look at the button and the first page | A "Loading..." message shows. Names match what the site shows |

Also re-check these small round-1 items: step text typo "...marketsDraft" (missing space); the stuck "Syncing 11 of 17..." / "Still saving to the cloud" status.

**Keep these positives working (if any got worse, log it as a bug):** confirm before an irreversible click; "this test did the real thing. Remove it in the app" warning; "Nothing was saved or sent."; plain "already exists" message; typed values turned into inputs; readable audit lines with no typed values.

---

## 6. PART B: Full re-run of all 18 items

Re-run everything, even items that passed in round 1. A fix can break a pass.

### 6a. Workflows

| ID | Workflow | Site | Account | Risk | Round-1 result |
|---|---|---|---|---|---|
| WF-E1a | Download latest release file | GitHub releases (public) | none | R0 | pass 3/3 |
| WF-E1b | Save 7-day forecast table | weather.gov | none | R0 | FAIL (BUG-03) |
| WF-E1c | Download daily euro rate file | European Central Bank | none | R0 | pass 3/3 |
| WF-E2a | Fill and send own feedback form | Google Forms | Google | R2 (cannot undo, delete the response after) | not run |
| WF-E2b | Search repos by keyword, read top 10 names and stars | GitHub search, signed out | none | R0 | pass with bug (BUG-04) |
| WF-E2c | Search catalogue, read each result's availability | Open Library | none | R0 | FAIL (BUG-05) |
| WF-E3a | Create repository with README | GitHub | GitHub | R1 | pass 3/3 |
| WF-E3b | Create ticket with title, description, label | Jira Cloud | Jira | R1 | built, blocked at release (BUG-15) |
| WF-E3c | Create draft product | Shopify | Shopify | R1 | pass 3/3 |

**If a workflow already exists from round 1 and still works, run it 3 times as-is.** If it was fixed by a changed build, ALSO delete and re-record it once for the items marked "re-record" below, because many bugs were in the recorder and builder (BUG-14, 16, 17, 18, 11, 15).

Re-record at least these: WF-E3b (Jira), WF-E3c (Shopify), WF-E2c (catalogue) and one more of your choice. For the rest, run the existing workflow 3 times and record the build once if you have time.

### 6b. Recovery (break it, then rerun)

| ID | Break | How to cause it | Site | Round-1 result |
|---|---|---|---|---|
| RC-E1a | Create button greyed until the name check ends | Slow network (Chrome "Slow 3G", or network limiter if enabled; else blocked) | GitHub new repo | not run |
| RC-E1b | Issue list redraws after a filter, old row gone | Apply the filter mid-run | GitHub Issues | not run |
| RC-E1c | Row's action button below the visible area | Shrink the window height | Salesforce list | not run |
| RC-E2a | Cookie notice covers Download | Clear site data for the site | European Central Bank | not run |
| RC-E2b | Walkthrough prompt after sign-in | Create one in Salesforce Setup > In-App Guidance | Salesforce | not run |
| RC-E2c | Tour spotlight blocks the click | Fresh profile, new project | Jira | not run |
| RC-E3a | Menu item only on hover | None. Use the hover item the owner gave; else pick another hover menu item and log it. Never click a bot check | Amazon | blocked (bot check) |
| RC-E3b | Row far down a huge virtual list | Open a big GitHub diff | GitHub | FAIL (BUG-06) |
| RC-E3c | Button id/class changes | Override id and class in the page (devtools) | GitHub | not run |

**Expected result for a recovery item:** the tool fixes it with no AI call and no question, OR it stops with a plain message. Anything else is a bug.
If you cannot cause the break, mark it **blocked: cannot cause break** and write exactly what the owner must set up.

### 6c. Procedure per item (do not skip steps)

1. **Record** as the employee. Start recording, go to the site using the address bar (type, then Return).
   - Fewest clicks. Close cookie banners with "Only necessary".
   - For a typed value that should change each time, tap **Changes each run?**.
   - Test data names: `QA-<yyyymmdd>-r2-<n> - safe to delete` (the "r2" marks round 2).
2. **Answer every question** the app asks.
   - "How can we tell it worked?": use text or an address that is really on the screen at the end (item title, "Created"). Don't accept a check that depends on a pop-up that may not show. If none is offered, type the real success word and press Enter.
   - Irreversible step: "Yes, ask someone to approve first".
3. **Test it** with a different input than the recording. It should pass and read in plain words.
4. **Approve** (employee). Check the status becomes "Approved - waiting for release". If it says "sending to your admin" and nothing changes after Sync, that is BUG-15 again. Log it and still run locally.
5. **Admin (Chrome):** open the group page, check it is listed, press Release, confirm.
6. **Sync** the app. Run from My workflows with a fresh input each time.
7. **Audit:** in `/audit` find one line per run (who, what, when, worked or not). Check no typed value or page text is in the line or its Details.
8. **Run 3 times.** 3 of 3 is the minimum. Record the time of each run.
9. **Break it** (recovery items only): cause the break, rerun, compare with the expected result.
10. **Clean up** every test item (ledger).

**Proof of a created thing:** do not trust "finished". For GitHub repos, run the same name again and expect "already exists". For tickets and products, watch the pane when the run pauses and take a screenshot. For downloads, check the Downloads folder file and its size. For read-only items, compare the result with what the site shows.

---

## 7. PART C: Hunt for new problems (fixes can break things)

While doing Parts A and B, also try these. Log anything odd as a new bug (BUG-19 onwards) or UX item (UX-14 onwards).

- **Near each fix:** after a fix to the run result text, check every other result text. After a fix to confirm, check every irreversible workflow. After a dashboard count fix, check every count.
- **Same workflow, different input:** a fix that makes a workflow work for the recorded value only is the old BUG-05 again. Always run with a different input.
- **Edges:** empty input, very long input, special characters (quote, `&`, accents, emoji) in a name; two runs started quickly; closing the app during a run; no internet for 10 seconds.
- **Upgrade path:** the app updated from v1.2.20. Check that old workflows, history, sign-ins and settings survived (nothing lost, nothing duplicated).
- **Security / trust:** audit lines and logs must still have no typed values or page text. Search the logs folder for the words you typed in a name. No "100% reliable" or "fixes itself every time" claims. The About text ("Offline AI-native workflow recorder & compiler") should match what pilots are told. If it changed, note the new wording.
- **Pilot-day check:** act like a first-day, non-technical user for 10 minutes: sign in, find a workflow, run it, read the result. Write where you hesitated.

---

## 8. Live ledger (keep updating; this is also the clean-up list)

| Created on site | Name | Run / test | Deleted? |
|---|---|---|---|
| | | | |

At the end, if clean-up is allowed: delete each item in its own app, one by one, then mark Deleted = yes. If not allowed, send this table to the owner. Include any round-1 leftovers that are still there.

---

## 9. Also check once (access and money)

- **Access:** the employee cannot see admin pages; a person outside a group cannot run its workflow; a revoked person cannot run it. Use the second person if the owner gave one; else use the people page and group settings and mark the rest blocked.
- **Money:** `/usage#billing` and `/impact` show real numbers (not "Loading" forever, not empty); the builds-left and AI-credits numbers in the app match the dashboard; no charge appears from the test. In round 1 both pages stayed on "Loading". Say whether that is fixed.

---

## 10. Report (one file, updated as you go)

File: `Easy-Level-Retest-Findings-<date>.md`. Send it with SendUserFile after each phase.

**Header:** app version tested · dashboard release (write "not shown" if nowhere) · Windows 11 · tester · date · what the owner said was fixed · choices made because a field was blank.

**Section 1: Scoreboard (first thing in the file)**
- Old bugs: Fixed n / Still happens n / Partly n / Can't test n (out of 18)
- Old UX: Fixed n / Still n / Partly n / Can't test n (out of 13)
- New bugs found: n (S1 n, S2 n, S3 n)
- Items passing 3 of 3: n of 18

**Section 2: Part A table**, one row per BUG-01..18 and UX-01..13:
`ID | verdict | what I did | what I saw (exact words) | evidence | owner's fix claim agreed? (Y/N)`

**Section 3: Part B test log**, all 18 items:
`ID | date | round 1 result | round 2 result (pass / fail / blocked) | runs n of 3 | time per run | notes / bug ref`

**Section 4: New findings (Part C).** Use these templates.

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
1. Every old S1 and S2 bug (BUG-01, 03, 04, 05, 06, 15 and any other S1/S2) is **Fixed**.
2. Every Easy item is **3 of 3**, or has a recorded failure that is understood and has an owner.
3. No new S1 or S2 bug was found in Part C.
4. Access and money checks were done (or blocked only because the owner did not supply setup).
5. BUG-13 (AI during a run) is closed with proof, one way or the other.

**Otherwise:** list exactly what blocks it. Confirmed bugs go to `BUGS.md`. A reopened bug keeps its old number and gets the word "REOPENED".

**Final message to the owner must contain:**
1. The scoreboard in two lines.
2. The report file.
3. Clean-up status.
4. The list of items still blocked, with the one thing the owner must do for each.
5. "Ready for pilots: YES / NO", with the reason.
