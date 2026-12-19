# Waiting for owner (asleep from 2026-12-17 ~03:45 IST)

Rule from the owner: while asleep, anything that needs the owner (a sign-in, an email code, a confirmation, a product decision, Gmail seeding that sends real mail) is NOT done. Log it here, skip that case, continue with the next task. Ask the owner when they wake up. Part B (Medium) is allowed to start (owner said go ahead). Never type a password or code. No commit, no push.

| # | When | What is needed | Blocks | Status |
|---|---|---|---|---|
| 1 | 2026-12-17 | GitHub sign-in in the dev app test browser (device code by email) for the repo-delete workflow | Cleanup of 20 QA-EZ repos (1 of 20 already deleted), Easy final pass cases that use GitHub (W1 W3 W5 W7 W9 R1 R2 R8 R9) | DONE 2026-12-18: the last six QA-EZ repos were deleted by running the Conxa workflow (you pressed the delete button and did the email check); checked gone on GitHub |
| 2 | 2026-12-17 | Google Form responses "QA- Pilot intake" (about 14 QA-EZ responses) cannot be deleted by us | Cleanup only | owner will do it later (not by us) |
| 3 | 2026-12-17 | Medium MW2c (Gmail): seeding ~100 messages sends real mail, needs owner yes and a throwaway sender | MW2c | ANSWERED 2026-12-17: owner gave permission to seed ~100 messages; all subjects `QA-MD-...`; real mail is sent only to the owner's own Gmail |
| 4 | 2026-12-17 | EZ-67 rest: the second click of GitHub's delete box ("I want to delete this repository", which only shows the next part of the box) was recorded inside a popup, so the AI never judges whether it can be undone and its words ("delete") decide: it stays "cannot be undone" and the test stops there. May the AI also judge clicks inside popups (a change to what the AI is asked at build time), or should a button that only moves on to the next part of the same open box count as undoable? Until then the person can untick "cannot be undone" for that step in Human Edit. (2026-12-17 later: the chat "mark it can be undone" answer now reaches the step, see EZ-70, so the person can get past it; the question itself still stands.) (2026-12-17 05:40: STILL BLOCKS. Human Edit has no such untick, and the chat "mark it can be undone" card says Applied but the built step stays cannot-be-undone, see EZ-70.) | `QA-EZ-F-CLEAN delete repo` tests, cleanup of the 18 remaining QA-EZ repos | DONE 2026-12-18: you signed in and the live checks ran |
| 5 | 2026-12-17 | Safety question from the EZ-67 review: if the model judges a REAL final Delete/Pay click as "can be undone" with confidence 0.6 or more, the app now drops the "Yes, go ahead" pause, the proof demand at Approve and the destructive flag for that step (consistent with the rule "no word list decides a step that was judged"). Should code add a floor, e.g. a POST form submit whose button words say delete/pay/send is never trusted as undoable even if the model says so? | Nothing now | ANSWERED 2026-12-18: no word floor; a second AI question instead (built) |
| 6 | 2026-12-17 07:08 | GitHub sign-in in the dev app test browser is lost again: every github.com page (even public ripgrep releases) redirects to github.com/login; My applications > GitHub says "Could not confirm the sign-in" after Check. Owner to sign in again under My applications while no tester is running | Easy final pass F2 case W1 (and any later GitHub case: W5 W7 W9 R1 R2 R8 R9) | DONE 2026-12-18: you signed in and the live checks ran |
| 7 | 2026-12-17 07:56 | Salesforce sign-in in the dev app test browser is lost: the recording browser opens the Salesforce login page ("Login | Salesforce", username box) for the Accounts list; My applications > Salesforce says "Could not confirm the sign-in" and Check (7:56) did not change it. Nothing typed. Owner to sign in again under My applications while no tester is running | Easy final pass F2 cases R3 and R5 (Salesforce; R5 reuses R3's base workflow) | Signed in 2026-12-18; not used (the Salesforce case was not rerun) |
| 8 | 2026-12-17 10:24 | Same GitHub sign-in loss as #6, seen again by tester R6/R7/R8: the PUBLIC PR page github.com/react/react/pull/38773/files redirects to github.com/login in the dev app test browser; My applications > GitHub 'Could not confirm the sign-in' (Jira and Google show Signed in). Owner to sign in again under My applications while no tester is running. Nothing typed | Easy final pass F2 case R8 (and any later GitHub case: W1 W5 W7 W9 R1 R2 R9) | DONE 2026-12-18: you signed in and the live checks ran |
| 9 | 2026-12-17 13:05 | NOT owner: stale dev stack. The staged app layer (~/.conxa-dev/deps/conxa-app/app-v0.0.0-local.20261217032429, built 03:24 IST) lacks the `suggestion_text` capability that runtime/app/version.json got at 11:06 IST, so Studio tests of any 'type, press Enter' workflow fail with 'engine doesn't support yet (suggestion_text)' (EZ-78). Orchestrator to restart the stack with the runtime build (`scripts\e2e-up.ps1`, no -SkipRuntimeBuild) | Easy final pass F3 case W5 (GitHub sign-in was fine, signed in) | open (W5 marked BLOCKED) |
| 10 | 2026-12-17 16:40 | GitHub (and Salesforce) sign-in is lost in the BUILDER's own session store (the one the recording browser and Studio tests use). The "My applications" page says GitHub "Signed in" (Check all 16:30; that is the run store), but the group page (Operations) says GitHub "Sign-in expired. Reconnect to continue" and Salesforce the same, Shopify "Not signed in"; the recording browser opens github.com signed out (landing page with "Sign in / Sign up", no user-login). The New workflow form is also gated: "First sign in in the group ... Finish signing in above first." So signing in under "My applications" does not fix recording/testing. Owner to press "Reconnect" for GitHub on the Operations group page (and sign in there), while no tester is running. Nothing typed by us. | Easy final pass F3 cases W5 (rerun), W9, R1 (and any later GitHub case) | DONE 2026-12-18: you signed in and the live checks ran |
| 11 | 2026-12-19 04:42 | GitHub sign-in in the dev app is lost in the RUN store: a run of a GitHub task stops at github.com/login ("Waiting for you: sign in to Github"). Owner to sign in again (My applications, then the Operations group page) while no tester is running. Nothing typed by us. | Easy final pass F4 cases R1, R2, R8, R9 (and any later GitHub case) | DONE 2026-12-19: you signed in; R1 passed; R2 ran and failed on a product bug, EZ-97 (R8, R9 not covered here) |
| 12 | 2026-12-19 | Delete the Easy test data listed below (GitHub: by the Conxa delete workflow with your email check, as you chose on 2026-12-17, or by hand. Google Form: by hand) | Cleanup only | open |
| 13 | 2026-12-19 | Decide: since 2026-12-18, opening a GitHub issue asks "Yes, go ahead" (the click sends a background request, so the AI judges it cannot be undone). Keep, or change the rule? | Nothing waits on it | open |

## Test data still to delete (2026-12-19)

From the test logs only; GitHub, Jira and Google were not queried.

**Needs you: 13 GitHub repositories in kndemo9970** (Conxa delete workflow or by hand) (GitHub asks you to confirm by email, EZ-90). Their issues go with them.

- QA-EZ-F4-W7-20261218220953-rec
- QA-EZ-F4-W7-20261218220953-test
- QA-EZ-F4-W7-20261218220953-run1
- QA-EZ-F4-W7-20261218220953-run2
- QA-EZ-F4-W7-20261218220953-run3
- QA-EZ-F4-W7-20261218221511-run1 (issues: #1 "QA-EZ-F4-W9 rec issue 20261218221538"; #2 and #3 "QA-EZ-F4-W9 rec issue 20261218221713"; #4 to #6 "QA-EZ-F4-W9 run1 / run2 / run3 issue 20261218221713"; #7 "QA-EZ-F4-W9 run1 issue 20261218222321"; #8 "QA-EZ-F4-R9 issue 20261219083503")
- QA-EZ-F4-R1-20261219080627-1
- QA-EZ-F4-W7-20261219114150-rec
- QA-EZ-F4-W7-20261219114150-test
- QA-EZ-F4-W7-20261219114150-run1
- QA-EZ-F4-W7-20261219114150-run2
- QA-EZ-F4-W7-20261219114150-run3 (issues: #1 and #2 "QA-EZ-F4-W9 rec issue 20261219114634"; #3 to #5 "QA-EZ-F4-W9 run1 / run2 / run3 issue 20261219114634"; #6 "QA-EZ-F4-R9 issue 20261219115139")
- QA-EZ-F4-R1-20261219115058-1

**Check by searching your repositories for "QA-EZ":** older ones the log does not clearly show as deleted (row 1 says "the last six" went but does not name them): QA-EZ-w7-run1 (issues "QA-EZ-F3-W9R REC TITLE", "QA-EZ-F3-W9r test1 title", "QA-EZ-F3-W9r run1/run2/run3 issue", "QA-EZ-F3-W9S PROBE TITLE"), QA-EZ-F-W7-run1 (issues "QA-EZ-F3-R9 rec title", "test1 title", "run1 issue", "brk2 issue", "brk3 issue"), QA-EZ-F3-W7-rec, -test1, -run1, -run2, -run3, QA-EZ-F3-R1-base, QA-EZ-F3-R1-4000.

**Other items**

- By hand (owner): Google Form "QA- Pilot intake" responses starting "QA-EZ", about 35 (row 2's 14, then 5, 10 and 6 more).
- Dev app (a tester can do it if you ask): all workflows and chats named "QA-EZ-..." (including the ones sent to the dev admin and the kept Space answer). None was released.
- On this computer (a tester can do it if you ask): folders in Downloads\Conxa: QA-EZ-F2-W3 ECB rate file, QA-EZ-F3-W1 latest release file, QA-EZ-F3-W3c ECB rate file, QA-EZ-F4-W1 latest release file, QA-EZ-F4-W3 ECB rate file.
- Jira: nothing left. The logs show every test ticket and space deleted, and no failed cleanup.
