# Easy level: final pass results

**Closed by the owner on 2026-12-19:** the 18 passes below are accepted as closing Easy, with the limits written here.

## Rerun of all 18 cases (2026-12-19, dev app, replay scripts)

All 18 cases have a PASS. **This was not one clean pass.** The playbook asks for one pass of all 18 on a fresh stack with no code change and no FAIL. That did not happen:

1. W7 and W9 were first BLOCKED because another window covered the app. R1 and R9 were BLOCKED because they depend on them.
2. W2, W3, W4 and the first tries of R6 and W8 stopped because the test scripts did not know a new question wording or a card redrawing. The scripts were fixed during the pass. R7's first try was a script that started watching too late.
3. W8 found one product fault: the "set the space" step was built after a click that opened a list over it. It was fixed (`conxa_compile/editor/workflow_mutations.py`), reviewed, and the app restarted. **Only W8 and R6 ran on that build. The other 16 ran on the build before it.**
4. R6's second stop was the build model putting its "can this be undone" answers on the wrong steps (EZ-99). It passed on the next try and **can happen again**.

A case pass is 1 to 4 runs of the built task. It is a dev run of a few tries per case, not a measured reliability number.

"Tries" is how many times the case script was started. "Runs" is how many times the task ran in the passing try. SYNTHETIC means a test script made the break, not the site.

| Case | What it is | Tries | Runs | Verdict | Note |
|---|---|---|---|---|---|
| W1 | Download the latest release file (GitHub) | 1 | 3 | PASS | |
| W2 | Save the forecast table (weather.gov) | 2 | 3 | PASS | First try: unknown question wording. |
| W3 | Download the euro rate file (ECB) | 2 | 3 | PASS | First try: unknown question wording. |
| W4 | Send a feedback form (Google Forms) | 2 | 3 | PASS | First try: unknown question wording. The form's Responses tab is not checked. |
| W5 | Search repositories, read the list (GitHub) | 1 | 3 | PASS | Earlier the same day: FAIL (EZ-95). |
| W6 | Search Open Library, read the list | 1 | 3 | PASS | |
| W7 | Create a repository (GitHub) | 2 | 3 | PASS | First try BLOCKED (window covered). |
| W8 | Create a Jira ticket | 3 | 4 | PASS | Fix in point 3. In run 4 the default space was moved and it asked "Which one did you mean?". |
| W9 | Create an issue (GitHub) | 2 | 3 | PASS | First try BLOCKED (window covered). |
| R1 | Button greyed out while a name is checked | 2 | 1 | PASS | SYNTHETIC. Reused W7's task. |
| R2 | List redraws, different issue picked | 1 | 2 | PASS | SYNTHETIC. Earlier the same day: FAIL (EZ-97). |
| R3 | Row button below the visible part (Salesforce) | 1 | 1 | PASS | SYNTHETIC. |
| R4 | Cookie notice covers Download (ECB) | 1 | 1 | PASS | SYNTHETIC. |
| R5 | Prompt covers the page (Salesforce) | 1 | 2 | PASS | SYNTHETIC. Reused R3's task. Run 2 is meant to stop, and did. |
| R6 | Notice covers Create space (Jira) | 3 | 2 | PASS | SYNTHETIC. See points 2 to 4. Run 2 is meant to stop, and did. |
| R7 | Hover-only menu (local test page) | 2 | 2 | PASS | SYNTHETIC break on run 2. Local page, not a real site. |
| R8 | Row far down a long list (GitHub) | 1 | 2 | PASS | SYNTHETIC. Run 2 is meant to stop safely, and did. |
| R9 | Button id and class changed (GitHub) | 2 | 1 | PASS | SYNTHETIC. First try BLOCKED. Reused W9's task. |

The first pass the same day ended 16 pass, 2 fail (W5 = EZ-95, R2 = EZ-97). Both were fixed and both passed in this rerun.

**Fixed today:** EZ-87 (Jira ticket in the wrong space), EZ-95 (search test that could not pass), EZ-97 (5 s delay on a different item), the space step placement above (all seen working live). EZ-93 (space listed twice) asks and picks right, with leftovers. EZ-94 (chat ran a different task than the one named) is fixed in code and **was not retried live in chat**; the scripts start runs from My workflows.

**Still open for Easy** (details in `TODO.md`): EZ-94 live retry, EZ-96, EZ-98, EZ-99, EZ-93 (leftovers), EZ-95 rest, EZ-97 rest, EZ-32b, EZ-46, EZ-50, EZ-52, EZ-55, EZ-56, EZ-64b, EZ-70b, EZ-74b, EZ-90, EZ-91, EZ-92, and the older wording and teaching items (EZ-13, 16, 25, 26, 28b, 39, 42, 43).

**Owner decisions still needed:** EZ-24, EZ-32b, EZ-45, EZ-59.

**Automated tests** on 2026-12-19: Python 4947 passed (about 18:20, after the last fix). Runtime 1781 of 1781 (about 16:00; no runtime file changed since). App type check run again after the close-out. Someone outside this test session changed the chat details panel at 16:28, while the rerun was going: the screen reloaded it at once, and only W8 and R6 ran with its app-side part.

**Left behind:** test data on GitHub and Google Forms and in the dev app, listed in `WAITING-FOR-OWNER.md`. Eight commits are dated today; the last (`3c799df0`, 16:24) was not made by this test session. Later changes are not committed. Runtime, app and script tests passed again at the close (runtime 1781 of 1781).

**Reminder:** `conxa-cloud/backend/.env` holds production secrets, and the production database password from the first chat should be changed in Render.

---

# Older results (2026-12-17 and 2026-12-18), kept as history

This file is the plain summary of the last full Easy run. The long, case-by-case record is `docs/archive/testing-history/16-EASY-DEV-LOOP-LOG.md` (sections "Final pass F2" and "Final pass F3"). Evidence (screenshots, run logs, hashes) is in `docs/testing/evidence/EZ-DEV/` under the prefixes `F2-` and `F3-`.

## Update 2026-12-18 (after the fix groups)

- **Jira space (R6) and ticket (W8):** each passed a test and 3 runs; each stopped once before the press that creates. Tickets checked in Jira (right space, label, description). Test data deleted (spaces are in Jira's trash).
- **GitHub delete:** test passed on a throwaway repo (QA-EZ-F3-W7-run3), stopping before the final delete.
- **Fixed, unit tests only:** EZ-88, EZ-89, EZ-63, EZ-70c, EZ-51. **Built, not tried in the app:** EZ-70b, EZ-16, EZ-81, EZ-85.
- **Still open:** EZ-87 (wrong Jira space), EZ-56, EZ-82, EZ-55, EZ-90 (GitHub email check reads as "page did not respond"), EZ-91.
- **The AI sometimes over-flags** a harmless click as "cannot be undone" on a rebuild.
- **Deploy the cloud before the next app release.**

## Read this first

- **Under the playbook alone Easy was not closed; the owner accepted it (see the top).** The playbook asks for one complete pass of all 18 cases on one fresh stack with no code change during the pass. That did not happen, for three reasons:
  1. One case (W8, the Jira ticket) only partly passed. The label bug is fixed, but the Create step still cannot confirm that it worked (EZ-84).
  2. Four cases (W6, R4, R6, R7) were run in the earlier pass (F2) and were **not run again** in the final pass (F3). Three code fixes (EZ-74, EZ-76, EZ-77) landed between the two passes, so those four are not proven on the final code.
  3. The final pass was split over several stacks. The first F3 stack was started without a runtime build, so W1 and W7 ran on an app layer built before the Enter-pick fix. The fix does not touch their steps, but it is a break in the "one clean stack" rule.
- **This is a dev run of a few tries per case.** Each case was run about 3 times. It is not a measured reliability number. No claim of "99 in 100" is made or supported.
- **Many of the "breaks" are SYNTHETIC.** A page script or a network setting made the break; the site did not do it. They test Conxa's rule, not the site's behaviour. Every such row is marked SYNTHETIC below.

## What we can and cannot do today (Easy level)

"Can" means it worked in this pass, on a real site, with a throwaway account and fake data.

| Case | What it is | Result | What we can do | What we cannot do or still see | Evidence / notes |
|---|---|---|---|---|---|
| W1 | Download the latest release file of a public project (GitHub) | PASS (F3) | Record a real click on the Windows zip. 3 chat runs each finished. All 4 saved zips are byte-identical (same SHA-256). No recovery or AI used. | Did not re-fetch GitHub's own checksum file this time. Ran on the app layer built before the Enter-pick fix (that fix does not touch these steps). | `F3-W1-*` |
| W2 | Save the weather forecast table (weather.gov) | PASS (F3) | Capture a table of 13 rows by 2 columns. 3 runs match the live page (one row differed only because the site's own text changed between fetches). | The summary and step name still say "today's forecast" although the whole table is read (EZ-73, wording only). | `F3-W2-*` |
| W3 | Download the daily euro rate file (ECB) | PASS (F3) | 4 saved zips match a direct ECB download (SHA-256 8b0fba73...). The cookie-notice close asked "every time or only sometimes?" (EZ-76 verified). | A discarded recording keeps its name, so the same name is refused as "already used" (EZ-85). | `F3-W3-*` |
| W4 | Send the owner's own feedback form (Google Forms) | PASS, named limit | Fill and send the public form. Asks "Yes, go ahead" before Submit. The thank-you page is the proof. 3 runs finished with the proof proven. | The form's Responses tab is not checked (named limit, owner decision). The chat says "I didn't see these words while you recorded" although the recording ended on the thank-you page (EZ-75). The "What was checked" list is empty on the test card. | `F3-W4-*`. 5 real test responses are in the owner's form and must be removed by hand. |
| W5 | Search GitHub repositories, read the top 10 | PASS (F3) | Click search, type a word, press Enter (it now waits and picks correctly), capture 10 rows. 3 runs (selenium, playwright, puppeteer) each gave 10 rows. Playwright and puppeteer match GitHub's page exactly. | The build still says "captured the top result" and the step is named "Read the first repository" although 10 rows are read (EZ-79). The table is named "K results" (EZ-56). Empty "What was checked" (EZ-57). | `F3-W5r-*` |
| W6 | Search Open Library, read availability | PASS (F2 only) | 60 of 60 rows matched the live page. | **Not rerun in F3**, so not proven on the final code. | `F2-W6-*` |
| W7 | Create a GitHub repository with a description | PASS with caveat (F3) | github.com/new, name, description, Create. 3 chat runs each made one repository. | In run 2 the Create click waited 73 s, the first retry failed and a retry 12.8 s later worked (2 recovery events, 0 AI). The rule "0 recovery events" strictly fails on that run. No "Yes, go ahead" before Create. Ran on the earlier app layer (see top). | `F3-W7-*` |
| W8 | Create a Jira ticket with title, description and label | **PARTIAL (F3)** | The label is now set on every ticket: the typed label then Enter waits about 2.2 s for the list and picks it (EZ-74 fixed). Jira's own data shows the label, title and description on the test ticket and on all 3 run tickets. A proof word that sits inside the title is refused up front (EZ-64). Title and description are inputs, so 3 runs made 3 different titles (EZ-54). | The Create step says "couldn't confirm" in the test and in every run, although the ticket is complete (EZ-84, open). The test said "please check" and not "passed". The tester checked the ticket directly and used the "it worked, approve" button. Wording problems remain (EZ-75). | `F3-W8-*` |
| W9 | Create a GitHub issue with title and body | PASS (F3) | 9 recorded actions. Test passed. 3 runs each made exactly one issue with the right title and body, after one "Yes, go ahead" each. Ticking options alone is refused up front; typed words are accepted (EZ-59 verified). No duplicates (EZ-58). | After the refusal, typing words and pressing Enter brought back an unticked option and dropped two ticks (EZ-81, minor). It did not reproduce in the next case. | `F3-W9r-*`, `F3-W9s-*` |
| R1 | Create button greyed out until the name check ends (GitHub) | PASS (F3), SYNTHETIC | With the network slowed (4 s delay, 50 KB/s), the run waited about 3.3 s, clicked Create once, and the repository exists. 0 recovery, 0 AI, nothing asked. | The slow network was set by a test tool, not by GitHub. | `F3-R1-*` |
| R2 | Issue list redraws after a filter (GitHub) | PASS with caveats (F3), SYNTHETIC | A page script redrew the rows 47, 118 and 237 times. All three runs finished on the right issue. 0 recovery, 0 AI. | The redraws only delayed the click. No stale-row recovery was triggered, so the "look it up again" remedy was not truly exercised. The filter word is typed twice and the workflow has two inputs (EZ-61). | `F3-R2-*` |
| R3 | Row action button below the visible part of a list (Salesforce) | PASS with caveat (F3), SYNTHETIC | A 1500 px spacer pushed the button out of view. The run scrolled to it and clicked it, in the same run. 0 recovery, 0 AI. | The scroll is done by the click itself, so no recovery event shows. Once a finished run showed "Didn't finish" with an access-denied error on the run-history file (EZ-83). It did not reproduce. | `F3-R3-*` |
| R4 | Cookie notice covers the Download button (ECB) | PASS (F2 only), SYNTHETIC | The run closed the covering notice itself and the saved file matched. | **Not rerun in F3.** | `F2-R4-*` |
| R5 | Walkthrough prompt covers the page (Salesforce) | PASS (F3), SYNTHETIC | A walkthrough ("Next / Got it") was closed by the run itself. A "Delete / Go back" dialog and a "By continuing you agree" dialog were **not** closed: the run stopped with a plain message and clicked nothing. No "redesigned" wording. | Dialogs were injected by a test script. | `F3-R5-*` |
| R6 | Tour/notice blocks creating a Jira space | PASS on the workflow (F2 only), bugs open | 3 runs finished. A covering "Got it" notice was closed by the run itself. A "Delete / Go back" dialog and an "agree" dialog stopped the run with nothing clicked. Covering-dialog messages are plain (EZ-47 fixed). | **Not rerun in F3.** The popup choice "I'll do this later" is still judged "cannot be undone", so every run stops on "Yes, go ahead" (EZ-46, waits for an owner decision). The "Got it" optional-step question was missing in F2 and the code fix (EZ-76) is verified on W3 but not on R6. | `F2-R6-*` |
| R7 | Hover-only menu item (local fixture, not Amazon) | PASS (F2 only) | Real hover, sub-menu appears, click Pricing. 3 of 3 runs. When the first hover was swallowed, the run recovered in the same run. | **Not rerun in F3.** Amazon is blocked by a human check, so a local test page stands in (owner decision). | `F2-R7-*` |
| R8 | Row far down a very long list (GitHub pull request files) | PASS with caveats (F3), SYNTHETIC | On an unchanged page the run finished in 5 s. With every element naming the file removed, the run stopped safely with "couldn't tell which element" and clicked nothing. | The original pull request (react/react#38773) now returns 404. The tester used the public merged pull request react/react#13509 instead, which is a deviation from the plan. When only one of two matching elements was removed, the run clicked the other one (same words, same file); this was counted as an observation, not a bug. On the long diff page the proof card pre-ticked words from another file (EZ-82). | `F3-R8-*` |
| R9 | A button's id and class changed (GitHub) | PASS (F3), SYNTHETIC | With the Create button's id and class changed, it was found by another attribute (score 0.65) and made the issue. With more attributes removed, it was found by its saved position path and made the issue. Both after the normal "Yes, go ahead". 0 recovery, 0 AI. | No role-and-name selector is stored for the Create button (EZ-63, named limit). | `F3-R9-*` |

**Count for the final pass:** 14 cases ran in F3 (13 pass or pass with caveat, 1 partial). 4 cases (W6, R4, R6, R7) last passed in F2 and were not rerun.

## Retest of the fixes made in this loop

| Fix | Result |
|---|---|
| EZ-74 Enter pressed before the suggestion list loaded (Jira label) | Verified on W8 and W5. The step now waits and picks the option. If the words to pick cannot be found, the step fails with a plain message; it never presses a bare Enter. A workflow must be built again to get it. |
| EZ-76 "Got it" made optional with no question | Verified on W3: the question "every time or only sometimes?" appears. Not verified on R6. |
| EZ-77 "Couldn't write the summary" yellow note | Fixed in code and tested. Not seen again in F3, but not specifically checked. |
| EZ-47 covering dialog gave a wrong "redesigned" message | Verified on R5 and R6: plain messages. |
| EZ-59 ticked boxes counted as proof | Verified on W9 and R9: ticking alone is refused, typed words are accepted. |
| EZ-64 a proof word inside a typed value counted | Verified on W8: refused up front. |
| EZ-68 sign-in wiped at each runtime start | Held in every case: no new "awaiting sign-in" line. |
| EZ-58 a run done twice | Held: every run ran once. |
| EZ-24, EZ-67/72 | Not exercised: the sign-in never dropped during a case, and no delete case ran in F3. |
| EZ-45 (ask "every time or only sometimes" for a closed notice) | Question verified on W3. The "only sometimes" answer was not run live. |
| EZ-46 (popup click "I'll do this later" judged irreversible) | **Not fixed.** Needs the owner's answer (item 4 in `WAITING-FOR-OWNER.md`). |

## Open problems (Easy)

| ID | Problem | Needs |
|---|---|---|
| EZ-79 | W5 says "top result" for a 10-row list and asks "which repository" | Wording / question fix |
| EZ-82 | Proof card pre-ticks words from another file's diff | A fix |
| EZ-81 | Typing words after a refusal restores an unticked option | A fix (minor) |
| EZ-83 | "Access is denied" on the run-history file after a finished run (seen once) | Investigate |
| EZ-85 | A discarded recording keeps its name | A fix |
| EZ-73, EZ-75, EZ-57 | Wrong or missing wording ("today's forecast", "I didn't see these words", empty "What was checked") | Wording fixes |
| EZ-56, EZ-61, EZ-63, EZ-74b | Column names, a filter typed twice, no name fallback for Create, a ticket without a label still says "Create not confirmed" | Named limits or small fixes |
| EZ-66, EZ-70b/c | Not investigated / minor leftovers | Look later |
| Sign-ins | GitHub and Salesforce sign-ins were lost three times between sessions. "My applications" showed "Signed in" while recording and testing used a different store that said "Sign-in expired". The "Reconnect" button on the Operations group page fixes it. The deeper cause is not found. | Investigation |

## Named limits (decided, not bugs)

- EZ-32b: a safe stop on a particular case stays as is.
- W4: the form's Responses tab is not checked.
- R7: a local test page replaces Amazon (human check).
- R8: the original pull request is gone; a substitute was used.
- R3, R5, R9, R1, R2 and part of R4/R6/R7: breaks are SYNTHETIC.
- Part of the sign-in problem: a new device or browser may ask for a code; that always belongs to the person.

## Test numbers (code, not the live app)

- Cloud suite: 4874 passed, 1 failed under load (passes alone). Earlier runs had a few other timing failures that also pass alone.
- Runtime suite: 1749 passed, 0 failed.
- Not run: the renderer type check and the Electron tests. No renderer or Electron code changed.

## What is left behind and must be cleaned (not done yet)

- **GitHub repositories** (delete only through the recorded Conxa workflow `QA-EZ-F-CLEAN delete repo 4`): `QA-EZ-w7-run1` (with issues #16 to #21 and earlier), `QA-EZ-F-W7-run1` (with issues #11 to #15), `QA-EZ-F3-W7-rec`, `-test1`, `-run1`, `-run2`, `-run3`, `QA-EZ-F3-R1-base`, `QA-EZ-F3-R1-4000`.
- **Google Form:** about 19 or more real "QA- Pilot intake" responses. The owner removes these by hand.
- **Dev workflows in the Conxa app** named `QA-EZ-F2-*` and `QA-EZ-F3-*`, plus empty discarded recordings and their chats.
- **Downloads:** `Downloads/Conxa/QA-EZ-*` folders.
- Jira and Salesforce: the testers deleted what they made (Jira spaces and tickets removed by their own interface; nothing created in Salesforce). A last check is still needed.
- Notes for the person doing cleanup: Studio windows were left at x=160, y=0 and not topmost; Caps Lock was left ON by a tester.

## Still to do to actually close Easy

1. Fix EZ-84, then rebuild the W8 workflow and retest.
2. Get an owner answer on EZ-46 and the safety floor (items 4 and 5 in `WAITING-FOR-OWNER.md`), and decide whether to fix them.
3. Run one clean, complete 18-case pass on one fresh stack built with the runtime, with no code change.
4. Then clean up all the test data above, rotate `FIX.md`, move finished items from `TODO.md` to `Done.md`, and write the playbook's final report.

## Also for the owner

- `conxa-cloud/backend/.env` holds production secrets and was never opened in this work. The production database password that appeared in the first chat should be changed in Render.
- Some uncommitted changes in the working tree were not made by this work (`CLAUDE.md` wording, a deleted `selector_regeneration.py`, a deleted `test_llm_real_endpoint.py`, and edits in `openapi_client.py`, `twelvelabs.py`, `TestCards.tsx`, `test_nameless_element_identity.py`). They look like a deliberate change by the owner and were left alone.
- Nothing was committed or pushed.
