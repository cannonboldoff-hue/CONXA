# Pilot: how to fix a bug fast

Use this when something goes wrong during the pilot. Work top to bottom. Log every bug in `24-PILOT-BUGS.md`.

**Shortcut:** in Claude Code type `/pilot-bug`. It finds new reports in the owner's Gmail, logs them, and does steps 3 to 5. It never commits, releases or replies by itself. Every hour: in an open Claude Code session type `/loop 1h /pilot-bug`. It stops when that session closes, and after 30 days at most. If the live cloud is down, no report can be sent; `/pilot-bug` checks this when it finds nothing new.

## 1. Know fast
- **Every day (owner):** website, Audit. Look for runs that "did not finish". It shows only who ran what, when, and whether it worked.
- **Pilot staff:** press **Report this problem** on the run (in the chat, or under My workflows, Recent runs), read the log, press **Send report**. Then write "sent" in the agreed channel.
- The audit trail will not show a wrong result that was marked as success. Check a few good runs on the customer's own site. **Report this problem** is on good runs too.

## 2. Stop the damage first
- **Workflow:** website, the workflow, Versions, **Roll back…**. Each computer gets the old version at its next sync (My workflows, Refresh).
- **Schedule:** in Conxa on that computer, Schedule, **Pause**.
- **Run engine:** see "Take back an engine release" below.
- If rows or payments are involved, check their site before anyone runs it again.

## 3. Sort where it broke

| Problem | Fix | Reaches them by |
|---|---|---|
| Their site changed | Re-point the step, or record again | Admin release, then next sync |
| Run engine bug | Fix the runtime app layer, push an `app-v…` tag | Next time Conxa is opened |
| App, recorder or compiler bug | New app release, push a `studio-v…` tag | Auto-update |
| Cloud bug | Deploy the backend or dashboard | Immediate |

## 4. Get evidence
The emailed report already has the workflow and its version, the steps, the app and engine versions, and the engine's log for that run. Ask only for a screenshot if it is missing. What a run read off the page is left out, and so are typed values when the report is made from the run's own card. From Recent runs typed values are not known, so they cannot be hidden: the person must check.

Customer data that still gets through stays in the email. Never copy it into the repo.

## 5. Reproduce, then fix
1. Save a stand-in page as `runtime/test/fixtures/pilot/PB-<number>-<words>.html` with made-up names. Copy the example in `runtime/test/unit/test_pilot_bugs.js`. See it fail. (A compiler or cloud bug gets its test in `conxa-cloud/tests/`.)
2. Fix the cause.
3. Have a second agent review the fix.
4. Run everything: `python scripts/check_all.py`. It ends with `ALL PASS` or names what failed.

Keep the test, so the bug cannot return unnoticed.

## 6. Ship, and check it arrived
1. The owner says when to commit and release.
2. `python scripts/check_live.py` compares the live release with the newest release tags. Ship is done only when it passes.
3. Ask the pilot to close and open Conxa, then run the workflow once while you watch.
4. Close the entry in `24-PILOT-BUGS.md`.

## Take back an engine release
Computers do not go back by themselves when an engine release cannot start (PG-31).

- **Best:** release the last good code again under a **higher** number (`git tag app-v1.1.31 <good commit>`, push the tag). It wins everywhere, also with no internet.
- **Faster, but leaves a gap:** post the old version's record again to `/api/v1/admin/component-versions/conxa_app`. Computers take it the next time Conxa is opened, but one opened with no internet picks the bad release again (PG-30).

## Do before the pilot
- [x] Rehearse one workflow rollback on a test cloud (2026-12-25, `python docs/testing/tools/pilot/rehearse.py`).
- [x] Rehearse one run engine update on a test cloud (same script).
- [ ] Owner: rehearse one rollback on the live site, with a second computer.
- [ ] Owner: send one real report and see the email arrive. In Render, the backend needs `SKILL_RESEND_API_KEY`, `SKILL_BUG_REPORT_TO_EMAIL` and `SKILL_BUG_REPORT_FROM_EMAIL`.
- [ ] Watch a non-developer send a run log without help.
