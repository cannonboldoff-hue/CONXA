# Pilot: how to fix a bug fast

Use this when something goes wrong during the pilot. Work top to bottom.

## 1. Know fast
- Check the audit trail every day for failed runs. It only shows who ran what, when, and whether it worked.
- Agree one channel where pilot staff report problems the same day.
- The audit trail will not show a wrong result that was marked as success. Keep spot-checking results on their site.

## 2. Stop the damage first
- Roll back the workflow version, or pause its schedule.
- If rows or payments are involved, check their site before anyone runs it again.

## 3. Sort where it broke

| Problem | Fix | Reaches them by |
|---|---|---|
| Their site changed | Re-point the step, or record again | Admin release, then next sync |
| Run engine bug | Fix the runtime app layer | Its own update, no reinstall |
| App, recorder or compiler bug | New app release | Auto-update |
| Cloud bug | Deploy the backend or dashboard | Immediate |

## 4. Get evidence
Ask for:
- the run log
- the step it stopped on
- the app version
- a screenshot

Ask them to check it for customer data before sending.

## 5. Reproduce, then fix
1. Turn the failure into a saved test on a stand-in page.
2. Fix the cause.
3. Have a second agent review the fix.
4. Rerun that test and all test suites.

Keep the test, so the bug cannot return unnoticed.

## 6. Check it arrived
Check the live release version. Then have the pilot run the workflow once while you watch.

## Do before the pilot
- [ ] Rehearse one workflow rollback.
- [ ] Rehearse one run engine update.
- [ ] Check that a non-technical person can send you a run log in one or two clicks. This has not been checked. If they cannot, build it first.
