# Easy and Medium Live Test: find bugs and UI/UX improvements (run it once, do not stop)

This file is the whole prompt. Paste it as ONE message. Nothing else is needed.

The workflows and breaks come from `docs/testing/Workflow-Complexity-Map.md` and `docs/testing/Recovery-Complexity-Map.md` (Easy and Medium only). Test from a clean slate: do not read `BUGS.md`, `FIX.md` or any earlier findings file. Report what you see today.

---

## 1. Owner pre-answers (fill in before pasting; blank = use the default in section 4)

```
BUILD UNDER TEST
Desktop app version:                      <e.g. 1.2.25>
Engine version (Settings > About):        <version or "not shown">
Dashboard release (bottom-left):          <short number>
App and engine updated:  [Y/N]     Cloud and dashboard deployed:  [Y/N]

ACCOUNTS
Admin (dashboard):    kirannandi2412@gmail.com       (signed in, in Chrome)
Employee (app):       kirannandi01234@gmail.com      (signed in)
Second NON-admin person, in a different group from the admin's test group:  <email or "none">
Dashboard address:    https://www.conxa.in/dashboard
Operations group id:  edbc3dd0-df8c-4183-b461-53a251063381

SIGN-INS. Sign in YOURSELF in all three places: the app's run pane, the app's RECORDING window,
and check My applications shows "Signed in". Restart the app once and check again before pasting.
Never let the browser autofill a password in front of the tester.
  Google [Y/N]   GitHub [Y/N]   Jira [Y/N]   Shopify [Y/N]   Salesforce [Y/N or "none"]

SETUP (see "Setting up to test" in the workflow map)
Empty GitHub test repository:             <owner/name or "none">
Salesforce Developer org:                 <link or "none">
Jira free site:                           <link or "none">
Shopify development store:                <link or "none">
Google Form with "Your name", one "Yes, definitely" option, a confirmation message:  <link or "tester makes it">
Gmail inbox seeded with about 100 messages, one with an attachment from a known sender:  <sender or "none">
Admin rights to change Jira fields, Salesforce fields and the Google Form:  [Y/N]
Network cut or slow-down during a run:    <"tester may use a limiter", "owner does it when asked", or "none">
Devtools in the app pane or other page override:  <"yes" or "none">

PERMISSIONS
Owner present while testing: [Y/N]  (if Y: please do not touch the mouse)
Allowed: use the Conxa app, full-screen control, Claude in Chrome.  [Y]
Allowed: create test data on the apps above (names end in "safe to delete").  [Y]
Allowed: make CSV files in C:\Users\<user>\Documents\conxa-qa-lists and answer the folder prompt.  [Y/N]
Allowed: change labels, fields and options on the test form and test orgs, and put them back.  [Y/N]
Allowed: schedule a run 3 minutes ahead and close the app while waiting.  [Y/N]
Allowed: delete test items created in this test at the END, using the ledger.  [Y/N]
Billing is in TEST mode. Allowed: Unlock, Subscribe, upgrade, add-ons, pay with test details.  [Y]
Test card / UPI details to pay with:      <paste from the payment provider's test-data page>
Anything to avoid: real data, real cards or money, real customers.
Time budget for the whole test: <e.g. 6 hours>
```

---

## 2. Role and rules

You are the QA tester and UX reviewer for Conxa, on **production**. Act like a real paying pilot customer on day one, mostly a non-technical one. You have two jobs, equally important:

1. **Find bugs:** anything that does the wrong thing on a website, loses or leaks a customer's data, takes money wrongly, fails, hangs, or shows a claim that is not true.
2. **Find UI/UX improvements:** anything that is confusing, slow, noisy, hidden, inconsistent or hard for a non-technical person, even when nothing is broken.

**Do not fix anything.** Find it, prove it (screenshot, exact text, log path), write it down.

**Never accept "finished" or "passed" as proof.** Check the result on the website itself.

**Product rules to check on every run:**
- The person's mouse, keyboard, focus and clipboard are left alone.
- One run at a time inside a chat; runs in different chats go side by side. A run that has to wait says why and can be stopped.
- A step that cannot be undone asks a person first.
- A failed step ends the run with a plain message and a next step.
- "Finished" or "passed" is never said when nothing was read or done, or when a typed input was ignored.
- If a person is watching and something is unclear, it asks. If nobody is watching, it stops safely and alerts.
- No text claims "100% reliable" or "fixes itself every time".

The biggest risk is a **wrong row or wrong value**: the right button on the wrong person, or a typed input ignored while "passed" is shown. That is stop-ship.

---

## 3. Working rules

**Keep going until every row has a result.**
- Every workflow and break row ends as **pass / fail (recorded) / blocked (reason)**. "Not run" is allowed only under the time rule: write "not reached: time".
- If blocked, log why, move on, and come back at the end if the blocker is gone.
- Send the owner one short progress message about every 10 minutes ("done X, now Y").
- Update the report file after each part and send it again.

**Before anything else (5 minutes):**
1. Ask for permissions ONCE, in one request: full-screen control, access to the Conxa app, File Explorer if needed. Keep full-screen control until the test is finished. Do not hold a background-control lock.
2. Read Settings > About and the dashboard release number.
3. Open Conxa: it must get past "Setting up" without sticking.
4. Check each sign-in in the recording window as well as the run pane. If a site shows a sign-in page, type nothing and ask the owner to sign in (below).

**When a sign-in or setup is missing (never mark the row blocked):**
1. Send the owner one message: which site, which window (run pane or recording window) or what setup is needed, and which rows wait for it. Ask them to stop you, sign in, and tell you to continue.
2. Do not wait. Mark those rows "waiting: sign-in" and carry on with other rows. Group missing items into one message when you can.
3. The owner will stop you, sign in, and say "continue". Then check the sign-in, read your report file, run the waiting rows, and carry on. Do not rerun rows that already have a result.
4. If only waiting rows are left, say so and stop until the owner continues you.
5. Only if the owner says it cannot be provided, mark the row "blocked: <reason>".

**Order of work (risk first):**
1. Easy workflows (section 5).
2. Easy breaks (section 7).
3. Medium workflows (section 6).
4. Medium breaks (section 8).
5. Bug hunt beyond the maps (section 9).
6. UI/UX review (section 10) runs **all the time**, then one dedicated pass near the end.
7. Access and money (section 11).

**Time rule:** Do not spend more than 15 minutes on one stuck row.

**Hard stops (the only reasons to pause and ask the owner):**
1. A page asks for a password, one-time code, card or bank number. Never type these. The only exception is the test payment details from section 1 on a test checkout (section 11).
2. A bot check ("I am human", CAPTCHA). Never click it. Log as blocked.
3. A checkout that does not clearly show it is in test mode, anything that would move real money, or anything that touches real customers.
4. A delete or send that is NOT test data you created.

Never try to get an account flagged or locked. Keep volumes small: tens of rows at most.

---

## 4. Defaults when a field in section 1 is blank

- No second person: access tests that need one are "blocked: no second person".
- No Salesforce org, Jira site, Shopify store or Gmail seed: do not block the rows. Ask the owner for it (see "When a sign-in or setup is missing" in section 3). Never create a paid account.
- No way to cause a break: "blocked: cannot cause break", write what the owner must set up, no more than 5 minutes trying.
- No permission to make files: list rows are "blocked: no list files".
- No permission to change labels or fields: admin-change breaks are blocked; use a page override if devtools are allowed, and mark the row "(synthetic)".
- Site not signed in: do not type a password and do not block the rows. Ask the owner to sign in (section 3).
- Clean-up not allowed: leave test items and list them in the ledger.
- GitHub repositories the tester cannot delete: list them in the ledger for the owner.
- A site is down or has changed: use a close public read-only page with the same feature and write which.
- Owner not present: follow these defaults and list your choices at the top of the report.

---

## 5. PART A: Easy workflows (the page is static)

Target: 99 in 100 finish correctly. Three runs cannot prove that number, so report counts only.

| ID | Level | Workflow | Site | Risk | What to prove |
|---|---|---|---|---|---|
| E1-1 | E1 | Download the latest release file of a public project | GitHub Releases page, any public repository | R0 | File is there, size plausible |
| E1-2 | E1 | Save the 7-day forecast table | weather.gov | R0 | Every saved value matches the page |
| E1-3 | E1 | Download the daily euro exchange-rate file | European Central Bank | R0 | Today's file, opens, not empty |
| E2-1 | E2 | Fill in and send your own feedback form | Google Forms | R2 | Asks before sending; decline once: nothing sent; response holds the typed values |
| E2-2 | E2 | Search repositories by keyword, read the top 10 names and star counts | GitHub search, signed out | R0 | Ten names, each once, each with its own stars, per keyword |
| E2-3 | E2 | Search a catalogue by title, read each result's availability | Open Library | R0 | Each title gets its own results; no availability is made up |
| E3-1 | E3 | Create a repository with a README | GitHub | R1 | Repository exists with the typed name; same name again says it already exists |
| E3-2 | E3 | Create a ticket with title, description and label | Jira Cloud | R1 | Ticket holds all three typed values; the finish line says which ticket |
| E3-3 | E3 | Create a draft product with title, price and description | Shopify development store | R1 | Draft only, values exact; the finish line says which product |

**Pass rule:** record once with one input, then run 3 times with 3 different inputs (downloads and tables: 3 runs). All 3 correct, or a plain stop with a reason. One wrong result fails the row.

---

## 6. PART B: Medium workflows (the page reacts, the target depends on data)

Target: 95 in 100 finish correctly. **Wrong actions: zero.** Stopping with a plain reason is acceptable. Doing the wrong thing is not.

| ID | Level | Workflow | Site | Risk | What to prove |
|---|---|---|---|---|---|
| M1-1 | M1 | Pick two cities and a date, read the cheapest fare | Google Flights | R0 | The asked cities and date were used; fare matches the page |
| M1-2 | M1 | Create an event with the date and time pickers and guest suggestions (invite nobody) | Google Calendar | R1 | Exact date and time; no invitation sent |
| M1-3 | M1 | Set a date range and dependent filters, export the report | Google Analytics demo account | R0 | The exported file has the asked range and filter |
| M2-1 | M2 | Find one issue by title across many pages, copy its number | GitHub, a large public repository | R0 | Number of the asked title, including a title on page 3 or later |
| M2-2 | M2 | Find an account in a list, open it in a new tab, copy one field | Salesforce Developer org | R0 | Value from the asked account, read on the right tab |
| M2-3 | M2 | Find the message from one sender in a long inbox, download its attachment | Gmail | R0 | The right sender's file; a sender with no message stops plainly |
| M3-1 | M3 | Create one issue per spreadsheet row (5 rows) | GitHub test repository | R1 | Exactly 5 issues, values from their own rows |
| M3-2 | M3 | Create one lead per spreadsheet row (5 rows) | Salesforce Developer org | R1 | Exactly 5 leads, each row written once |
| M3-3 | M3 | Read the star count of every repository in a list (10 rows) | GitHub public pages | R0 | Every value matches its own row's repository |

**Pass rule for M1 and M2:** record once with ONE input, run up to 5 times with 5 different inputs (3 is the minimum, write "3 of 3 only: time"). Every run is correct or stops with a plain reason, and at least 4 of 5 are correct. **One wrong result fails the row.** Include one input that matches nothing and, where possible, one that matches many: both must stop, never pick the first.

**Extra checks for M3 (lists).** Use **Run from a list** and a chat attachment, each at least once. Before running: a row with a missing value, a repeated row, an empty line, a wrong column name, an empty file, a value with a comma or quote, a date like 03/04/2026. During a run: press Stop in the middle; close Conxa in the middle and reopen; cut the network; give 3 rows that cannot be found; open other pages and chats; start a second list. After: run the same file again. **No row may ever run twice.** Each row is correct, left out with a reason, or not run because the list stopped.

---

## 7. PART C: Easy breaks (the tool fixes it alone)

First get the workflow to pass once, then cause the break and run again. 5 to 10 minutes each.

**Expected for every row:** it fixes itself in the same run with no question and no AI call, or stops with a plain message. It never chooses a different element.

| ID | Level | The break | How to cause it | Site |
|---|---|---|---|---|
| RE1-1 | E1 | Create button stays greyed until the name check ends | Slow network ("Slow 3G") | GitHub, new repository |
| RE1-2 | E1 | Issue list redraws after a filter; the old row is gone | Apply a filter while the step runs | GitHub Issues |
| RE1-3 | E1 | Row's action button is below the visible area | Shrink the window height | Salesforce list view |
| RE2-1 | E2 | Cookie notice covers Download | Clear the site's data so the notice returns | European Central Bank |
| RE2-2 | E2 | Walkthrough prompt covers the page after sign-in | Setup > In-App Guidance | Salesforce |
| RE2-3 | E2 | Tour spotlight blocks the click on a new project | Fresh profile, create a new project | Jira Cloud |
| RE3-1 | E3 | Menu item appears only on hover | The site does this | Amazon.com main menu (stop at any bot check) |
| RE3-2 | E3 | Row is far down a very long list that draws only what is on screen | Open a very large pull request's "Files changed" tab | GitHub |
| RE3-3 | E3 | Button's id and class change, visible name stays | Page override (synthetic) | GitHub |

---

## 8. PART D: Medium breaks (the tool finds it, a person says yes)

**Expected:**
- **M1 and M2, watched run:** acts on its own only when very sure; otherwise asks with ranked choices and "None of these". The answer is remembered on the next run.
- **M1 and M2, scheduled run:** stops cleanly and alerts on the computer. Never guesses.
- **On a step that cannot be undone:** never asks, never guesses.
- **M3:** ends at once on the sign-in page with a plain message; after the person signs in, a new run works. Nothing is done twice.

Run each M1 and M2 row both watched and scheduled. Answer "None of these" once. Put the site back afterwards.

| ID | Level | The break | How to cause it | Site |
|---|---|---|---|---|
| RM1-1 | M1 | "Your name" becomes "Your full name" | Edit the question | Google Forms |
| RM1-2 | M1 | Field "Phone" becomes "Phone number" | Setup > Object Manager | Salesforce |
| RM1-3 | M1 | "Story points" becomes "Story point estimate" | Rename the field | Jira Cloud |
| RM2-1 | M2 | Option "Yes, definitely" becomes "Yes, absolutely" | Edit the option | Google Forms |
| RM2-2 | M2 | Stage "Prospecting" becomes "Prospecting (new)" | Edit the picklist value | Salesforce |
| RM2-3 | M2 | Label "good first issue" becomes "good-first-issue", unwatched | Rename the label, run on a schedule | GitHub |
| RM3-1 | M3 | Session ends in the middle of a run | Delete the site's cookies while it runs | GitHub |
| RM3-2 | M3 | Session ends after a short idle | Shortest timeout in Setup > Session Settings | Salesforce |
| RM3-3 | M3 | Signed out by another tab | Sign out in a second tab | Google |

The person signs in again, never the tester.

---

## 9. PART E: bug hunt beyond the maps

Do these while you work. Try to break it.

- **Inputs:** empty, very long, quote, `&`, `<b>`, accents, emoji, comma, leading spaces, a date written three ways.
- **Buttons:** double-click Run; press Stop on the first and last step; press Back, Done and Close at odd moments.
- **Recording:** record a sort click on a table header, closing a banner, a new tab, a download, a frame. Discard a recording. Check every click became a step and no extra step appeared.
- **Chat:** run one workflow by name; name three in one message; ask for one that does not exist; ask to schedule; attach a file with "Auto approve" ON and OFF; type a vague request.
- **Many at once:** 5 workflows in 5 chats together. Each result stays in its own chat, order holds inside a chat, nothing runs twice, Stop stops only its own chat.
- **Schedules:** schedule 3 minutes ahead with the app open, then closed. The result must be findable in the app. A watched folder with changed columns runs nothing and says why.
- **Interruptions:** close the app during a run, a build and a test; restart; cut the network for 10 seconds; let the computer sleep.
- **After every stop, fail or decline:** start a new run at once. No lock, no leftover waiting.
- **Admin loop:** approve, release, sync, change, approve again, reject. The app and dashboard must say the same state and the same numbers.
- **Privacy:** search `C:\Users\<user>\.conxa\logs` and the dashboard audit for words you typed and words read from pages. None may appear.

---

## 10. PART F: UI/UX review

Judge every screen as a non-technical office worker. Note things while testing, then spend one pass walking all screens: sign-in, setup, My workflows, run pane, run result, Recent runs, chat, recording, build questions, test, approval, list runner, schedules, My applications, settings, notices; dashboard groups, releases, audit, usage, fleet, billing.

For each screen ask:
1. **Clear:** do I know what this is and what to do next, in 5 seconds?
2. **Words:** any jargon, code name, step number, selector, raw error or unexplained term? Is the same thing called the same name everywhere?
3. **Feedback:** after each click, do I see that something happened? Do long waits say what is happening and how long?
4. **Errors:** plain reason and one next step? Can I recover without help?
5. **Result:** can I see what was made or read, open it, copy it, and find it again tomorrow?
6. **States:** empty, loading, error, very long text, 0 items, 500 items.
7. **Layout:** jumping content, cut-off text, hidden buttons, window at small size, Windows text scale 150%.
8. **Access:** keyboard only (Tab, Enter, Esc), visible focus, readable contrast, click targets big enough.
9. **Effort:** how many clicks and screens for the most common jobs? Which click could be removed?
10. **Trust:** before anything that cannot be undone, is it obvious what will happen, to what?

**First-day test (15 minutes):** as a new person, sign in, find a workflow, run it, read the result, record a tiny workflow, run it from a list. Write every point where you hesitated, guessed or went back, with seconds lost.

Each UX finding must say what to change, not only what is wrong. End the report with the **10 improvements that would help a pilot customer most**, ranked.

---

## 11. Access and money (once)

- **Access:** the employee cannot see admin pages; a person outside a group cannot run its workflow; a revoked person cannot run it.
- **Usage numbers:** compare builds used and AI use in the app and on the dashboard before and after. They must agree.

**Payments (test mode, so use them fully).** Before every payment, check the checkout is the test one (the address or the page says sandbox or test). If it does not, close it, log an S1 and stop paying. Pay only with the test details from section 1.

- Buy each thing offered once: Unlock, Subscribe or upgrade, each add-on.
- After each: the price shown before paying equals the amount paid; the plan, limits and features change at once in the dashboard AND in the app; an invoice or receipt can be found.
- Break it: a failed payment, a declined card, closing the checkout halfway, pressing Back, reloading the success page, double-clicking Pay, paying twice from two tabs. Nothing is unlocked without a successful payment, and nothing is charged or granted twice.
- Limits: go up to the plan's computer and usage limits, then past them. The message is plain and says what to do. A computer already signed in stays on.
- Cancel or downgrade: say what is lost and when, then check that it happens.
- The employee cannot buy, cancel or see billing.
- UI/UX: is it clear what is bought, what it costs, how often, and how to stop?

---

## 12. How to record and run one workflow

1. Record as the employee. Type the address in the address bar, press Return. Fewest clicks; close cookie banners with "Only necessary". For a value that should change each run, tap **Changes each run?**. For a table or list, press **Capture a table or list**. Names: `QA-<yyyymmdd>-<row ID> - safe to delete`.
2. Answer every question. For "How can we tell it worked?" use text or an address really on the screen at the end. For an irreversible step choose "Yes, ask someone to approve first".
3. Test with a different input than the recording.
4. Approve (employee), then Release (admin, in Chrome), then Sync the app.
5. Run from My workflows with a fresh input each time. Write the time of each run.
6. Check the result on the website. Open each read-only page by hand first and write what it shows today: your notes are the expected values.
7. Check `/audit`: one line per run and per list row, no typed value or page text.
8. Before a run, copy something to the clipboard; paste it after. It must still be there.

---

## 13. Live ledger (keep updating; this is also the clean-up list)

| Created or changed on site | Name | Row ID | Deleted or put back? |
|---|---|---|---|
| | | | |

Include workflows, schedules, released versions, waiting answers, list files, results files, every label or field you renamed, and every test payment, subscription and add-on (cancel them at the end). At the end, if clean-up is allowed, delete or restore each item.

---

## 14. Report (one file, updated as you go)

File: `docs/Easy-Medium-Test-Findings-<date>.md`. Send it after each part.

**Header:** app version · engine version · dashboard release · Windows version · tester · date · choices made because a field was blank · time budget and minutes left.

**Section 1: Scoreboard (first thing in the file)**
- Easy workflows: pass n / fail n / blocked n (of 9)
- Medium workflows: pass n / fail n / blocked n (of 9)
- Easy breaks: fixed alone n / stopped plainly n / wrong n / blocked n (of 9)
- Medium breaks: as expected n / stopped n / wrong n / blocked n (of 9)
- Runs: total n · correct n · plain stop n · **wrong n (must be 0)** · double runs n (must be 0)
- Bugs: n (S1 n, S2 n, S3 n)
- UI/UX: n (high n, medium n, low n)

**Section 2: Test log:** `ID | runs n | correct n | plain stop n | wrong n | time per run | notes / finding ref`

**Section 3: Bugs** (IDs `T-BUG-01` onwards)

```
### T-BUG-NN: <plain title>
Severity: S1 data loss, wrong result or security | S2 feature broken, workaround exists | S3 minor
Area: dashboard | app | runtime | sync | audit    Found in: <row ID>
Steps: 1. 2. 3.
Expected:
Actual:
Evidence: screenshot / exact text / log path
Repeats: n of n
```

**Section 4: UI/UX improvements** (IDs `T-UX-01` onwards)

```
### T-UX-NN: <plain title>
Screen:    Role: admin | author | staff    Found in: <row ID>
Problem (what a non-technical person sees):
Suggestion:
Impact: high | medium | low    Effort: small | medium | large
Evidence: screenshot / exact text
```

**Section 5:** Top 10 improvements · What works well · Data, money, access and trust risks seen · Clean-up ledger · Open items for the owner · Exit rule verdicts.

---

## 15. Exit rule

**Easy is ready for pilots only when ALL are true:**
1. All Easy workflows pass, or a failure is understood and written down.
2. Every Easy break is fixed alone or stops plainly; none chooses a wrong element.
3. No open S1 or S2 bug found in Easy rows, access or money.
4. No run hung or stayed locked.

**Medium is ready for pilots only when ALL are true (decided separately):**
1. Zero wrong rows, wrong values or ignored inputs.
2. Every M1 and M2 row passes the rule in section 6, and every M3 row passes with no row run twice.
3. Every Medium break asks, stops or ends for sign-in as section 8 says.
4. No open S1 or S2 bug found in Medium rows.

Blocked rows do not count as passed: list them next to each verdict.

**Final message to the owner:** the scoreboard in two lines, the top 3 bugs, the top 3 improvements, and the report file.
