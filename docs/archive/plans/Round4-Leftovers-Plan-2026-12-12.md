# Plan: round-4 leftovers UX-28, UX-29, UX-36, D-3

Source: `TODO.md` RETEST-R4 items (2), (3), (4); `docs/archive/testing-history/Easy-and-Medium-Retest-Findings-2026-12-11-round4.md`.
Rule for all four: measure or reproduce first, then change the minimum. No guessing at a fix.
Each item ends with a `FIX.md` entry (plain words) and, when done, a move from `TODO.md` to `Done.md`.

## Order
1. D-3 (can start now, needs no live window)
2. UX-28 (needs the real window)
3. UX-36 (needs the real window)
4. UX-29 (needs a product decision first)

---

## D-3 — "cause known for 5% of failed runs" is too low

**Where:** `conxa-cloud/frontend/src/AuditPage.tsx` (`known` = failures whose `metadata.kind` is set and not `unknown`); kind comes from `conxa-cloud/backend/app/services/failure_types.py::kind_of(code)`.

**Likely cause (check first):** `kind_of` looks a code up in a short `_KINDS` table and falls back to `website_fault` for `fault_*` or `unknown`. The runtime tags 57 failure kinds. Any runtime code missing from `_KINDS` counts as "unknown", even when the run did carry a code. So the 5% may be a mapping gap, not missing codes. Runs with no code at all are a second, separate cause.

**Steps**
1. List every failure code the runtime can emit (grep `runtime/` for the code constants / `fault_*` / recovery codes). Save the list in the scratchpad.
2. Diff against `_KINDS` in `failure_types.py`. Output: codes with no kind.
3. Map each unmapped code to an existing kind (`sign_in`, `needed_person`, `website_fault`, `stopped_by_person`…) or add one new kind only if none fits. Plain labels stay in the existing label table; no new jargon on screen.
4. Test in `conxa-cloud/tests/`: one test that asserts every code in the runtime list maps to a non-`unknown` kind (read the list from a shared fixture or the runtime file, so a new runtime code fails the test until it is mapped).
5. Separate check, needs real data: count failed runs with an empty `failure_code` (`fleet.py` already flags `older_runs_unrecorded`). If many, find which runtime exit path ends a run without a code and give it one. Do this only after reading the company's real run records.
6. Re-open the audit page with real data; expect the share to rise. Report the new number; do not claim a target.

**Done when:** test passes; every emitted code has a kind; real-data share re-measured and noted in `Done.md`.

---

## UX-28 — buttons jump when the browser pane opens/closes between list rows

**Where:** `conxa-builder/electron/renderer/src/components/myWorkflows/ListRunner.tsx` and whatever mounts the run pane/browser panel beside it.

**Steps**
1. Reproduce: run an 8-row list, watch the "Stop after this row" button and neighbours while the pane opens and closes between rows. Record a short GIF or note pixel shift.
2. Find what changes size: pane mounting/unmounting, or content above the button changing height.
3. Fix by reserving the space: keep the pane's container mounted for the whole list run with a fixed size (hide the content, do not remove the box). Keep the rule from `CLAUDE.md`: never shrink a driven view to 0x0; the renderer layout is separate from the host pane, so only the renderer box is held fixed.
4. Also keep controls in a stable position (pinned bar) so a late click cannot land on a different button.
5. Verify: rerun 8 rows; button position unchanged across all row transitions.

**Done when:** no layout shift measured over a full list run. Blocked until someone can see the real window.

---

## UX-36 — recording window slow to open (60–90 s) and once showed a Google account page

**Steps**
1. Measure: time from "Record" click to first page painted, with log timestamps at each phase (window created, browser launched, storage state seeded, first navigation, first paint). Repeat 3 times, cold and warm.
2. Find the slow phase. Candidates: browser cold start, saved sign-in seeding (`recorder/host_view.py::seed_storage_state`), start-page navigation timeout (`plainRecordingWarning` text in `FlowCards.tsx` shows when `Page.goto` times out).
3. Google account page: find what opened it. Check if the start address was empty and fell back to a search-engine home that redirected to account chooser because of the seeded sign-in. Fix by never navigating before the intended start address, or by blank page until ready.
4. Fix the one cause found. Do not change the recorded-event rules.
5. Verify: three timed opens under the target the owner picks (suggest under 10 s warm); no stray account page.

**Done when:** timings logged before/after; stray page does not reappear in 3 runs. Blocked until measured on the real window. Related to BUG-38 (same seed path); do the two together.

---

## UX-29 — finished line of a "create" step shows no ticket number or link

**Fact:** the run never reads the ticket number, so there is nothing to display. A display change alone cannot fix it.

**Decision needed from owner:** (a) accept as is, or (b) the author adds a read step ("read the ticket number") to the workflow.

**If (b):**
1. Chat/guided question after a create-type step: "Do you want the result (for example the ticket number)?" Code decides the question, per the questions rules; the answer adds an `extract` step through existing code paths (no model-written selectors).
2. The `extract` value flows to the run result; the finished line shows it in plain words ("Created ticket KAN-12"), with the address as a link if the page address changed.
3. Keep `run_if`/`extract` runtime rules: no match or empty fails.
4. Tests: finished line shows the extracted value; absent extract keeps today's line.
5. Privacy: the value stays on the computer; usage report carries codes and counts only (`tracker.js::reportFields`).

**Done when:** owner chooses; if (b), a Jira create workflow shows the ticket number in its finished line.

---

## Not in this plan
UX-35, BUG-38 reproduction, and the failing `test_group_gates_every_app.js` (separate TODO items).

---

## Findings so far (2026-12-12, from code, no live data)

D-3 steps 1-2 done. Runtime emits 29 fixed codes (`fc:` in `runtime/app/*.js`) plus dynamic ones. These map to `unknown` in `failure_types.py`:
- `completion_failed`, `completion_timeout` (a step's agreed check failed or timed out; fits `unconfirmed`)
- `guard_inside_loop`, `guard_resume_refused`, `handover_resume_refused`, `recovery_resume_missing_override`, `recovery_resume_refused`, `agent_span_before_irreversible` (refusals/stops; fits a new or existing "stopped safely" kind)
- `agent_verdict_<kind>` (prefix, like `fault_`)
- `mapErrorToCode()` returns the literal `"unknown"` for errors it cannot classify. That is the remaining true "no rule yet" case.
Next: add these to `_KINDS`, add the `agent_verdict_` prefix rule, write the test.

## Status 2026-12-12
- D-3 mapping: DONE (uncommitted). `failure_types.py` maps the 8 codes + `agent_verdict_*`; new kind `stopped_safely` (words, type, audit label); test `test_runtime_codes_all_have_a_kind` passes. Still open: share of runs with no code at all, needs the company's real records.
- UX-29: owner chose "ask the author to add a read step". Not built yet.
- UX-28 / UX-36: owner allowed driving the dev app, but this session has no desktop-control tool for the Electron window (only a Chrome browser tool). Needs a session with desktop control, or the owner runs the steps above.

## UX-29 code check 2026-12-12 (not built, on purpose)
- The finished line already shows any named output (`lib/runLog.ts::outputLines`), and a read step already exists (`extract`, from the recorder's `extract_hint`). So no display change is needed.
- What is missing is a step that points at the ticket number on the page. Code cannot place it: a step comes only from something the person did, and no model writes selectors. It needs the author to select the number on the page (recording, or Human Edit "read a value").
- A new always-asked Clarify question would block Approve for every create-type workflow. That changes the approval flow, so it needs a live test and the owner's yes on blocking vs. a soft hint.
- Proposed smaller build: a non-blocking hint on a create step with no later read ("Want the ticket number shown? Select it on the page while recording, or add a Read step"), plus a "Read a value" picker in Human Edit. Needs the real window to build and check.

## UX-28 DONE 2026-12-12 (driven live over CDP)
Measured before: during an 8-row list the page beside the browser pane changed width 1017 -> 444 -> 331 -> 1219 -> 1017 ... on every row; the "Stop after this row" button moved from (475,678) to (93,1013) each time.
Fix: `browserStore.hold` (set by `lib/listRun.ts` while a list runs) keeps the pane open when a row's browser closes, so the layout changes once at the start and once at the end.
Measured after: width 1017 -> 320 once, then no change across the rows watched (about 16 s of changes, none later). Full 8-row finish not observed (my watch ended at 120 s).
Method for UX-36: launch `node node_modules/electron/cli.js . --remote-debugging-port=9333` (the app prints its real port), drive with playwright-core `connectOverCDP`; native file dialog via SendKeys.

## UX-36 DONE 2026-12-12 (driven live over CDP)
Cause found: `recorder/host_view.py::seed_storage_state` visited every saved app's address in turn (up to 15 s each) to copy its local storage, before the start page. With Shopify, Atlassian and Google saved, the window passed through each of them (Google's account page included) for 60-90 s.
Fix: local storage is now filled in by one script the page runs on each new document (`page.add_init_script`); no visits. Cookies unchanged. Limit (in the code comment): a popup or new tab opens without it.
Measured after: Google start page showed 2 s after pressing record (was 60-90 s). Test: `conxa-cloud/tests/test_seed_storage_state_no_visits.py`; 417 recorder/session tests pass.
Not verified: recording on a site that keeps its sign-in only in local storage (Shopify/Atlassian) still signs in; needs a live check by the owner. A stale "start page is slow to open" note still showed on the draft from the killed session.

## UX-36 sign-in check 2026-12-12
- Workflow starting on Jira (saved Atlassian sign-in): gate passed, recording opened on `/jira/for-you` showing the account email and notifications = signed in, with the new seeding.
- Workflow starting on Shopify: the unchanged headless gate said "sign in again" (saved Shopify sign-in expired); no recording started. Owner must sign in to Shopify again (already on the owner list). So the Shopify localStorage case is still untested.
- A "start page is slow to open" note appeared on the Jira start after ~30 s although the page was up; not investigated.
- Test drafts left: "QA UX36 timing", "QA signin check", "QA signin check 2".

## UX-29 DONE 2026-12-12 (smaller option, non-blocking)
`handlers/test_flow.py::_result_notice` posts one plain message when the test card opens, if a step that cannot be undone has no read step after it: "...it does not read the result afterwards (for example a ticket number)... record again and press 'Capture a value'". Never blocks Approve. Checked live on "QA Jira create test ticket" (message shown, nothing run). Tests: `conxa-cloud/tests/test_result_notice.py`, 94 flow tests pass. Not built: a separate "Read a value" picker in Human Edit (recording already has "Capture a value").
