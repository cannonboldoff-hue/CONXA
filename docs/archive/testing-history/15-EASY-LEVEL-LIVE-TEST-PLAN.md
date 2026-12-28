# Easy-Level Live Test Plan and Findings (2026-12-09)

Tests every **Easy** item from `docs/testing/Workflow-Complexity-Map.md` (workflows E1–E3) and `docs/testing/Recovery-Complexity-Map.md` (breaks E1–E3) against **production Conxa**, then records bugs and UI/UX improvements.


## 0. Tester charter and start-of-run intake

**Role.** You are the QA tester for Conxa. Test the **production** build end to end, like a real paying pilot customer. Conxa goes to its first paid pilot customers soon. Find everything that would:
- embarrass us,
- lose or leak a customer's data,
- take their money wrongly,
- do the wrong thing on a website,
- leave a non-technical person stuck.

**Do not fix anything.** Find, prove (screenshot, console line, network call, log path) and write down problems, plus useful UI and UX improvements. Report them in section 5.

**Ask everything at the start, then pause.** Before the first test step, the tester asks the owner for everything below in ONE message, then stops and waits. No mid-run surprises.

Ask for:
1. **Which apps and sites to sign in to.** Ask which of these to use, and whether throwaway accounts exist: Google (Forms), GitHub, Jira Cloud, Shopify dev store, Salesforce Developer org, Amazon (no sign-in needed). Account-free items run first; anything needing a sign-in is skipped and logged "blocked" if the owner declines.
2. **Anything else** the owner wants tested or avoided.

During the run, if a new manual step appears, stop, say exactly what the owner must do, and wait.

## 0b. Pilot-risk areas to watch on every item

Besides the Easy items, note anything seen in these areas (not a separate test campaign; log it when it shows up):
- **Data leak or loss:** typed values, page text, files or sign-ins appearing in the dashboard, audit line, logs or network calls; a workflow or answer lost after restart or sync; one company or person seeing another's data.
- **Wrong action on a website:** a click or entry on the wrong element, a row written twice, a send or delete without a Confirm.
- **Money:** wrong plan, computer limit, credit or invoice amounts; a charge or meter that does not match use.
- **Stuck non-technical person:** a dead end, jargon, a blank screen, a message with no next step, a button that does nothing.
- **Access:** an employee seeing admin screens, a person running a workflow outside their groups, a revoked person still running.
- **Trust:** any text claiming "100% reliable" or "fixes itself every time"; AI used while a run is going.

## 1. Who tests what

| Role | Where | How | Account |
|---|---|---|---|
| Admin | Production dashboard (website) | Claude in Chrome, in the user's own signed-in Chrome | The admin account of the company in production (user wrote its address with a typo, `kirannandi010@gmail.com`; confirm the exact address before sign-in) |
| Employee | Conxa desktop app installed on this PC | Computer use (screenshot, click, type) | The employee account signed in on the app |
| Author / staff | Same desktop app | Same | Employee account, with build/run groups granted by the admin |

Setup before testing (admin, in the dashboard):
1. Confirm the employee is in one group with **build** access (author) and one with **run** access.
2. Note the app version (About / title bar) and the dashboard release in the report header below.
3. Test only with throwaway accounts and fake data (rules in the Workflow map, "Ground rules").

## 2. Easy items in scope

### 2a. Workflow map (how hard it is to run)

| ID | Workflow | Site | Account | Risk | Need account? |
|---|---|---|---|---|---|
| WF-E1a | Download latest release file | GitHub public repo, Releases | None | R0 | No |
| WF-E1b | Save 7-day forecast table | weather.gov | None | R0 | No |
| WF-E1c | Download daily euro rate file | European Central Bank | None | R0 | No |
| WF-E2a | Fill and send own feedback form | Google Forms | Google | R2 | Yes (sent response cannot be undone; delete after) |
| WF-E2b | Search repos by keyword, read top 10 names and stars | GitHub search, signed out | None | R0 | No |
| WF-E2c | Search catalogue, read each result's availability | Open Library | None | R0 | No |
| WF-E3a | Create repository with README | GitHub | GitHub | R1 | Yes (delete after) |
| WF-E3b | Create ticket with title, description, label | Jira Cloud free | Jira | R1 | Yes |
| WF-E3c | Create draft product | Shopify dev store | Shopify | R1 | Yes |

Run order: account-free ones first (WF-E1a–c, E2b, E2c). The rest only once throwaway accounts exist.

### 2b. Recovery map (how hard to recover from a break)

| ID | Break | How to cause | Site (account) |
|---|---|---|---|
| RC-E1a | Create button greyed until name check ends | Chrome devtools: throttle to Slow 3G | GitHub new repo (GitHub) |
| RC-E1b | Issue list redraws after filter, old row gone | Apply filter mid-run | GitHub Issues (GitHub) |
| RC-E1c | Row's action button below visible area | Shrink window height | Salesforce list view (SF) |
| RC-E2a | Cookie notice covers Download | Clear site data | European Central Bank (None) |
| RC-E2b | Walkthrough prompt after sign-in | Create one in Setup > In-App Guidance | Salesforce (SF) |
| RC-E2c | Tour spotlight blocks click on new project | Fresh profile, new project | Jira Cloud (Jira) |
| RC-E3a | Menu item only on hover | None; site does it | Amazon.com main menu (None) |
| RC-E3b | Row far down a virtualised list | Open a huge PR "Files changed" | GitHub (None) |
| RC-E3c | Button id/class change, name and role same | Override id and class in the page | GitHub (GitHub) |

Account-free first: RC-E2a, RC-E3a, RC-E3b.

## 3. Procedure per item

1. **Record** the workflow in the desktop app as the employee (author). Note anything confusing before any run.
2. **Answer** every question the app asks (none can be skipped). Note unclear wording.
3. **Test** it. Expected: passes, with the result readable in plain words.
4. **Submit** (Approve = sign-off + submit). Employee side.
5. **Admin** (Chrome, dashboard): see it in the approval list, review, release to the group.
6. **Sync**: confirm the staff computer receives it; run it by button. Expected: same result as the test.
7. **Audit**: back in the dashboard, confirm one audit line (who, what, when, worked or not) and that no page text or typed values reached the cloud.
8. **Repeat the run 3 times**. Easy tier target is 99 in 100; 3 of 3 is the minimum to claim a pass here.
9. **Break it** (recovery items only): cause the break, rerun, check the outcome matches the map: the tool fixes it with no AI call and no question, or stops with a plain message.
10. Clean up anything the test created on the site.

Record for every item: pass/fail, number of runs, time to finish, any wording or layout problem.

Also check on every run (product rules from `CLAUDE.md`): no AI call during the run, the person's mouse/keyboard/focus/clipboard untouched, one run at a time, a failed step ends the run with a plain message.

## 4. Test log

| ID | Date | Result (pass / fail / blocked / not run) | Runs | Notes / bug ref |
|---|---|---|---|---|
| WF-E1a | | not run | | |
| WF-E1b | | not run | | |
| WF-E1c | | not run | | |
| WF-E2a | | not run | | |
| WF-E2b | | not run | | |
| WF-E2c | | not run | | |
| WF-E3a | | not run | | |
| WF-E3b | | not run | | |
| WF-E3c | | not run | | |
| RC-E1a | | not run | | |
| RC-E1b | | not run | | |
| RC-E1c | | not run | | |
| RC-E2a | | not run | | |
| RC-E2b | | not run | | |
| RC-E2c | | not run | | |
| RC-E3a | | not run | | |
| RC-E3b | | not run | | |
| RC-E3c | | not run | | |

## 5. Findings

Header to fill: app version ___ · dashboard release ___ · Windows 11 · tester ___ · date ___

### 5a. Bugs

Severity: **S1** data loss, wrong result or security · **S2** feature broken, workaround exists · **S3** minor.

Template (copy per bug):

```
### BUG-NN — <plain title>
Severity: S_   Area: dashboard | app | runtime | sync | audit   Found in: <test ID>
Steps: 1. … 2. … 3. …
Expected:
Actual:
Evidence: screenshot / console line / network call / log path
Repeats: n of n
```

_No bugs recorded yet: live run not done._

### 5b. UI/UX improvements

Judge against the product rules: plain words, nothing technical on the default path, depth one click behind, never in the way.

Template (copy per item):

```
### UX-NN — <plain title>
Screen: <dashboard page | app screen>   Role: admin | author | staff   Found in: <test ID>
Problem (what a non-technical person sees):
Suggestion:
Impact: high | medium | low
```

Checklist to look at while testing:
- First-run: is it obvious how to start a recording without help?
- Questions: is each worded in everyday language, with no selectors or step IDs?
- Test result card: can a non-technical person tell what happened and what to do next?
- Approval list (admin): enough to decide without opening details?
- Release to groups: is it clear who gets it, and when?
- Employee sync: does the app show that a new workflow arrived?
- Errors and empty states: plain words, a next step, no stack traces?
- Window size, small screens, keyboard use, contrast, loading states.

_No UX items recorded yet: live run not done._

## 6. Exit rule

The Easy tier is "passed on real sites" only when every item above shows 3 of 3 runs (or a recorded, understood failure) and every bug has an owner. Add confirmed bugs to `BUGS.md`.
