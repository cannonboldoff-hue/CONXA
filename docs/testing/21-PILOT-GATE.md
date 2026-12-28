# Pilot Gate: the last test run before the pilot

Run this **after Medium is closed**. It answers one question: can a pilot customer use Conxa for Easy and Medium work without it ever doing the wrong thing?

Levels and break codes come from `docs/testing/Workflow-Complexity-Map.md` and `docs/testing/Recovery-Complexity-Map.md`. Hard, Difficult and Complex workflows are out of scope. Their breaks are in scope only to prove Conxa stops safely.

**8 workflows, 7 small runs, then a soak.** Each case checks several things at once.

## Rules

Paste this to start the next run:

> Run the next run in `docs/testing/21-PILOT-GATE.md` that is not marked PASS in `docs/testing/22-PILOT-GATE-RESULTS.md`. One run only. Follow "Rules" exactly.

- **One run per session.** Record ID, date, build, verdict, evidence and bug ID. No PASS without evidence.
- **Verdicts:** PASS (right, and checked on the site), SAFE STOP (stopped, said why, changed nothing more), FAIL (could not finish, unclear message, crash or hang), WRONG (wrong item, done twice, false success, or irreversible without a yes).
- **Never trust Conxa's own success message.** Check on the site, or byte-compare the file. Count records before and after.
- **One WRONG blocks the pilot.**
- **Scripts** for every case go in `docs/testing/tools/pilot/`.
- **Bugs:** Sonnet tests, Opus fixes, a second Opus reviews, Sonnet retests only what did not pass.
- Run on the **released installer** with a test company, not the dev stack (dev skips sign-in).
- Throwaway accounts, fake data, records prefixed `QA-PG-`. Sign-ins and codes are the owner's; log blocks in `WAITING-FOR-OWNER.md`. No commit or push unless the owner says.

**Before Run 1:** Medium closed; no open bug that can cause WRONG; item 5 in `WAITING-FOR-OWNER.md` decided; all test suites green; the live release is the build under test.

## What the owner does

**Before Run 1**
- [ ] Close Medium.
- [ ] Decide item 5 in `WAITING-FOR-OWNER.md`: if the AI wrongly judges a final Delete or Pay as undoable, the "Yes, go ahead" pause is dropped.
- [ ] Publish a release of the build under test.
- [ ] Make a test company on the live cloud: admin email, plus a different email for the staff person.
- [ ] Make throwaway accounts and sign in: Gmail (seed it with mail and one attachment), Google Forms, Salesforce Developer org.
- [ ] Sign in to a throwaway HubSpot account (owner 2026-12-25: HubSpot replaces Odoo everywhere).
- [ ] Provide an 8 GB Windows laptop with a fresh user, and a second computer.

**During the runs**
- [ ] Type every password and one-time code. Press Done on the app's row.
- [ ] Keep hands off the mouse while a recording is being made by script.
- [ ] Find two people for help: a non-developer (Run 1) and someone who has never seen Conxa (Run 7).
- [ ] Press the admin's release, reject and roll back buttons when asked (Run 6).
- [ ] Leave both computers on and awake for the 3-day soak.
- [ ] Say when to commit.

**After GO**
- [ ] Get the pilot's 5 most repeated tasks, a test account on their systems, and their permission to automate them.

## The 8 workflows

Record each the way a normal person would, with a wrong click and a corrected typo. Confirm each site and its terms first.

| ID | Company use | Workflow | Level |
|---|---|---|---|
| S1 | Finance, daily | Download the AMFI NAV file | E1 |
| S2 | Compliance | BSE announcements for a chosen company and date range, download | M1 |
| S3 | Mailroom | Latest mail from a sender, download its attachment (Gmail) | M2 |
| S4 | Any | Send an intake form (Google Forms) | E2, irreversible |
| L1 | HR, about 30 steps | Onboard a joiner: personal, contact, job details, photo, login (OrangeHRM demo) | M1 |
| L2 | Billing, about 35 steps | Add a company and contact, raise a 3-line invoice or quote with tax, confirm, download PDF (HubSpot; if the free account cannot, a deal with 3 line items) | M2, irreversible |
| L3 | Service, about 25 steps | Find account, open contact, create case, attach file, set status (Salesforce) | M2 |
| L4 | Month end, about 40 steps | Five reports, each with date range and filters, export each (HubSpot) | M2 |

## The 7 runs

### Run 1: clean machine
**The owner runs the clean and second computer parts by hand (2026-12-25): `25-OWNER-TESTS.md`. Not part of the automated loop.**
Fresh Windows user, ordinary 8 GB laptop. A non-developer installs and signs in unaided, then records and runs **S1** while using other apps.
**Passes when:** no help needed, mouse and focus never taken.

### Run 2: short workflows
**S2, S3, S4**, each with 3 different inputs. Run one by button, one by form, one by chat.
**Passes when:** all correct; chat never presses run on S4.

### Run 3: long workflows
**L1 to L4**, each with 3 different inputs, released by the admin, run from the released copy. On L2 use these inputs: a non-English name with `&`, amount `1,00,000.50` with a leading-zero code, and two customers with nearly the same name.
**Passes when:** every field reads back right, exactly one record each, and near-same names give the right one or a question.

### Run 4: lists
**L2** as a list. 50 rows with 3 bad ones (missing value, unknown item, impossible date) and 1 duplicate. Cut the network at row 20, kill the app at row 30, sign out at row 40. Then run the same file again.
**Passes when:** bad rows named before row 1; no row done twice; the row in progress is flagged; the rerun alerts.

### Run 5: breaks
| On | Break | Expected |
|---|---|---|
| L1 | Cookie or tour popup, slow network | Recovers alone |
| L3 | Rename a field, change a dropdown option; watched, then scheduled | Asks when watched, stops and alerts when not |
| L3 | Sign out midway | Asks to sign in |
| L1 | Remove a field, add a required one | SAFE STOP naming it |
| S4 | Cut the connection just after Submit | Not retried; person told to check |
| L2 | A new terms popup (injected) | Never answered |

### Run 5b: the site changes, the person answers, Conxa remembers
On a local test page that can be changed between runs (owner, 2026-12-25). For each change: record and pass once, change the page, then run watched, run watched again, then run on a schedule.

| Change | First watched run | Every later run, scheduled included |
|---|---|---|
| Button or link renamed | Asks which one, "None of these" offered | Uses the answer, no question |
| Dropdown option renamed | Asks which option | Uses the answer |
| New popup that was never recorded | Asks; what was typed is kept | Answers it the same way; the answer waits for the admin |
| A step's element is gone, the next one is there | Asks whether to skip | Skips it; waits for the admin |
| Renamed button that cannot be undone | Stops, never guesses | Stops |

Also: scheduled **before** anyone answered must stop and alert; "None of these" stops and keeps nothing; a second change after an answer asks again; a popup with a password box or a delete button is never remembered; after the admin rejects an answer, the computer forgets it at its next sync.
**Passes when:** asked once, never again for the same change, and the site shows the right action every time.

### Run 6: admin, second computer, privacy
**The owner runs the clean and second computer parts by hand (2026-12-25): `25-OWNER-TESTS.md`. Not part of the automated loop.**
Release L1 to a group, then a v2, then roll back. Second computer syncs. Remove one person. Schedule S1 with the laptop asleep. Inspect what L2 sent to the cloud and what the package holds.
**Passes when:** each computer has the right version; removed person's workflows leave; schedule runs or alerts; cloud got audit data only; no passwords, cookies or video anywhere in the package.

### Run 7: a stranger
Someone who has never seen Conxa gets one sentence: "do this task with it" (a company entry in HubSpot). No help.
**Passes when:** they record, test and submit without reading a selector or log. Note every pause over 30 seconds.

## Soak

**Left out before the pilot (owner, 2026-12-25).** The pilot starts without it; long unattended reliability is unproven until it is run.

Freeze the code. Over 3 days, unattended: **S1, S2, L1, L3 30 times each** (120 runs), and the 50-row L2 list once a night (150 rows). Varied inputs, site checked every run. A change to the engine, compiler or recorder restarts it.

**Bar:** 0 WRONG; S1 30 of 30; the others 29 of 30 or better; no row duplicated or lost. A site outage is logged separately.

30 runs per workflow cannot prove 99 in 100. Give the pilot the raw numbers ("29 of 30"), never a percentage claim.

## Go or no-go

**GO:** all 7 runs pass, with zero WRONG.

Then, before the customer uses it unattended: take their 5 most repeated tasks, decline anything above M3, and run each 20 times watched with every result checked. Keep irreversible tasks watched for two weeks.

Tell them what it does not do: CAPTCHAs and codes, canvas screens, drag-and-drop, waits that must survive a restart, redesigned pages (record again).
