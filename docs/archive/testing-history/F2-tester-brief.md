# Easy final pass F2 - tester brief (2026-12-17)

Read first: `docs/archive/testing-history/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md` sections 1 and 2 ("What counts as a pass", "Never", tester facts) and `docs/testing/WAITING-FOR-OWNER.md`. The case table and old results are at the top of `docs/archive/testing-history/16-EASY-DEV-LOOP-LOG.md` (grep -n; the file is >25 KB, never read whole).

## Rules for this pass
- The owner is ASLEEP. Anything that needs them (sign-in page, device code, email code, CAPTCHA, decision) is NOT done by you: add a row to `docs/testing/WAITING-FOR-OWNER.md`, mark that case BLOCKED, go on to your next case.
- Never type a password or code, never get past a CAPTCHA, no payments. No `git commit/push/branch/worktree`. Never read or edit any `.env`. Stop only programs you started.
- NO CODE CHANGES in this pass. You test only. A bug = log it (Bugs section, next id `EZ-73...`, same layout: Happened / Expected / Evidence / Cause (leave blank if unknown) / Fix (blank) / Status open), mark the case FAIL.
- Re-record every workflow from scratch with the name `QA-EZ-F2-W#` / `QA-EZ-F2-R#` (so no old build hides a fault). Recovery cases may reuse the passing workflow recorded in this same pass (name it `QA-EZ-F2-R#` if recorded new).
- Workflow case pass = record, answer every question, build, test, approve (typed "How can we tell it worked?" check where asked), then 3 runs all finish; the result really exists on the site or in the file (check yourself, never trust "success"); no AI during runs (0 recovery/AI events in the run record); a test that says "passed" but leaves the result incomplete is a FAIL.
- Recovery case pass = passing workflow, then cause the break (SYNTHETIC page-only overrides are marked SYNTHETIC), run again; it fixes itself in the same run, asks nothing (except the normal "Yes, go ahead" before a step that cannot be undone), clicks nothing wrong, result is real. A break that did not happen does not count.
- Fake data only; name everything `QA-EZ-F2-...`. Put every created item in the log under "## Created data (F2)"; delete test-site items you created when done (Jira tickets by REST, etc.). Keep these GitHub repos (used as sites, deleted at the very end by the orchestrator): `QA-EZ-w7-run1`, `QA-EZ-F-W7-run1`. Create repos only as `QA-EZ-F2-...`.
- Log everything in `docs/archive/testing-history/16-EASY-DEV-LOOP-LOG.md`: heading `## Final pass F2 (2026-12-17, tester <cases>, CDP <port>)` with a line per case, plus updating the case table "Latest" cell with a short F2 result. Evidence in `docs/testing/evidence/EZ-DEV/` prefix `F2-<case>-`.
- Return one line per case: id, PASS / FAIL / BLOCKED, bug id.

## Retest checks you must also do (fixes marked "fixed, not retested")
- W8: (EZ-64) a proof word that sits inside the ticket title is refused; every ticket has the label (check with Jira REST: labels); (EZ-54) title is an input: 3 runs = 3 different titles.
- W9: (EZ-59) a tick-only answer to "How can we tell it worked?" is refused up front with a plain message, typed words accepted, Approve does not ask again; (EZ-67/72) the proof is on the Create step only and no pre-ticked word that is gone after the action.
- R6: (EZ-46) no "Yes, go ahead" before the harmless "I'll do this later" close; (EZ-47) a failure caused by a covering notice does not say "redesigned"; (EZ-45) mark any SYNTHETIC test of "closes a one-time notice" on the local fixture server.
- W1: (EZ-24) if a sign-in wait shows, the message is plain ("Waiting for you to sign in"), not "Getting ready".
- Every GitHub case: no `auth_awaiting_here` for GitHub across back-to-back tests (EZ-68): check `~/.conxa-dev/accounts/dev-org/sandbox/data/logs/runtime.log`.
- Named limits (record as limits, do not fix): EZ-32b, EZ-56, EZ-63, W4 Responses tab (thank-you page is the proof, owner decision), R7 on Amazon (human check; local fixture), R8 (safe stop only), R3 (synthetic spacer).

## Environment
- Dev stack is up; Conxa dev app CDP port is given in your task. Drive with `node docs/archive/testing-history/tools/studio_driver.mjs <port> <cmd>`; other tools in `docs/testing/tools/` (read headers first).
- Studio window at x=160,y=0 (restore from maximized; for 1500x900 use `PX0=765 PY0=150 OSK=1.446`); set it topmost for real clicks and UNDO it at the end. Run page screenshots during a run trip the page-size guard: do not take them.
- Press "Run now" once. One run per shell call (120 s limit). "Yes, go ahead" text carries a sub-label: match with startsWith. Kill earlier CDP injector/watcher scripts before starting new ones.
- Tester gets AT MOST 3 cases. If the same blocker repeats 3 times, stop and return BLOCKED with the reason.
