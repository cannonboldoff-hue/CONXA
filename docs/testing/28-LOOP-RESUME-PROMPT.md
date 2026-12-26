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
