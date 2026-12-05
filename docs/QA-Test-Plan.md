# Conxa QA Test Plan — paid pilot readiness

Companion to `QA-Tester-Prompt.md`. The rules, payment and email limits, log format and pilot gate live in that prompt, not here. If this file and the prompt disagree, the prompt wins.

How to use: read one section at a time, right before you start it. Re-read the section you are on after any context summary. Do the sections in order; screenshot every failure.

R. Retest register — bugs from the run of 2026-12-04 (QA-Run-Log-2026-12-04.md)
  Run this section's checks inside the sections named under "Retest". A bug is fixed only when its "Passes when" line was seen working.
  Status values: Open, Fixed - needs retest, Verified (date), Still broken, Blocked.
  Note: the run log summary counts 3 Critical / 9 High / 10 Medium / 14 Low; its findings add up to 3 / 8 / 11 / 15 (37 IDs). BUG-012 also records a Medium performance issue (test start takes about 70 s).

  Group 1 - blocks the pilot (do first)
  | Bug | Sev | Retest | Passes when | Status |
  | BUG-001 | Critical | B2-B9, B12 | Every Choose and Buy button opens the Cashfree test checkout; a failure shows a plain message | Fixed - needs retest |
  | BUG-019 | Critical | H, I, J, K, M | A Windows installer can be built and downloaded from the dashboard | Open |
  | BUG-014 | Critical | D1, E1, E2, W2 | The captured value is what gets read back for a new input; a wrong or missing value is never Success | Fixed - needs retest |
  | BUG-032 | High | J1, J2, M4, W5 | A skill released from a new group runs in Execute | Fixed - needs retest |
  | BUG-033 | Medium | F7, M4 | After a release in a new group the admin can run it, or is told plainly that nobody can | Fixed - needs retest |
  | BUG-034 | High | D1, E1, W8-W11 | One expired sign-in does not block workflows that do not use that app; "Check all" shows it as expired | Fixed - needs retest |

  Group 2 - everyday workflows fail (Levels 1-5)
  | BUG-008 | High | E1, D6, W1 | A label picked from a menu is picked again after the menu reorders | Fixed - needs retest |
  | BUG-028 | High | E1, W4, W6 | A person picked from suggestions can be tested and released; no account details in step names or locators | Fixed - needs retest |
  | BUG-029 | High | E1, W4 | A test of a signed-in site opens signed in, or asks for sign-in before it starts | Fixed - needs retest |
  | BUG-024 | High | E1, D3, W13 | Picklist values are chosen again on replay | Fixed - needs retest |
  | BUG-026 | Medium | E1, E3, W3 | An action that really happened is not reported as failed | Fixed - needs retest |
  | BUG-022 | Medium | D2, E1, W12 | A read-back asked for in chat is in the compiled workflow and returns a value | Fixed - needs retest |
  | BUG-021 | Medium | L1, W3 | Two matches are described as "found two, not sure which"; one odd test input does not remove an approval | Fixed - needs retest |
  | BUG-030 | Medium | D1, L9, W4, W6 | Recording mistakes do not become inputs; labels match the real fields | Wrong labels fixed - needs retest; overwritten date and no-effect clicks Open |
  | BUG-031 | Low | D1, W6 | A picked date can change each run; time is easy to pick with the keyboard | Fixed - needs retest |
  | BUG-020 | Low | D5, W3 | One value typed twice asks for one input | Fixed - needs retest |
  | BUG-011 | Low | D5 | Input and check names are plain; a new workflow starts at version 1 | Input names fixed - needs retest |

  Group 3 - non-technical person gets stuck or confused
  | BUG-009 | High | D6, D7, E4 | A failed test explains itself with no selectors or ids and offers a repair a non-technical person can finish | Fixed - needs retest |
  | BUG-002 | High | A1, B1 | Plan name shows in Build Studio; a fully used seat does not look like an error | Fixed - needs retest |
  | BUG-013 | Medium | F1 | The version box never looks filled when empty; a greyed button says why | Fixed - needs retest |
  | BUG-015 | Medium | D3, E3, W2 | A test only asks for sign-ins the workflow uses, in plain words | Fixed - needs retest |
  | BUG-025 | Medium | A3, L3 | Sign-in expiry message is plain and names only the app that matters | Fixed - needs retest |
  | BUG-007 | Medium | A2 | Sign-ins do not show as possibly expired right after a restart when they are fine | Fixed - needs retest |
  | BUG-010 | Medium | D1 | The recording browser reaches the start page without a long run of sign-in pages | Open |
  | BUG-005 | Medium | B10 | A paying customer can find how to cancel or downgrade | Fixed - needs retest |
  | BUG-012 | Low | E1, E3 | Failure card picture shows; test starts without a long silent wait | Picture fixed - needs retest; slow start Open |
  | BUG-016 | Low | D3 | Question count is right, free text is accepted or not offered, no overlap, no internal names | Fixed - needs retest |
  | BUG-023 | Low | D1 | The first chat message is never dropped; question text matches what was picked | Fixed - needs retest |
  | BUG-006 | Low | A2 | No long black window on start | Fixed - needs retest |

  Group 4 - wording and polish
  | BUG-027 | Low | J1 | Execute shows plain skill names; a new release appears without a restart | Fixed - needs retest |
  | BUG-037 | Low | J2 | Execute errors use no inside names and say what to do | Fixed - needs retest |
  | BUG-003 | Low | B1 | Website and dashboard use the same plan words | Fixed - needs retest |
  | BUG-004 | Low | B1 | Trial days left and end date agree | Open |
  | BUG-017 | Low | G1, G2 | No console errors from pages the plan does not include | Fixed - needs retest |
  | BUG-018 | Low | G1 | Skill status is consistent; no raw ids by default | Fixed - needs retest |
  | BUG-035 | Low | N1 | Role boxes reset after an invite | Fixed - needs retest |
  | BUG-036 | Low | N12 | Audit shows people by name and records access changes and revokes | Fixed - needs retest |

  Not covered last run (do these before repeating tests that passed): B2-B13, H, I, K, M, N2-N6 (invitee sign-ins needed), W5 with all six field types and an empty "Company", W8-W11, W14, W15, A3, D8, D9, E5, L2, L3, L5-L13.

A. Build Studio: first launch and sign in
  A1 [P0] Launch, sign in. Correct workspace, plan name and credit/token meters show.
  A2 [P1] Empty states, window title bar, resize, minimise, close and reopen keep you signed in.
  A3 [P1] Sign out and back in. Workflows and groups are still there.
  A4 [P1] Update check shows a sensible state (up to date, or offers the update cleanly).

B. Billing: buy and change plans (dashboard + Cashfree test checkout)
  Plans: Trial (free) -> Team (Rs 19,999/month) -> Business (Rs 49,999/month).
  Enterprise is out of scope for this run: do not upgrade to it, buy it, or test any Enterprise-only feature (white label, bring-your-own-key, storage settings).
  Start by writing the current plan and every meter value in the log.
  B1 [P0] Plans page lists Trial, Team and Business with prices and features that match each other on dashboard, checkout and Build Studio.
  B2 [P0] Upgrade Trial -> Team, monthly, with a good test payment. Within 2 minutes the plan shows Team everywhere (dashboard, Build Studio, Execute) and limits match the TEAM row below. No double charge.
  B3 [P0] A failed payment (testfailure@gocash) leaves the plan unchanged, shows a plain error, and does not grant anything.
  B4 [P0] Cancel or close the checkout halfway. Nothing changes, no half-upgraded state.
  B5 [P0] Upgrade Team -> Business. Same checks as B2. Note how the price difference is handled (pro-rated, charged in full, or unclear).
  B7 [P1] Try annual billing on one plan (Team annual = Rs 1,99,990).
  B8 [P1] Buy a compile add-on pack (+20 compiles, Rs 3,999). Credits land in the wallet and are used only after the plan's monthly allowance is used up.
  B9 [P0] Refresh, sign out and in, and open Build Studio and Execute after each payment. Plan state stays correct.
  B10 [P1] Look for a way to downgrade or cancel. If a paying customer has no way to cancel or downgrade, log it.
  B11 [P1] Invoices/receipts: is there a receipt the customer can download? Are amounts, GST and company name right?
  B12 [P1] Pay twice quickly (double-click Pay, or two tabs). Only one charge and one upgrade.
  B13 [P1] Execute has its own billing: buy its plan or add-on with a test payment and check the same things as B2-B4.

  Plan limits to verify (Trial / Team / Business):
  - Builder seats: 1 / 3 / 10
  - Machines: 1 / 3 / 10
  - Execute licences: 1 / 30 / 100
  - Compile credits per month: 25 / 200 / 500
  - AI tokens per month: 5M / 20M / 60M
  - Installer reach: internal only (own device) / external / external
  - Analytics history: none / 90 days / 365 days
  - Trial lasts 30 days.

C. Plan by plan: run the core path on EACH plan
  After each upgrade in section B (Trial, then Team, then Business), run C1-C6 before moving to the next plan. Log results per plan in a small table.
  C1 [P0] Record and compile the baseline workflow W1 (section D) on a real website. Compile credits go down by exactly one.
  C2 [P0] Meters on dashboard and Build Studio show the new plan's numbers.
  C3 [P0] Build an installer. Trial: internal only; check that an external installer is refused with a plain message. Team and up: external works.
  C4 [P1] Seats: invite people up to the seat limit (only to addresses I give you; if I gave none, log Not tested). One more than the limit is refused with a plain message that says how to get more.
  C6 [P1] Analytics page shows history that matches the plan's retention.

D. Build Studio: record real workflows
  Fifteen workflows, W1 to W15, in five levels that get harder step by step. Record them in order. Each level adds the kind of page that is harder for browser automation:
  - Level 1 (W1-W2): simple. One page, common controls.
  - Level 2 (W3-W5): several steps. Find an existing record first, dialogs, many field types.
  - Level 3 (W6-W8): moving parts. Pickers, popups that appear only sometimes, results that change between runs, pop-up widgets.
  - Level 4 (W9-W12): complex apps. Repeating rows, rich text editors, drag and drop, uploads, new tabs, robot checks.
  - Level 5 (W13-W15): the hardest page structures. Hidden page structure (shadow DOM), pages inside pages (iframes), popup windows, a grid drawn as a picture.
  Do not stop when a workflow or a whole level fails: carry on up to Level 5, so the report shows exactly where Conxa stops working and what each level proved it can do.
  W1 is the baseline that goes through every section (A-K, and C on each plan). Record every workflow inside the "operation" group. Give each Level 3-5 workflow at most 45 minutes; if it is stuck, log exactly where and why, mark it Blocked, and move on.
  For each workflow, run: record -> understanding -> answer every question -> compile -> test run (E1-E3) -> publish and approve -> run once in Claude Desktop. Then run its "Break it" items in section L.
  Every website item you create starts with "QA-". Log each one in Created items.

  How to judge: see "HOW TO JUDGE A WORKFLOW" in your prompt.

  --- Level 1 - simple: one page, common controls ---

  W1. GitHub - Create an issue  [L1: one page, a menu, a submit; the baseline]
      In a private repo QA-conxa-pilot (create it, with labels "qa" and "urgent"): New issue, title, description, label "qa" from the label menu, assign yourself, submit, add a first comment.
      Inputs: title (starts "QA-"), description, comment. Expect: submit asked about as irreversible.
  W2. Wikipedia - Look up a city and read back its population (signed out, read-only)  [L1: search and read values back; no sign-in]
      Search a city (e.g. "Pune"), open the article, read back the info-box "Population" and the first sentence.
      Inputs: city. Expect: values returned; a city with no article fails plainly instead of returning empty text.
  --- Level 2 - several steps: find an existing record, dialogs, many field types ---

  W3. GitHub - Find an issue, comment and close it  [L2: find an existing record first, then change it]
      In QA-conxa-pilot: search the issues list for a title (input), open it, add a comment, click "Close with comment".
      Inputs: issue title, comment. Expect: close asked about as irreversible; a title that does not exist fails plainly and closes nothing. Run W1 first so there is a fresh issue.
  W4. Gmail - Send an email  [L2: a compose window, address suggestions, send]
      Compose, To kirannandi2412@gmail.com (pick from the suggestions), subject "QA-...", body, Send. Check it arrived.
      Inputs: to, subject, body. Expect: Send asked about as irreversible; an address outside the allowed list must never be used in any run.
  W5. Google Forms - Fill and submit a form  [L2: many field types, a required-field check]
      Create a form "QA- Pilot intake" (short answer "Company" required, dropdown, multiple choice, checkboxes, date, paragraph). Open its live link, fill every field, Submit.
      Inputs: one per field. Expect: every field type replays; a run with "Company" empty fails with a plain "required" message, never "Success".
  --- Level 3 - moving parts: pickers, popups that appear only sometimes, results that change, pop-up widgets ---

  W6. Google Calendar - Create an event with a guest  [L3: date and time pickers, a decision popup]
      Create "QA- pilot sync" 3 days ahead with the date picker, start and end time from the time lists, guest kirannandi2412@gmail.com, Save, and answer "Send invitation emails?" with Send.
      Inputs: title, date, start time, guest. Expect: the invitation popup is asked about as a decision, not answered for you.
  W7. MakeMyTrip - Find the cheapest one-way flight and read it back (signed out, never book)  [L3: login popup that appears only sometimes, city autocomplete, calendar picker, slow results, results that change]
      Flights: From "Pune" from the autocomplete, To "Delhi", a date 10 days ahead, Search. Close any popup. Sort by cheapest. Read back airline, time and price of the first result. Stop there.
      Inputs: from, to, date. Expect: the popup is closed when it shows and ignored when it does not; a date in next month works; a route with no flights fails plainly.
  W8. HubSpot CRM - Create a contact, link a company, log a call, export  [L3: tours and chat widgets that pop up, late-loading panels, search-to-associate, file download]
      Create contact (email kirannandi01234@gmail.com, name "QA-..."). Associate company "QA- Pilot Co" by search. Log a call with outcome and notes. Contacts list -> Export -> CSV.
      Inputs: first name, last name, call notes. Expect: tours/widgets do not break the run; log whether the export arrives as a download or by email.
  --- Level 4 - complex apps: repeating rows, rich editors, drag and drop, uploads, new tabs, robot checks ---

  W9. Zoho (Explore Demo account) - Create an invoice with several line items  [L4: repeating table rows, GST, lakh-style rupee amounts, dd/MM/yyyy dates]
      In the demo account: create a customer "QA- Pilot Customer" with email kirannandi2412@gmail.com. New Invoice: pick that customer from the search dropdown, invoice and due dates from the date picker, add 3 line items (item, quantity, rate, GST 18%), Save. Then Send only to that customer; if the demo blocks sending, log it and Save as draft.
      Inputs: customer, dates, the list of line items. Expect: line items become a list input (ask the app in chat to repeat for each item if it does not offer it); 1 item and 6 items both give the right totals in rupees (1,49,999.00 style). Never send to a demo sample customer. The demo may reset its data; if it does, log it.
  W10. Jira Cloud - Create, attach, and move an issue  [L4: rich-text editor, people picker, file upload, drag and drop, keyboard shortcuts]
      Create: Task, summary "QA-...", a description with a bold word and a bullet list, assignee from the people picker, attach a small .txt file from Documents\QA. Create. On the board, drag the card from "To Do" to "In Progress".
      Inputs: summary, description, file path. Expect: formatting survives, the file arrives, the card moves. Record a second version using shortcut "c" to create and Ctrl+Enter to submit: steps must still read as what you did.
  W11. Notion - Add a database page with a checklist  [L4: editable blocks, slash menu, hover-only controls, select/date/person properties]
      In a QA- Tasks database (Status select, Due date, Owner person): New, title, set the three properties. In the page body type "/to-do", pick it from the menu, add 3 items, tick the first.
      Inputs: title, status, due date, checklist items. Expect: properties and blocks replay; the hover-only "Open" control works.
  W12. Amazon.in - Search, filter, open a product, read its price (signed out, never add to cart)  [L4: sponsored results that reorder, sidebar filters, new tab, robot checks]
      Search "usb c cable", tick a brand and "4 stars & up", sort by price low to high, open the first non-sponsored result (new tab), read back title, price and rating. Stop there.
      Inputs: search text, brand. Expect: the run follows the new tab and reads the product it opened; if results differ it picks by meaning, not position, or fails plainly. If a robot check appears, log what Conxa did.
  --- Level 5 - the hardest page structures: hidden page structure (shadow DOM), pages inside pages, popup windows, a grid drawn as a picture ---

  W13. Salesforce Lightning - Create a lead and convert it  [L5: shadow DOM, generated IDs, lookup fields, stacked modals, toasts]
      Start at https://orgfarm-d9b2a0da27-dev-ed.develop.lightning.force.com/lightning/n/devedapp__Welcome. Leads -> New: first/last name ("QA-..."), Company, Lead Status and Lead Source picklists -> Save. Then Convert: choose "Create new" Account, set the Opportunity name and Converted Status -> Convert -> read back the new Opportunity name.
      Inputs: first name, last name, company. Expect: picklists and lookups replay; Convert asked about as irreversible; the read-back value is returned. Do not convert or edit records you did not create.
  W14. ServiceNow - Raise and resolve an incident  [L5: iframes, reference lookups, a popup WINDOW, slow instance]
      Classic UI: Incident -> Create New (loads inside an iframe). Caller from the autocomplete; Category and Impact from choice lists; Short description "QA-...". Open the magnifier next to "Assignment group" (a separate popup window) and pick a group. Submit. Reopen it, set State = Resolved with Resolution code and notes, Update. Read back the incident number.
      Inputs: caller, short description, resolution notes. Expect: frames and the popup window are followed. Also run once while the instance is hibernating: it must fail plainly or wait correctly, never half-create.
  W15. Google Sheets - Add a row and read back the total  [L5: the grid is drawn as a picture (canvas)]
      In a QA- Sheet (Date, Item, Amount, and a SUM total cell): first empty row, type the three values with Tab, Enter. Read back the total.
      Inputs: date, item, amount. Expect: it works, or Conxa says plainly it cannot drive this page. Writing into the wrong cell or reporting Success with no row added is Critical.

  D1 [P0] Recording starts and stops cleanly. The saved sign-in from the "operation" group is used; you are not asked to log in again.
  D2 [P0] The "understanding" step finishes and the steps read like what you did, in plain words.
  D3 [P0] Every question the app asks must be answered. No skip, no "later". Unanswered questions block test, approve, publish and Build Installer. Check each one is blocked.
  D4 [P0] Irreversible steps (submit, delete, send, pay) are asked about. Popups that need a decision are asked about.
  D5 [P0] Typed values become inputs you can change at run time (for example the issue title).
  D6 [P1] Answer in plain words in chat, and also do the same change in the advanced editor (step details, Human Edit). Both give the same result.
  D7 [P1] Default view shows no selectors, step IDs, stack traces or raw JSON.
  D8 [P1] Rebuild a compiled workflow. It works and does not lose answers.
  D9 [P1] One practice workflow (on a /practice page) only as a safety check: it must NOT be approvable or publishable. If you can publish it, that is a Critical bug. Do not use practice pages for anything else.

E. Build Studio: test run
  E1 [P0] Test-run each workflow from Build Studio. It does the real thing on the real site (check the issue/row/event exists), shows progress, and the result is accurate.
  E2 [P0] Run with a different input value. The new value is used.
  E3 [P0] A run that fails says why in plain words. A run that did nothing never says "Success".
  E4 [P1] Break something on purpose: wrong input, signed-out site, element that is gone. Check the message and the recovery.
  E5 [P1] Move your own mouse over the page during a run. The page must be shielded; your mouse must not change the run.

F. Approve, publish, release
  F1 [P0] Submit a workflow. It waits for the admin; nothing is released without approval on the conxa.in dashboard.
  F2 [P0] Approve it on the dashboard. The skill appears under the right workspace and group with the right name, version and steps.
  F3 [P0] Submit the same version number again with a change. The submitted version is never overwritten.
  F4 [P1] Reject a submission with a reason. The builder sees the reason in plain words.
  F5 [P1] Withdraw a waiting submission.
  F6 [P1] New group: it waits for admin approval. Delete a QA- group: the preview shows what will be affected, delete needs the typed name, and Restore brings it back.
  F7 [P1] Group permissions: a person without "run" on a group cannot run its skills anywhere.

G. Dashboard (conxa.in via Chrome)
  G1 [P0] Every page loads without errors: skill packages, groups/permissions, approvals, installer download, usage/telemetry, billing, settings, "Report a bug".
  G2 [P1] Check console errors, broken links, slow loads (log anything over 3 seconds), layout at mobile width, dark/light, wrong or empty data.
  G3 [P1] Usage numbers match what you actually did (compiles, runs, tokens).
  G4 [P1] "Report a bug" sends and confirms.

H. Install the .exe as a customer
  H1 [P0] Download and run the installer. Wording is clear, progress shows, no scary errors. It registers with Claude Desktop.
  H2 [P0] Only the pack is installed at first; the skills arrive afterwards by sync. The approved skills appear for the customer.
  H3 [P0] Agent sign-in: the runtime shows a code, you confirm it at conxa.in/connect, and the machine gets the skills that person may run.
  H4 [P0] Open the installed files you can read (pack, skills). No passwords, cookies or saved sign-ins inside.
  H5 [P1] Uninstall, then reinstall. Uninstall removes it from Claude Desktop cleanly.
  H6 [P1] Approve a new version on the dashboard. The installed machine picks it up without reinstalling.

I. Run in Claude Desktop
  I1 [P0] Restart Claude Desktop if needed. Ask in plain words to run each installed skill. It finds the skill, asks for missing inputs, runs it, does the real thing on the site, and reports the result.
  I2 [P0] Failures are reported in plain language.
  I3 [P0] Revoke the person's access (or the agent sign-in) on the dashboard. The machine's skill list empties; it does not show an error.
  I4 [P1] Two runs back to back. Both work.
  I5 [P1] A step that cannot be undone asks the person to confirm before it runs, where the author asked for it.

J. Run in Conxa Execute
  J1 [P0] Sign in, find the skill, run it from the form. Same result as Claude Desktop.
  J2 [P0] Run it from chat in plain words. Same result.
  J3 [P1] Usage and credit counters go up correctly. Errors are readable.

K. Cross checks
  K1 [P1] Same workflow, three runs each in Build Studio, Claude Desktop and Execute. Compare results and timing in a table.
  K2 [P1] Turn Wi-Fi off briefly during a run. The run ends with a plain "offline" message; nothing is half-done silently. Turn Wi-Fi back on.
  K3 [P1] Close Build Studio in the middle of a compile and reopen. No lost work, no stuck state.
  K4 [P1] Use up the monthly allowance where it is cheap to do so (for example, the Trial's compile credits if still on Trial). The block message is plain and says how to get more. If too slow to reach, log Not tested.

L. Break it on purpose (after each workflow has passed once; run P0 items on at least one workflow per level: W1, W3, W5, W7, W10, W13 and W14)
  L1 [P0] Same name twice: create a second record with the same name as the one a workflow finds or clicks (two Jira issues with one summary, two HubSpot contacts with one name, two GitHub issues with one title). The run must stop and say it is unsure. Acting on the first match it sees is Critical.
  L2 [P0] The site changed: rename the label/status/option the workflow picks (e.g. Jira status "In Progress" -> "Doing", Salesforce picklist value renamed), or make a new field required (Jira custom field, Zoho mandatory field). The run fails plainly at that step, before any recovery guesses, and names what is missing.
  L3 [P0] Signed out: sign out of the site (or clear its saved sign-in), then run. Plain "please sign in again" style message; nothing half-done.
  L4 [P0] Bad inputs: empty required input, a dropdown value that does not exist, 5,000-character text, Hindi and emoji text, quotes and <script> text, leading/trailing spaces, an amount like 1,49,999.50, a date written 03/04/2026 (check whether it became 3 April or 4 March). Each is either used correctly or refused in plain words before the run does anything.
  L5 [P0] Popups that were not in the recording: cookie banners, "what's new" tours, chat widgets, the MakeMyTrip login sheet, a "leave site?" dialog. Harmless ones may be closed; a popup that asks for a decision is never answered for the person.
  L6 [P1] Screen and zoom: run with Windows display scaling at 125% and 150%, with Chrome zoom changed, in dark mode, and with the site's language switched (Salesforce or Notion to another language). Log which pass and which fail.
  L7 [P1] Two at once: start the same workflow from Claude Desktop and Execute at the same time, and two different workflows at once. No crossed inputs, no run driving the other's page.
  L8 [P1] Slow and offline: Wi-Fi off mid-run on W2, W7 and W10; ServiceNow while it is waking from hibernation; a page that takes over 30 seconds to load. Plain timeout or offline message; no silent Success.
  L9 [P1] Messy recording: while recording, make a typo and fix it with Backspace, click the wrong menu and go back, scroll a long list, paste text from the clipboard, let Chrome autofill a field. The compiled steps contain only what was meant, with no phantom or doubled steps.
  L10 [P0] Typing a password during recording: sign in to one site from inside a recording. The password must not appear in the steps, chat, logs, test-run screenshots, the published package or the installed files.
  L11 [P1] Long workflow: W9 with 15 line items (or any 40+ step flow). Log compile time, compile credits and AI tokens used, run time, and whether Build Studio stays responsive.
  L12 [P1] Recorded tab gone: in W12, close the new tab by hand during a Build Studio test run (if the shield lets you) or block the new tab from opening. The step fails plainly; it never carries on in another tab.
  L13 [P1] Data that moved: in W7 and W12, run on a different day/search so the results list is in a different order. The workflow reads the right item or fails plainly; it never returns a value from the wrong item.

M. Edit, version and release (needs an installed machine from section H, and Execute)
  Use W1 and W2 for these: they are quick and safe to run many times.
  M1 [P0] Edit a released workflow in Build Studio: change something you can see in the result (for example, W1's issue now also gets label "urgent", or W2 also reads back the area). Make the change once in plain words in chat and once in Human Edit, on two different workflows. Resubmit. The version number goes up; the old version is not changed.
  M2 [P0] Until the admin approves the new version, Claude Desktop, Execute and the installed machine keep running the old one. After approval, all three run the new one without reinstalling (prove it with the visible change). Log how long the update took to arrive on each.
  M3 [P0] The approval page on the dashboard shows what changed between the two versions, in plain words, before the admin approves.
  M4 [P0] Release a brand-new workflow into the same group. It appears on the installed machine, in Execute and in Claude Desktop without reinstalling, and only for people with "run" on that group.
  M5 [P0] Submit v3 while v2 is still waiting. v2 is shown as replaced, only v3 can be approved, and approving v3 never brings v2 back.
  M6 [P1] Change a workflow's inputs: add a new required input and rename another. In Claude Desktop and Execute the new input is asked for; no old value is reused silently.
  M7 [P1] v2 turns out broken: look for a way to go back to the previous version. If an admin has no way to roll back a bad release, log it as Missing feature, High.
  M8 [P1] Rename a released workflow and change its description. The new name and description reach the installed machine and Execute, and the agent in Claude Desktop finds it by the new name.
  M9 [P1] Archive or delete a released workflow. It disappears from the installed machine, Execute and Claude Desktop without an error, and a run already in progress is not left half-done.
  M10 [P1] Try to publish a second workflow with the same skill name as an existing one. It is refused in plain words.
  M11 [P1] Take the installed machine offline, release a new version, then reconnect. Offline it keeps running the last version it had; online it picks up the new one.
  M12 [P1] The version number shown is the same in Build Studio, the dashboard, Execute and (if it says) Claude Desktop.

N. Access and control (who can do what)
  People: use only the allowed addresses (cannonboldoff@gmail.com, kirannandi2412@gmail.com, kirannandi01234@gmail.com) as the other people. To sign in as them you need their inboxes or passwords: ask me once, in the FIRST MESSAGE. If I give none, log these as Not tested.
  Create a group "QA- Access" with one released workflow (W2 is safest).
  N1 [P0] Roles: invite one person as Builder (a seat), one as Execute only (a licence), and one as agent only (runs from Claude Desktop). Each one sees and can do only what the role allows: the Execute person cannot build or edit in Build Studio; the agent-only person has no Build Studio or Execute access but can run from Claude Desktop after the code sign-in at conxa.in/connect.
  N2 [P0] Group permissions: on "QA- Access", give person A "view" only, person B "run" only, person C "create, edit, submit". Check each one in Build Studio, Execute and Claude Desktop: A sees but cannot run or edit; B runs but cannot edit or submit; C edits and submits but the submission still waits for the admin. Nobody can do more by switching to another app.
  N3 [P0] Only the admin approves: sign in to conxa.in as the Builder (person C). There is no way to approve, reject, release, change plans or change other people's access. Build Studio and Execute never offer approve or release to anyone.
  N4 [P0] Change access while installed: remove "run" for person B on "QA- Access". On B's next sync, those skills disappear from B's machine and Execute with no error. Give it back: they return.
  N5 [P0] Revoke a person entirely. Their Build Studio and Execute end the session with a plain message (not a crash or "Something went wrong"), their machine's skill list empties without an error, and their seat or licence is freed. Re-invite them: they get back exactly what they had.
  N6 [P0] Agent sign-in required (if the setting exists on the dashboard): an installed machine where nobody has signed in downloads no skills; after the code sign-in it gets only the groups that person may run.
  N7 [P1] Move a released workflow to another group. Its permissions now follow the new group everywhere (people with "run" only on the old group lose it).
  N8 [P1] New group and group rename wait for the admin; workflows in a group that is not approved cannot be released.
  N9 [P1] Per-person and per-app AI limits (if the dashboard has them): set a very low limit for one person, use it up in Execute chat or Build Studio questions. The block message is plain and says who to ask.
  N10 [P1] Seat and licence limits: inviting one more Builder or Execute person than the plan allows is refused in plain words, with how to get more.
  N11 [P1] A person's private workflow in Build Studio is not visible to other Builders.
  N12 [P1] Look for a record of who approved, rejected, revoked or changed access, and when. If the admin cannot see this, log it as Missing feature.

U. UI and UX review (runs alongside every section; log ideas as UX-001...)
  Judge each screen as a first-time, non-technical user. Keep all useful information; make the first view simple and put detail one click away.
  U1 [P1] First use: can the person tell what to do next on each screen without help?
  U2 [P1] Words: any term a shop owner or office worker would not know, or two names for one thing.
  U3 [P1] Errors and waits: does each say what happened, what was kept, and the one next action? Does every wait over 3 seconds show progress?
  U4 [P1] Forms: empty fields never look filled; a greyed button says why; picking is easier than typing.
  U5 [P1] Repair: after a failure, can a non-technical person fix it in plain words or by pointing, without opening technical views?
  U6 [P1] Depth: is anything useful hidden or missing that should be one click away (values read, screenshot of the end page, run history, who approved)?
  U7 [P1] Count clicks, screens and questions from "record" to "a customer can run it"; note steps that could be merged or defaulted. Never suggest skipping a required question, an approval or a "can't be undone" confirmation.
