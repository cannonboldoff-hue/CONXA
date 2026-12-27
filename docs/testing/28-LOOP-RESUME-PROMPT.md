# Resume the pilot loop

Give this file to Claude to carry on. A new section is added after every commit; the last one is the current state.

## How the loop runs

1. Build or fix (one Opus implementer), then a separate Opus reviewer. NOT SAFE goes back to the implementer until SAFE. Three failed rounds on one bug: ask the owner.
2. Commit only this loop's own files and hunks (other sessions have uncommitted work in the tree). No push or release without the owner asking.
3. Append a section here: commit, what is done, what is left.
4. A Sonnet tester retests only failed or new cases (`docs/testing/21-PILOT-GATE.md`, results in `22-PILOT-GATE-RESULTS.md`, marked "dev rehearsal"). Never a tester while code is being edited.
5. A missing sign-in goes into `27-SIGNINS-NEEDED.md`; skip that case and carry on.
6. Fix what failed, and repeat from step 1. When only sign-in cases remain, stop and append the last section here.

Standing rules: never type passwords or codes, pass a CAPTCHA or make a payment; never read or edit a `.env`; fake data only (prefix QA-PG-), delete what a test creates; stop only programs this session started.

## 2026-12-26, last commit `f4bdae66`

- Committed: batches A to D, PG-35, pilot retest records.
- In progress (uncommitted): the owner's popup and step-choice design, plus fixes PG-37, 38, 39 (plan: `26-STEP-CHOICES-PLAN.md`).
- After it: review, commit, rebuild the dev app (`scripts/e2e-up.ps1`), retest S2, L2, L4, popup and step-choice cases.
- Open: PG-36, PG-40 (owner), PG-41, the `21-PILOT-GATE.md` and `25-OWNER-TESTS.md` edits not yet committed, owner's two computer tests after a release.

## 2026-12-26, build finished, not committed

- Built: all of `26-STEP-CHOICES-PLAN.md` (runtime 2045, Python 5379 passed). Nothing tried live. Review running.
- Before a live test of hand-over learning: the cloud needs deploying (new `/learned-steps`), which needs the owner's yes.
- Owner questions waiting (safe choice built): plan's "Owner questions" 1 to 5.
- Owner said yes (2026-12-26) to all five choices as built; later: ask the person each time before text typed by hand is sent to the admin (add to TODO.md at commit).

## 2026-12-26, commit `4f90e3e8`

- Committed: the popup and step-choice design (`26-STEP-CHOICES-PLAN.md`) with PG-37, 38, 39, 42. Commit set tested alone: runtime 2053, Python 5399, typecheck clean.
- Next: rebuild the dev app, Sonnet retests S2, L2 ("Build again" first) and the popup, step-choice and by-hand cases. L1, L3 need sign-ins (`27-SIGNINS-NEEDED.md`).
- Needs the owner: deploying the cloud (for `/learned-steps` and the PG-38 prompt).
- Open: PG-36, PG-40, PG-41, PG-43.

## 2026-12-26, retest of `4f90e3e8` done

- Popup and choice basics pass. Failing: PG-44 to PG-52, PG-25/38 (HubSpot "Add"), PG-39 (BSE first row), PG-41 (hover). L1, L3 wait for sign-ins.
- Next: Opus fixes, Opus review, commit, rebuild, Sonnet retests.
- Owner signed in to Salesforce and OrangeHRM (2026-12-26): test L1 and L3 in the next retest.
- PG-25/38: owner chose B (2026-12-26): untick "can't be undone" for the deal "Add" on the grouped card; the retest checks the run then asks which button. No scoring change.
- Owner rule (2026-12-27): finish the current fix, then add no features; fix only faults that make Conxa do something wrong (wrong record, wrong button, false "done"). Safe stops are logged for after the pilot.

## 2026-12-27, commit `918e23bf`

- Committed: PG-39 and PG-44 to PG-52, popup fingerprint fix, faster engine tests. Commit set alone: runtime 2075, Python 5404 + 1 load flake that passes alone, typecheck and screen checks clean.
- Next: rebuild the dev app, Sonnet retest (include L1, L3; PG-25/38 by unticking the card), then fix together with the two known wrong-behaviour items at the top of TODO P0.

## 2026-12-27, retest of `918e23bf`

- No wrong result. Pass: PG-44 to 49, PG-39, PG-51, HubSpot L2 4/4, BSE S2 3/3. Open: L3 stops at the contact suggestion (PG-22), L1 needs a fresh OrangeHRM sign-in right before recording, new PG-53 to 55.
- Next: fix the two wrong-behaviour items at the top of TODO PILOT P0, review, commit, retest.

## 2026-12-27, commit `258cf9e8`

- Suggestion list and error-line fixes, reviewed SAFE (third pass). Runtime 2084, Python 5397. Left in TODO P0: an error that brings a button; a list resting over 1 s with no loading sign.
- Next: restart dev app, regression check S2 and L2 (both paths changed). L3 waits on the PG-22 decision, L1 on a fresh OrangeHRM sign-in.

## 2026-12-27, regression check of `258cf9e8`

- S2 BSE 3/3 pass. L2 HubSpot: 2 runs end clean but NOT checked on the site (HubSpot sign-in expired).
- Sign in to HubSpot under My applications, then check and delete the QA-PG r9a / r9b companies, contacts and deals.
- Waiting on the owner: that sign-in, a fresh OrangeHRM sign-in (L1), the PG-22 decision (L3), and whether another copy uses the dev account (PG-53).

## 2026-12-27, L1 on `258cf9e8`

- L1 safe stop (PG-59, PG-60), L3 safe stop (PG-22). Everything else in the gate run so far passed. No sign-in-only work is left except retests after those fixes.
- Loop stopped: waiting on the owner to decide whether to fix these three safe stops before the pilot, and on the PG-53 question.

## 2026-12-27, owner approval ("ok do the first 3 parts")

1. Fix PG-22, PG-59, PG-60, review, commit. 2. Retest L3 and L1 with break cases. 3. Then push, release the app and engine, and update the cloud (SHIP-GUIDE.md). This approval covers that one release. Do not release if the retest shows a wrong result; ask first. Step 4 (second computer) is the owner.

## 2026-12-27, owner: "yes go ahead"

- Release with the older fault that is also in the shipped version (a same-caption or same-hint box elsewhere on the page can take a missing box value: review cases D, E3, h.js/t.js).
- PG-59 caption change removed after failing review; PG-22 and PG-60 stay.
- Next: finish removal, review, commit, retest L3 and L1, release (no release on a new wrong result).

## 2026-12-27, released

- Live: engine app-v1.1.29, desktop studio-v1.2.31 (Windows), cloud from main 23365e65. Host stays v1.2.3. Mac builds skipped.
- Post-release check: reviewer break scripts (r2, q2, g, h) on the released code; wrong fills only in the accepted older cases D and E3.
- Not done: live L3 / L1 retest; owner second-computer test (25-OWNER-TESTS.md). Open P0/P1 in TODO.
