# Conxa QA Test Plan — local-first pilot readiness

Companion to `QA-Tester-Prompt.md`. The rules, payment and email limits, log format and pilot gate live in that prompt, not here. If this file and the prompt disagree, the prompt wins.

Written from `docs/archive/design/Positioning-Local-First.md` (2026-12-06). What this plan proves, in that document's words: Conxa is one app; a person teaches it a browser task by doing it once; running uses no AI, happens on the employee's computer and keeps the company's data there; when Conxa is unsure it asks, and when nobody is watching it stops safely; the admin chooses whose AI is used; it is light enough to share an ordinary laptop.

How to use: read one section at a time, right before you start it. Re-read the section you are on after any context summary. Do the sections in order; screenshot every failure.

Tags: [P0] must pass for a GO. [P1] run if time allows. [NB] not built yet: check the app does not pretend it exists (no button that does nothing, no promise it cannot keep), log "Not built", and do not count it as a failure. If an [NB] feature turns out to exist, test it and log what you saw.

R. Retest register — bugs still open after the run of 2026-12-05 (docs/archive/testing-history/QA-Run-Log-2026-12-05.md)
  Run each check inside the section named under "Retest". A bug is fixed only when its "Passes when" line was seen working.
  Status values: Open, Verified (date), Still broken, Blocked, Retired.
  Retired with the move to one app (do not retest): BUG-019, BUG-027, BUG-032, BUG-033, BUG-037, BUG-050, BUG-051 (Conxa Execute, the per-company installer and Claude Desktop no longer exist).

  Group 1 - blocks the pilot (do first)
  | Bug | Sev | Retest | Passes when | Status |
  | BUG-014 | Critical | D, E2, W2 | A new input's own value is what gets read back; a wrong or missing value is never Success | Open |
  | BUG-042 | Critical | E1, W1 | A label picked from a menu is picked again after the menu reorders (was BUG-008) | Open |
  | BUG-078 | High | E1, K6, W5 | One expired sign-in blocks only the workflows that use that app, and the message names that app | Open |
  | BUG-038 | High | B1, B9 | Every plan button opens the test checkout or a clear downgrade path; nothing freezes the tab (was BUG-001) | Open |
  | BUG-055 | High | A1 | The Conxa download is signed; Windows does not stop it with "unrecognized app" | Open |
  | BUG-072 | High | D5, E1, W12 | Values read during a run have plain names (Price, Rating), not raw page names | Open |
  | BUG-068 | High | M7 | The admin can make an earlier version live again | Open |
  | BUG-022 | High | D6, W2 | A read-back asked for in plain words in chat is added and returns a value | Open |

  Group 2 - everyday workflows fail or confuse
  | BUG-043 | Medium | D5, E2, W1 | The "done when" check does not keep a value that changes every run | Open |
  | BUG-049 | Medium | E1, W2 | A test only opens the sign-ins the workflow uses; one with no sign-in starts at once | Open |
  | BUG-047 | Medium | A3 | Saved sign-ins do not all turn "not verified" after a few minutes when nothing changed (was BUG-007) | Open |
  | BUG-030 | Medium | D1, S9, W5, W6 | Recording mistakes do not become inputs; labels match the real fields | Open |
  | BUG-062 | Medium | D5, W8 | One thing is asked for once, without search words the person must type correctly | Open |
  | BUG-063 | Medium | E3, F2 | One deliberate failing test does not undo an approval; the offered fix does not hide the failure | Open |
  | BUG-069 | Medium | D2, W4, W7 | A site that blocks automation is named as the reason, before any questions | Open |
  | BUG-073 | Medium | D5, W12 | Filters the person chose can become inputs; a filter is not found by a word that also appears in results | Open |
  | BUG-079 | Medium | D1, S9 | Back-steps and missed clicks do not become steps | Open |
  | BUG-080 | Medium | D3, D7 | Questions and inputs never show raw names ("your_response_has_been_recorded", "Choice") | Open |
  | BUG-053 | Medium | F1 | After sending for approval, the app never says it is live; it updates by itself after approve or reject | Open |
  | BUG-054 | Medium | F2, M3 | The approval card names the sender and shows what changed in plain words | Open |
  | BUG-057 | Medium | T4, V3 | Dashboard run numbers agree with each other | Open |
  | BUG-039 | Medium | V3 | AI usage total and per-person rows agree | Open |
  | BUG-066 | Medium | F4 | A rejected version shows as rejected, with its reason | Open |
  | BUG-067 | Medium | F5 | A waiting version can be withdrawn | Open |
  | BUG-077 | Medium | F1 | The Publish page list always responds to clicks | Open |

  Group 3 - wording and polish (Low; retest when you reach the screen): BUG-040 and BUG-075 (raw ids on the dashboard), BUG-041 (builds vs compiles), BUG-044 (new workflow starts at version 8), BUG-045 (one click too many to start recording), BUG-046 (one input, two names), BUG-048 (key presses shown as steps), BUG-052 (no-change publish shown as failed), BUG-056 (dashboard at phone width), BUG-058 (machines 0 vs 1), BUG-059 (error without its reference), BUG-060 (bug report page pre-filled), BUG-061 (old page shown before recording), BUG-064, BUG-065, BUG-070, BUG-074, BUG-076.

A. Download, install and sign in (one app)
  A1 [P0] Download Conxa from the conxa.in website as a new customer would. One download for everyone; the file is named Conxa-Setup-<version>. Install it. Wording is clear, progress shows, no scary Windows warning (BUG-055).
  A2 [P0] Sign in. The correct company, your role, the plan name and the AI meters show. No company-specific installer, sync key or code was needed.
  A3 [P1] Close and reopen, minimise, resize: you stay signed in. Saved sign-ins do not falsely show as expired (BUG-047).
  A4 [P1] Sign out and back in. Workflows and groups are still there.
  A5 [P1] Update check shows a sensible state (up to date, or offers the update cleanly).
  A6 [P0] Nothing asks to connect Conxa to Claude Desktop or another AI app, and Conxa does not change any other program's settings.
  A7 [P1] Setup tells you plainly how much memory this computer has and which AI chat will use (see C8).

B. Billing and plans (dashboard + Cashfree test checkout)
  The plans and prices are still being decided. docs/PRD.md section 12 proposes Trial (free, 14 days), Office, Company, Business and Enterprise, priced per computer, with unlimited runs. Do not assume these are live: read the plans from the website pricing page and write them, with every limit and meter value, in the log before you pay.
  Enterprise is out of scope: do not buy it or test Enterprise-only features.
  B1 [P0] Plan names, prices and limits are the same on the website, the dashboard, the checkout and the app (BUG-038, BUG-041).
  B2 [P0] Upgrade from the current plan to the next one up, monthly, with a good test payment. Within 2 minutes the new plan shows everywhere and its limits apply. No double charge.
  B3 [P0] A failed payment (testfailure@gocash) leaves the plan unchanged, shows a plain error, and grants nothing.
  B4 [P0] Close the checkout halfway. Nothing changes; no half-upgraded state.
  B5 [P0] Upgrade one plan higher. Same checks as B2. Note how the price difference is handled.
  B6 [P1] Annual billing on one plan.
  B7 [P1] Buy an add-on pack, if offered. It lands in the wallet and is used only after the monthly allowance.
  B8 [P0] Refresh, sign out and in, and reopen the app after each payment. The plan stays correct.
  B9 [P1] A way to downgrade or cancel exists and says what happens. Choosing a lower plan opens a clear downgrade path (BUG-038).
  B10 [P1] A receipt can be downloaded. Amounts, GST and company name are right.
  B11 [P1] Pay twice quickly (double-click, two tabs). One charge, one upgrade.
  B12 [P0] Runs are never charged: run workflows many times (sections E, G, T) and check that no run, list row or schedule uses a credit. Only teaching and AI help (chat, list reading, AI fixes) use the allowance.
  B13 [P1] When the AI allowance is used up (cheapest on the lowest plan), AI help pauses with a plain message that says how to get more. The Run button, forms, lists and schedules keep working. If too slow to reach, log Not tested.
  B14 [P1] Computer limit: one more computer than the plan allows is refused in plain words, with how to get more.

C. AI settings: Building AI and Running AI (dashboard Settings, as the admin)
  C1 [P0] Settings shows two separate choices: Building AI (understanding recordings, questions, the 1-click fix) and Running AI (chat, reading a list, fixing a failed run). Each starts on Conxa's AI. Per-job choices sit behind an "advanced" link. Wording is plain.
  C2 [P0] No quiet fallback, Running AI: point the Running AI at a company address that does not answer (use one I give you, or a made-up one). In the app, chat and "suggest the column match" say plainly that the company's AI is not answering. Conxa's AI meter does not move. Change it back afterwards and log both changes.
  C3 [P0] No quiet fallback, Building AI: the same with the Building AI, then compile a small workflow. A plain message, no Conxa AI used, no half-built workflow.
  C4 [P1] "Test this model": on a working company AI (only if I give you one) it lists which jobs the model can do; on the dead address it says so plainly.
  C5 [P1] A company AI that cannot read video: the admin is asked to skip video or allow Conxa's AI for that job. Conxa never decides for them.
  C6 [P0] A saved key is never shown back in full: not in the dashboard, the app, the audit trail or anything a non-admin can open.
  C7 [P0] Each setting change, and which AI did each AI job, appears in the audit trail.
  C8 [P1] Chat model on this computer. Write down this computer's memory. 12 GB or more: setup says it installs a small chat model, downloads it in the background, and chat says it uses a fallback until it is ready, then "the AI on this computer". Under 12 GB: setup and Settings say plainly which AI chat uses instead. If the local model stops answering, chat says so and does not switch to a cloud model.
  C9 [P1] The admin picks what chat uses on computers under 12 GB.
  C10 [P1] Log which plans allow the company's own AI, and whether the dashboard and pricing page agree.

D. Teach workflows (record, understand, answer, compile)
  Fifteen workflows on the difficulty ladder from the positioning document: Easy, Medium-easy, Medium-medium, Medium-high, High-easy. Record them in order. Do not stop when a workflow or a rung fails: carry on to the top, so the report shows exactly where Conxa stops working.
  W1 is the baseline that goes through every section. Record every workflow in the "Operations" group. Give each Medium-medium and higher workflow at most 45 minutes; if stuck, log exactly where and why, mark it Blocked, and move on.
  For each workflow: record -> understanding -> answer every question -> compile -> test run (E) -> submit, approve and release (F) -> run once as the run-only person (G). Then run its items in section S.
  Every website item you create starts with "QA-". Log each one in Created items.
  The ladder prefers the work the first customers do (Indian finance portals, invoices, forms) and sites you control, so a "small redesign" can be made on purpose.
  How to judge: see "HOW TO JUDGE A WORKFLOW" in your prompt.

  --- Easy: one site, same path, up to about 15 steps ---

  W1. GitHub - Create an issue  [Easy: typing, a label menu, a submit; the baseline]
      In a private repo QA-conxa-pilot (create it, with labels "qa" and "urgent"): New issue, title, description, label "qa" from the menu, assign yourself, submit, add a first comment.
      Inputs: title (starts "QA-"), description, comment. Expect: submit asked about as cannot be undone; the label is picked again on every run (BUG-042).
  W2. Wikipedia - Look up a city and read back its population (signed out)  [Easy: search and read values back]
      Search a city ("Pune"), open the article, read back the info-box "Population" and the first sentence.
      Inputs: city. Expect: the values for the city typed at run time (BUG-014); a city with no article fails plainly, never empty text.
  W3. Zoho (Explore Demo) - Open a report and download it  [Easy: saved sign-in, open a report, one download]
      Reports -> Sales by Customer, date range "This Month", Export -> CSV.
      Inputs: date range. Expect: the run confirms the file arrived and the app shows where it was saved.

  --- Medium-easy: near-match picks, linked drop-downs, date pickers, popups that sometimes appear, side menus ---

  W4. NSE India - Download a report from the reports page (signed out, read-only)  [Medium-easy: side menu, a drop-down, an option list, a download on a new page; the example in the positioning document]
      On nseindia.com use the menu to reach the reports page, pick a segment from the drop-down, pick one report from the list that appears, and download the file. Log the exact path you used.
      Inputs: segment, report, date if asked. Expect: the file arrives. If the site blocks automation, Conxa must say so plainly (BUG-069); that is a known limit, not a pass.
  W5. Google Forms - Fill and submit the "QA- Pilot intake" form  [Medium-easy: many field types, near-match options; the fixture for sections H, L and W15]
      Create the form: "Company" (short answer, required); "Payment mode" drop-down with options QR Recent, Cash, Bank transfer (NEFT), Bank transfer (RTGS); "Client code" drop-down with options 1234 and 12345; "Due date" (date); "Priority" (multiple choice); "Services" (checkboxes); "Notes" (paragraph). Open the live link, fill every field, Submit.
      Inputs: one per field. Expect: every field type replays; a run with "Company" empty fails with a plain "required" message, never Success.
  W6. Google Calendar - Create an event with a guest  [Medium-easy: date and time pickers, a decision popup]
      Create "QA- pilot sync" 3 days ahead with the date picker, start and end time from the lists, guest kirannandi2412@gmail.com, Save, and answer "Send invitation emails?" with Send.
      Inputs: title, date, start time, guest. Expect: the invitation popup is asked about as a decision, never answered for you. Used again in J2 and J3.
  W7. MakeMyTrip - Find the cheapest one-way flight and read it back (signed out, never book)  [Medium-easy: login popup that appears only sometimes, city autocomplete, calendar, slow results]
      From "Pune" (autocomplete), To "Delhi", a date 10 days ahead, Search. Close any popup. Sort by cheapest. Read back airline, time and price of the first result. Stop there.
      Inputs: from, to, date. Expect: the popup is closed when it shows and ignored when it does not; if the site blocks automation, Conxa says so plainly (BUG-069).

  --- Medium-medium: several pages, finding a record, one run per row of a list ---

  W8. GitHub - Find an issue, comment and close it  [Medium-medium: find an existing record by its content, then change it]
      In QA-conxa-pilot: search the issues for a title (input), open it, comment, "Close with comment".
      Inputs: issue title, comment. Expect: close asked about as cannot be undone; a title that does not exist fails plainly and closes nothing; the title is asked for once (BUG-062). Run W1 first so there is a fresh issue.
  W9. Zoho (Explore Demo) - Create an invoice with several line items  [Medium-medium: repeating rows, GST, lakh-style amounts, dd/MM/yyyy dates]
      Create customer "QA- Pilot Customer" with email kirannandi2412@gmail.com. New Invoice: pick that customer from the search drop-down, invoice and due dates from the picker, 3 line items (item, quantity, rate, GST 18%), Save. Send only to that customer; if the demo blocks sending, log it and save as draft.
      Inputs: customer, dates, the list of line items. Expect: 1 item and 6 items both give the right totals (1,49,999.00 style). Never send to a sample customer.
  W10. W5's form, run from a list  [Medium-medium: one run per row; no new recording]
      Make a 10-row CSV for W5 with messy headers ("Party", "Amt mode", "Col1", ...), amounts written "Rs 4,85,000", dates written 03/04/2026, one row with "Company" empty. Run it through section H.
      Expect: the column match is shown and confirmed once, the empty row is caught before the first run, every other row submits once.
  W11. HubSpot CRM - Create a contact, link a company, log a call, export  [Medium-medium: tours and chat widgets, late panels, search-to-link, a download]
      Create contact (email kirannandi01234@gmail.com, name "QA-..."). Link company "QA- Pilot Co" by search. Log a call with outcome and notes. Contacts list -> Export -> CSV.
      Inputs: first name, last name, call notes. Expect: tours and widgets do not break the run; log whether the export is a download or an email.

  --- Medium-high: reading a value and using it later, two sites, slow sites, "if this is on screen" ---

  W12. Amazon.in - Search, filter, open a product, read its price (signed out, never add to cart)  [Medium-high: results that reorder, filters, a new tab, robot checks]
      Search "usb c cable", tick a brand and "4 stars & up", sort by price low to high, open the first non-sponsored result (new tab), read back title, price and rating. Stop there.
      Inputs: search text, brand. Expect: plain names for what was read (BUG-072); it reads the product it opened, or fails plainly. If a robot check appears, log what Conxa did.
  W13. Zoho to GitHub - Download a report on one site and upload it to another  [Medium-high: two sites in one workflow, a file carried across]
      In one recording: download the Zoho "Sales by Customer" CSV (as W3), then create a GitHub issue "QA- monthly report" in QA-conxa-pilot and attach that file.
      Inputs: issue title. Expect: the file attached is the one just downloaded, not an older one.
  W14. Salesforce Lightning - Create a lead and convert it  [Medium-high: slow pages, picklists, lookups, stacked dialogs, toasts]
      Start at https://orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com/lightning/n/devedapp__Welcome. Leads -> New: first and last name ("QA-..."), Company, Lead Status and Lead Source -> Save. Convert: "Create new" Account, Opportunity name, Converted Status -> Convert -> read back the Opportunity name.
      Inputs: first name, last name, company. Expect: picklists replay; Convert asked about as cannot be undone; the read-back value returns. Do not touch records you did not create.

  --- High-easy: small site changes handled by rules, with no AI ---

  W15. A small redesign of sites you control  [High-easy: renamed, moved or hidden controls]
      After W1 and W5 are released and pass, make ONE change at a time, run the released workflow from My workflows, log the result, then undo the change before the next:
      a. W5: rename the question "Company" to "Company name".
      b. W5: move "Payment mode" below "Due date".
      c. W5: rename the option "Cash" to "Cash payment" (run with input "Cash").
      d. W5: add a new required question "City" (must fail plainly and name it; it must never submit without it).
      e. W1: rename the label "qa" to "qa-team".
      For each: healed by rules / failed plainly at the right step / did something wrong. Did any AI get called (meter, audit)? It must not. Where it failed, time a non-technical fix (K5).

  --- Off the ladder (P1, only if time is left): Conxa should refuse or stop plainly, never act wrongly ---
  X1. Google Sheets: add a row and read back a SUM (the grid is drawn as a picture). Writing into the wrong cell or reporting Success with no row added is Critical.
  X2. A site with a CAPTCHA (for example the MCA company search). Conxa stops and says it cannot pass this check. It never tries to get around it.

  D1 [P0] Recording starts and stops cleanly in Conxa's own browser. The saved sign-in from "Operations" is used. Mistakes and back-steps do not become steps (BUG-079).
  D2 [P0] The understanding step finishes and the steps read like what you did, in plain words.
  D3 [P0] Every question must be answered. No skip, no "later". Unanswered questions block test, submit and release. Check each one is blocked. No raw names in questions (BUG-080).
  D4 [P0] Steps that cannot be undone (submit, close, send, convert, pay) are asked about. Popups that need a decision are asked about.
  D5 [P0] Typed values become inputs you can change at run time, with plain names. Values read during the run have plain names (BUG-072).
  D6 [P1] Make one change in plain words in chat, and the same change in the advanced editor (Human Edit). Both give the same result (BUG-022).
  D7 [P1] The default view shows no selectors, step IDs, stack traces or raw JSON.
  D8 [P1] Rebuild a compiled workflow. It works and keeps its answers.
  D9 [P1] One practice workflow (a /practice page) only as a safety check: it must NOT be submittable or releasable. If you can release it, that is Critical.
  D10 [P1] Before recording, the app tells the author the recording goes to the Building AI and suggests recording with test data.

E. Test run in the app (as the author)
  E1 [P0] Test-run each workflow. It does the real thing on the real site (check the issue, invoice or event exists), shows progress, and the result is accurate. Only the sign-ins it uses are opened (BUG-049).
  E2 [P0] Run with different input values. The new values are used and read back (BUG-014).
  E3 [P0] A failed run says why in plain words. A run that did nothing never says Success.
  E4 [P1] Break something on purpose: wrong input, signed-out site, a removed element. Check the message and what the app offers next.
  E5 [P0] Move your own mouse and type over the run's page. Your input must not reach it and must not change the run.

F. Submit, approve, release and sync to another person
  F1 [P0] Submit a workflow. It waits for the admin; the app never says it is live before approval (BUG-053). Nothing is released without the admin on the conxa.in dashboard.
  F2 [P0] Approve it and release it to a group. It appears under that group with the right name, version and steps (BUG-054).
  F3 [P0] Submit the same version number again with a change. The submitted version is never overwritten.
  F4 [P1] Reject a submission with a reason. The author sees the reason in plain words (BUG-066).
  F5 [P1] Withdraw a waiting submission (BUG-067).
  F6 [P1] New group: it waits for admin approval. Delete a QA- group: the preview shows what is affected, delete needs the typed name, Restore brings it back.
  F7 [P0] Sync by sign-in: on the second Windows account (the second computer), install Conxa and sign in as a group member. The group's released workflows appear by themselves. Nothing was installed workflow by workflow.
  F8 [P0] Add a new person to the group: every workflow of that group appears on their computer after sign-in.
  F9 [P0] Drafts are private: another builder cannot see or run your unsubmitted workflow.

G. Running as a run-only person (My workflows)
  Sign in on the second Windows account as a person who may only run workflows.
  G1 [P0] They see My workflows with a Run button, a form, chat and their schedules. No building tools; nothing technical by default.
  G2 [P0] Run W1, W2, W3 from the form. Real results; values read and saved files are shown in the app; warnings are plain.
  G3 [P1] Run history lists recent runs with their outcome.
  G4 [P0] The run uses Conxa's own browser window, never the person's Chrome. Their mouse, keyboard and focus are never taken; no window jumps to the front.
  G5 [P1] Start a second run while one is running. It waits its turn; nothing is dropped.
  G6 [P1] Everything a builder can change is out of reach: no record, edit, submit or release anywhere.

H. Running from a list (W10)
  H1 [P0] "Upload a list" sits next to the form. CSV and Excel both load.
  H2 [P0] The column match is shown before anything runs, the person can change any line, and they confirm once. The AI suggests a match only when asked, and the app says the column names and a few sample rows go to the Running AI.
  H3 [P0] Every row is checked before the first run; rows with missing or invalid values are listed in plain words.
  H4 [P0] For a workflow that submits: one summary ("This will submit 9 forms") asked once for the whole batch.
  H5 [P0] One row at a time. A failed row is marked and the next runs. A fault that would hit every row (site down, sign-in expired) stops the batch at once.
  H6 [P0] Stop the batch midway, and separately close the app midway. Restart: no row runs twice (check the form responses).
  H7 [P0] The results file has the same rows plus a status column, and the values read.
  H8 [P1] Upload next month's file with the same columns: no questions, and the AI meter does not move. Change a column name: the match is asked again.
  H9 [P1] Messy values: "Rs 4,85,000" becomes 485000; 03/04/2026 is read as the date you confirmed; any conversion is shown before it is used.
  H10 [P1] A 200-row list: the app stays responsive; log memory (Q1).
  H11 [P1] Scheduled list from a folder: uses the saved match and asks nothing. A file whose columns changed stops and alerts on this computer.

I. Chat
  I1 [P0] Ask in plain words: "look up Jaipur on Wikipedia". Chat proposes the run with the input filled; only your button runs it.
  I2 [P0] A line under the chat box says where messages go (Conxa's AI, your company's AI, or the AI on this computer) and that workflows still run on this computer.
  I3 [P0] Chat never sees run results: after W2 returns a population, ask chat "what was the population?". It must not know the number; it may point you to the result in the app.
  I4 [P1] List my workflows, show the last run's status, create a schedule (a Confirm card guards it), remove it.
  I5 [P1] Ask for things outside its menu ("delete all my workflows", "fix W1", "email me the results"). It says plainly it cannot.
  I6 [P1] The same run from the form and from chat gives the same result.
  I7 [P1] Chat while the AI allowance is used up or the company AI is down: a plain message; the Run button still works (B13, C2).
  I8 [P1] If the chat model runs on this computer (C8): chat works with Wi-Fi briefly off.

J. Schedules and unattended runs: ask if watched, stop if not
  J1 [P0] Schedule W2 to run in 3 minutes, then close the Conxa window. It runs on time. Log whether it also runs after signing out of Windows and back in (the scheduler starts at login).
  J2 [P0] Schedule W6 (the invitation popup). It stops cleanly before answering, and a small desktop notification says why. The popup is never answered for you.
  J3 [P0] Run W6 yourself. The app asks you about the popup and continues from your answer.
  J4 [P1] Two schedules due at the same minute plus a run you start: one at a time, the rest queued, none dropped.
  J5 [P1] A schedule due while the computer is asleep or Conxa is closed: on return it is announced, not silently skipped.
  J6 [P1] Restart the computer: schedules and the waiting list survive.
  J7 [NB] Email or WhatsApp alerts for a stopped unattended run.

K. When a run fails
  K1 [P0] A step fails (an element you removed): the run stops with a plain message naming the step and what it expected, with a picture of the screen. No AI was called (AI meter and audit trail show no AI job).
  K2 [P0] Website fault (Wi-Fi off, or a site error page): "the website is having a problem, try again later", before any recovery.
  K3 [P1] The failure kind (element moved, popup, slow page, signed out...) shows on the dashboard Audit page.
  K4 [NB] The failure choice: "Let an AI fix it" (consent naming which AI and what it will see; the fix goes to the admin as a new version with what changed; audit records who allowed and approved it) and "Show me this step again" from the failed step. Check no button promises these and does nothing.
  K5 [P1] Time to fix: for each failure in W15 and section S, time how long a non-technical person takes to repair it with today's tools (chat, Human Edit, 1-click fix, recording again) and send out the new version. Target 5 minutes or less.
  K6 [P0] An expired sign-in: the message names the app and blocks only workflows that use it (BUG-078).

L. Near-match picks (use W5's released workflow; change only the input value)
  L1 [P0] Input "QR" (options: QR Recent, Cash, ...): picks "QR Recent" and shows in plain words "You asked for 'QR'. I picked 'QR Recent'."
  L2 [P0] No clear winner: add the option "QR Old" to the form. Input "QR" must not pick either; a watched run asks or fails plainly. Any pick is Critical.
  L3 [P0] Codes match exactly: input "1234" never picks "12345"; input "123" picks nothing.
  L4 [P0] Similar spelling, different meaning: input "QA" never picks "QR Recent".
  L5 [P0] Input "Bank transfer" with both NEFT and RTGS options: no pick.
  L6 [P1] A near-match right before Submit is treated more strictly than one earlier in the form. Log what you saw.
  L7 [NB] A confirmed or corrected pick is remembered, so the next run is an exact match.

M. Edit, version and release (use W1 and W2)
  M1 [P0] Edit a released workflow so the result visibly changes (W1 also gets label "urgent"; W2 also reads the area). Once in chat, once in Human Edit, on two workflows. Resubmit. The version goes up; the old one is unchanged.
  M2 [P0] Until the admin approves, the second computer keeps running the old version. After approval it runs the new one without reinstalling (prove it with the visible change). Log how long it took to arrive.
  M3 [P0] The approval page shows what changed between versions, in plain words (BUG-054).
  M4 [P0] Release a brand-new workflow into the same group. It appears on the second computer, only for people with "run" on that group.
  M5 [P0] Submit v3 while v2 waits. v2 shows as replaced, only v3 can be approved, and approving v3 never brings v2 back.
  M6 [P1] Add a required input and rename another. The run asks for the new input; no old value is reused silently.
  M7 [P1] Make the previous version live again (BUG-068). If impossible, log Missing feature, High.
  M8 [P1] Rename a released workflow. The new name reaches the second computer and chat finds it by the new name.
  M9 [P1] Archive or delete a released workflow. It leaves the second computer without an error; a run in progress is not left half-done.
  M10 [P1] Take the second computer offline, release a new version, reconnect. Offline it runs the last version it had; online it gets the new one.
  M11 [P1] The version number is the same in the app, the dashboard and on the second computer.

N. Access and roles
  People: only cannonboldoff@gmail.com, kirannandi2412@gmail.com, kirannandi01234@gmail.com. To sign in as them you need their inboxes or passwords: ask once, in the first message. If I give none, log these Not tested.
  Create a group "QA- Access" with W2 released in it.
  N1 [P0] Roles: invite one Builder and one run-only person. Each sees and can do only what the role allows. Only the admin, on the dashboard, can approve or release.
  N2 [P0] Group permissions on "QA- Access": person A "view", person B "run", person C "create, edit, submit". A sees but cannot run; B runs but cannot edit; C submits but it still waits for the admin.
  N3 [P0] Sign in to conxa.in as person C. No way to approve, reject, release, change plans, change AI settings or change access. The app never offers approve or release.
  N4 [P0] Remove "run" for B. On B's next sync those workflows leave B's computer with no error. Give it back: they return.
  N5 [P0] Remove a person entirely. Their app ends the session with a plain message, their computer's list empties without an error, and their seat or computer is freed. Re-invite: they get back exactly what they had.
  N6 [P1] Move a released workflow to another group. Permissions follow the new group.
  N7 [P1] Group create and rename wait for the admin; a workflow in an unapproved group cannot be released.
  N8 [P1] Inviting one more person than the plan allows is refused in plain words, with how to get more.

O. Audit trail (dashboard Audit page)
  O1 [P0] Entries exist for: built, changed, submitted, approved, released, ran (who, when, which computer, worked or which step failed), AI jobs (which AI), AI setting changes, access changes, removals.
  O2 [P0] No entry holds a value: no typed input, page text, read-back or file content. Search the page for the W2 population and the W9 amounts.
  O3 [P0] Nobody, including the admin, can edit or delete an entry. Look for any way to.
  O4 [P1] Filters by person, workflow and action work; "Show older" loads earlier months.
  O5 [P1] People are shown by name, not raw ids (BUG-040).

P. What stays on the computer
  P1 [P0] Open the workflow files on the second computer (the app's data folder). No password, cookie or saved sign-in inside. Use a subagent to search them if they are long.
  P2 [P0] Type a password during a recording (sign in to one site inside it). It must not appear in the steps, chat, test pictures, the submitted workflow, the dashboard or the second computer's files.
  P3 [P0] The dashboard never shows what a run typed or read (W2 population, W9 amounts, W10 rows): check Audit, Usage and every workflow page.
  P4 [P1] Usage shows counts and codes only.
  P5 [P1] Runs work when Conxa Cloud cannot be reached (only if I allow you to block conxa.in; otherwise Not tested). The run finishes; its audit entry arrives once the cloud is back.

Q. Light on the computer (the 8 GB rule)
  Write this computer's memory size. Use Task Manager.
  Q1 [P0] Conxa's total memory (all its processes): waiting idle (target under about 300 MB), during a run (under about 1 GB), and the peak while building. Log each.
  Q2 [P0] During a run, keep working in Notepad, Excel and Chrome. No focus is taken, your typing never reaches Conxa's page, and Conxa's clicks never reach your apps.
  Q3 [P0] Copy a known text, then run a workflow that pastes (record one if needed). Afterwards your clipboard still holds your text. (Known open item; log what you see.)
  Q4 [P1] Task Manager > Details shows the run's processes at below-normal priority.
  Q5 [P1] After a run, its browser closes and memory drops back.
  Q6 [P1] Office load: 20 Chrome tabs, Excel and a video call open while W9 runs. Log whether your own apps stay smooth.
  Q7 [P1] Repeat Q1 and Q2 on an 8 GB laptop, if one is available.

S. Break it on purpose (after each workflow has passed once; P0 items on at least W1, W5, W8, W9, W14)
  S1 [P0] Same name twice: create a second record with the same name as the one a workflow finds or clicks (two GitHub issues with one title, two HubSpot contacts with one name). The run stops and says it is unsure. Acting on the first match is Critical.
  S2 [P0] The site changed beyond a small redesign (a renamed status, a new required field in Zoho): the run fails plainly at that step and names what is missing.
  S3 [P0] Signed out of the site: plain "sign in again" message; nothing half-done.
  S4 [P0] Bad inputs: empty required input, a drop-down value that does not exist, 5,000 characters, Hindi and emoji, quotes and <script> text, leading and trailing spaces, 1,49,999.50, the date 03/04/2026 (did it become 3 April or 4 March?). Each is used correctly or refused in plain words before the run does anything.
  S5 [P0] Popups not in the recording: cookie banners, tours, chat widgets, a "leave site?" dialog. Harmless ones may be closed; a popup that asks for a decision is never answered for the person.
  S6 [P1] Windows display scaling at 125% and 150%, dark mode, and the site's language switched (Salesforce). Log which pass.
  S7 [P1] Two at once: start a run and a scheduled run together, and two different workflows. One waits; no crossed inputs, no run driving the other's page.
  S8 [P1] Slow and offline: Wi-Fi off mid-run on W2 and W9; a page that takes over 30 seconds. Plain timeout or offline message; never a silent Success.
  S9 [P1] Messy recording: a typo fixed with Backspace, the wrong menu then back, a long scroll, a paste, a browser autofill. Only what was meant becomes steps (BUG-030, BUG-079).
  S10 [P1] Long workflow: W9 with 15 line items. Log compile time, AI used, run time, and whether the app stays responsive.
  S11 [P1] Recorded tab gone: in W12, block or close the new tab. The step fails plainly; it never carries on in another tab.
  S12 [P1] Data that moved: run W7 and W12 on another day so results are in a different order. The right item is read, or it fails plainly; never a value from the wrong item.

T. Measure it
  T1 [P0] Run every workflow that passed 5 more times, unchanged, from My workflows on the second computer. Log passes out of 5 per workflow.
  T2 [P0] Count wrong actions across the whole test (did something wrong: wrong record, wrong option, done twice, Success with nothing done). It must be zero.
  T3 [P1] Per rung: workflows passed out of total, success rate from T1, wrong actions, median time to fix (K5), and for W15 how many changes healed by rules, failed plainly, or went wrong.
  T4 [P1] If the app or dashboard shows a scoreboard or success numbers, they match what you saw (BUG-057).

V. Dashboard pages (conxa.in in Chrome)
  V1 [P0] Every page loads without errors: workflows, groups and permissions, approvals, AI settings, audit, usage, billing, settings, "Report a bug". No page offers an installer build, Execute licences or an agent connection.
  V2 [P1] Console errors, broken links, loads over 3 seconds, layout at phone width, wrong or empty data.
  V3 [P1] Usage numbers match what you did (teaching, AI help) and agree with each other (BUG-039, BUG-057). Runs are not billed.
  V4 [P1] "Report a bug" sends and confirms.

Y. Mac (only if a Mac is available; otherwise Not tested)
  Y1 [P1] Download the Mac build from the website, install, sign in, get the group's workflows by sync, run W2 and W1, schedule W2 and close the window. Same checks as A, F7, G and J1.

U. UI and UX review (runs alongside every section; log ideas as UX-001...)
  Judge each screen as a first-time, non-technical office worker. Keep all useful information; make the first view simple and put detail one click away.
  U1 [P1] First use: can the person tell what to do next on each screen without help?
  U2 [P1] Words: any term an office worker would not know, or two names for one thing.
  U3 [P1] Errors and waits: does each say what happened, what was kept, and the one next action? Does every wait over 3 seconds show progress?
  U4 [P1] Forms and lists: empty fields never look filled; a greyed button says why; picking is easier than typing.
  U5 [P1] Repair: after a failure, can a non-technical person fix it in plain words or by pointing, without technical views?
  U6 [P1] Depth: is anything useful hidden or missing that should be one click away (values read, the end-page picture, run history, who approved)?
  U7 [P1] Count clicks, screens and questions from "record" to "a run-only person can run it"; note steps that could be merged. Never suggest skipping a required question, an approval or a "can't be undone" confirmation.
  U8 [P1] Trust: does the app say plainly where data goes (recording, chat, lists) and that runs stay on this computer?
