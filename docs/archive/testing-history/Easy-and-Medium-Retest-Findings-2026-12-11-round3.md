# Conxa Easy and Medium Retest, Round 3 (live report, updated as I go)

**App version tested:** 1.2.22 (Settings > About) · **Dashboard release:** not yet read · **OS:** Windows 11 · **Tester:** Claude · **Date:** 2026-12-11 (started 14:13 IST)
**Owner's fixed list:** not supplied (section 1 was left blank), so every old bug is treated as "claimed fixed" and tested.
**Choices made because fields were blank:**
- Owner is partly present: the mouse was moved by hand twice, which blocked background control for a few minutes.
- Google Form: I will build my own in Chrome (not reached yet).
- Salesforce rows are blocked (no org). Second-person access tests are blocked (no second account).
- Clean-up is allowed. GitHub repos created by runs are listed as an owner step.
- No time budget was given. I follow the plan's order of work.

## 1. Scoreboard (interim, recounted at the end)

Final counts, from the evidence below.

| Group | Fixed | Still happens | Partly fixed | Not checked / blocked |
|---|---|---|---|---|
| BUG-01..18 (18) | 0 | BUG-03, 04, 06 | BUG-01 (1 of 3 runs, then blocked by BUG-25), BUG-16 | 13 not checked |
| BUG-19..23 (5) | BUG-20 (one value per row) | | BUG-22, BUG-23 | BUG-19, 21 not checked |
| UX-01..20 (20) | UX-20 looks fixed | UX-16 | UX-01, 13, 15, 18, 19 | 13 not checked |
| New bugs found | BUG-24 to BUG-28 (5), UX-21, UX-22 | | | |
| Easy workflows passing | Download daily euro rate file, Jira (E3b), Shopify (E3c) = 3 | Save 7-day forecast table (false "finished"), Search repos, Open a file far down a diff (banner not found) | | Download latest release file and Create repository blocked by GitHub sign-in; Google Form, other Easy rows not reached |
| Medium rows passing | WF-M2a, WF-M2e, WF-M3b, MB-2, MB-4, MB-7, CH-M1, CH-M2 = 8 | WF-M3a (no values in results, BUG-26), WF-M3f (schedules broken, BUG-28) | MB-1/MB-8, WF-M3d | WF-M1a to M1d, M2b to M2d, M3c, M3e, MB-3, 5, 6, CH-M3 not reached |
| **Wrong rows or wrong results in Part D** | **0** | | | |

**Easy ready for pilots: NO.** A run that reads nothing still says "finished" (BUG-03, 3 of 3) and the dashboard counts it as worked; BUG-04 and BUG-06 still fail; a public GitHub page asks for sign-in (BUG-25); one run hung (BUG-24); schedules are broken (BUG-28).
**Medium ready for pilots: NO.** Good news: in about 40 table and list rows, nothing ever picked a wrong row, every unfindable value stopped with a plain reason, and the list stopped itself after 3 failures in a row. But list runs return no values (BUG-26), scheduled runs fail (BUG-28), and 14 of the 26 rows were not reached.

## 2. Part A results so far

| ID | Verdict | What I did | What I saw | Evidence |
|---|---|---|---|---|
| UX-16 | Still happens | Settings > About | "Show it once. It runs on your computer, the same way, every time." | Screenshot, About, v1.2.22 |
| UX-18 | Partly fixed | Opened Create repository card with the box empty | Run now is greyed with "Fill in repository name to run it." Not a message after pressing | Screenshot |
| UX-19 | Partly fixed | Create repository confirm card | "This run uses — repository name: qa-20261211-r3-1-safe-to-delete". Special-character names not tested | Screenshot |
| UX-01 | Partly | Run on a no-input workflow, then a workflow with an input | No-input: one click starts it. With an input: one extra Run now click, and the first click often misses | Screenshots |
| UX-15 | Partly | After approval | Card says the "couldn't confirm" notes no longer apply, but the chat message still says "I couldn't confirm everything…" | Screenshot |
| UX-20 | Looks fixed | Used the file picker | Conxa stayed in front after the picker closed | Observed |
| UX-13 | Partly | Watched header during builds | "Saving… this can take a minute" showed during builds and cleared after about 2 to 3 minutes | Observed |
| BUG-03 | **Still happens, 3 of 3** | Ran Save 7-day forecast table three times | "Save 7-day forecast table finished. Extended forecast for: Extended Forecast for". No table, but it says finished | Chat screenshots |
| BUG-04 | **Still happens** | Ran Search repos and read top names with markdown, kubernetes, terraform | markdown: one repo, doubled name "Markdown it markdown it: markdown-it/markdown-it", no stars. kubernetes and terraform: "Didn't finish … What this step needs to click or fill wasn't found on the page." The step name is still cut off ("…that match the") | Screenshots |
| BUG-06 | **Still happens, 3 of 3** | Ran the banner workflow | "Dismiss the banner at the top of the page" not found | Screenshots |
| BUG-16 | Partly fixed | Details panel and recorder | Details now shows the real start page. Recorder's first line still says www.google.com and failed-run card names are still cut off | Screenshots |
| BUG-20 | **Fixed for one value per row** | Re-recorded "QA r3 Table row email" | Builder asks "Should it always read the row with 'Frank'?" and offers "the row for a name I type each time". Jason → jdoe@hotmail.com (not the recorded Bach row). Real runs: Tim → tconway@earthlink.net, Frank → fbach@yahoo.com, John → jsmith@gmail.com, jason (lowercase) → jdoe@hotmail.com. All correct. A second value from the same row breaks (BUG-27) | Chat screenshots |
| BUG-22 | Partly fixed | Attached CSV and typed only the exact workflow name | Card "I can run … for you. list-4-names.csv [Run for every row]". With Ask for approval ON nothing ran until I pressed it. With Auto approve ON the list ran by itself. The card does not say the row count (the list screen does: "4 rows" and "This runs … 4 times, one after another"). "run this for every name" → "I did not catch which workflow you mean" (safe). "Run <name> for every name in this file" is still not understood | Screenshots |
| BUG-23 | Partly fixed | See section 4 | Run starts at once after a declined last step. A later run still wedged (BUG-24). After closing Conxa mid-list, a normal run started at once and finished | Screenshots |

## 3. Part D results so far

**WF-M2a (find a row by name):** 5 correct, 2 plain stops, 0 wrong.
- Correct: Jason, Tim, Frank, John, jason (lowercase). Each matched its own row, in any position.
- MB-2 (name not in table, "Zelda"): "Didn't finish … One of the values given for this test isn't one this step can use." Safe, but a real run says "for this test".
- MB-4 (partial name "Fra"): stopped the same way. It never picked a different row. Exact match only.
- MB-1 / MB-8 (reordered table): the page cannot be re-sorted mid-run from here. Partly covered by running the first, middle and last rows correctly.

**WF-M3a (list of 4 names):** all 4 rows ran and finished. See BUG-26 for what the results file contains.

**WF-M3d (Stop / close / rerun), partly done:**
- "Stop after this row": pressed during row 2; the list stopped after the row it was on. Screen said "3 of 4 finished, 1 still to run" and offered "Run 1 row".
- Closed Conxa during row 4. On reopening: "3 of 4 finished. Check by hand, Conxa closed while running row 4. It will not be run again." Good. It does not repeat a row that may have half run.
- Rerun of the same file: needs "Start this list over", so nothing runs twice by accident.
- BUG-23 check after the close: a normal single run (Tim) started at once and finished with tconway@earthlink.net.

**CH-M1 / CH-M2:** with Ask for approval ON, nothing runs until "Run for every row" is pressed and then "Run 4 rows". With Auto approve ON, the list runs on its own. Both are what the setting says.

**WF-M3b (untidy list: spaces, capitals, blank row, repeated name): passes.** 5 rows run (blank row skipped), `  john ` and `FRANK` matched, repeated Jason ran twice with no warning. All 5 "finished". No wrong rows.

**MB-7 (hard values: quotes, comma, &, accent, emoji, 300-letter word): passes, no wrong row.** 8 rows counted correctly (a quoted comma stayed one value). John and Tim finished. The 6 others stopped with "No row shows "<value>" on the page." (value quoted back correctly). After 3 failures in a row the list stopped itself: "Stopped: 3 rows in a row did not finish. Something may be wrong for all of them." Re-running the rest finished the other rows the same way. Wording in the results file is technical: "Execution failed at step 2: Step 2 (extract) failed: …" (UX-22).

**Dashboard checks (Chrome, release 6b078a5):**
- Operations list for QA r3 Table row email: 27 runs, 19 worked, 8 failed. That matches what I did (2 plain stops + 6 hard values = 8). Count is right.
- Audit has one Run Ok / Run Failed line per run with the person, and 4 lines for the release (Release Started, Release, Stable Channel Changed, Release Succeeded). No values appear in the audit. Good.
- Missing: list rows have no "Run Started" lines; the run I cut off by closing the app (3:01 PM) stays "Running" forever and has no stop line.
- Failed runs read "Stopped at step 1, "A step"" (the app says step 2). Steps are called "Step 1", "Step 2". "How started" is "—" for every run.
- Fleet: nothing waiting after the release.
- Impact: "75 runs worked" counts runs like Save 7-day forecast table that read nothing (BUG-03). Header says $8, the Operations row says $9.
- Usage: "Company plan, renews Jan 7, 2027" at the top, but the Billing box says "Active plan: Trial". 17 of 200 builds used.
- Save 7-day forecast table shows Healthy with 15 of 15 worked on the dashboard, even though every run returned no table. The dashboard repeats the false success.
- Overview for QA r3 Table row email says "Element moved: 38 fixed by rules", but the run page says "Finished without needing any repairs" and "Steps repaired 0". The page being read is a plain static table, so 38 "element moved" repairs does not add up (needs a developer look).
- Release dialog says "v1.0.0" while the run page says "v0.1.0".

**Part B re-runs:**
- WF-E3c Shopify draft: passes. Asked once before saving, created one draft "QA-20261211-r3-2 - safe to delete". Final message is only "finished" (does not say what was made).
- WF-E3b Jira: passes. Created one task "QA-20261211-r3-3 - safe to delete" in project KAN after one confirm. Final message is only "finished".
- Download daily euro rate file: passes (saved eurofxref (6).zip), and it ran straight after a stopped GitHub sign-in (BUG-23 sign-in case passes).
- Download latest release file: asked for GitHub sign-in again (BUG-25, 2 of 2). I did not type anything. Stop worked and said "Not signed in. You stopped this run before it started."

## 4. New findings

### BUG-24: A run hangs at "Getting started..." and Stop does not work
Severity: S1 · Area: app / runtime · Found in: BUG-23 check, Save 7-day forecast table · New
Steps:
1. Start Create repository with README. The app's browser asks for a GitHub sign-in. Stop the run, press Done.
2. Run Download latest release file. It asks for GitHub sign-in too, the sign-in completes, the run finishes.
3. Run Create repository again, reach the final confirm, choose "No, stop here", press Done.
4. Start Save 7-day forecast table.
Expected: it starts, finishes or says why not.
Actual: stays at "Getting started..." for about 5 minutes. Stop shows "Stop did not reach the run yet. Press Stop again in a moment." five times in 4 minutes. Closing and reopening Conxa cleared it.
Repeats: 1 of 1. Same family as BUG-23.

### BUG-25 (possible, needs repeat): Download latest release file asks for GitHub sign-in on a public page
Severity: S2 · New. Run paused with "Waiting for you: sign in to Github in the window on the right." for a public releases page. After the sign-in completed, the file downloaded. Repeats: 1 of 1.

### BUG-26: List run says "finished" but the results file has no values read
Severity: S1/S2 (worked with nothing read) · Area: lists · Found in: WF-M3a · New
Steps: attach list-4-names.csv (John, Frank, Jason, Tim), run "QA r3 Table row email" for every row.
Expected: the results file shows the email read for each name (the single runs do: jsmith@gmail.com etc.).
Actual: `list-4-names - results.csv` has the columns "Row name, Conxa result, Conxa details". Each row says `finished` and "Done, please check. URL: https://the-internet.herokuapp.com/tables". No email value is stored. Someone running a list cannot get the answers back.
Repeats: 2 of 2 (once with Auto approve, once with Ask for approval, one row stopped early shows "not run").

Update: BUG-25 repeated, 2 of 2 (the second time the GitHub sign-in page showed with a Google and Apple option; I did not use them).

### BUG-27: A workflow that reads two values from one row cannot be built
Severity: S2 · Area: builder · Found in: BUG-20 re-record · New
Actual: for a two-value recording, the second input question fails with the raw message "Could not make that value an input: literal_not_found". The "4 quick questions" count also grows to 6 then 7 while answering (UX).
Workaround: a one-value workflow builds fine.

### BUG-28: Schedules do not work (raw internal error)
Severity: S1 · Area: schedule · Found in: WF-M3f attempt · New
Steps: Schedule > New schedule > workflow QA r3 Table row email, row name Frank, every day at 15:23, Save. Close Conxa, wait past 15:23, reopen.
Expected: the lookup ran, or the page says plainly why it did not.
Actual: the schedule row says "Didn't finish" with no reason and no result. Pressing "Run now" on the schedule shows the raw text "Internal error: Something unexpected went wrong. (_schedulerStore(...).listSync is not a function)". The error banner stays on the page after the schedule is removed. The schedule row also does not show the row name it will use.
Repeats: 2 of 2 (scheduled run and Run now).
Not tested: a scheduled list with a watched folder (I could not create a new folder through the file dialog; using your list folder would have moved your CSVs).

### UX-21: A run on a bad row name says "for this test"
In a real run, the stop reads "One of the values given for this test isn't one this step can use." The word "test" is wrong, and it does not say which value or what to try.

### UX-22: Results file and dashboard use technical words
"Execution failed at step 2: Step 2 (extract) failed" in the list results file, "Stopped at step 1, "A step"" and "Step 1 / Step 2" on the dashboard. A manager cannot tell what broke.

**WF-M2e (page that loads late): passes.** Recorded /dynamic_loading/2 (click Start, wait, read the text). Test and a real run both returned "Hello world: Hello World!". One builder note: I answered "stop and report if it never appears", and the builder replied it could not add that ("No change could be prepared for this. Use Human Edit"). Honest, but the question offered something it could not do. The recorder still says "www.google.com" as the starting page and names the first step "Opened the 2 page" (BUG-16 still partly there). After Approve, the chat still says "I couldn't confirm everything" (UX-15 still partly there).

**Other positives:** a "Recent runs" list on My workflows shows each run's saved value. The Builder shows "Approved · released" after Sync for the workflow I released. A closed-mid-row list tells the person to check by hand.

## 5. Not reached yet
Create repository to the end and the other GitHub rows (GitHub is not signed in, and I do not type passwords), Google Form, RC rows, WF-M3c/e/f, remaining Medium recordings, log folder checks (BUG-10; File Explorer is click-only).

## 6. Clean-up ledger

| Created | Name | Run / test | Deleted? |
|---|---|---|---|
| Downloads folder | gh_2.106.1_checksums (4).txt | BUG-01 spot run | no |
| Conxa workflows | QA r3 Table row lookup (never finished), QA r3 Table row email | BUG-20 | no |
| PC folder Documents\conxa-qa-lists | list-4-names.csv, list-untidy.csv, list-hard-values.csv, list-4-names - results.csv | list tests | no |
| Shopify | draft product QA-20261211-r3-2 - safe to delete | WF-E3c | no (owner to delete) |
| Jira (KAN) | task QA-20261211-r3-3 - safe to delete | WF-E3b | no (owner to delete) |
| Conxa dashboard | released QA r3 Table row email to Operations | release test | no |
| GitHub | none created this round | BUG-23 | n/a. Round-2 leftover repos are still on kndemo9970 (owner to delete) |
| Conxa workflow | QA r3 Dynamic loading (approved, not released) | WF-M2e | no |
| Conxa schedule | QA r3 Table row email at 15:23 | WF-M3f | removed |
| Chat setting | "Ask for approval" was turned ON for tests | tests | restored to Auto approve |
| Browser tabs | one Chrome tab opened for the dashboard | | closed |
