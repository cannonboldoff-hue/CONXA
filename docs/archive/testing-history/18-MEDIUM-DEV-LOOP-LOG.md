# Medium-level dev test loop (started 2026-12-20)

Dev stack only. A dev run of a few tries per case is not a measured reliability number.
Case rows: `docs/testing/Workflow-Complexity-Map.md` and `docs/testing/Recovery-Complexity-Map.md` (Medium tables). Evidence: `docs/testing/evidence/MD-DEV/`. Scripts: `docs/testing/tools/medium/`.

## Owner decisions for this run (2026-12-20)

- Shopify is removed. HubSpot is used instead.
- The owner has signed in to many applications. Where a case needs an application that is not signed in, another application that fulfils the same testing purpose is used. Each substitution is written in the table below and in the final report.
- 2026-12-22: the owner asked that a record click check only the group's Google sign-in. Any other application that is missing or expired is signed in to inside the recording browser, and that sign-in is kept for the application when the recording is finished (built: `google_needing_sign_in`, `start_ready`; a test or run still asks for a sign-in the run bucket does not hold). New workflow and the group page no longer stop on another app. Needs a restart of the dev stack; not yet tried against the live sites.

## Medium closed — 2026-12-25 (owner)

The owner closed Medium after MR2c and MR2b passed. MR3a, MR3b and MR3c are **accepted on the owner's own manual testing; no script passed them** (their rows below keep the script result). The planned single clean pass of all 18 was not run. This is a dev run, not a measured reliability number.

## Cases

| Id | Case | Site | Sign-in | Latest | Round | Bug |
|---|---|---|---|---|---|---|
| MW1a | M1 two cities and a date, cheapest fare | Google Flights | none | PASS (2026-12-24 batch 15, build `6e0acf22`: built again, tested, approved, 3 runs with three dates, route Mumbai to New Delhi, date and fare all right, no AI and no recovery event; record part not replayed) | 13 | MD-43 (seen fixed) |
| MW1b | M1 event with pickers and suggestions (invite nobody) | Google Calendar | Google | PASS (2026-12-23, after BUILD-132: 3 runs, three different months, checked in Calendar) | 3 | |
| MW1c | M1 date range and dependent filters, export (substitute: AMFI NAV history) | amfiindia.com | none | PASS (2026-12-23 batch 2, build `bfa627d3`: recorded again, approved, 3 runs, exports matched the site; script replayed) | 4 | MD-22, MD-02 (not seen again) |
| MW2a | M2 find one issue across many pages | GitHub, large public repository | none | PASS (2026-12-23 batch 3, build `bfa627d3`: recorded again, 3 runs with three other titles, checked on GitHub; script replayed) | 7 | MD-09, MD-10 (both seen fixed), MD-26 |
| MW2b | M2 find an account, open in a new tab, copy a field | Salesforce | Salesforce | PASS (round 6: recorded again, tested, approved, 3 runs read 333-0003, 111-0001, 222-0002, no recovery or AI; script replayed) | 6 | MD-25, MD-23 |
| MW2c | M2 find one sender in a long inbox, download attachment | Gmail | Google | PASS (2026-12-24 batch 8, build `62503bfd`: 100 messages seeded, recorded, approved, 3 runs downloaded the exact attachment, no recovery or AI; script replayed) | 2 | |
| MW3a | M3 one issue per spreadsheet row | GitHub, test repository | GitHub | PASS (2026-12-23 batch 1: recorded again, 3 list rows made, row without title refused, issues checked and deleted; script replayed) | 7 | |
| MW3b | M3 one lead per spreadsheet row | Salesforce | Salesforce | PASS (round 6: recorded again, 3 list rows made once, row without company refused, leads checked and deleted; script replayed) | 6 | MD-27 |
| MW3c | M3 star count of every repository in a list | GitHub, public pages | none | PASS (2026-12-23 batch 1: recorded again, tested, approved, list read 649, 506, 1.2k (site 1240), missing repository failed, no AI; script replayed) | 7 | |
| MR1a | "Your name" becomes "Your full name" | Google Forms (throwaway form `QA-MD-MR1a`) | Google | PASS (2026-12-23 batch 2: base run passed; question renamed by the script; unwatched run stopped, watched run asked, both at score 0.70; name restored; no AI) | 2 | |
| MR1b | "Phone" becomes "Phone number" | Salesforce | Salesforce | PASS (2026-12-23 batch 3: base run passed; the tester renamed the field label; unwatched stopped and watched asked, score 0.77; "Phone" put back) | 2 | MD-32 (seen once) |
| MR1c | "Story points" becomes "Story point estimate" (own field `QA-MD Story points`) | Jira Cloud | Jira | PASS (2026-12-23 batch 3: base run passed; the tester renamed the field; unwatched stopped and watched asked, score 0.57; name put back) | 5 | MD-16 (not seen again) |
| MR2a | "Yes, definitely" becomes "Yes, absolutely" | Google Forms (throwaway form `QA-MD-MR2a`) | Google | PASS (2026-12-24 batch 8: unwatched run stopped with nothing clicked, watched run asked with "Yes, absolutely" first and "None of these"; option put back; no AI; run part replayed) | 2 | MD-33 |
| MR2b | "Prospecting" becomes "Prospecting (new)" | Salesforce | Salesforce | PASS (2026-12-25 batch 25, build `2374399a`, `--runs-only`, one try: the watched run asked with "Prospecting (new)" and "None of these", the unwatched run stopped, neither saved an opportunity. The script printed FAIL because it does not know the dropdown's new stop wording; judged from its log) | 6 | MD-48 (verified), MD-47 (seen fixed) |
| MR2c | "good first issue" becomes "good-first-issue", unwatched (own label `QA-MD-good first issue`) | GitHub | GitHub | PASS (2026-12-24 batch 20, build `dffa6ccc`, `--runs-only`: unwatched run stopped at score 0.78, nothing clicked. Watched run asked in the chat that started it, offering the new name and "None of these", nothing clicked (MD-46 seen fixed). No AI. Label put back) | 2 | MD-44 (seen fixed), MD-46, MD-19, MD-01 |
| MR3a | Session ends mid run | GitHub | GitHub | BLOCKED (2026-12-24 batch 17, build `6e0acf22`: no verdict. The script deleted 17 GitHub cookies, then two matching requests confused its own break counter; the run failed at step 1, "page didn't respond" after 100 s, nothing typed, no sign-in page shown. Script fixed, not rerun) | 2 | |
| MR3b | Session ends after a short idle | Salesforce | Salesforce | BLOCKED (2026-12-24 batch 16, build `6e0acf22`: after 17 idle minutes with a 15-minute timeout the run still finished signed in, so the sign-in never ran out; timeout put back to "2 hours") | 2 |  |
| MR3c | Signed out by another tab | Google | Google | FAIL (2026-12-24 batch 17, build `6e0acf22`: base recording's test failed at the Responses tab click, "Couldn't confirm it worked"; the sign-out break was not run, Google stays signed in; no AI run) | 2 | MD-45 |

## Substitutions

- **MW1b, guest suggestions.** The guest box was not used, because its suggestions are the owner's real contacts. The Location box was used instead: it suggests public places as you type and mails nobody.
- **MW1c, Google Analytics demo account.** The signed-in Google account has no Analytics account: the site opens its "Welcome / Start measuring" setup, which needs terms to be accepted. Nothing was accepted. HubSpot was looked at next and rejected: its export box says "Send to" the owner's address, so every export sends mail. The case uses the NAV History page of the Association of Mutual Funds in India instead (public, no sign-in): the scheme list depends on the chosen fund, there is a from and to date, and the result exports to Excel.
- **MW2b, sample accounts.** This Salesforce org has no sample accounts: All Accounts holds only four test accounts from earlier testing. The case uses "QA13 Beta", "QA13 Alpha" and "QA13 Alpha West" (the last two share words, which is a harder pick). Nothing in Salesforce was changed.
- **MR1c, the field to rename.** The Jira site has no "Story points" field. A throwaway number field "QA-MD Story points" was added to the Task work type of space KAN.
- **MR1, local substitute (SYNTHETIC, `MR1fx`).** The owner's renames are not made yet, so the same rename was run once on a local page (`fixtures/near-label.html`, "Your name" becomes "Your full name"). Both halves were right: the unwatched scheduled run stopped at step 2 with nothing clicked (score 0.56), and the watched run asked "Is this the right one?" with "Your full name" and "None of these"; "None of these" was pressed. No AI. This is not a pass of MR1a, MR1b or MR1c (`evidence/MD-DEV/MR1fx-run2-changed.log`, `QA-MD-MR1fx-watched-ask.png`).
- **MR2c, the label and the page.** The renamed label is an own one, `QA-MD-good first issue`, so the repository's default label is left alone. The workflow opens it from the side panel of issue #24. Two other routes were tried first: the Labels page (its list did not load in two Studio tests, MD-19) and the chip on the issues list (test and approve passed, but the recording held typing the person never did, MD-01, and the run then needed a recovery step without AI, `dismiss-overlay`; `evidence/MD-DEV/MR2c-run3-run-record.jsonl`).

- **No "yes before it" in MR2a and MR2b (deviation from the case notes).** Every step that cannot be undone should get the person's "Yes, go ahead". Because of MD-18 the MR2a (send the form) and MR2b (Save) builds were answered "No, just do it", so that they can be scheduled. Throwaway data only. `MR1a.mjs` and `MR1b.mjs` were changed the same way and not run since.

## MR3 (lost session)

- **MR3a, what the code does (read, not run).** Deleting cookies in a run's page is not written back to the saved run sign-in: a run's views use their own in-memory storage, and the sign-in file is written only after a person signs in (`browser.js`: `_persistSession` is called by the one-time migration, `saveReAuthState` and `beginInteractiveAuth` only). The recording sign-in is a separate store. Two things would still hurt it. (1) A run that meets a sign-in page marks that saved sign-in expired until the person signs in again (`captureReAuth`, `authCache.markExpired`, read by the pre-run check and by the sign-in status), so every later GitHub run would wait for the owner. (2) A watched run waits on the sign-in page; pressing "Done" there, or that page moving to a non-sign-in address, would save the signed-out page over the good sign-in (`server.js`, sign-in park, `saveReAuthState`). Because of (1) the break was not run. No runtime state file was edited to get round it.

## Round 2 (2026-12-22, new build, all three recorded again from scratch)

| Earlier bug | MW1a | MW1b | MW1c |
|---|---|---|---|
| MD-01 page-written text recorded as typing | gone (19 events: type "Mumbai", pick, type "Delhi", pick; no "Mumbai, Maharashtra" or "Wed, Jan 20" typing) | not seen before, none now | gone (no "SBI Mutual Fund" or full scheme typing; 18 events) |
| MD-03 dropdown cut at 60 | n/a | gone (start-time list has all 96 choices and the recorded 3:00pm) | n/a |
| MD-05 half-typed years | n/a | n/a | gone (one date pick per box: 2026-11-02, 2026-11-13) |
| MD-06 two lists both "Select" | n/a | n/a | gone (the box is found as "Select Mutual Fund"; no internal id shown; no input asks for it) |
| MD-07 "always the same" keeps inputs | n/a | gone (only the title is an input) | gone ("No inputs - runs the same every time") |
| MD-15/16 box naming | n/a | the title input is named from its label ("add_title") | n/a; the scheme and date boxes are not inputs |
| MD-04 date step | came back: step 13 (see MD-04) | came back: step 4 | n/a |

Script changes (test tools only): the build wait is 900 s (it was 420 s and one build needed longer); new answer wordings added to `choices` of MW1a ("Always that date", "Same date every time") and MW1b ("The same date every time"); `lib.mjs` presses "Test it" again when the first press opens nothing.
None of the three scripts has been replayed to the end, because every case failed at its test run.

## Round 3 (2026-12-22, 23:00 to 23:35, fresh runtime build)

- **MW1c: PASS.** One new question wording ("Should the date range be the same every time..."), added to the script. One earlier try stopped in recording because the fund box did not appear within 30 s (transient; the page showed it on the next tries). Script replayed from start to finish (`MW1c-round3c.log`).
- **MW2a: BLOCKED.** The GitHub recording sign-in works. The test run opened github.com, put the cursor in the search box, then showed "Not signed in" and waited for a GitHub sign-in (`MW2a-round3b.log`). Cause not checked: either the GitHub sign-in for runs ended, or the app is wrong about it. One earlier try stopped in recording: the issue heading was not visible within 30 s (not seen on the next try).
- **MW2b: BLOCKED.** The Salesforce recording browser is on the login page (`MW2b-round3-recording-signed-out.png`). The script now recognises the username-only login page. MD-23, named in `MW2b.mjs`, has no entry in this log.
- Created in the dev app, none released: workflows `QA-MD-MW1c ...` (2 discarded or unfinished, 1 approved), `QA-MD-MW2a ...` (2), `QA-MD-MW2b ...` (2, nothing recorded). Downloaded exports deleted by the script. Nothing changed on any site.

## Round 4 (2026-12-22 23:35 to 2026-12-23 00:45: MR1c, MW3c, MW1a recorded again)

- **MR1c: BLOCKED, base half passed.** MD-16 is gone: the run typed the number into the field (KAN-96 held 91314; the step looking for the old label is step 6). New question wording added ("I give the full title each time"). Two script faults fixed on the way: My workflows was read before the just approved copy was listed (`easy/lib.mjs` now waits for the row), and a slow Jira page load timed out. The base run was checked with `--runs-only` on the workflow approved in this round. Not run with `--changed`.
- **MW3c: FAIL (MD-24).** No GitHub sign-in was asked for. Build 1 (`...182329`) read 649, 506 and 1.2k; the script then failed only because it could not read "1.2k" as 1240 (script fixed, self-test added). Build 2 (`...183130`, recorded again for a full replay) read "1" for git-consortium (649) and "8" for boysenberry-repo-1 (506), each reported as "Done". The same build run again (`--runs-only`) read 649, 506 and 1.2k and passed. The missing-repository row failed as expected and the same file ran nothing twice.
- **MW1a: FAIL, stops safely (MD-04).** The test run stopped at step 13 (date_pick), "the element never appeared". No date was picked and nothing wrong was clicked. Three new wordings of the departure date question were added to the script. The test run's usage reports were refused with 401 (`sandbox/data/logs/runtime.log`); not looked into.

## Round 5 (2026-12-23: MW2a, MW2b, MW3b)

- **MW2a: PASS.** First try stopped on a new question, "Should someone approve it before it happens?" about the click that opens the issue (MD-26); answered "No, just do it" and added to the script. Second try passed: #23047, #3570, #7982 (`MW2a-retest-20261223b.log`).
- **MW2b: FAIL (MD-25).** Recorded again, tested, approved. The run for "QA13 Alpha West" opened that account (not the recorded one, so MD-11 is fixed for Ctrl+click) and reported `Details` as the phone number. Same with `--runs-only`. Runs 2 and 3 not reached. The build still asks for two inputs (MD-23).
- **MW3b: FAIL (MD-27).** The fixture's bad email `not-an-email` is now refused by the check before the first row (correct), so row 3 of `mw3b-leads.csv` is now `row3..bad@example.com`; that row was never sent to Salesforce, because every row stopped earlier. Two full tries failed at the test run, then the list was run with `--runs-only` on the workflow approved earlier in the round: rows 1, 3, 4 failed, no lead on the site. The script's after-row checks were not reached: `not replayed yet`.
- Created in the dev app, none released: `QA-MD-MW2a ...` (2), `QA-MD-MW2b ...` (1), `QA-MD-MW3b ...` (4). Salesforce: the recording and test leads were deleted by the script; nothing left.

## Round 6 (2026-12-23: MW2b, MW3b, MW3c, build with the MD-24, MD-25 (half) and MD-27 fixes)

- **MW2b: PASS.** Recorded again, tested, approved; runs for "QA13 Alpha West", "QA13 Alpha" and "QA13 Beta" read 333-0003, 111-0001 and 222-0002, each checked on the site (`MW2b-r6b.log`). The installed step has `expect: number`. In runs 1 and 3 the recovery log shows several `caption` misses before `found` (runs `r_mxz76sea_s8fs5`, `r_mxz798gv_i6e0v`): nothing was matched yet, then the number was. Wrong words were not matched in these 3 runs, so no live capture of `captionOf` was needed and none was taken. The first try (`MW2b-r6.log`) stopped on a new question wording, added to the script. The script also gained an answer for "a different one each time".
- **MW3b: PASS.** Full pass (`MW3b-r6b.log`): rows 1, 3, 4 done, row 2 refused before the first row, one yes for 3 rows, the same file ran nothing twice, all 5 `QA-MD-MW3b` leads deleted. The first try (`MW3b-r6.log`) was marked FAIL by the script, not by the product: it searched Salesforce before the new leads were indexed (cleanup then found rows 1, 3, 4). The script now looks again for up to 2 minutes. Salesforce accepts `row3..bad@example.com`, so this case no longer has a row that fails while running; that rule was checked earlier by `list-badrow.mjs`.
- **MW3c: PASS for the list, not recorded again.** Every GitHub page, public ones too, goes to the login page in the recording browser (`MW3c-r6-record-blocked.log`), so the full pass is BLOCKED (waiting row 29). MD-24 is a run-time fix, so the approved round 4 workflow `...183130` (the one that read 1 and 8) was replayed 4 times (`MW3c-r6a.log` to `r6d.log`): 649, 506 and 1.2k (site: 1240) every time, and the missing repository failed every time.

## Bugs

### MD-24 A read value is sometimes wrong and the run says "Done"

- **Happened:** MW3c list, build `...183130`, first pass: the run reported "stars: 1" for `octocat/git-consortium` (the page shows 649) and "stars: 8" for `octocat/boysenberry-repo-1` (506), each as "Done". The fourth row was right. A second pass of the same build and file read all rows right.
- **Expected:** The number shown beside "stars", or a stop.
- **Evidence:** `evidence/MD-DEV/MW3c-retest3-wrong-read.log`, `MW3c-retest3-recovery.log` (run `r_mxz1pzlz_f9z4x`), `MW3c-retest3b.log` (the good pass).
- **Cause:** reproduced in Chromium: the read picked the element's place number in one look and asked for that number again at read time (`resolution.js`), so elements drawn in between moved it onto another value. A bound table row and the "newest file" link had the same gap.
- **Fix:** 2026-12-23. The element is marked inside the same look that chooses it and found by that mark (`resolution.js`, `page_scripts.js`); rows, captions, the newest-file link and a person-named element. Tests: `runtime/test/unit/test_md_24_27.js`. After review: a page copying or redrawing the marked element is looked at again before acting, and a single match that vanishes is a miss. A list the page redraws by reusing its elements can still hand a mark to other content between that last look and the action. Not covered: the general signal resolver (`resolve_adapter.js::gatherCandidates`, `locator.all()`) still holds elements by place number; a list bound by place ("always the first") stays by place on purpose.
- **Status:** fixed; retested 2026-12-23 on GitHub: 4 list replays, 12 counts, none wrong.
### MD-18 A workflow that asks for a yes first cannot be scheduled, and the reason given is about an AI agent

- **Happened:** In MR2a the build asked "Should someone say yes before it happens?" and the answer was yes. Saving a schedule for the approved workflow was refused: '"qa-md-mr2a-attend-option-renamed-..." has a step that an AI agent has to carry out, so it can't run on a schedule. Run it from a chat instead.' The workflow has no AI step: only the yes-or-no question.
- **Expected:** Either the schedule is saved and the run stops at the question, or the refusal says in plain words that this workflow asks for a yes first. The internal folder name should not be shown.
- **Evidence:** `evidence/MD-DEV/MR2a-approval-first-cannot-be-scheduled.png`, `MR2a-run1-confirm-first.log`.
- **Cause (from the code):** the yes-or-no question is built as an agent step, so the manifest says `uses_agent: true`, and `runtime/app/server.js` (`create_schedule`) refuses every such workflow without looking at whether the step only asks for a yes.
- **Fix:** 2026-12-20. Cause confirmed. The refusal now tells a "yes first" step from a part an AI carries out and names the workflow by its given name, never the folder name: '"<name>" asks for your yes before one of its steps, so someone has to be there when it runs. It can't be put on a schedule. Run it yourself when you want it done.' Which workflows may be scheduled is unchanged (`docs/TRD.md`: every agent step is refused); whether this one should be schedulable is asked in WAITING-FOR-OWNER row 28. Tests: `runtime/test/unit/test_schedule_refusal.js`; also checked once on the real engine with a temporary made-up pack (nothing saved).
- **Status:** fixed (the wording), not retested in the app. **It also affects MR1a and MR1b:** their approved workflows answered yes (`uses_agent: true` in both manifests), so their unwatched half cannot be scheduled. Before those renames are checked, record them again with "No, just do it" first in the script's `choices`.

### MD-19 GitHub's Labels page does not load its list in a Studio test

- **Happened:** Two separate builds of "open the Labels page, press a label" failed their test with "What this step needs to click or fill wasn't found on the page". The test page showed GitHub's "Oops we could not load the labels". The same page loaded in the recording browser both times, and in the Operations group page's GitHub tab.
- **Expected:** The page loads in a test as it does while recording.
- **Evidence:** `evidence/MD-DEV/MR2c-run1-labels-not-loaded.log`, `MR2c-run1-test-failed.png`, `MR2c-run2-labels-not-loaded.log`; dev sandbox `recovery.log`, runs `r_mxvf2w0y_pq07m` and `r_mxvf9bfy_8284i`.
- **Cause:** not investigated. It may be the site and not Conxa.
- **Fix:** not made.
- **Status:** open.

#### MD-01 seen again (MR2c)

On GitHub's issues list the page's own `is:issue state:open` was again recorded as typing and built two extra steps.

### MD-08 (sign-ins) - A removed application comes back
Happened: the orchestrator removed Shopify from the Operations group with the app's Remove button. The app confirmed it, and a later sync put Shopify back as "Not signed in", which blocks New workflow on the group page.
Expected: either the app does not offer Remove to someone who may not remove, or it says that only the admin can remove it.
Evidence: `PUT /groups/{id}/apps` answers 403 `admin_only_remove` for an app sign-in; `shared_google.pull_group_apps` then adds the app again.
Cause: the app removes the application only on this computer.
Fix: 2026-12-20. For a group the company shares, the app's "…" menu now says "Only your admin can remove this application." in place of Remove, and the backend refuses the removal too (`admin_only_remove`). The practice group, which is on this computer only, still allows Remove. Not covered: the "No" answer on the "did you sign in" card, and the website has no screen yet where the admin can remove one (TODO BUILD-131).
Status: fixed, not retested in the app. For this run Shopify was removed on the local dev cloud as admin.

### MD-01 Text the page puts into a box is recorded as typing by the person

- **Happened:** After a suggestion or a calendar day was pressed, the recording holds extra "type" events the person never did: "Mumbai, Maharashtra" and "Mumbai" after picking the city, "Wed, Jan 20" twice into Departure, "SBI Mutual Fund" and the full scheme name after picking them. They compile into extra "focus" and "type" steps. MW1a's test stopped at one of them (step 8, "Focus where else", two boxes tied).
- **Expected:** A step comes only from something the person did (CLAUDE.md, Compile).
- **Evidence:** `evidence/MD-DEV/MW1a-recorded-events-and-failure.txt`, `MW1c-recorded-events-and-failure.txt`. All have no `origin`, so they count as the person's.
- **Cause (likely, not proven):** `recorder/bridge.js` `emitEditableChange` only asks whether the person ever pressed or typed in that box. It has a `_pressing` guard for a list that fills the box, but that only holds while the press lasts. These fills seem to arrive afterwards, at `focusout` or a late flush, so the guard misses them. Seen in 8 of 8 MW1a recordings and in the one MW1c recording; not in the 3 MW1b recordings. EZ-31 in the Easy log was about the same kind of page-made change (a box the page emptied).
- **Fix:** the recorder (`recorder/bridge.js`) records a box's value only if the person has not acted elsewhere since they last edited it (`_pageWrote`). Keys that change no text no longer engage a box, so the Alt press the test driver makes to bring the window forward records nothing. Tests: `test_recorder_bridge_js.py::test_md_01_*`. Not checked: Chrome's own autofill in the recording window. A page button that itself fills a box (a paste button, a microphone) is now recorded as the press only.
- **Seen again (MW2a):** GitHub put the query back into the search box after Enter, which built two extra steps ("click into the search box again" and "type it again"), and the page's own `is:issue state:open` was recorded as typing (`evidence/MD-DEV/MW2a-recorded-events-and-failure.txt`, events 1 and 7).
- **Status:** fixed, not retested.

### MD-02 The first press of "Run test" started nothing (seen once, not confirmed)

- **Happened:** The script pressed "Run test" while Conxa was still writing a "Following up on what you told me earlier" reply. No test started in 5 minutes and the card stayed open. A second press later started it. No message was seen.
- **Expected:** The press starts the test, or says why not.
- **Evidence:** `evidence/MD-DEV/MW1a-run7.log`, `MW1a-run-test-card-not-started.png`.
- **Cause (from the code and the saved thread, 2026-12-22):** the press was refused, not lost. While a typed or follow-up message is answered the backend holds `replying` (`handlers/conversation.py::cmd_thread_turn`), the lifecycle then takes `test` away (`lifecycle.py`), and `flow_test_prepare` / `flow_test_run` refuse with `not_allowed_now` (`_require_allowed`). The only sign was a toast reading "Not yet — ready to test." (the lifecycle's own note), and the "Run test" button stayed live. The follow-up of MW1c's saved thread (`workflows/cd8863ba…/thread.jsonl`): summary card 14:46:58, hidden follow-up message 14:47:00, replies 14:47:03 and 14:47:18, test card 14:47:29 — a test is refused for about 20 s after the summary card shows "Test it".
- **Fix (2026-12-22, round 3):** the lifecycle's note while replying now says why ("the reply is still being written and may suggest a change"), so the refusal reads right; the "Run test" button is disabled with that note beside it until the reply is in (`TestCards.tsx::TestInputsCard`). After the reply flag is cleared the backend sends one more `thread_turn` event (`status: "settled"`, `handlers/conversation.py::cmd_thread_turn`), because "finished" goes out while the flag is still set and the screen could keep the button off. The rule itself (no test while a reply may bring a change) is unchanged. Tests: `test_lifecycle_rebuild_and_expiry.py::test_md_02_*`, `test_conversation_handlers.py::test_md_02_*`. **Not proven live:** this fits the log and the thread times, no run shows the toast. A live run should capture the toast text (or the `not_allowed_now` error in the backend log) at the first press. The summary card's "Test it" still vanishes (not disabled) while a reply is written, and a press in the first 2 s before the follow-up starts is refused with the new message. The test helper must wait for an enabled button, or press again once the reply is in.
- **Status:** fixed (cause from code, not seen live), not retested. **Seen again 2026-12-22 (MW1c, 2 of 2 builds):** the first press of "Test it" opened nothing; the second press opened the test card at once (the follow-up chat message was still being written, as before). The helper now presses again after 25 s (`MW1c-round2a-test-it-no-open.log`).

### MD-03 A dropdown with more than 60 choices loses the rest, the recorded one included

- **Happened:** Calendar's start-time list has 96 entries. The recorded time was 3:00pm, the 61st. The test card's "Start time" box lists 12:00am to 2:45pm only, is empty, and is required. No time from 3:00pm on can be chosen.
- **Expected:** The list holds the recorded value and every choice.
- **Evidence:** `evidence/MD-DEV/MW1b-test-card-start-time-list.png`; the card showed 61 options (60 and a blank), no "3:00pm", value empty.
- **Cause:** `conxa-builder/python/conxa_compile/recorder/bridge.js` line 1595, `_CHOICE_OPTIONS_MAX = 60`, applied with `slice(0, ...)` at lines 1683, 1715 and 1739.
- **Fix:** the recorder keeps up to 500 choices (a press on a 1000-item list cost 0.5 s) and always the chosen ones. The empty value came from the same cut: the picked option was not in the kept list. A list longer than 500 still offers only the kept ones. Tests: `test_md_03_*`.
- **Status:** fixed, not retested.

### MD-04 The date step on Google Calendar fails

- **Happened:** With Start time set by hand to 2:00pm, the test stopped at step 4, "Open the calendar for the start date" (`date_pick`, 18 Jan 2027): "This step sent its data to the app, but the result it showed when it was recorded didn't appear." No event was saved.
- **Expected:** The date is set and the run goes on.
- **Evidence:** run `r_mxv406br_fwpav` in the dev sandbox `recovery.log` (`outcome: failed, reason: unconfirmed, sent_data: true`). The step was compiled with strategy `typed_first`.
- **Cause:** not established (looked 2026-12-20). Known: the step holds no date format ("Jan 18, 2027" is not read by `date_picker.py::_infer_display_format`), so the run does not type the date and works the calendar. The calendar opened and stayed on December 2026 with the box still "Dec 20, 2026", about 3 s after the step began (one 2.5 s wait). The step's selectors (`#c100 > div.iGiNKd.cPMh0b > …`) match the recorded page in all three recordings, but no recording holds the calendar as first opened and the run saved no page. Possible, none proven: the popup's generated id `c100` differs in the run; the class `cPMh0b` is only there after the month moves; the "Next month" press did not land. "Sent its data" hid the real error. MD-01, 03, 05 and 06 do not touch this path.
- **Fix:** none for the date itself. The local run log now keeps the real error beside `action-sent-request` (`runtime/app/run.js`).
- **Captured 2026-12-22 (round 2, see below):** the step looks for the date popup by an id the page makes up on every load, so it is never there in a run.
- **Next live run must capture (asked before, now done):** the `recovery_skipped` line's `error` in the sandbox `recovery.log` (which part was waited for). With the calendar freshly opened in the run's browser, and again after "Next month": the popup wrapper's `id`, and the month box's `class` and `data-month`.
- **Round 2 (2026-12-22), the capture asked for above:**
  - MW1b run `r_mxyrol98_20rge`, step 4, `recovery_skipped` `error`: `locator.waitFor: Timeout 2500ms exceeded ... waiting for locator('#c98 > div.iGiNKd.cPMh0b > div.Q4y17 > span.mkaajd').first() to be visible` (`evidence/MD-DEV/MW1b-round2-recovery.log`).
  - Live Calendar, `tools/medium/capture-md04.mjs` (`evidence/MD-DEV/MW1b-md04-capture.txt`): the popup wrapper is `div#c44.gHQcAb` inside `#xStDaRo`. The month box is `div.iGiNKd.cPMh0b` and it has that class and `data-month="20261222"` as soon as the popup opens, and `data-month="20270101"` after "Next month" (so the class is not "only there after the month moves"). The only wrapper id seen: `c44` now, `c98` in the recorded step, `c100` in the first round.
  - **Cause (now clear):** the step's selector starts with the page's generated id (`#c98 > ...`). It changes on every page load, so the run cannot find the popup; the run waits 2.5 s and fails. Nothing to do with the month moving.
  - **Seen on Google Flights too (MW1a, run `r_mxyr1yrq_k8svt`, step 13):** the same error with `#ow19 > div.ZGEB9c.yRXJAe:nth-of-type(2) > ...` (`evidence/MD-DEV/MW1a-round2-recovery.log`). Both selectors keep a generated id, `selector_filters.py::is_framework_id` does not know the `cNN` and `owNN` shapes.
  - Expected fix: do not start a step's selector at a generated popup id (`c\d+`, `ow\d+`); tie it to the date box that opened the popup or to the popup's role.
- **Fix (2026-12-22, round 3, after three reviews):** none for the popup. Open, the date step stops safely; cause known: the popup is found by an id the page makes up on every load (`#c98`, `#ow19`). Three attempts at a run-time fallback (find the one new visible popup, look for its parts only below it) were each shown by review to be able to click a wrong element or day, so the fallback was taken out: the step fails with "could not wait for the calendar", as before. Review findings kept for the design task (BUILD-132 in `TODO.md`): a day clicked in the wrong month and reported OK when no heading was recorded; the recorded path matching a different widget that now owns the id; previous/next arrows and year/month lists found anywhere on the page; a regression against the old behaviour for ids that exist only while the calendar is open; the fallback always stopping when an earlier step had already opened the calendar. A safe fix needs the recorder to describe the popup by something steady and a calendar-level identity check that proves the right calendar. `is_dynamic_id` was not widened (a first try let `#root > div:nth-of-type(2) > button` through as a trusted id signal and changed hashes; `test_dynamic_id_rules_kept.py` pins the old rule). **Kept:** a year or month list that cannot be set, with no heading to read the month from, now stops the run instead of clicking the day in whatever month shows (`handlers.js::_driveDatePickerGrid`; test `runtime/test/unit/test_calendar_lists_fail_closed.js`, real Chromium). MW1a and MW1b still need a way to set these dates; do not claim they work.
- **Round 4 (2026-12-23):** the date is typed into the box instead. Cause, plan and what was built: "MD-04 / BUILD-132: date typed into the box" at the end of this file.
- **Status:** fixed in tests, not retested live. MW1a and MW1b must be recorded again.

### MD-21 The video check failed once with "analysis_failed" (transient)

- **Happened:** MW1a, one recording of 4 min 16 s: after saving, "Couldn't watch the recording. The video service couldn't read this recording (analysis_failed)." No questions came and the script waited 15 minutes for nothing.
- **Expected:** a retry by itself, or a clear reason.
- **Evidence:** the app text at 18:42; pressing "Retry" once worked and the build went on (`evidence/MD-DEV/MW1a-round2.log` is the later good run).
- **Cause:** not investigated (video service or cloud side). Seen once in 7 recordings.
- **Fix:** none. Status: open, needs a second sighting.

### MD-22 A suggestion pick keeps a removed input and fails with "Input is empty"

- **Happened:** MW1c: "Which of these change each time?" was answered "Nothing changes". The typing step became the fixed text "SBI" and the workflow has no inputs. The test then failed at step 7, "Pick the fund house from the narrowed list": `Input "select_mutual_fund" is empty, so no suggestion can be picked.` It stopped before anything else ran (44 s).
- **Expected:** the pick looks for the recorded words "SBI" (or the step is built as a fixed pick).
- **Evidence:** `evidence/MD-DEV/MW1c-round2-step7-hints.json`, `MW1c-round2-recovery.log`. The built step 7 has `handler_hints.suggestion_input = "select_mutual_fund"` and no `suggestion_text`, while `inputs.json` is empty and `entity_binding` is the literal "SBI". `runtime/app/handlers.js::suggestionWords` reads `inputs[suggestion_input]` first, finds nothing and has no recorded words to fall back on (the EZ-74 fallback is only used when `suggestion_input` is empty).
- **Cause (from the saved pack):** giving up the input does not clear `suggestion_input` or set `suggestion_text` on the click that picks the suggestion. Fixing MD-07 (inputs removed) exposed it.
- **Fix (2026-12-22, round 3):** `workflow_mutations.py::merge_skill_inputs`, the one door every input removal passes ("Nothing changes", "Always this one", Human Edit), now turns a pick whose input is gone into the recorded fixed words: `suggestion_input` is cleared. A pick straight after its typing step gets `suggestion_after_typed` (as EZ-74), so the words are read from that step when the package is built and a later edit of the typed text is followed; with another step between them the pick keeps the typing step's own fixed text, else the removed input's default; never both empty without the flag (`_fix_picks_of_dropped_inputs`; also inside branches, loops and popup choices). The real "Nothing changes" path first puts the text back and drops the typing step's `input_binding`, so an unbound fixed text counts as the removed input's own; the first version missed this and left both words empty (tested through `plan_answer` and `_apply_clarify_ops`: `test_compile_flow.py::test_md_22_*`). A click that follows typed words and finds none now stops the run in plain words instead of clicking the recorded option (`handlers.js` click), and the build refuses such a step so a runtime from before cannot pass it (`skill_package_builder_saved_skill.py::_follow_typed_pick`). The caller's own document is not changed. Test: `test_dropped_input_pick.py` (built from `MW1c-round2-step7-hints.json`). After review 3: only the nearest typing step before the pick counts (a text typed in another box, or in a sibling popup option, never leaks in); a pick whose typing step still says `{{input}}` is left alone; a short text or an email address is picked the same way whether or not another step sits between (the run needs exactly one matching option), and the build refuses only a pick with no words at all, with a message that says what to change. MW1c's saved workflow still carries the old hints: build it again from its recording, or answer "Nothing changes" again.
- **Status:** fixed, not retested. FAIL of MW1c.

### MD-05 Typing a year into a date box records the half-typed years

- **Happened:** Typing 2026 into a date box recorded four date picks: 0002, 0020, 0202, 2026. The built workflow's test card was filled with "From date: 0002-11-02" and "To date: 0002-11-13".
- **Expected:** One date, the finished one.
- **Evidence:** `evidence/MD-DEV/MW1c-recorded-events-and-failure.txt`.
- **Cause (likely):** the recorder's `change` path for date boxes sends every intermediate value, and the first one becomes the recorded value. Seen in the one MW1c recording that was saved, on both date boxes (six half-typed picks).
- **Fix:** consecutive `date_pick` reports from one date box are merged and the last one is kept (`session.py::_should_merge_typing`), and a date box no longer records a `type` step as well. Tests: `test_md_05_*` in `test_recorder_bridge_js.py` and `test_recorder_tab_identity.py`.
- **Status:** fixed, not retested.

### MD-06 Two lists with different visible labels are both called "Select"

- **Happened:** "Select Mutual Fund" and "Select Scheme" were both recorded as a box named "Select". On a fresh page the test stopped at step 5: 2 matches, margin 0.13, 0.15 needed. Steps were labelled with an internal page id, "r 375fiv5ualtb", and that id became an input the person is asked to fill in.
- **Expected:** The visible label tells the two lists apart, and no internal name is shown to a person.
- **Evidence:** `evidence/MD-DEV/MW1c-recorded-events-and-failure.txt`.
- **Cause:** two. (1) The box's placeholder ("Select") came before its own tied label in the one name rule all three parts share. (2) The radio group had no legend, so its input was named after React's generated form-field name (`_R_ppfiv5ualtb_`).
- **Fix:** 2026-12-20. A label tied to a form control now names it before title and placeholder (`identity_bundle.py`, `accessible_name.js`, `page_scripts.js`; fingerprint field `label_tied`). A pack built before is still compared by its old name (`resolver.js::liveName`). A framework's generated id names neither a choice nor a typed input (`selector_filters.py::is_framework_id`). Tests: `test_input_names.py`, the shared descriptor and name fixtures, `test_resolver.js`. **Not covered:** a radio group with no legend is now called "choice", not by a question found on the page.
- **Status:** fixed, not retested. MW1c must be built again (a rebuild of the old recording is enough for both names).

### MD-07 "Always the same" answers do not remove the inputs

- **Happened:** In MW1b the person answered "Always use January 18, 2027 at 3:00pm" and "Nothing changes", and the location question "Always picks the same suggestion". The test card still asked for "Start time" and "Add location" (the title was rightly an input, marked while recording). The app then only proposed a change for the time, to apply by hand. In MW1c the person answered "Always this one" twice and "Nothing changes", and the test card still asked for the radio button choice and both dates.
- **Expected:** What the person said is the same every time is not asked for again.
- **Evidence:** the workflow threads of `QA-MD-MW1b calendar event 20261220002233` and `QA-MD-MW1c NAV history export 20261220004453` in the dev app.
- **Cause:** found 2026-12-20 from the saved builds. An unticked value stays an input while anything still names it, and the removal is silent. (1) MW1b "Add location": the Save step's check names three values; each got its own patch carrying the whole check, so the last one put the others back. (2) MW1c radio: step descriptions ("Click {{…}}") named it, and every save writes the name back into them (`prose_binding.bind_prose`). (3) MW1c dates: a plain date box is a `date_pick` with no calendar, which the "which change" card never offered. (4) "Always this one" about the radio's label was not applied to the radio, a separate recorded event. MW1b "Start time" was MD-03 (the recorded choice was not kept, so it was not offered).
- **Fix:** 2026-12-20. Reproduced (`conxa-cloud/tests/test_fixed_answers.py`). All fixed values are put back into a step together (`clarify._restore_ops`), a description no longer keeps an input, a plain date box is asked about, and "always this one" about a pressed label also fixes the control that press set. The two saved builds replayed through the real edit commands: MW1c is left with no inputs, MW1b with the title and the start time (MD-03, needs a new recording). "Always that date" and a test's "always what I recorded" had fault (1) too. **Not covered:** a free-text answer to a question the video check asked ("Always use January 18, 2027 at 3:00pm") is not itself turned into an edit; the "which change" card still starts with those values ticked.
- **Status:** fixed, not retested. MW1b must be recorded again (MD-03). MW1c: build it again (MD-01 and MD-05 need the new recording for the extra typing steps).

### MD-09 A search result whose title holds more than the typed words is not found, even with the recorded value

- **Happened:** On GitHub "Listen for print dialog" was typed into the issue search and the result "[Feature] Listen for print dialog" was clicked. The test ran the search and stopped at step 8: "The row this step works on is not on the page." The row was on the page, the last of 14 results. No number was read. The chat also said it "couldn't make" the picked title change each run after the person answered "Different every time".
- **Expected:** The click follows the one row that contains the input (CLAUDE.md, Compile, third exception).
- **Evidence:** `evidence/MD-DEV/MW2a-recorded-events-and-failure.txt`, `MW2a-row-not-found.jpg`, `MW2a-run2.log`. Built step 8 binds the row with `identifier: "{{search_issues}}"`, `match: "whole"`, `confirmed: false`.
- **Cause (likely, not proven):** the row is asked to show the typed words as a whole value, and the title has "[Feature] " in front. `build.py::_follow_searched_row`, which would set `match: "contains"`, skips a binding that already holds an input. Seen in one build. `template_identifier` alone would have kept the prefix (`[Feature] {{search_issues}}`), and the built binding holds a bare `{{search_issues}}`, so it came from somewhere else.
- **Fix:** 2026-12-20. Reproduced. The row was bound to the typed words, then named for the input before the step that follows a searched row ran, so that step skipped it and the row was asked to show the words on their own. When the recorded row shows them only inside longer words, a click or read that can be undone now takes the one row containing the input (`build.py::_follow_searched_row`, `entity_binding.py::row_holds_only_inside`). A row follow is recorded with its typed words, so the second opinion's other rewrites are no longer lost when one follows (`follow_judgement`). **Not done, waiting for the owner (row 27 of `WAITING-FOR-OWNER.md`):** what the click looks for inside the row stays as recorded; changing it to "the thing that contains the input" is saved as `evidence/MD-DEV/MD-09-follow-clicked-words.patch`. **So today:** the recorded search finds its result again. A different search works only where the site gives result links a test id (GitHub's issue list does); elsewhere the step stops without clicking. The chat still says it "couldn't make" the picked title change after "Different every time". Tried with the real recorded step and the real resolver in Chromium on a copy of the list, not on GitHub. A step that cannot be undone still fails closed here.
- **Status:** partly fixed. Retested 2026-12-23 on MW2a: three other titles each opened the right issue. A site with no test id on result links was not tried; the rest is an owner decision.

### MD-10 A value that was read is named after the nearest heading

- **Happened:** The issue number was captured and then called "Repository navigation": the person is asked "Show \u201cRepository navigation\u201d to the user when it finishes?". In MW2b the phone number is called "Extracted value".
- **Expected:** A name that says what was read, such as "Issue number" or "Phone".
- **Evidence:** `evidence/MD-DEV/MW2a-run2.log`; built step 9 has `value: "repository_navigation"`.
- **Cause:** not investigated.
- **Fix:** 2026-12-20. Cause: the anchor "div" counts as a page part, so the section heading was used, and GitHub's was its hidden "Repository navigation". A menu's heading no longer names anything. A read named by nothing on the page takes the second opinion's step meaning ("read_issue_number" shows as "Issue number"): a judgement call that this is meaning the second opinion may write; it never changes how the value is found. Only words that name the field are taken, those in the section heading (not the page's own title) or in the element's class names ("issueNumberText"), so a record's name ("read_john_smith_phone") is never used; a meaning with any other word is dropped. A label or unit beside the value (MD-14) names it first.
- **Status:** fixed; seen on MW2a 2026-12-23 ("Issue number").

### MD-11 A search result opened in a new tab is replayed as the recorded record's address

- **Happened:** The account "QA13 Beta" was searched and its link was Ctrl+clicked. The recording holds no click, only a move of the new tab to the record's address. The built workflow has "open a new tab" and "open `.../Account/001gL00002JnBYdQAN/view`". Every run would open QA13 Beta, whatever account name it is given.
- **Expected:** The new tab opens the result found by the input, or the build asks or refuses. It must not read another record without saying so.
- **Evidence:** `evidence/MD-DEV/MW2b-recorded-events-and-failure.txt` (built steps 5 and 6), and `MW2b-test-input-alpha-opens-beta.png`: a test with the input "QA13 Alpha" opened the tab "QA13 Beta | Account" and offered Beta's phone.
- **Cause (likely):** `recorder/bridge.js` near line 3055 drops the press on purpose for Ctrl+click on a link and records the new tab by its address.
- **Fix:** 2026-12-20. Ctrl/Cmd-click and middle-click on a link are recorded as a click marked "new tab" (`bridge.js`, `session.py`). The tab it opens counts as opened by the page, so the build adds no address step and drops the new tab's own redirects (`navigation_effects.py`). The click follows the searched words like any result click, and a run presses it with Ctrl (`handlers.js`). The click is never cleared away as "did nothing" or swapped for an address, and a test run's own new tab stays under the shield (`browser_panel.js`). Review follow-up: only web links without `download` count, a press the page cancels is dropped, the click counts as undoable only when the page recorded no effect, and an older engine refuses the workflow (`new_tab` capability). Tests: `test_new_tab_link_click.py` and cases in the recorder, runtime and app tests. **Not covered:** "Open link in new tab" from the right-click menu and Shift-click still record the recorded record's address; a link with `target=_blank` was not tried in the app; when several tabs are opened and only a later one is used, a run can bind the wrong one (tabs are matched in opening order).
- **Status:** fixed for Ctrl+click: retested 2026-12-23, "QA13 Alpha West" opened its own record. Other accounts not reached (MD-25).

### MD-12 The step that reads a phone number looks for a link named after the recorded number

- **Happened:** The phone "222-0002" was captured. The read step's target is `role=link[name="222-"]`. The test, run with the recorded account, stopped at step 7: \'No item matches "222-"\' and asked "Is this the right one?" under "Paused \u2014 a popup needs your decision", although there is no popup.
- **Expected:** The value is read from the Phone field, whatever number it holds.
- **Evidence:** `evidence/MD-DEV/MW2b-recorded-events-and-failure.txt`, `MW2b-test-paused-on-phone.png`, `MW2b-run3.log`.
- **Cause:** not investigated. Seen with it: the read step's element description is empty, its second selector is `/a[1]` (the link is probably inside a shadow root), and its nearby words include Salesforce's "Sorry to interrupt ... CSS Error" box.
- **Fix:** 2026-12-20. Cause: the trailing-count rule read "0002" of "222-0002" as a live count and kept "222-" (`identity_bundle.py::strip_volatile_count`); a count now has to leave words behind. And nothing recorded could find another account's number: the recorder now keeps the words beside the value ("Phone number") and a run finds the one value with them (see MD-14). Tried on a page built like the Salesforce field (label and value in shadow roots), not on Salesforce; if Salesforce puts other words inside the field's box, no words are kept and the step behaves as before.
- **Status:** retested 2026-12-23: the run no longer looks for a link named after the number, but reads the wrong words (MD-25).

### MD-13 A list whose sign-in has ended does not stop, and says nothing while it waits

- **Happened:** In MW3b the Salesforce sign-in used for runs had ended. Row 1 stayed "started" for about 11 minutes with the Salesforce login page in the app browser. The list screen showed only "0 of 4 finished ... still to run": no word about a sign-in. When that window was closed (the script's cleanup did it), row 1 failed with "The sign-in was not finished, so the run did not start" and the list went straight on to row 3, which waited for the same sign-in again. It ended only because "Stop after this row" was pressed and the window was closed. My applications still said Salesforce "Signed in" until its Check button was pressed (09:03), then "Could not confirm the sign-in".
- **Expected:** The list says it is waiting for a sign-in, and a sign-in that is not finished stops the list at once (`run_list.py`: "the sign-in is gone ... The list stops at once").
- **Evidence:** `evidence/MD-DEV/MW3b-list-waiting-on-salesforce-signin.png`, `MW3b-list-second-row-no-signin-message.png`, `MW3b-list-journal-signin.json`.
- **Cause (from the code, not proven by a fix):** the row waits in the awaiting-sign-in loop of `computer_runtime.py`, which does not look at whether the run may wait, so a list row waits although the code's own comment says it never does. `computer_runtime.py` also marks this failure `kind: "sign_in"` with no `signed_out`; `run_list.py::Batch.step` stops only on `signed_out` or the kinds in `_WHOLE_LIST_FAULTS`, which do not hold `sign_in`. The list screen does not show the run log's waiting line.
- **Fix:** 2026-12-20. Cause confirmed by test. A row still waits for the sign-in (the person pressed Run and is there), and the list screen now says "Waiting for you: sign in to Salesforce in the window on the right. The run carries on after." A sign-in that is not finished, or that ran out, stops the list at once: "Stopped at row N: you need to sign in to Salesforce. Sign in, then continue. Row N will not be tried again, so run it by itself if it is still needed." (Changed by MD-20: when the sign-in was missing before step 1, row N is not spent and the list carries on from it.) The other rows stay resumable. A sign-in that ends in the middle of a row no longer parks or restarts that row (`server.js`, `trigger !== "list"`); the row reports it and the list stops. Tests: `test_run_list.py::test_md_13_*`. **Not covered by a test:** the mid-row path in the engine, and the screen line itself (type check only). "My applications" still says "Signed in" until Check is pressed; not changed.
- **Status:** fixed, not retested.

### MD-20 A scheduled list with an ended sign-in uses up one row at every look

- **Happened:** Found by reading the code while fixing MD-13, then reproduced in a test (not seen on screen). A scheduled or "when a new list arrives" list with nobody signed in stopped after one row, but each later look (every five minutes for arrivals) reopened the same list and marked one more row "did not finish" without running it, with a notice each time.
- **Expected:** No row is spent while nobody is signed in. The list stops, says so once, and carries on after the sign-in. No row ever runs twice.
- **Cause:** sign-ins are looked at before step 1, but `run_list.py::Batch.step` wrote every such row down as failed; the engine did not say whether any step had run, and `scheduled_list.py` reported every look as a new run.
- **Fix:** 2026-12-20. The engine says `not_started` only where it refuses before the first step and the call carries on nothing earlier (`server.js`: the scheduled refusal, the sign-in wait and a launch refusal). Only with that word is the row taken back out of the journal; without it the row stays written down, as before, and if Conxa closes in between it reads "check by hand". The same sign-in stop is noticed and listed under Recent runs once (`nothing`), until a row runs again. This also means a watched list no longer loses the row when its sign-in window is closed. Tests: `test_scheduled_list.py::test_md_20_*`; the engine's answer was checked once on the real engine with a temporary made-up pack. **Limits:** a sign-in lost in the middle of a row still spends that one row; an app layer older than this fix spends rows as before.
- **After review (2026-12-20, also MD-13 and MD-18):** a list's one yes now reaches a "confirm before" step met after a sign-in wait (an older bug: the row failed half done); a followed run records why it ended for a sign-in (`sign_in` in `get_execution_status`), so a second refusal stops the list too; a sign-in window that did not open is worded as that, not as the person's sign-in; the schedule refusal looks inside loops, branches and popup options. Tests in `test_scheduled_list.py`, `test_schedule_refusal.js`.
- **Status:** fixed, not retested.

### MD-14 A value that is read is found only by its place on the page

- **Happened:** In MW3c the "799 stars" text on `octocat/linguist` was captured. The built step's only way to find it is a page position (`//div[1]/div[2]/.../span[1]/strong[1]`). On `octocat/git-consortium`, one repository further, it matched nothing and the test failed at step 5. The app had asked "I can only find the stars by its place on the page. Is it always in the same place?"; the person's natural answer, yes, leads to this failure. The steps before it (filter, open the repository named in the list) worked. The same build tested with the recorded value `linguist` passed, so the page width is not the cause.
- **Expected:** The count is found by what stays the same ("stars"), on any repository's page.
- **Evidence:** `evidence/MD-DEV/MW3c-run10.log`, `MW3c-test-failed.png`; dev sandbox `recovery.log`, run `r_mxv9yveu_ne1er`.
- **Cause:** not investigated. Close to MD-12.
- **Fix:** 2026-12-20. Cause: the recording kept nothing about the value but its place and its own digits. The recorder now keeps the one run of words right beside it ("stars"), never a box that holds more than those words. The build uses them when every other way to find it is a place or the value itself, and a run takes the one visible value with those words or fails (`bridge.js::captionOf`, `page_scripts.js::elementsCaptioned`, `resolution.js`). The words must stand only once on the page (titles and buttons aside), so an empty field never gives another record's value; a page with more elements than a run can check is refused. The "is it always in the same place?" question is not asked then. Limits: a unit that changes with the number ("1 star") fails; a value with no words beside it, or words that are on the page twice, stays found by place; if this record has no such field at all and one other place on the page shows the same words, that value is read; the words beside can still be a name in a list with no labels (a value that follows a customer's name), which then fails on another record. Tried on a page built like GitHub's, not on GitHub.
- **Status:** fixed, not retested. MW3c must be recorded again.

### MD-15 A box is named after its example text

- **Happened:** The Salesforce new-lead email box became an input called "name example com", in the list screen.
- **Expected:** "Email", the box's own label.
- **Evidence:** `evidence/MD-DEV/MW3b-run6.log` (line "list fields").
- **Cause:** the Salesforce label is tied to the box (`<label for>`), but inside a shadow root. `bridge.js` looked for it with `document.querySelector`, so it called the caption a guess, and a guessed caption loses to the placeholder.
- **Fix:** 2026-12-20. The recorder reads the tied label from the box's own shadow root (`el.labels`, `getRootNode`); the runtime does the same for `aria-labelledby`. An example value ("name@example.com") never names an input (`input_binding.py`). Tests: `test_md_15_*` in `test_recorder_bridge_js.py`, `test_input_names.py`.
- **Status:** fixed, not retested. A rebuild of the old recording gives the name "email"; record MW3b again for the box to be found by "Email".

### MD-16 A number box with no label is named after its own value, and the run types "{{92323}}"

- **Happened:** In MR1c the number 92323 was typed into the story points box of Jira's Create window and marked as changing each run. The built workflow has the step `type {{92323}}` but no input called 92323: the test card asked only for the ticket summary. The test stopped at "Type into \u201c92323\u201d" with "Cannot type text into input[type=number]": the run typed the braces themselves. In a text box it would likely write "{{...}}" into a real record (not tried). The step's name shows the recorded number to the person.
- **Expected:** The box is named by its field ("Story points"), the value is an input on the test card, and a placeholder with no input never reaches a page.
- **Evidence:** `evidence/MD-DEV/MR1c-number-box.txt`, `MR1c-test-failed-number-box.png`, `MR1c-run2.log`.
- **Cause:** the number "pill" beside the box shows what is typed, and the recorder took that text as the box's caption. The name `92323` starts with a digit, so it was no valid placeholder: it was left off the input list and the runtime typed the braces.
- **Fix:** 2026-12-20. Nearby text that repeats what the box holds is never its caption, and no further text is guessed for it (`bridge.js`). Every input name made from page words is a valid placeholder or is not used (`input_binding.py::input_name`, also used for choices and lists). A typing step whose whole value is an unfillable `{{...}}` stops and types nothing (`interpolate.js::typedText`). Tests: `test_md_16_*`, `test_input_names.py`, `test_interpolate.js`. **Not covered:** the box is called "number", not "Story points": the page ties no words to it. The build's second opinion may rename a made-up name like this one; that was not tried.
- **Status:** fixed, not retested. A rebuild of the old recording already stops the braces being typed (the input becomes "number"); MR1c must be recorded again so the step name and selector stop saying "92323".

### MD-17 A second Conxa account on the same computer takes over the "start at login" entry

- **Happened:** Saving a schedule in the dev app (MR1fx) rewrote the Startup shortcut "Conxa Runner.lnk". Until then it belonged to the installed Conxa app's account (its marker dates from 11 December). It then started the dev scheduler at login instead. The installed app will not write it again, because its own marker says it already did.
- **Expected:** Each account keeps its own start-at-login entry, or the entry is checked and written again when it points elsewhere.
- **Evidence:** the two `computer/data/scheduler/.autostart` markers (installed account 11-12-2026, dev account 20-12-2026 09:41); the shortcut's arguments named only the dev folders.
- **Cause (from the code):** `computer_runtime.start_scheduler` writes the entry only when the account has no `.autostart` marker, and all accounts share one shortcut name.
- **Fix:** 2026-12-20. Each account folder now has its own entry (Windows shortcut and Mac LaunchAgent), and the entry is written on every scheduler start, so a lost one comes back. The old shared entry is removed only by the account it starts. Tested with temporary folders only; the Mac half never on a Mac. The tester had removed the dev shortcut and the dev marker. The installed app gets its entry back once it runs a build with this fix (WAITING-FOR-OWNER row 20). Its scheduler process was still running and both its schedules are switched off.
- **Status:** fixed, not seen live.

### MD-23 The result click after a search becomes its own second input

(Entry written 2026-12-23 from the round 2 evidence; `MW2b.mjs` already named it, and the entry was missing from this log.)

- **Happened:** In MW2b "QA13 Beta" was typed into the list search and the matching account link was Ctrl+clicked. The build asked for two inputs, "Search this list" (filled with the recorded name) and a second one for the click ("Account name 2" in one build, "Account" in the next), left empty.
- **Expected:** One input: the click follows what was searched.
- **Evidence:** `evidence/MD-DEV/MW2b-round2-step5.png`, `MW2b-round2b-inputs.png`, `MW2b-round2b.log`.
- **Cause:** not investigated.
- **Fix:** none. `MW2b.mjs` gives both boxes the account name.
- **Status:** open; still two inputs on 2026-12-23 ("search this list", "account").

### MD-25 A read by the words beside a value returns other words and the run says "Done"

- **Happened:** MW2b, test with "QA13 Beta" passed and approved. The run with "QA13 Alpha West" opened the right account (`001gL00002Jn2hSQAR`, checked on the site) and reported `phone_number: Details`, "Done". The account shows 333-0003. The same again with `--runs-only` (2 of 2 runs).
- **Expected:** The phone number, or a stop. Never other words.
- **Evidence:** `evidence/MD-DEV/MW2b-retest-20261223.log`, `MW2b-retest-20261223-runs.log`, `MW2b-retest-west-page.png`; runs `r_mxz3uviv_5e7o6`, `r_mxz40nw...` (recovery.log step 6: resolve `signal: caption`, proof `proven`).
- **Cause:** (1) The number check is lost when the workflow is packaged: the saved skill has `extract.expect: "number"`, the installed `execution.json` has no `expect`, because `skill_package_builder_saved_skill.py` (about line 693) copies only attribute, pattern, column and caption. So the runtime never refuses words (the BUG-014 check). (2) The words beside the value match the wrong link: `elementsCaptioned(a:visible, "Phone number")` run later on the same page matched the "Contacts (0)" link and not the phone link; during the run it gave "Details". Why the phone link itself is not matched is not investigated. The recorded target is still `role=link[name="222-0002"]`, which the caption replaces.
- **Fix:** 2026-12-23. Part (1): the package now keeps `expect` (`skill_package_builder_saved_skill.py`), so words such as "Details" or "Contacts (0)" stop the run; a workflow built before must be built and approved again. Test: `test_extract_step.py::test_md_25_*`. Part (2), why the words beside the value led to another link: not found. No copy of the page was kept and Salesforce was signed out in Chrome. A text value (not a number) read by its words has no such check. Since the review, a number read that finds words is looked at again within the step's time before stopping (`resolution.js`), and the chosen element is checked again right before it is used. **Open work:** the rule for "the words right beside a value" (`bridge.js::captionOf`, `page_scripts.js::elementsCaptioned`) can take words that are not the value's own label; a code review raised this and proposed a guard on that rule, to be changed in recorder and runtime together with the shared test. Not changed here. The proposal: for every read, accept a match only if the label's box is next to the value's box on screen (same line, or directly above or below with a small gap and horizontal overlap). In the saved screenshot the phone number is about 25 px below its label, "Details" about 115 px and "Contacts (0)" about 300 px. It can only add stops. It does not make the phone link match; on the next live run, log why `captionOf` gives no words for the phone link.
- **Status:** the wrong words did not come back and the right number was found in 3 of 3 runs on 2026-12-23 (several `caption` misses first, while the page filled in). Why "Details" matched before is still not shown; the open work above (the caption rule) stands. A text value has no such check.
### MD-26 Opening a search result is judged "can't be undone"

- **Happened:** MW2a, both builds on 2026-12-23 asked "Should someone approve it before it happens?" about the click that opens the issue found by the search (answered "No, just do it").
- **Expected:** Following a link to a page can be undone, so nothing is asked.
- **Cause:** not investigated. It did not stop the three runs.
- **Fix:** none. **Status:** open.

### MD-27 A run gives up while the page is still loading

- **Happened:** MW3b. The run opened the new-lead address, and about 9 seconds later failed step 2: "The button or box this step uses is not on the page." 2 of 2 test runs and 3 of 3 list rows today; one test run earlier the same day passed.
- **Expected:** The run waits for a page that is still loading.
- **Evidence:** `evidence/MD-DEV/MW3b-retest-20261223c.log`, `-list.log`; run `r_mxz4qrff_kv8g9`: `_evidence/pre_step.jpg` shows the Salesforce loading screen, `failure.jpg` shows the loaded form with the Last Name box. In an ordinary tab the box appeared 3 to 6 s after opening.
- **Cause:** confirmed from run `r_mxz4qrff_kv8g9`: step 2 looked for 2.5 s, then settle and free recovery; 9.2 s after the address opened. The loading screen is still and carries no busy marker, so the settle check calls it ready (`_evidence/pre_step.jpg`), and `domcontentloaded` fires long before the form is drawn.
- **Fix:** 2026-12-23. No trustworthy readiness signal, so the first step after opening an address (or Back/Forward) looks for an element that is not there yet for up to 20 s (`CONXA_AFTER_NAV_BUDGET_MS`), once; it acts as soon as the element appears. Not for optional steps. Frame and tab markers in between keep the wait; a step that cannot be done twice gets no longer wait once an attempt may have acted, and is not sent again during one (the ordinary 2.5 s retries are unchanged, so it can still be sent twice inside them). Reading a table cell by its column, reading a whole list and listing rows for a repeat get no after-navigation wait. A run that is really broken at that step now fails about 17 s later. Test: `test_md_24_27.js`.
- **Status:** fixed; retested 2026-12-23: test run and 3 list rows got past the loading screen (MW3b PASS).
### MD-29 Google Flights: the departure date is still a fixed click on a day, and the date input is never made

- **Happened:** MW1a recorded again after the BUILD-132 fix. The build asked "Which departure date should it search each time?" and was answered with the "a date you give each time" option. The built workflow has no date input. The date is a plain click on the calendar cell "24 ₹5,910" (day number and that day's price). The app says: "The departure date is still the one from your recording. The step 'Click on ‘24 ₹5,910’' picks that fixed day, so it won't take a date you give each time. No change could be prepared for that."
- **Expected:** A typed step on the main Departure box, and a date input that changes the date on the site.
- **Evidence:** `evidence/MD-DEV/MW1a-build132.log`, `MW1a-build132-test-card.png`, `MW1a-build132-events-and-steps.txt` (events: click on the "Departure" box, click on a div "24 ₹5,910" with no date-picker data, click "Done"; step 13 is a `click`, not `date_pick`). One recording. Not tested or approved, no run made.
- **Cause:** (2026-12-23, from the session's `events.jsonl` and saved pages.) The recorder did store date-picker data for the "24 ₹5,910" click (`date_context`: day, 2027-01-24, the main box as its field); the evidence file above missed it. The compiler threw the pick away for two reasons. (1) The main Departure box stays empty until "Done": only the popup's own second "Departure" box showed "Sun, Jan 24" after the click. The day click therefore read as "field unchanged", which means "not a pick". (2) The page adds a class above the main box when it gets the focus, so the box's path at the day click no longer equalled its path at the opening click, and that click would not have been folded in. A run would also have failed: it reads the main box, which is still empty before "Done".
- **Fix:** **Plan and built (2026-12-23).** (1) Recorder: when the main box did not change, the value is read from the popup's own copy of it: the one visible box with the same label in the dialog the calendar is in, and only if it changed. (2) Recorder and compiler: the date box carries its element token (`field_ref`), and the opening click is matched by that token first. (3) Run: after typing, the main box or, while the popup is open, that same copy must read exactly the asked date; a box with another label (Return) never counts. "Done" stays its own step and commits the date. Tests failed first. Also checked on the page saved in this recording, with the page's own scripts off: the pick now builds as a typed `date_pick` with input `departure`, format `ddd, MMM D`.
- **Status:** fixed in tests, not retested live. Record again (the recorder changed).

### MD-30 A flight search workflow asks for a hidden "Secret sig" input

- **Happened:** Same build. The only input is "Secret sig" (hidden, required, empty password box on the test card). Step 1 opens `https://www.google.com/sgsync?url=...travel/flights...&sig={{secret_sig}}&...`, a Google sign-in redirect address, not the Flights page. Nobody has a value for it, so the test cannot be run as offered.
- **Expected:** The workflow opens the Flights page that was typed into the address bar and asks for no secret.
- **Evidence:** `evidence/MD-DEV/MW1a-build132-test-card.png`, `MW1a-build132-events-and-steps.txt`. One recording; whether it happens every time was not checked.
- **Cause:** The person typed the Flights address. The site's server answered with its sign-in sync address, which carries a one-time `sig`, and that page then moved on to Flights by itself. The recorder kept only where the browser landed first, not what was typed. `sig` was hidden as a secret, and the compiler turns every hidden address value into an input the person must fill in.
- **Fix:** **Plan and built (2026-12-23), no site names.** The browser's own history keeps the address that was typed (`userTypedURL`; checked in Electron after a server redirect). The recorder now stores it as `typed_url` when the landing differs. When the landing holds a hidden value, the step opens the typed address instead. A secret the person typed themself (an invite link) is still an input, and a landing with nothing hidden is opened as recorded. Tests failed first.
- **Review fixes (2026-12-23):** the typed address is written to the recording only when it is used (the landing holds a hidden value), only when the browser says it was typed (Chromium also fills it for a link the page followed), and never when it holds a user name or password. A secret in the path itself (`/reset/<token>`) is not hidden by the address scrubber; that question went to the owner.
- **Owner decision (2026-12-23):** refuse secret-looking start addresses. When the workflow's start address, typed or landed on, has a reset, invite, verify (or similar) word in its path followed by a long part of mixed letters and digits, the build stops: "This recording starts on a private link, like a password reset or an invitation. Conxa does not keep such an address. Please record again, starting from an ordinary page of the site." Code decides, with no site names (`conxa_core/redact.py::secret_looking_path`, `build.py::secret_start_refusal`). Record ids, order numbers and document ids with no such word before them still pass (tested both ways). Addresses later in a recording are not checked.
- **Status:** fixed in tests, not retested live. Record again (the recorder changed).

### MD-31 A typed Flights address is still kept as a sign-in redirect with a "Secret sig" input (MD-30 not fixed live)

- **Happened:** MW1a recorded again on build `bfa627d3` after typing `https://www.google.com/travel/flights?hl=en` in the address bar. Step 1 is `https://www.google.com/sgsync?url=...travel/flights...&sig={{secret_sig}}&...` and the workflow requires a hidden "Secret sig" input. The test was run with date 2027-03-08 and a dummy "x" in that box: step 1 stayed on the sign-in sync page and the test failed at step 2 "Open the trip type menu showing Round trip". No Flights date was ever shown, so the date fix is not proven live. The date step itself is now a typed `date_pick` on the "Departure" box with a date input.
- **Expected:** Step 1 opens the Flights page; no secret input.
- **Evidence:** `evidence/MD-DEV/MW1a-b1.log`, `MW1a-b1-steps.txt`, `MW1a-b1-test.png`, `MW1a-b1-test2.png`. One recording.
- **Cause:** (2026-12-24, from session `2dd8b7a4-...` `events.jsonl`.) The recorder did keep the typed address: event 1 is a `manual_navigate` from `https://www.google.com/` to the `sgsync` hop with `typed_url` `https://www.google.com/travel/flights?hl=en`. The address was typed while the tab showed the Google home page, so the compiler's search-hop rule (`search_hop.py::drop_search_hop`, "the Google page only led to the site") rewrote that navigation and kept only `from_url`, `to_url` and the cause. `typed_url` was lost, so the MD-30 rule had nothing to open and the hop with its hidden `sig` stayed as step 1. Not a sign-in cut: the hop is the site's own answer to the typed address, and no sign-in step was recorded.
- **Fix:** 2026-12-24. The search-hop rewrite keeps every field of the navigation it restates (the typed address too). Replayed on this recording's own events: step 1 now opens `https://www.google.com/travel/flights?hl=en` and asks for no secret. Test: `test_redirect_navigation.py::test_md31_an_address_typed_on_the_google_page_keeps_what_was_typed`. Review point A done in the same change: the secret-looking start-address check now runs on the events the workflow will use (after the sign-in cut and the search hop, before any model is called); which addresses count as secret is unchanged. Tests: `test_a_private_link_left_out_with_the_sign_in_does_not_stop_the_build`, `test_a_private_link_still_stops_the_build_when_nothing_is_left_out`.
- **Status:** fixed, not retested. MW1a needs a new build of a recording (rebuild is enough, the recorder did not change).

## Batch 2 (2026-12-23, build `bfa627d3`)

- MW1c PASS. Evidence: `evidence/MD-DEV/MW1c-b2.log`.
- MW2a BLOCKED before recording finished: `github.com/microsoft/playwright/issues` went to `github.com/login` in the recording browser. Nothing was typed. Evidence: `MW2a-b2.log`.
- MR1a PASS. Unwatched run: "Step 2 uses \"Your name\". The page now shows \"Your full name\" instead, so nothing was clicked." Watched run: asked, offered the new name and "None of these"; "None of these" was pressed. Evidence: `MR1a-b2b.log`, `MR1a-watched-ask.png`. A first try (`MR1a-b2.log`) failed on a wrong selector in the script, not in the product; the form was not changed by it.
- Created: one approved, unreleased `QA-MD-MW1c` and two `QA-MD-MR1a` workflows in the dev app; 1 unfinished `QA-MD-MW2a` recording (discarded by the script). The MR1a form responses were deleted and the question reads "Your name" again.

### Smaller things seen

- MW3a: after "Test passed", one press of Approve left the workflow unapproved for 2 minutes; a second press approved it (`evidence/MD-DEV/MW3a-b1.log`, `MW3a-b1-approve.png`). Seen once; not seen in the two later approvals. The shared script now presses again and says so.
- MW3c, one build out of about seven: after "different every time" the app said it "couldn't make \u201clinguist\u201d change each run" (compare MD-09). The last build did follow the input.
- MW3c: the words offered for "How can we tell it worked?" included "Repository navigation" and "Pull requests 24 (24)", which say nothing about the task.
- The left menu folds to icons while the browser pane is open, and leftover browser tabs from an earlier case keep it open.
- The build judged "Done" in the Flights calendar as "can't be undone" and asked for a yes before it (two builds).
- The captured fare is shown to the user as "Indian rupees".
- The build's question wording changes on every recording of the same task.
- The Shopify app is still listed, "Not signed in", on the Operations group page, and that page's own "New workflow" button says "Finish signing in above first". The sidebar "New workflow" path still records.
- Closing an app tab on the group page while the page has unsaved text shows an empty box titled "The page is asking".

### MD-34 A normal "Page loaded." notice on Google Flights fails the test after "Search"

- **Happened:** MW1a, build `62503bfd`, draft 24 rebuilt from the same recording. Step 14 "Click Search" was clicked and the page moved to `/travel/flights/search`, then the test failed with 'This step didn't finish: the app said "Page loaded.".'
- **Expected:** "Page loaded." is not a failure. The step finishes and the fare is read.
- **Evidence:** `evidence/MD-DEV/MW1a-b7-try1-recovery.log` (run `r_my0rbs4r_nteaz`), `MW1a-b7-try1-test-failed.png`.
- **Cause:** (2026-12-24, from the recording `2dd8b7a4-...` and the built workflow's `app_knowledge.json`.) The build learns how each app words a failure from the loud notices ("alert" regions) seen after a recorded step, unless that step showed work finishing. In the recording, "Search" opened the results page, and that page announced "Page loaded." as such a notice. So "loaded" was saved as Google's word for failure, and the test then read the same normal notice as a refusal. All 17 recordings with this notice were taken on a step that had moved to another page.
- **Fix:** 2026-12-24. When the recording shows that the step ended on another page (another site or path), a loud notice there teaches no failure words. An address where only the part after `?` or `#` changed does not count as another page, because a refused form comes back that way, and a box marked invalid still teaches. The run-time checks are not touched: the built-in failure words, refused requests, app errors and invalid boxes still fail a step. `compiler/effects.py::app_words`. Test: `conxa-cloud/tests/test_app_signals.py` (two MD-34 tests). Known limit: an app that is not in English and shows its refusal on a page of its own no longer teaches its words from that step.
- **Status:** fixed 2026-12-24, not retested in the app. The workflow must be built again (no new recording): "loaded" is stored in the built workflow and in the app map until then.

### MD-35 The calendar's "Done" button is refused because its name holds a date

- **Happened:** The same draft with the same date (2027-03-08), a few minutes later. Step 13 failed: 'Step 13 uses "Done. Search for one-way flights, departing on January 24, 2027". The page now shows "Done." instead, so nothing was clicked.' The run before had passed this step.
- **Expected:** The button is found whatever date was picked. The date part of its name is from the recording and changes with the input, and may not be there yet when the step looks.
- **Evidence:** `evidence/MD-DEV/MW1a-b7-try2-recovery.log` (run `r_my0rhyju_uhyuk`), `MW1a-b7-try2-test-failed.png`.
- **Cause:** (2026-12-24, reproduced on the public Google Flights page.) The button is named only "Done. " when the calendar takes the typed date, and the page adds the rest ("Search for one-way flights, departing on March 8, 2027") later. That took 0.5 s on a free processor, 3 s when slowed 10 times and 9 s when slowed 20 times. The step looked for 2.5 seconds only, saw "Done." each time and stopped. The rule that lets the run's own date stand in for the recorded one (MD-29) was right, but the date was not there yet to compare.
- **Fix:** 2026-12-24. When the name on the page is the recorded name cut off before its date, the step keeps looking, once, for up to 20 seconds. It never presses on the short name: the full name with the run's own date must arrive, otherwise the step stops (or asks a watching person) as before. Another date is still refused, and a longer look never repeats a press. `runtime/app/locators.js`, `resolution.js::dateNotYetInName`. Test: `runtime/test/unit/test_date_typed_month_name.js` "MD-35: ...". Known limit: only a date in words with a year ("January 24, 2027") is recognised.
- **Status:** fixed 2026-12-24, not retested in the app. The workflow's own step 13, run by the changed code on the live Flights page with the processor slowed 10 times, pressed "Done" after the date arrived (2 of 2 tries). Only the runtime's app layer changed; no rebuild is needed for this one.

## Batch 7 (2026-12-24, build `62503bfd`)

- MW1a FAIL (MD-34, MD-35). The rebuilt draft opens Google Flights at step 1 and asks only for "Departure". It was tested twice: the earlier try's test (its script had read an older "Test failed" card in the chat and stopped while the test was still running), and the one extra try the main session granted. Neither passed, so it was not approved, no run was made and `MW1a.mjs` was not replayed. In the second try the script stopped early too: it took the line "Latest test failed" under the chat for the new result, so the tester watched the test to its end. `easy/lib.mjs` now reads only the newest test card and ignores that line; this has not been replayed.
- MR2a BLOCKED, by a tester mistake. The second MW1a test was still running when `MR2a.mjs` was started. It was stopped after it had saved one schedule and before anything ran. The schedule was removed. The form was not renamed and no response was sent. It was not started again (one try per case).
- MW2c BLOCKED. No Gmail tab was open at the start. The seed step failed at its first ten messages: after "Send" the script waited 45 seconds for "Message sent" and did not see it. The clean-up then found no test message in either account, so none was sent. Nothing was recorded or run. The likely cause is the test script, which was not checked further. Not started again. Evidence: `evidence/MD-DEV/MW2c-b7-seed.log`, `MW2c-b7-cleanup.log`.

## Batch 8 (2026-12-24, build `62503bfd`, one try per case)

- MR2a PASS. `MR2a.mjs --runs-only` on `QA-MD-MR2a attend option renamed 20261220051503`. The unwatched run stopped with nothing clicked and named the options it saw. The watched run asked "Is this the right one?" with "Yes, absolutely" first and "None of these, stop the run" last. The option was put back to "Yes, definitely" and 2 responses were deleted. MD-33 is fixed and retested. Evidence: `evidence/MD-DEV/MR2a-b8.log`.
- MW2c PASS. The earlier stop was the test script: a click on Gmail's "Send" button does nothing in the full-page compose window, while Ctrl+Enter sends. `MW2c.mjs` now sends with Ctrl+Enter, stops Gmail from closing the tab after sending, and waits longer for Gmail to load. 100 messages were sent from `kirannandi010` to `kirannandi01234`, then the workflow was recorded, approved and run 3 times; each download matched the sent bytes, with no recovery or AI. Evidence: `evidence/MD-DEV/MW2c-b8-seed.log`, `MW2c-b8.log`, `MW2c-b8-cleanup.log`.
- MR2b BLOCKED. `MR2b.mjs --runs-only` on the approved `QA-MD-MR2b opportunity stage renamed 20261223190911`. The first run stopped to wait for a Salesforce sign-in, and the Operations group page's Salesforce tab also showed the login page (the page still said "Signed in" from an earlier check). The stage was never changed and no opportunity was made. The script now presses "Close" a second time after a failure too. Evidence: `evidence/MD-DEV/MR2b-b8.log`.
- Created and changed in batch 8: 101 test mails (100 seeded and 1 send probe), all moved to the bin in both accounts; the dev-app workflow `QA-MD-MW2c gmail attachment by sender 20261223235347` (approved, not released); 2 Google Form responses, deleted. No schedule is left.

## Created data and changes made on sites

- Google Calendar: test events `QA-MD-MW1b ...` on 18 January 2027 and one probe event. All deleted; a search for `QA-MD-MW1b` showed no events afterwards.
- Google Flights and AMFI: read only.
- GitHub `microsoft/playwright`: read only. Salesforce: read only, nothing changed.
- Dev app, round 1 of MW2: 5 more workflows and chats, none approved: 2 `QA-MD-MW2a issue number by title <stamp>`, 3 `QA-MD-MW2b account phone in a new tab <stamp>` (all 5 are in the app; the `...011136` one holds only a discarded recording). One paused test was ended by hand.
- MW3a, GitHub `kndemo9970/QA-EZ-F4-W7-20261219114150-run3`: test issues `QA-MD-MW3a ...` (recording, test and one per row of each pass). All deleted in GitHub's own page.
- MW3b, Salesforce: leads `QA-MD-MW3b ...` from recordings and tests only (no list row ran). All deleted; a search of All Open Leads showed none afterwards.
- MW3c and the extra list check (approved `QA-EZ-W6 Open Library search`, rows dracula, a nonsense word, emma): read only.
- Dev app, MW3: several `QA-MD-MW3a`, `-MW3b` and `-MW3c` workflows and chats; some MW3a and one MW3b are approved (waiting for release), none released. Left in the app.
- Round 2: Calendar events `QA-MD-MW1b rec ...` made by two recordings, both deleted by the script (a search for the stamp then showed none); no test event was saved. Google Flights and AMFI read only. Dev app: 6 more workflows, none approved: `QA-MD-MW1a ...` (4 builds before the two that went on), `QA-MD-MW1b ...` (2), `QA-MD-MW1c ...` (2).
- Dev app: 13 workflows and their chats, none approved: 8 `QA-MD-MW1a cheapest flight fare <stamp>`, 3 `QA-MD-MW1b calendar event <stamp>`, 2 `QA-MD-MW1c NAV history export <stamp>`. Left in the app as evidence.
- MR1a: a new Google Form "QA-MD-MR1a throwaway form" in the signed-in account (two short questions, published, only the owner can answer it: the public link was removed before publishing). All responses deleted. The form is kept for the rename.
- MR1b, Salesforce: leads `QA-MD-MR1b ...` from the recording and the test. Both deleted.
- MR1c, Jira: the number field "QA-MD Story points" (`customfield_10075`) on the Task work type of space KAN, kept for the rename and to be removed after the loop. Recording tickets deleted; a search for `QA-MD-MR1c` showed none afterwards.
- MR1 in the dev app: workflows `QA-MD-MR1a`, `-MR1b`, `-MR1fx` (approved, not released), 2 `QA-MD-MR1c` (one discarded recording, one built and not approved), and their chats.
- MR1fx: a schedule was saved, run and removed; no schedule is left. Saving it started the dev scheduler process (stopped again) and rewrote the Startup shortcut "Conxa Runner" of the installed app (MD-17). The tester removed the rewritten shortcut and the dev marker. Nothing was remembered from the "None of these" press (no pick file for the workflow).
- MR2a: a new Google Form "QA-MD-MR2a throwaway form" in the signed-in account (one multiple-choice and one short question, published, only the owner can answer it: the public link was removed before publishing). Two probe responses and every run's responses were deleted. The form is kept for the rename.
- MR2b, Salesforce: opportunities `QA-MD-MR2b ...` from the recording and the test. Both deleted. Setup was opened to read the path of the stage rename; nothing was changed.
- MR2c, GitHub `kndemo9970/QA-EZ-F4-W7-20261219114150-run3`: the label `QA-MD-good first issue` and issue #24 "QA-MD-MR2c labelled issue" were made and are kept for the rename.
- MR2 in the dev app: workflows and chats 2 `QA-MD-MR2a` (both approved, not released; the older one asks for a yes first), 1 `QA-MD-MR2b` (approved, not released), 4 `QA-MD-MR2c` (two failed tests on the Labels page, one approved from the issues list, one approved from issue #24, which the script uses).
- MR2 schedules: four were saved, run with "Run now" and removed; no schedule is left. A save for the workflow that asks for a yes was refused (MD-18). The dev scheduler processes that the tests started were stopped. No "Conxa Runner" shortcut appeared in the Windows Startup folder.

- Round 4: Jira tickets `QA-MD-MR1c ...` (KAN-92 to KAN-96) made and all deleted by the script. GitHub read only. Google Flights read only. Dev app, none released: 2 `QA-MD-MR1c` (one unfinished, one approved), 2 `QA-MD-MW3c` (approved), 4 `QA-MD-MW1a` (three unfinished, one with a failed test).

- Round 6: Salesforce leads `QA-MD-MW3b ...` (two passes of 5) made and deleted; three test accounts read only. GitHub read only. Dev app, none released: 2 `QA-MD-MW2b` (one unfinished, one approved), 2 `QA-MD-MW3b` (approved), 2 `QA-MD-MW3c` (nothing recorded).

- Batch 1 (2026-12-23): GitHub `kndemo9970/QA-EZ-F4-W7-20261219114150-run3`: `QA-MD-MW3a` issues (#25 to #31) from two passes, all deleted by the script. Google Flights and `octocat` pages read only. Dev app, none released: 1 `QA-MD-MW1a` (failed test), 2 `QA-MD-MW3a` (approved), 1 `QA-MD-MW3c` (approved).
- Batch 7: one Flights test copy read only, twice. One `QA-MD-MR2a` schedule saved and removed before it ran. No mail sent, no form response, no site change. No new workflow.

## Sign-ins

- 2026-12-20 04:21: Google, GitHub, Jira, Salesforce and HubSpot signed in on the Operations group page. Shopify removed from the group (owner's order). No sign-in substitution is needed. Later the same night Shopify was again listed on that page as "Not signed in".

## Stack notes

- 2026-12-20: stack started with the runtime build.
- 2026-12-20 about 07:42 to 07:55: the laptop keyboard sent stray keys ("]", then "=" held down, one letter lost from a typed path), then stopped. The list scripts no longer type the file path: they open the list the way a file attached in chat does. The "Run from a list..." file button was used in MW3a's first passes.
- 2026-12-20 08:00: the Salesforce sign-in used for runs had ended (see MD-13 and WAITING-FOR-OWNER row 16).

## List rules checked (MW3)

| Rule | Result |
|---|---|
| Every row checked before the first runs | held (MW3a, MW3b: a row with a missing value was refused and nothing ran) |
| One yes before the first row, naming the step and the row count | held (MW3a ran on it; MW3b showed it) |
| A row is written down before it runs; no yes in the middle; none runs twice; the same file again runs nothing | held (MW3a, extra check) |
| A row that fails while running does not spoil the rest | held (`tools/medium/list-badrow.mjs` on the approved `QA-EZ-W6` workflow, not on an MW3 one: done, failed, done) |

MW3a's manifest says `uses_agent: true`: that is the "ask first" pause (step 5, a span that allows no actions and asks the person), not an AI step.

### MD-28 A table read by a run that waited is cut off

- **Happened:** Easy replay W5 (2026-12-23, runs only). The run ended "Done", but its saved message stopped after 1000 characters, in the middle of the second row of the table it read. The script could not read the result (`Unexpected end of JSON input`).
- **Expected:** The whole table is kept and shown.
- **Cause:** The engine keeps only 1000 characters of a run's words for a run that is followed by its id (`runtime/app/run_registry.js`), which is how the app follows a run that waited, for example for a sign-in. The app itself keeps 20000 (UX-62). That W5 took this path is inferred from the 1000-character length; no record of a sign-in wait was checked.
- **Fix:** 2026-12-23. The engine now keeps 20000 characters. Test added in `test_run_registry.js`.
- **Status:** fixed, not retested in the app.

### Easy replays on 2026-12-23 (runs only, after the MD-24/25/27 fixes)

PASS: W2, W3, W6, R3, R4, R5, R7, R8. BLOCKED: W1 (GitHub sign-in for runs). FAIL: W5 (MD-28). FAIL: R2, from mismatched replay data and not the product: the saved R2 workflow opens the repository `...20261218221511-run1`, while `state.json` names an issue that is in `...20261219114150-run3`. R2 needs a full-mode replay.

### Easy replays after the MD-28 fix — 2026-12-23

W1, W5 (runs only, three runs each) and R2 pass. W5 passing is the live retest of MD-28. R2 was recorded again in full mode and then failed on the test script, not the product: the link click no longer pauses for a yes, so the SYNTHETIC row redraw never started. `R2.mjs` now starts the redraw when the filtered address appears. In the replay after that change the click landed 7.8 s after the redraw began, through 187 redraws, on the right issue, with no AI and no repair.

### MD-04 / BUILD-132: date typed into the box — 2026-12-23

Built: a popup date box reading exactly `Dec 23, 2026`, `December 23, 2026` or `Tue, Jan 19` after the pick is now typed, left with Tab and read back exactly; no popup fallback once typed. Unit and real-Chromium tests only. Not retested on MW1a / MW1b: both must be recorded or compiled again. Watch for: what the recorder stored as the box's text and selector on Flights (its popup has a second Departure input).

**Second pass, same day (fixer).**

- **Cause of the wrong date (asked 2027-01-24, got 2026-12-24, "done"):** three faults in a row. The recorder took the box a script focused inside the popup as the date field. The person's opening press then did not match that field, so the step was pointed at the recorded day cell. Typing failed there, and the calendar path pressed the first "24" on a page showing twelve months; a heading that read January proved nothing, because the first "24" was December's.
- **Plan:** (1) recorder: the pressed box is the date field; (2) compiler: month-name typing only with that opening press, one date and no time; (3) run: type only into a real text box, read back exactly, never type twice, never fall back to the calendar after typing; (4) calendar path: press a day only inside the asked month's own block, else stop; read a month-name box back after it; (5) tests that fail first, then try to break it.
- **Built:** all five. The read-only and "not a text box" come before the "no year: today to 11 months" refusal.
- **Found while trying to break it, and fixed:**
  - Holding the pressed box also gave a second day (Return) to Departure, and the compiler would have dropped it as "field unchanged". The hold now ends when a day is pressed.
  - A press on empty space beside a box made that box the date field. Only a press on the box itself counts now.
  - With the heading's month known, the same number in another month was still pressed (many months on the page, unmarked neighbouring days, or the asked day not available). The day must now be in the block under the heading.
  - Cells that carry their full date, with the asked date absent and no heading, fell back to the bare number. Now stops. `data-iso` cells (Flights) are found by date.
  - Keys could reach the page's own shortcuts when the click left focus outside a text box, or go half into each box when focus moved late. Now waits 0.3 s and checks the focus first.
  - An older engine would type "ddd" literally and accept it. Such a pack now needs the engine capability `date_month_name`.
- **Review, same day, two more fixed:** Enter in the pressed box now ends the hold (a city typed and entered took the next date box's day). With two months under one heading, a number shown twice now stops the run even when one of the two cannot be picked (asked 2027-01-24, got 2027-02-24).
- **Left as it was:** a calendar with no readable heading, no date on its cells and the number shown once is still pressed without proof of the month.
- **Status:** fixed in tests, not retested live. MW1a / MW1b must be **recorded** again (the recorder changed). Watch on Flights: whether the main Departure box already shows the date right after a day is pressed, or only after Done. If only after Done, the pick is not recognised as a date.

### MW1a / MW1b retest after BUILD-132 — 2026-12-23 (both recorded again)

- **MW1b: PASS.** Built step 4 is `date_pick` on the "Start date" box (`role=textbox[name="Start date"]`, strategy `typed_first`, format `MMM D, YYYY`), value `{{date}}`; the recorded day cell stays only as stored calendar detail. Approved, then three runs asking for 5 March, 5 April and 5 May 2027 (recorded date: 18 January). Calendar's own search showed each event on the asked date, 3pm to 4pm, with the place and no guests. All five events (recording, test, three runs) deleted. The test run (asked 5 June 2027) passed by the app's word; its date was not checked on the site. Evidence: `evidence/MD-DEV/MW1b-build132.log`. Script replayed: yes.
- **MW1b script tries:** three earlier recordings stopped on new question wordings or a broken pattern in the script itself (`MW1b-build132-try1..3.log`), not on the product. Their recording events were deleted.
- **MW1a: FAIL** (MD-29, MD-30). Stopped at the test card. Script not replayed.
- **Script changes (test tools only):** both scripts now keep the date as an input, give each run another month and check the date on the site (MW1a: the run page's Departure box and address; MW1b: Calendar search).
- **Created in the dev app:** 1 approved `QA-MD-MW1b calendar event 20261223100834` (not released), 3 unfinished `QA-MD-MW1b` builds, 1 unapproved `QA-MD-MW1a cheapest flight fare 20261223102036`. Google Flights read only.

### MD-32 A run sat for over five minutes while looking for a box, then failed

- **Happened:** In one base run of MR1b on 2026-12-23 the Salesforce new-lead step 2 looked for "Last Name" at 16:29:10 to 16:29:23 (UTC), then wrote nothing for 5 minutes 23 seconds, then failed with "the button or box this step uses is not on the page" after 8 minutes 30 seconds in all. The Conxa window had been found minimized at the start of this run. The page address in the failure (the lead list) is the test script's own doing: its cleanup took over the run's page after its 5 minute limit. Seen once; the two later runs of the same workflow passed.
- **Expected:** A step that cannot find its box stops within its normal wait and says so.
- **Evidence:** `evidence/MD-DEV/MR1b-b3-slow-run.txt`, `MR1b-b3-final.log`.
- **Cause:**
- **Fix:**
- **Status:** open, not reproduced.

## Batch 3 (2026-12-23, build `bfa627d3`)

- MW2a PASS. Recorded, approved and run three times with three other titles; the numbers #23047, #3570 and #7982 matched GitHub. The whole script ran from start to finish. Evidence: `evidence/MD-DEV/MW2a-b3.log`.
- MR1c PASS. The base run held the number in the ticket (checked through Jira). The tester renamed the field "QA-MD Story points" to "QA-MD Story point estimate" in the Task field settings. The unwatched scheduled run stopped at step 6 with nothing clicked (score 0.57); the watched run asked with the new name and "None of these", which was pressed. The name was put back and read back. Recording and base run in `MR1c-b3.log` (it ended FAIL only because the script first tried Jira's field API, which answers 404 for this field), rename halves in `MR1c-b3-rename.log`, `QA-MD-MR1c-watched-ask.png`.
- MR1b PASS. The same two halves at score 0.77 after the tester renamed the Lead field label "Phone" to "Phone number" in Salesforce (no HubSpot substitution was needed). "Phone" was put back and read back. Evidence: `MR1b-b3-final3.log`, `QA-MD-MR1b-watched-ask.png`. Earlier tries failed on faults of the test script: a phone check against a list with no phone column, and a rename that reloaded before Salesforce had saved.
- Not checked: whether the unwatched runs raised a desktop alert.
- After these runs the Google sign-in could not be confirmed (the app opened Google's sign-in page before a new recording), so MR1b and MR1c were not replayed from recording to finish in one go after the last script edits. Nothing was typed.

Created and changed in batch 3: Jira tickets `QA-MD-MR1c ...` (KAN-97 to KAN-100) made and deleted; the number field renamed and renamed back. Salesforce leads `QA-MD-MR1b ...` made and deleted; the Lead "Phone" label renamed and renamed back (a dev-edition org). GitHub read only. Dev app: approved, unreleased workflows `QA-MD-MW2a ... 151036`, `QA-MD-MR1c ... 151813`, `QA-MD-MR1b ... 153419`, and one unrecorded `QA-MD-MR1b ... 162159`.

### MD-33 A renamed choice on a Google Form stops a watched run instead of asking

- **Happened:** In MR2a on 2026-12-23 the tester renamed the form option "Yes, definitely" to "Yes, absolutely". The unwatched scheduled run stopped at step 4 with nothing clicked, which is right. The watched run stopped the same way and showed no "Is this the right one?" card. The message said "More than one thing on the page looks like what this step uses, so nothing was clicked." The run record shows that the old words matched nothing, the style-class signal matched all three options at the same score of 0.5 ("Yes, absolutely", "Not sure", "No"), and the position signal matched one element.
- **Expected:** A watched run asks, offering the candidates with "Yes, absolutely" and "None of these".
- **Evidence:** `evidence/MD-DEV/MR2a-b4-runs3.log`; run `r_my0evfv1_ivyjj` in the dev account's `recovery.log`. The base workflow is `QA-MD-MR2a attend option renamed 20261220051503`, recorded on an older build (2026-12-20). A new recording on the current build was tried once and stopped because Conxa was not the front window.
- **Cause:** (2026-12-24.) The tie was found, but no question was built for it. A Google Forms option is a `<label>` with no role, so its fingerprint has no accessible name; its words are only its own text. The tie's question (`resolution.js::tieDoubt`) was given only the fingerprint's accessible name (empty), and a tie with no recorded name makes no question. With no question, both the watched and the unwatched run fell through to the plain "More than one thing" stop. The single-candidate check (`nameDoubt`) already read the recorded words from the element's own text (`recordedName`, EZ-62); the tie did not.
- **Fix:** 2026-12-24. The tie reads the recorded words the same way (`recordedName`). The watched run now asks with the candidates closest first and "None of these"; the unwatched run still stops, now naming the options it saw. Nothing else changed: the irreversible step never asks, no ask in loops, list rows, dry or scheduled runs (`mayAskPerson`), twins with the same name still stop, and a tie is never picked. Test: `runtime/test/unit/test_ask_below_90.js` "MD-33: ...".
- **Status:** fixed and retested 2026-12-24 (batch 8, MR2a PASS). The runtime's app layer changed; MR2a's existing workflow can be rerun (`--runs-only`).

## Batch 4 (2026-12-23, build `bfa627d3`)

- MW2c BLOCKED. The Google session in the app holds only `kirannandi01234@gmail.com` and `kirannandi010@gmail.com`. The inbox to search, `kirannandi2412@gmail.com`, is not signed in, and adding it needs its password. No mail was sent, because the seeded messages could then be neither searched nor deleted.
- MR2a FAIL (MD-33). Real rename on the throwaway form, not SYNTHETIC. The option was renamed back and every response was deleted. `MR2a.mjs` now makes the rename itself and replays the run part from start to finish (`--runs-only`); the recording part was not replayed.
- MR2b BLOCKED. The base run passed (`evidence/MD-DEV/MR2b-b4c.log`). Salesforce does not allow a standard stage name to be edited, so `MR2b.mjs` adds the value "Prospecting (new)" and deactivates "Prospecting". The dev app closed during the third try, before any run against the changed stage. No Conxa or Electron process was left, and the tester did not restart it. `MR2b.mjs` has not run from start to finish.
- Created and changed in batch 4: Google Forms responses `QA-MD-MR2a ...`, all deleted. Salesforce stage value "Prospecting (new)" added twice; the first was deleted again, the second is **probably still there** ("Prospecting" was activated again, not verified afterwards). Salesforce opportunities `QA-MD-MR2b base ...` from the last two tries are **not deleted**. Dev app: one discarded recording `QA-MD-MR2a attend option renamed 20261223170835`. No schedule is left unless the app closed with one saved.

## Batch 5 (2026-12-24)

- MR2b BLOCKED. It was not finished. There were eight full tries, and each one was stopped by a problem in the script or in the test conditions. The problems were: a close-date question that the script did not know; a wait that was too short for Salesforce's new-stage page; the long "New workflow" form shown twice; "the stage was not replaced" read too early, twice; the mouse missing the recording window; and the run being stopped by the owner. The base workflow recorded, tested, was approved and ran correctly. No run against the changed stage happened, so there is no verdict. Salesforce was put back and checked: "Prospecting" is active, "Prospecting (new)" is gone, and there are no `QA-MD-MR2b` opportunities. Several `QA-MD-MR2b` workflows are left in the dev app. Evidence: `evidence/MD-DEV/MR2b-b5*.log`.
- Seen and not investigated: after Salesforce Setup pages, the app's Close button sometimes needed a second press.

## Batch 6 (2026-12-24, one try per case)

- MW2c BLOCKED. Both accounts are signed in to the app's Google (`kirannandi01234@gmail.com` is account 0 and `kirannandi010@gmail.com` is account 1). `MW2c.mjs` is now written: it sends the test messages, records, runs, checks the downloaded bytes and deletes the messages. The seed step stopped before the first message, because a Gmail tab that the tester had opened earlier to look at the compose window was still open. No message was sent and nothing was recorded. The unsent probe draft was discarded. The script was not started again. Evidence: `evidence/MD-DEV/MW2c-b6-seed.log`.
- MR2c BLOCKED. The new workflow `QA-MD-MR2c issue label renamed 20261223194133` recorded, tested and was approved. One scheduled run and one watched run on the unchanged label finished with no AI. The script then timed out waiting for the "Edit" item in the label's menu on GitHub. The label was not renamed (it still reads "QA-MD-good first issue"), so there was no near-match run and no verdict. The schedule was removed. Evidence: `evidence/MD-DEV/MR2c-b6.log`.
- MR3b BLOCKED. During recording the script pressed the test account and then did not see "Account Owner" within 45 seconds. The cause was not looked at. The recording was discarded. The Salesforce session timeout was not changed (it was read earlier as "2 hours", with "Force logout on session timeout" on), and no site asked for a sign-in. `MR3b.mjs` now changes the timeout, waits, runs and puts the value back by itself, but that part has never run. Evidence: `evidence/MD-DEV/MR3b-b6.log`.
- Created in batch 6: the dev-app workflow and chat `QA-MD-MR2c issue label renamed 20261223194133` (left in the app). Nothing was created or changed on any site. No schedule is left.

## MR2c retry preparation (2026-12-24, dev app build `62503bfd`)

- MR2c BLOCKED. A read-only look at the label's menu (to find why "Edit" was not clicked) got GitHub's sign-in page instead of the labels page: GitHub is signed out in the Operations group page's browser. The case was not run and the script was not changed, so the cause of the failed click is still unknown. No new bug. Waiting row 38. Evidence: `evidence/MD-DEV/MR2c-b7-github-signed-out.png`.
- Nothing was created, renamed or deleted, on any site or in the dev app.

### MD-36 Approve is blocked after a passed test: the calendar's "Done" click counts as "cannot be undone"

- **Happened:** MW1a, build `50db5dc2`, draft 36 built again from the same recording. The build asked one question ("How can we tell it worked?") and the script answered it with "Cheapest". The test passed (15 steps, 3 min 09 s) and read "Indian rupees: ₹6,089". Pressing "Approve" (three times) approved nothing. The chat then showed a new card: '"Click Done to keep the chosen date." can't be undone, and nothing yet shows that it worked', with "Question 9, How can we tell it worked?". In the built workflow the "can this be undone" answers sit on the wrong steps (the same pattern as EZ-99): step 11 (pick the arrival city) carries the reason for the date ("It only sets the departure date..."), step 12 (pick the date) carries the reason for the search ("It only runs a flight search..."), and steps 13 ("Done") and 14 ("Search") are "not judged", so they count as not undoable.
- **Expected:** Closing a calendar and running a flight search can be undone, so no proof is asked for them and "Approve" works. If a proof is needed, it is asked before the test, not after it.
- **Evidence:** `evidence/MD-DEV/MW1a-b9.log`, `MW1a-b9-approve-blocked.png`, `MW1a-b9-recovery.log` (run `r_my0v6ssm_8crh2`); `skills/skill_2dd8b7a4-....json` in the dev account.
- **Cause:** Found in the model's own reply (`second_opinion.json` of the recording). Every step was sent with two numbers that look alike: its place in the list (`index` 10, 11, 12, 13) and its key, built from the recorder's event number (`rec11`, `rec13`, `rec15`, `rec17`). The model answered with `rec` + the place: `rec10`, `rec11`, `rec12`, `rec13`. Its four judgements were right (arrival city, date, Done, Search, all "can be undone"). Code kept two of them because those keys happen to exist, on another step, and threw two away. So the date's answer landed on the city, the search's answer on the date, and "Done" and "Search" had none. Code only checked that a key exists, never that it was the key of the step described; a guessable key makes a wrong guess look valid. The same mistake could put a harmless step's "can be undone" on a real Create press. The second question ("does this press create, send, pay...") numbers its presses 0, 1, 2, so it has the same weakness. EZ-99 fits the same cause (its raw reply is gone).
- **Fix:** Plan. (1) What a model sees is never a countable key: each step (and each press in the second question) is sent under a code nobody can work out by counting, swapped back when the reply arrives; a key that was not sent never resolves, not even one that names a real step. (2) A "can be undone" also needs a clean tie: if the reply states the step's place too, both must name the same step, and two answers for one step cancel a "can be undone". A "cannot be undone" is always kept, and one that names no step makes every unanswered step count as unsure. (3) When a judged step still has no answer, the review is asked once more, only for those; a build that is still missing answers is not remembered, so "Build again" asks again. No rule about sites or words. Built 2026-12-24 as planned (`llm/step_codes.py`, `llm/workflow_semantics.py`, `llm/workflow_review.py`, `llm/openapi_client.py`, `services/llm_proxy_client.py`, the review prompt in `conxa_core/llm/client.py`; tests `test_effect_answers_tied_md36.py`, the first nine were run on the old code and all failed; a tenth was added later).
  Review 2026-12-24: not safe, three faults, all fixed the same day, each with a test that failed first. (a) In a long workflow reviewed in windows, code moved the step's place a second time, so every "can be undone" after the first window was thrown away and that reply was remembered; now the step's own place is used, and a windowed reply with gaps is not remembered. (b) When the second ask failed (out of quota, blocked, no connection), the good first reply was lost with its "cannot be undone" answers; now it is kept and the unanswered steps stay unsure. (c) A reply that counts the steps from 1 left everything unjudged; its answers are now moved back like its descriptions, only when every placed answer is off by exactly one.
- **Status:** fixed in code, waiting for review and retest (restart the app and the dev cloud backend, then "Build again"; no new recording).

### MD-37 After a rebuild, the chat brings up an old failed step as if it still needed a change

- **Happened:** MW1a, chat of `QA-MD-MW1a cheapest flight fare 20261223113123`, 2026-12-24 01:08:06. After "Build again" and the new draft 36, the chat was asked only about the travel date ("keep in mind: Which travel date..."). It answered: "Following up on what you told me earlier: I couldn't prepare a change for the Done button... still expects the button's label to include the chosen date." That was about the failed test of the draft before the rebuild (23:27). It was a new message, not the old one sent again. The new draft's test then passed.
- **Expected:** After a rebuild the chat answers what was asked, and does not present a failure of an older draft as current.
- **Evidence:** `workflows/ab3b513a-a784-42bc-bed8-a809448f903e/thread.jsonl` in the dev account (lines 159, 190 and 193, counted from 0).
- **Cause:** Two things still told the chat about the old failure. (1) A workflow remembers which test run was its last one. An edit keeps that on purpose (a person mid-fix can still ask about it), but "Build again" kept it too, so the failure record of the old draft, with its step "Done", was handed to the model as this draft's evidence. (2) The conversation the model reads had no mark where the new build started, so the older message about "Done" read as current. The hidden question after the build was only about the travel date.
- **Fix:** Plan. (1) A full build forgets the last test run; an edit still keeps it, and the run's own files stay. (2) Where a workflow was built again, the conversation handed to the model says so: what was said above about steps, changes and failed tests was about the build before. Nothing new is shown to the person.
  Built 2026-12-24 as planned (`handlers/compile.py`, `conversation/harness.py`). Found on the way, and part of the same cause: see MD-41.
  Review 2026-12-24: not safe, fixed the same day, each point with a test that failed first. The "built again" mark was lost when everything said before the rebuild was already folded into the chat's summary, so the summary's old failure still read as current; the mark is now also kept there.
- **Status:** fixed in code, waiting for review and retest.

## Batch 9 (2026-12-24, build `50db5dc2`, one try)

- MW1a FAIL (MD-36). "Build again" was pressed on `QA-MD-MW1a cheapest flight fare 20261223113123` (no new recording). The test passed, so MD-34 ("Page loaded.") and MD-35 ("Done" button name) did not come back in this test. Approve was blocked by MD-36, so no run was made. The price was not checked against a fresh look on Google Flights, and the check for AI in runs was not reached. The test's run record holds no AI event; step 14 ("Search") needed retries without AI (`transient_recovered`).
- After the rebuild the chat sent a follow-up about the "Done" button's failure in the older draft: now MD-37.
- `MW1a.mjs` was not replayed to the end. The new `--rebuild="<name>"` option in `easy/lib.mjs` pressed "Build again" and waited for the new build as meant, and the script waited for the new test card before reading a result. The recording part of the script was not run.
- Left behind: the workflow `QA-MD-MW1a cheapest flight fare 20261223113123` in the dev app, draft 36, test passed, not approved, with question 9 open. No download and nothing created on a site.

### MD-38 A question card replaced by a rebuild still takes an answer, and the check is added again

- **Happened:** MW1a, chat of `QA-MD-MW1a cheapest flight fare 20261223113123`, build `3d04e568`. The proof question of the old draft (question 9, "Click Done ... can't be undone") was marked "Replaced by the new build" at 01:51:23 UTC. It could still be typed into: at 01:52:22 the script typed "Cheapest" there, the app took it, saved draft 40 and marked the old card answered. The new build then asked its own proof question, and after that answer the last step holds the same final check "Cheapest" three times (the chat summary already said "Cheapest appears and Cheapest appears" after the first).
- **Expected:** A replaced card cannot be answered, and the same words are not added as a check more than once.
- **Evidence:** `evidence/MD-DEV/MW1a-b10-cards-and-judgements.txt`, `MW1a-b10-state.png`; `thread.jsonl` lines 213 to 237 (counted from 0).
- **Cause:** The card was not answered after it was replaced: it was answered while the new build was still running. The app checked that the card was open, then spent about a minute reading the recording's saved pages, and in that minute the build finished, replaced the card and wrote the new workflow. The app then carried on without looking again: it put the old answer, worked out on the old workflow (which already had "Cheapest"), on the new one. The edit log shows it: the last step's checks went from none to two "Cheapest" in one answer. The third came from the new card, because an answer always adds its words as a new check, even when the step already has that check.
- **Fix:** Plan. (1) While a workflow is being built or waits to be built, its questions about the last build take no answer, and the app says why; the card stays open, so it still works if that build fails. (2) Just before an answer changes the workflow, the app looks again, in one locked step: no build started, the question still belongs to this card, and the workflow is the version the answer was worked out on. If not, nothing is changed. (3) A check a step already has is made required instead of being added a second time.
  Built 2026-12-24 as planned (`handlers/compile_flow.py`, `conversation/clarify.py`, `conversation/thread_store.py`). Added while trying to break it: a replaced card can never be opened again by something that finishes late, and an older typed wish no longer closes the new build's question. The checks already doubled in a saved draft are not cleaned up; "Build again" removes them.
  Review 2026-12-24: not safe, fixed the same day, each point with a test that failed first. (a) If the app died right after taking an answer and before the card said so, the question could never be answered again; and two presses after such a stop could both be applied. Now the question itself, read at the moment of saving, decides: it takes an answer when it is open, when its last answer failed, or when an answer has been "being applied" for over a minute, and the first press starts that minute again. (b) Found on the way: a card left on "applying…" by a closed app had nothing to press; opening the workflow now offers the question again. A late press can no longer reopen a question that was answered. (c) The typed box now also says why when the workflow changed or the question was already answered (screen text only, no test).
- **Status:** fixed in code, waiting for review and retest.

### MD-39 The test stops at "Search" as "still in progress after 5 minutes" although the results are on screen

- **Happened:** MW1a, build `3d04e568`, draft 53, test run `r_my0xa7jx_azzj5`, Departure 2027-03-09. Steps 1 to 13 passed. Step 14 ("Click Search") pressed the button and the page moved to the results. The completion wait then ran 300 seconds and ended with `"status":"timed_out","busy_what":"div[progressbar]"`. The test failed with "This step was still in progress after 5 minutes, so the run stopped instead of reporting success." The failure picture shows the finished results (Mumbai to New Delhi, Tue, Mar 9, "Cheapest from ₹6,089").
- **Expected:** The step finishes once the results are showing, and the test goes on to read the price.
- **Evidence:** `evidence/MD-DEV/MW1a-b11.log`, `MW1a-b11-recovery.log`, `MW1a-b11-failure.jpg`, `MW1a-b11-evidence.json`, `MW1a-b11-state.png`.
- **Cause:** Found with the results page saved in this recording, opened with its scripts off: the check counted one indicator, a 1280 x 4 bar "Loading results" that the site had already finished with. The site does not remove that bar or hide it, it makes it fully transparent (opacity 0). The check only looked at size, `display` and `visibility`, so a bar nobody can see counted as "still loading" for ever. It shows no number, so the rules that let go of a fixed bar did not apply. Batch 9 had the same bar (`"still":true` after 41 s) but got through because the build then treated "Search" as a step that cannot be undone and gave it a 20 s stall time; since MD-36 it is judged correctly, has no stall time, and waited the whole 5 minutes.
- **Fix:** Plan. An indicator that is fully transparent, itself or through a parent, is not on screen and does not count, in the finish check and in the "page has settled" check. One exception: a transparent bar that shows a number between nothing and full still counts in the finish check (some sites lay their own drawing over a real, transparent bar), under the existing rules. The bar that is visible while the results load still holds the wait, and its fading away is what shows the loading ended. No site rule, no shorter time limit.
  Built 2026-12-24 as planned (`runtime/app/page_scripts.js`). Added while trying to break it: a loader that is transparent because an animation is still bringing it in, or making it blink, counts as working. On this recording's saved pages the check now counts one indicator while the results load and none once they are shown.
  Review 2026-12-24: not safe, fixed the same day, each point with a test that failed first. The exception for transparent indicators was too wide: a form a site fades while it saves, and which says it is busy, counted as finished, which could have reported success too early. Anything that says it is busy now always counts, in both checks. In the finish check a transparent native progress bar is ignored only at its end, and a transparent bar that shows a number is ignored only when that number is its maximum. The Flights bar says neither, and the saved results page still counts none (one while loading).
- **Status:** fixed in code, waiting for review and retest.

### MD-40 A workflow keeps a Google sign-in link with a missing secret as its starting page, even after it is built again

- **Happened:** MW1a, build `3d04e568`. The workflow's saved starting page is `https://www.google.com/sgsync?url=...&sig={{secret_sig}}...`, a one-time Google sign-in redirect, although step 1 of the built workflow opens `https://www.google.com/travel/flights?hl=en`. Seen by the tester in batch 11, confirmed in the dev account's workflow file.
- **Expected:** The saved starting page is the ordinary page step 1 opens, never a link with a secret part, filled in or not. "Details" shows it, a new recording opens it, and it goes into the published package.
- **Evidence:** `workflows/ab3b513a-a784-42bc-bed8-a809448f903e.json` (`target_url`) and the first step of `skills/skill_2dd8b7a4-....json` in the dev account.
- **Cause:** Left over from the first build of 2026-12-23, when step 1 itself was that redirect. A build only sets the starting page while it is still the empty start value, so later builds, whose step 1 is right, never corrected it. The hidden value itself was never saved: only its place is there. Nothing checked that the address being saved had such a gap.
- **Fix:** Plan. A saved starting page with a gap for a secret value counts as not set, so the next build replaces it with the page step 1 opens. If step 1 itself has such a gap, only the part of the address before the `?` is saved. An address a person typed with an ordinary value to fill in stays as it is.
  Built 2026-12-24 as planned (`handlers/compile.py`, `conxa_core/redact.py`). "Build again" corrects the address; no new recording.
- **Status:** fixed in code, waiting for review and retest.

### MD-41 Building an approved workflow again keeps its approval and its last test result

- **Happened:** Found in code while fixing MD-37, shown by a test on the old code; not seen live. After "Build again", a workflow that was approved still counted as approved, and its old "passed" or "failed" stayed, although the steps were new and untested. It only cleared when a question's answer changed the workflow afterwards.
- **Expected:** A new build is untested and not approved.
- **Evidence:** `test_a_rebuild_drops_the_last_test_the_approval_and_a_start_page_with_a_secret_gap` (failed on the old code: "failed", the old error, the old run and "approved" were all still there).
- **Cause:** The build reads the workflow's record when it starts and saves that same copy when it ends, minutes later. Saving the new steps withdraws the test and the approval, and the old copy then put them back.
- **Fix:** The record is read again just before it is saved (`handlers/compile.py`).
  Review 2026-12-24: not safe, fixed the same day, each point with a test that failed first. The approval and the test result are now cleared outright, also for a workflow not yet tied to its built steps. If the recording was replaced or the workflow deleted while the build ran, the finished build is not attached: the build card says so and asks to build again.
- **Status:** fixed in code, waiting for review and retest.

### MD-42 The run flies from a city the site chose instead of Mumbai and reports success

- **Happened:** MW1a, build `5369e243`, workflow built again (draft 64), run 1 (`r_my10gx6i_764jl`), Departure 2027-02-22. The workflow types "Mumbai" and picks "Mumbai, Maharashtra City in India" as the departure city. The results page of the run was from a city the site chose to New Delhi (every flight started there). The run answered "Done" and "indian rupees: ₹6,929". The fare from Mumbai on that date was ₹6,093, looked up twice. The recording itself ended on a Mumbai to New Delhi page. The test before it also passed (it read ₹7,051; its route was not checked), and the workflow was approved.
- **Expected:** The run searches from Mumbai, or stops and says the city did not take. A run never reports success for another route.
- **Evidence:** `evidence/MD-DEV/MW1a-b13b.log`, `MW1a-b13-recovery.log`, `MW1a-b13-runurl.png` (the run's result address opened afresh in a signed-out browser; the address itself holds that city as the origin, not Mumbai's `/m/04vmp`). In the run record, the pick of Mumbai (step index 6, `rec7`) passed with `performed: yes` but `accepted: no`, and was marked proven because only "performed" was required. The departure box already held a city the site chose, and steps 4 to 6 use the box "Where else?".
- **Cause:** the Mumbai option was never clicked. The recorded steps are right (the recording's own address holds Mumbai after the pick). Three things, all in shared runtime code:
  1. After typing "Mumbai" the site still shows the suggestions for the old text for a moment. The pick (`handlers.js` `select_option`) read the list once, did not find Mumbai and stopped with "The list does not show exactly one choice called ...". It did not wait for the new list. Seen on the live site with the same step: the list right after typing still held the places for the city that was in the box before.
  2. That error was marked "may have acted", although nothing was pressed (`locators.js` `actAndMark` marks every error thrown from inside the action).
  3. For an action that may have acted, `run.js` waits for the page to settle and only looks at the step's checks. It took "no required check failed" as success. This step has one optional check, which answered "no", so the step passed as "performed". That is the `performed: yes`, `accepted: no` line. The popup stayed open (step 8 found no "Where to?" box by name and needed 2.7 s), and moving on closed it with the site's own city kept.
  - What is direct evidence: the stale list and the error (live site, same handler), and the "no" that still passed (run record). The error text itself is not in the run record, because this path writes no line there.
  - The optional check itself (the list's own help text) says nothing about the pick. It is not the reason the city was wrong.
- **Fix plan:** (1) the pick waits for the one option with the recorded words, within the normal action time, holds that very row while pressing it, and checks that the press reached it; (2) "the list does not show it" counts as nothing done, so it may be tried again and never passes; (3) an action that threw counts as done only when a check that could tell the difference said "yes" (never an optional "no", never an address pattern that was already true). The same rule goes into the recovery guard (`cascade.js`), which had the same gap.
- **Fix (2026-12-24):** as planned, plus one look after the press: if nothing at all changed on the page in 10 s (the row, the boxes, the words, the address), the run stops with '"Mumbai" was pressed in the list, but the page did not take it.' and does not press again. When the step cannot be undone, or the press sent data, it says "couldn't confirm ... Check it before running this again" instead. After a review the same day: moving the cursor no longer counts as a change; a list that picks on mouse-down and fades away is a pick; an address pattern counts as proof when the address before the action did not match it (a slow save that reached its page is done, not failed). Tests: `runtime/test/unit/test_pick_not_taken.js` (the first two failed before the fix: the run passed with the wrong city in the box). Not covered: a list that closes only because its box lost the cursor, a press the page ignores while something else on the page changes (a clock, a loading text), a list inside a frame or web component, a row already highlighted, and picks recorded as plain clicks or Enter.
- **Live check:** the stale list was seen on Google Flights with a separate test browser. The fixed code was not run there: Google began to show its robot check to that browser after about 30 page loads from this computer.
- **Status:** fixed. Retested live on 2026-12-24 (batch 14, build `8c3dded9`): 3 of 3 runs searched from Mumbai.

### MD-43 Reading a price misses for 8 seconds because its recorded name is the old price

- **Happened:** MW1a, run `r_my10gx6i_764jl`, step 15 (`rec19`, read the fare). The one recorded address matched exactly one element from the first look, but was refused about 36 times over 5.5 s, then the search by name found nothing for 2.7 s. The last retry took the element by its address alone and read it. 10 s in all, no AI.
- **Expected:** The step finds the price at once, whatever the price is today, and never falls back to an unchecked address.
- **Evidence:** `evidence/MD-DEV/MW1a-b13-recovery.log` (step index 14); the built step's fingerprint has `aria_label: "5914 Indian rupees"`, the price on the day of the recording.
- **Cause (proven on the page saved with the recording):** when a read step is built, the words read (`₹5,914`) are taken out of what identifies the element (`compiler/content_free_identity.py::strip_value_from_identity`). That check looks for the very same words, and never looks at the `aria-label`. Here the label says the same value in another form (`5914 Indian rupees`), so it stayed as the element's name. With the price changed to 6,093 on the saved page, the right element scores 0.49999 against the 0.5 needed (the old name costs 0.25 of the weight). Without the name it scores 0.78. The hint words kept for recovery (`₹5,914`, `5914 indian rupees`) also stayed: a recovery search could have preferred another flight that costs the old price.
- **Plan:** in that one shared function, a visible name (aria-label, title, alt, caption, placeholder) that repeats every number of the value read counts as the value too, however the number is written (`₹5,914`, `5914`, `5,914.00`). It is removed from the element's name, from every address that quotes it, from the hash and from the recovery hint words. No list of currencies or words. A name without the value ("Price", "Total for order 77") stays. Only read steps go through this function, so clicks are not touched. The runtime is not changed: a workflow built before must be built again.
- **Fix:** as planned, in `content_free_identity.py` (`repeats_value`, `address_names_value`), and in the check that decides whether a read is found by its caption (`build.py::_found_only_by_place_or_value`). Tests in `conxa-cloud/tests/test_extract_step.py` (failed first).
- **Changed after review (verdict: not safe):** (1) a repeated name was looked for anywhere in an address, so a name "5" was "found" in the class `tier-5` and the old price stayed as an address; now an address counts only when it quotes the whole name. (2) A heading or nearby words that shared a small number by chance ("Top 10 gainers" for the value 10) were removed; now they go only when they show the value's own words ("3 days") or numbers of three digits or more or with decimals ("Order 1234"), and never when they are the last thing the element can be recognised by.
- **Checked on the recorded step** (the recorded read built again on its own, offline, and given to the run's own element matcher): a new price is found at once, score 0.78. Two prices with the same address: the old step took the one that still showed the old price; the new one refuses to choose. For this step, a price whose heading and nearby words both differ from the recording is not taken; a different heading alone is not always enough to refuse one. Not run on the live site: two page loads from a test browser showed no results.
- **Old workflows:** must be built again ("Build again", no new recording). The runtime was left alone: an old workflow does not say which name was the value.
- **Limits left:** a value of one digit ("5") and a value without a digit ("Approved") still count as names, as before. When a name holds the value, its label words go with the number ("Price: 5914" loses "Price" too), and a name that holds all the value's numbers by chance ("Step 3 delivery" for "3 days") goes as well. A plain element (a `span` with no role) whose `aria-label` was the only thing to compare is refused by the ordinary search after this; the last retry may still take it by its address alone, slowly, as MW1a did. A label word that told two values apart (for example "Total sales" against "Refunds") is gone too, so on a changed layout a unique address could land on the other one; fixing that needs the runtime to compare label words without the number.
- **Status:** fixed in code, waiting for review and retest. Did not cause the wrong route. Seen again in batch 14 in all 3 runs (step index 14: about 40 lookups, 3 `recovery_attempt`, then `transient_recovered`, no AI). It is now the only reason MW1a does not pass. Retested live on 2026-12-24 (batch 15, build `6e0acf22`, built again): 3 of 3 runs read the price with no recovery event. Fixed.

## Batch 13 (2026-12-24, build `5369e243`, one try)

- MW1a FAIL (MD-42). "Build again" on `QA-MD-MW1a cheapest flight fare 20261223113123` (draft 64, no new recording, no questions asked). Test passed, "Approve" worked, run 1 finished and read the fare of the wrong route. Runs 2 and 3 were not made.
- Seen fixed in this try: MD-36 (approve was not blocked), MD-37 (no message about an old failure after the rebuild), MD-39 ("Search" finished, after 45 s), MD-40 (stored start address is Google Flights), MD-41 (the new build was not approved and not tested), and "Cheapest" is checked once. MD-38 was not exercised.
- No AI event in the run record of run 1. The reading step missed many times and got through on retries without AI (`recovery_attempt`, `transient_recovered`). The full three-run check for AI was not reached.
- The workflow record still holds `compile_status: failed` next to `status: ready` after the rebuild. Nothing the person sees was found to be wrong because of it, so it has no bug id.
- Test tool changes: the `built` check in `MW1a.mjs` was wrong (an untested build stores "never", not an empty value) and was fixed. `easy/lib.mjs` has a new `--built` flag, used once, to carry on from the finished build without building again. The rest of `MW1a.mjs` is still "// not replayed yet".
- Left behind: the workflow is approved, waiting for the admin's release, and installed on this computer for its author. It reads the wrong route and should not be released. Nothing created on a site and no download.

## Batch 12 (2026-12-24, build `5369e243`, one try)

- MW1a BLOCKED (test-setup problem, no verdict for the case). The script stopped at once with "Conxa window not found on that port". The one app window held a browser error page (`chrome-error://chromewebdata/`), although the screen server on port 5174 answered. Nothing in the app was pressed, so "Build again" did not run and MD-37 to MD-41 are not retested. Why the window had failed to load is not known.
- After the try the tester loaded the app window again (`http://localhost:5174/`). The app and the MW1a workflow show as before. The stack was not restarted.
- Script change (test tools only): `easy/lib.mjs` has a new optional `built` check, run after the build and before the test. `MW1a.mjs` uses it for the stored start address, "not approved and untested", and "Cheapest" being checked once. Syntax checked only, not run. `MW1a.mjs` keeps "// not replayed yet".
- Before the next try the stored start address is still the old sign-in link with `{{secret_sig}}`; only "Build again" changes it.
- Evidence: `evidence/MD-DEV/MW1a-b12.log`. Nothing created on a site and no download.

## Batch 11 (2026-12-24, build `3d04e568`, one more try of MW1a)

- MW1a FAIL (MD-39). "Build again" was pressed on `QA-MD-MW1a cheapest flight fare 20261223113123` (draft 53, no new recording). The questions were the typed proof (answered "Cheapest") and "Which of these are different every time?" (Departure). The summary says 15 steps, 5 checks, done when "Cheapest" appears: the final check was not shown as doubled this time.
- The test failed at step 14, so there was no approve, no run, no fare check and no check for AI in runs.
- Script change (test tool only): after "Build again", `easy/lib.mjs` now reloads the app window (so a replaced card cannot be answered, MD-38) and waits for the new build's questions. It was used once, in this try. MD-38 itself was not retested. `MW1a.mjs` keeps "// not replayed yet".
- Seen again: the first press of "Test it" opened nothing. Usage reports from the test run were refused with 401 (seen before).
- Seen, not investigated: the workflow's stored start address (`target_url`) is a Google sign-in bounce address (`google.com/sgsync?...&sig={{secret_sig}}...`), although step 1 opened Google Flights.
- Left behind: the workflow in the dev app, draft 53, latest test failed, not approved, with the "This needs your answer" card open. No download and nothing created on a site.

## Batch 10 (2026-12-24, build `3d04e568`, one try)

- MW1a BLOCKED (test-script problem, no verdict for the case). "Build again" was pressed on `QA-MD-MW1a cheapest flight fare 20261223113123` (no new recording).
- MD-36: fix seen in this build. The seven judged steps (trip menu, trip type, departure city, destination city, date, "Done", "Search") each carry their own reason, all "can be undone". "Done" was not raised as a step that cannot be undone by the new build's questions.
- The script stopped with "the typed proof was refused". It was not refused: the script first answered the replaced card (MD-38), then the new proof question, and counted that card a third time while the answer was still being applied. The "Which of these are different every time?" question is still open.
- Not reached: test, approve, the 3 runs, the fare check and the check for AI in runs. MD-34 and MD-35 were therefore not retested on this build.
- The new build's questions came about 4 minutes after the compile card said done.
- Script change (test tool only): `easy/lib.mjs` now waits for the typed-proof box to close before looking again. Syntax and self-tests checked, not replayed. `MW1a.mjs` keeps "// not replayed yet".
- Left behind: the workflow in the dev app, draft 40 or later, one question open, not tested, not approved. No download, no run, nothing created on a site.

## Batch 14 (2026-12-24, build `8c3dded9`, one try)

- MW1a FAIL (MD-43). The approved workflow `QA-MD-MW1a cheapest flight fare 20261223113123` was run 3 times without rebuilding or recording (`MW1a.mjs <port> --runs-only`). All 3 runs finished.
- Departure 2027-02-22: fare 6,093. Departure 2027-04-03: fare 6,093. Departure 2027-05-13: fare 6,584. For each run the script opened the run's own result address afresh: it showed Mumbai to New Delhi, the asked date, and the same cheapest fare as the run had read.
- No AI event in the three run records. Each run had 3 `recovery_attempt` events and 1 `transient_recovered` event, all on the price-reading step (MD-43). The pass rule allows no recovery event, so the case is not a pass.
- No robot check appeared. Google Flights was loaded 6 times (3 runs and 3 checks).
- Script change (test tool only): the check in `MW1a.mjs` now verifies the route and date from the run's own result address instead of an address built by the script. The run part was replayed. The record and build part has not been replayed.
- Evidence: `evidence/MD-DEV/MW1a-b14.log`, `MW1a-b14-recovery-summary.txt`.
- Left behind: nothing new on any site and no download. The workflow stays approved, waiting for the admin's release, and installed on this computer for its author.

## Batch 15 (2026-12-24, build `6e0acf22`, one try)

- MW1a PASS. "Build again" on `QA-MD-MW1a cheapest flight fare 20261223113123` (no new recording), then test, approve and 3 runs (`MW1a.mjs <port> --rebuild="<name>"`). The build asked the typed proof and which values differ each time. Stored start address is Google Flights, the new build was untested and unapproved, and "Cheapest" is checked once.
- Departure 2027-02-22: fare 6,093. Departure 2027-04-03: fare 6,093. Departure 2027-05-13: fare 6,584. For each run the script opened the run's own result address afresh: Mumbai to New Delhi, the asked date, and the same cheapest fare as the run had read (MD-42 route check passed).
- The three run records (`r_my154qx3_tgjv8`, `r_my15681x_hef80`, `r_my157k6o_hnkas`) hold no AI event, no `recovery_attempt` and no `transient_recovered`, the price read included (MD-43 seen fixed).
- No robot check appeared. Before the script the Caps Lock key was on; the tester turned it off.
- The run part and the rebuild path were replayed. The record part of `MW1a.mjs` has not been replayed, so its "not replayed yet" note stays.
- Evidence: `evidence/MD-DEV/MW1a-b15.log`, `MW1a-b15-recovery-summary.txt`.
- Left behind: nothing new on any site and no download. The new version of the workflow is approved, waiting for the admin's release, and installed on this computer for its author.

## Batch 16 (2026-12-24, build `6e0acf22`, one try each)

- MR2b BLOCKED (test setup). `MR2b.mjs --runs-only` on `QA-MD-MR2b opportunity stage renamed 20261223190911`. The base run passed (the person pressed "Yes, go ahead"), and the script replaced the stage "Prospecting" with "Prospecting (new)". The schedule row then never appeared: this workflow was built with a "confirm before" step, which a schedule cannot run. The message the Schedule page showed was not captured. No schedule was left. The stage was put back and the opportunity deleted. To finish this case a new recording answered "No, just do it" is needed (the full script, without `--runs-only`). Evidence: `evidence/MD-DEV/MR2b-b9.log`.
- MR2c FAIL (MD-44). The label menu that did not open before works: the script had pressed it before the page was ready. `MR2c.mjs` now waits longer and presses again until "Edit" shows. It replayed from start to finish with `--runs-only`. The label was renamed and put back. Evidence: `evidence/MD-DEV/MR2c-b9.log`, `MR2c-b9-events.jsonl`.

- MR3b BLOCKED. The recording stopped last time because the first "Account Owner" text on the account page is hidden and the script waited on that one; `MR3b.mjs` now waits on a visible one. The full script then ran from start to finish: record, test, approve, base run, timeout "2 hours" to "15 minutes", 17 minutes idle (the Operations sign-in was touched every 5 minutes), one run. The run finished signed in, so the break did not happen and nothing is proven about the stop. Nothing was typed. The script put the timeout back to "2 hours" and read it back. Why the session did not end was not looked at. Workflow left in the app: `QA-MD-MR3b Salesforce idle sign-out 20261224063035`. Evidence: `evidence/MD-DEV/MR3b-b9.log`, `MR3b-lost-session.png`, `MR3b-b9-account.png`.

### MD-44 A renamed link is replaced by another link, and the run reports success

- **Happened:** MR2c, the label "QA-MD-good first issue" renamed to "QA-MD-good-first-issue". The recorded step presses that label on issue #24. In the unwatched run (`r_my16frp6_zcmgs`) and the watched run (`r_my16gz6s_9cf48`) the label was not found by name, the layer and accessibility recovery failed, and the last retry pressed an element anyway. Both runs ended on `https://github.com/kndemo9970` (the owner's profile page), not on a list of issues, and both were reported finished. Nobody was asked and no score was given. No AI was used.
- **Expected:** A label whose name changed is acted on only at a score of 0.90 or more. Below that, the watched run asks with the candidates ranked and "None of these", and the unwatched run stops with nothing clicked.
- **Evidence:** `evidence/MD-DEV/MR2c-b9-events.jsonl` (step index 1: `resolve` miss with `[role="link"][data-component="Link"]` matching 1 element and every name address matching 0, then `transient_recovered`, `step_decision` ok, tab `https://github.com/kndemo9970`). The built step's main address is that general one, marked unique at build time.
- **Cause:** The scored check did refuse: the general address matched one link (the owner's), which does not look like the recorded one, so the main look was a miss. The next repair stages then went around that check. `cascade.js::recoverWithSelector` (used by the first-layer retry, the "transient" retry, the re-hover retry and the open-dialog retry) put the step's one main address into plain text mode (`locators.js`, `_explicit_selector`), which refuses several matches but never compares a single match with the recording. One wrong link is one match, so it was pressed. The checks after it could not tell: the address did change, and the agreed words were already on the issue page. Same cause as EZ-98.
- **Fix:** (1) `recoverWithSelector` no longer uses plain text mode. A retry runs the step's own recorded identity again through the same scored look as the first try (0.5 to count, 0.15 margin, 0.90 for a changed name), for every step kind. (2) The open-dialog retry searches the recorded address inside the dialog, through the same scored look. It runs only when the page-wide look found no single element: when it did find one (covered, or pressed and not confirmed), a match in a dialog is another element. (3) A changed name seen by a retry is handed back, so a watched run asks and any other run stops. Tests first, on a real page, with the MR2c step. (4) On a page with more than 40 elements of the kind (a GitHub page can have that many links), the search for the renamed one now looks only at those that keep a word of the old name, so the question can still be asked. An element recorded with words is pressed from that search only with the same words, a 0.90 score or the person's answer. One recorded with no words at all (an icon) keeps the older rule: something beside it must still match.
- **Review, 2026-12-24 (first version not safe, fixed):** an element whose recorded words were over 80 characters had "no name", and the landmark and dialog searches had replaced the signals that still held those words. So the 0.90 check had nothing to compare, and another link in the section, or a dialog's "Discard", was pressed, also on a step that cannot be undone. The recorded signals now go along with every such search, and words too long for a name are compared as they are (up to the 120 characters the page reader keeps). The question now offers the whole words read from the page, not the first 80 characters, or the answer would not have matched the element again.
- **Limits, kept on purpose:** (a) A plain element recorded with nothing to compare (a coloured `div` with no words, role, id or heading) scores 0 and now stops; the bare address pressed it before. (b) A click on something whose own words are the data (a table cell showing an amount) stops when the words changed and nothing else about it matches; the bare address pressed it before. (c) On a page with over 40 elements of the kind, a saved "skip it" answer is no longer used when another element keeps a word of the old name: a watched run asks which one it is, any other run stops. Small pages already did this. Not changed, because the step may only have been renamed, and skipping it would be a guess. (d) Closed the same day (owner's choice, EZ-101): the first try of every step that acts now compares words over 80 characters too; a watched run asks, any other run stops. Steps that read or type do not. In the dev account's 219 built workflows this newly affects one step: MW2c's click on a Gmail row found by its place only. When a different mail is on top, that step now asks or stops, where before it opened the mail.
- **Second review, 2026-12-24:** an answer a person gave for a long-named element was kept but never found again, so every run asked anew. It is now looked up under the same words it was kept under.
- **Tests:** `runtime/test/unit/test_recovery_identity.js` (real page, the MR2c step; all but one of the first 13 failed before the fix, and all six added for the review failed on the first version). It covers click, double click, right click, repeat click, hover, focus, fill, select and read; a step that cannot be undone; the first-layer retry; a button found on the page but covered, whose twin in a dialog was pressed before; and that a late, moved or re-styled element still heals.
- **Effect on older workflows:** a step built with no recorded identity at all is no longer healed by its bare address (none of the element steps in the dev account's built workflows is like that). A price read built before MD-43 now fails instead of reading whatever sits there; build it again.
- **Status:** fixed in code 2026-12-24, not retested live.

### MD-45 Opening the Responses tab of a Google Form fails the test as a send that could not be confirmed

- Happened: MR3c's base workflow (open the form's edit page, click "Responses"; reads only) failed its test at step 2 after 2 min 09 s: "This step sent its data to the app, but the result it showed when it was recorded didn't appear. It was not tried again, so nothing is sent twice."
- Expected: a tab click passes, or fails as a click that changed nothing. It sends nothing the person would call data.
- Evidence: `evidence/MD-DEV/MR3c-b17-base.log`, `MR3c-b17-test.png`. Agreed checks: the address changes and "Accepting responses" appears (typed by the script). Whether those words were on the page during the test was not checked (the test browser had closed). Seen once.
- Cause: not a product defect in the outcome. The run's record (dev sandbox `recovery.log`, run `r_my17xlx4_zi1cw`) shows the tab found (score 1), pressed, and the check that failed was `text_present` "Accepting responses". `MR3c-b17-test.png` shows the Responses tab open ("0 responses", "Link to Sheets") and no such words anywhere (the form's header shows a "Published" button). The words were typed by `MR3c.mjs`, not taken from the recording. The click was not judged as a send that cannot be undone (`destructive: false`). The words "sent its data" come from data-changing requests seen on the wire after the press (`sent_data: true`); which requests is not in the record.
- Fix: none in the product. The script needs words that are on that tab, for example "Link to Sheets". Not guessed at: whether the message should say which words were missing instead of "sent its data" (wording only).
- Status: test script defect, to be retested with other words

## Batch 17 (2026-12-24, build `6e0acf22`)

- MR3a, MR3c, MR2b: one try each, details in the case table. MD-45 is new.
- Script fixes, not replayed: `helpers.mjs` `runLost` breaks the session only once; `MR2b.mjs` knows the new close-date answer.
- Left behind in the dev app: one `QA-MD-MR3c ... 20261224070153` workflow (not approved) and one `QA-MD-MR2b ... 20261224071001` (not built past its questions). Salesforce: the recording's opportunity deleted; the stage was not touched.

### MD-46 "Run" in My workflows can restart the previous card, and the run's question is not shown in the chat

- Happened: MR2c's watched run (`r_my1egre5_ythfi`). "Run" in My workflows opened the workflow's chat, which already held an earlier, finished run card. The app's run state says the new run belongs to that earlier card (`it_a23e0b847903`, 10:06 UTC), not to the new one (`it_f179af28a0ed`, 10:09 UTC). The earlier card is hidden because it has a result, so the question "Is this the right one?" showed nowhere in the chat. The new card said "is still running. Press Stop on its card", and there was no such card. The question was visible on the workflow's own page only.
- Evidence: `evidence/MD-DEV/MR2c-b18.log`, `MR2c-b18-chat2.png`; run history entry "Waiting for your answer: Is this the right one?" at 10:09:32 UTC.
- Cause (confirmed 2026-12-24 in the running app): `ChatPage.tsx` started "the newest request in the chat" as soon as the chat counted as loaded. A chat opened earlier in the session still counts as loaded while it holds only its old items, so the previous request was started, in the same moment as the reload began. Checked with the run start replaced by a recorder, so nothing really ran: the old screen started the previous card in both workflows tried.
- Wider effect, confirmed: with an input, the old screen started the previous request with its old value ("OLD VALUE"), although the new card was empty and should have waited. From reading the code: an old request with an attached list or files would have opened that list to run by itself, or sent the files to the AI again (the second only when the person had switched "Auto approve" on).
- Something that cannot be undone: the old card's own mark "ask first" was obeyed, so normally no. But that mark was written when the card was made. If the workflow had since been updated with such a step, the old mark said "no need to ask", and it could have started without a press. Not observed. Closed by the fix, because a new request is always marked from the workflow as installed now.
- Two more ways found: (a) the pending start was not tied to a chat, so opening another chat before the first had loaded could start that chat's newest request; (b) with "Auto approve" off the pending start stayed, so switching it on and coming back later could start a request.
- Plan and fix: the backend already creates the new card, so it now says which one (`item_id` from `run_chat_open` and `run_chat`). The screen starts that request and no other, only when it is on screen, is the newest and has not run (`lib/thread.ts::requestToStart`). The pending start is used up once, also with "Auto approve" off. A typed chat message uses the same rule, because a failed reload had the same fault there. If the reload fails, nothing starts and the person presses.
- Tests: `thread.test.mjs` "only the request just made is started" (failed first on the old rule), and the two `item_id` checks in `test_chat_store_local.py`. In the running app, with the run start replaced by a recorder: the new screen started the new request for a workflow with no input, and nothing for the one with an empty input.
- Limit of that check: the new card's id was handed to the screen by the check itself, because the running backend is older than the fix. Restart the app before the retest; until then "Run" opens the card but does not start it by itself.
- Status: fixed in code 2026-12-24. Seen fixed live 2026-12-24 (batch 20, build `dffa6ccc`, MR2c).

## Batch 18 (2026-12-24, build `f29b3bb3`, MR2c, `--runs-only`)

- Result in the case table. The base scheduled run and base watched run on the unchanged label passed with no AI. The label was renamed and put back. The waiting run was stopped afterwards. MD-46 is new.
- MR3c and MR3a were not run (the owner said they had tested the remaining cases by hand). `MR3c.mjs` now expects "Link to Sheets" instead of "Accepting responses" (MD-45); this has not been replayed.
- MR2b: one try, stopped before it recorded anything (test setup, not a product fault). See the case table. Evidence: `evidence/MD-DEV/MR2b-b18.log`, `MR2b-b18-start.png`.

## Batch 20 (2026-12-24, build `dffa6ccc`, MR2c `--runs-only`, then MR2b with a new recording)

- MR2c PASS. The chat already held earlier finished run cards, so the MD-46 condition was there. The picture of the question itself was not saved; `MR2c-b20-chat.png` shows the chat afterwards with "You chose none of these". Evidence: `evidence/MD-DEV/MR2c-b20.log`, `MR2c-b20-chat.png`.
- MR2b BLOCKED (test setup, no new bug). See the case table. The script failed at "Changes each run?" because no typed value had been recorded. Evidence: `evidence/MD-DEV/MR2b-b20.log`, `MR2b-b20-recording.png`; dev session `b81b3fc5-d2f1-493c-a365-6e62c27bb2b4` (`recorder_diag.json`, `capture_gaps`).
- Before the runs: no schedule, one app tab, the label read "QA-MD-good first issue". A stopped tester run had left logs `MR2c-b19.log` and `MR2b-b19.log` (both script failures, no verdict).
- Left behind in the dev app: the unrecorded workflow and chat `QA-MD-MR2b opportunity stage renamed 20261224150353`, and `... 20261224144552` from the stopped run. No schedule. After the runs, My applications showed "Could not confirm the sign-in" for GitHub and Salesforce.

### MD-47 A test took about 9 minutes, most of it before the first step

- Happened: batch 21, MR2b. Test pressed 15:22:06 UTC. The test runner started only at 15:28:22, loaded its 220 workflows until 15:29:21, checked five saved sign-ins until 15:30:37, ran the first step at 15:30:39 and reached the "confirm before" step at 15:31:15. All that time the card said the test was running.
- Evidence: dev sandbox `data/logs/runtime.log`, run `r_my1pw49d_4f1u5`; `evidence/MD-DEV/MR2b-b21.log`.
- Where the time went (from the chat's own times, file creation times in the test copy, the engine's start time and `runtime.log`; UTC, seconds):

  | Part | From | Took |
  |---|---|---|
  | Build the test copy of this workflow | 15:22:06 | 40 |
  | New engine version copied in (first test after an engine build) | 15:22:46 | 26 |
  | **All 220 workflows copied again, and their links remade** | 15:23:11 | **237** |
  | Last preparation, engine program started | 15:27:08 | 6 |
  | Engine program started, first log line | 15:27:14 | 68 |
  | Engine reads its 220 workflows (4 to 23 on the 14 tests before) and gets ready | 15:28:22 | 62 |
  | Browser start and one sign-in check, Salesforce only (1 to 10 on the 14 tests before) | 15:29:25 | 73 |
  | Steps up to "confirm before" | 15:30:39 | 37 |

- Cause, product fault: every test copied every workflow of the company again (`conxa_runtime.py::sync_skill_pack`), although only the tested one had changed. Also, on Windows a correct "current" link never counted as correct (`_ensure_junction`), so all 220 were deleted and remade, two small programs each. The cost grows with the number of workflows.
- Cause, this computer: everything else was also slow that time. The 44 tests before it reached their first step in 24 to 122 seconds with 182 to 219 workflows; this one took 513. When looked at 45 minutes later the disk queue was 13 to 26 with other work running. What loaded the computer at 15:22 was not recorded, so that part is not proven. No AI call is in this path.
- Not logged anywhere: the "(t+…s)" times the app makes for each part of the preparation go only to the screen and are not kept. The 68 seconds before the first log line cannot be split further.
- Plan and fix: copy a workflow only when its files differ from the staged ones (`_same_files`: same file names, then size and time, else content). Ask Windows whether the link leads to the right folder instead of comparing the text of its address. A copy that lost, gained or changed a file is still made whole again.
- Tests: `test_conxa_runtime.py` `test_re_sync_copies_only_what_changed` and `test_a_correct_current_link_is_left_alone` (both failed first). Measured with this computer's 220 workflows in a temporary folder: a repeat took 20 to 32 seconds before, 0.5 to 1.1 after. All 925 staged files matched the source after the batch 21 run, so the engine does not change them.
- Not changed: the engine start, reading the 220 workflows and the browser start. They were slow only when the computer was.
- `MR2b.mjs` now waits 10 minutes for the test result (`testWait`; every other script keeps 5), because the parts not fixed took over 5 minutes that evening.
- Status: fixed in code 2026-12-24, not seen live. Restart the app before the retest.

## Batch 21 (2026-12-24, build `dffa6ccc`, MR2b with a new recording)

- Why batch 20 failed: a late Salesforce advert ("Try the new Field Service Setup") covered the page. Its backdrop took the first click and the second click hit its "Dismiss" button. `MR2b.mjs` now waits, closes the advert with a script click (which the build drops) and checks the field is on top before each click. The advert did not come back, so that part is not exercised.
- Salesforce "Check" under My applications: signed in.
- MR2b BLOCKED (see the case table). After the run `MR2b.mjs` also learned the new answer "No, go ahead without asking"; not replayed. The 5 minute wait for a test result (`tools/easy/lib.mjs`) was not changed.
- The parked test was ended with "End the test here" (nothing sent). The recording's opportunity was deleted by the script.
- Deleted for good in the dev app: `QA-MD-MR2b ... 20261224150353` and `... 20261224144552`. Left behind: `QA-MD-MR2b opportunity stage renamed 20261224151345` (not approved), and the ended test's Salesforce page in the app's browser panel. No schedule. The app sidebar said "Couldn't reach the cloud".


## Batch 22 (2026-12-24, build `2c6173da`, MR2b with a new recording)

- MR2b FAIL (MD-48). One try. Recording, build, test, approve and the base run passed. The build question was answered "No", so the workflow could be scheduled. The script replaced the stage, ran unwatched and watched, activated "Prospecting" again and deleted the added value. Evidence: `evidence/MD-DEV/MR2b-b22.log`; dev sandbox `computer/data/logs/runtime.log`, runs `r_my1sgmzn_rnwog` (scheduled) and `r_my1shpiq_z3aya` (chat).
- MD-47 check: seen fixed. Only the tested workflow was copied into the test copy, with 221 workflows present. UTC: test copy files written 16:37:20, copied to the test engine 16:37:28, engine started 16:37:35, workflows read 16:37:40, sign-in check 16:37:40 to 16:37:44, steps 16:37:44 to 16:37:55. About 36 seconds from the first file of the test copy to the end, against about 9 minutes in batch 21. The moment "Test" was pressed is not recorded.
- Cleanup: 3 opportunities deleted (base, recording, test); the near runs saved none. The leftover workflow `QA-MD-MR2b ... 20261224151345` was archived and deleted for good. No schedule is left. The approved, unreleased `QA-MD-MR2b ... 20261224163401` is kept for `--runs-only`.

### MD-48 A renamed choice in a live drop-down list stops a watched run instead of asking

- **Happened:** Batch 22, MR2b. The Salesforce stage "Prospecting" was replaced by "Prospecting (new)". The watched run, started in the chat, stopped at step 7 and showed no question. The message was "Something unexpected went wrong. (The list does not show exactly one choice called \"Prospecting\".)"
- **Expected:** A watched run asks, with the closest choices first and "None of these", because the step before "Save" may ask. An unwatched run stops, which it did.
- **Evidence:** `evidence/MD-DEV/MR2b-b22.log`; `runtime.log`, run `r_my1shpiq_z3aya`.
- **Likely cause (from reading the code, not proven):** `runtime/app/handlers.js::waitForOption` reads the choices the open list shows now and throws a plain error when none matches. The error carries no candidate names, so `run.js::askWhichOption` is never reached. The near-match question is only built from the choices stored at recording time (`_resolveChoiceOption`), where "Prospecting" still exists.
- **Also:** The message begins "Something unexpected went wrong" and does not name the choices the list offered.
- **Cause (confirmed with a test page):** the tester's guess is right. The recorded choice is checked against the recorded list, where "Prospecting" still exists. The open list is then read for exactly those words, and the error for "not there" named no near choices, so the question was never reached. An ordinary drop-down (the browser's own) had the same fault in another place: it waited, then said the choice was not on the page. An answer could not have worked either: a choice the site added later was refused because it is not in the recorded list.
- **Plan:** when the recorded words are not in the list the page shows, decide again on the live list with the same rules as for the recorded one (exact, kept answer, 0.90 or more alone, else name the near ones). Ask at the existing question, after a slow list had its second look. Accept an answer that only the live list has. Say what the list shows.
- **Fix:** 2026-12-24. `handlers.js` (`_liveLabel`, `_dropdownOption`, `pickFromList`, `select`), `run.js` (asks after the settle retry, before recovery), `errors.js`, and Studio's sentence in `failure_summary.py`. A drop-down step that cannot be undone takes only the recorded words, as before. The kept answer is used in later runs, scheduled ones too; the recorded choice, once back, beats it.
- **Tests:** `runtime/test/unit/test_renamed_choice.js`: both kinds of drop-down, watched, unwatched, scheduled, dry, loop, a step that cannot be undone, list closed before the answer, a slow list, two rows that read the same. The watched, stop-message, kept-answer and "not near" tests for the drawn list failed on the old code.
- **Review 1 (2026-12-24): not safe, fixed.** With the recorded choice gone, a run could take another choice alone at 0.90 or more ("Savings to Checking" took "Checking to Savings"; "Contractor" took "Contractors"), and a person's answer could land on a near choice. Now another recorded choice, or the same words in another order, is never taken alone (ask or stop), an answer is matched exactly, and choices made only of symbols ("★★★") match only themselves. Two new tests per kind of list, all failed first.
- **Review 2 (2026-12-24): passed, one gap closed.** A live choice that differed only by a symbol ("Hotel ★★" for "Hotel ★★★", "Rh -" for "Rh +") was still taken alone, even before a Save. Now it asks or stops; "Closed - Won" for "Closed Won" is still taken. One new test per kind of list, both failed first. The older question about typed values in another order is in `TODO.md` (MD-48b).
- **Same fault for typed values, fixed 2026-12-25.** A typed "Rh -" took a recorded "Rh +", even before a step that cannot be undone. `matchOption` now refuses a choice whose symbols differ from the ones the person wrote; a watched run asks, others stop. A symbol the person left out ("Next" for "Next →") still matches. Kept answers had the same mix-up ("Rh -" and "Rh +" shared one) and are now kept apart, so an answer kept for a value with such a symbol is asked once more. Tests in `test_ask_below_90.js`, two failed first.
- **Not changed:** a pre-filled drop-down in a dialog (EZ-87) still stops when its value is gone (owner rule 2026-12-18). A new name that drops words ("Prospecting (new)" to "Prospecting") or shares none is not near, so the run stops and names the choices.
- **Status:** fixed and **verified live** 2026-12-25 (batch 25). Batches 23 and 24 were BLOCKED before the rename.

## Batch 23 (2026-12-25, build `2374399a`, MR2b `--runs-only`, MD-48 retest)

- MR2b BLOCKED (sign-in). One try. The base run of the kept `QA-MD-MR2b opportunity stage renamed 20261224163401` finished (run `r_my29q3qo_zn1nw`, nothing new recorded). The script then could not open Salesforce on the Operations group page to check it: the card there says "Not signed in" with an open sign-in (Cancel / Done) on the Salesforce login page. Under My applications Salesforce says "Signed in". Nothing was typed or pressed on the sign-in.
- The stage was never changed, so there was no unwatched or watched near-match run and MD-48 is not verified.
- Left behind: one Salesforce opportunity `QA-MD-MR2b base ...` (record `006gL00000bnwiHQAQ`). After signing in on the group page, `node docs/testing/tools/medium/MR2b.mjs <cdpPort> --putback` deletes it.
- Evidence: `evidence/MD-DEV/MR2b-b23.log`, `MR2b-b23-app.png`, `MR2b-b23-myapps.png`.

## Batch 24 (2026-12-25, build `2374399a`, MR2b `--runs-only`, MD-48 retest)

- Before the run, with Salesforce signed in on the Operations group page: `--putback` deleted batch 23's opportunity `QA-MD-MR2b base 20261225004316`. "Prospecting" was offered.
- MR2b BLOCKED (test setup). One try. The script opened My workflows and waited 30 seconds for the search box, which shows only once the list has loaded. It did not show in time (`locator.fill: Timeout 30000ms exceeded`). The script printed this as FAIL; it says nothing about the product. Seen afterwards, on a later visit, the box and the list were there. The slow load as the cause is a reading of the page code, not measured.
- The base run never started, the stage was not touched and no record was made. No unwatched or watched near-match run: MD-48 is not verified.
- Evidence: `evidence/MD-DEV/MR2b-b24.log`, `MR2b-b24-app.png`, `MR2b-b24-myworkflows.png`.

## Batch 25 (2026-12-25, build `2374399a`, MR2b `--runs-only`, MD-48 retest)

- The `fill` wait for the My workflows search box in `tools/easy/lib.mjs` was raised first (batch 24).
- MR2b PASS. One try. Base run at "Prospecting" checked. The script replaced the stage with "Prospecting (new)". Unwatched: stopped at step 7 ("The list does not show exactly one choice called \"Prospecting\". The closest is \"Prospecting (new)\"."). Watched: asked "Which one did you mean?" with "Prospecting (new)" and "None of these, stop the run"; "None of these" was pressed and the run stopped. No opportunity was saved by either.
- The script printed FAIL ("unwatched run other"): `nearVerdict` in `tools/medium/helpers.mjs` counts a dropdown stop only when it says "is not in the list". Test script gap, not fixed, not a product bug.
- Cleanup: "Prospecting" active again, "Prospecting (new)" deleted, base opportunity `QA-MD-MR2b base 20261225011750` deleted. The kept workflow stays for `--runs-only`.
- Evidence: `evidence/MD-DEV/MR2b-b25.log`.
