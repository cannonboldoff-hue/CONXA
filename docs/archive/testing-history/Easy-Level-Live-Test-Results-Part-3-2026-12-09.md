# Conxa Easy-Level Live Test - Part 3 (2026-12-09)

This is a NEW file. Part 1 and Part 2 were not changed.
Tester: acting as a real paying pilot customer. Nothing was fixed. Only findings, with proof.
Item covered here: WF-E3a "Create repository with README" (GitHub, private repo, README on).

## 1. What happened, in easy words

| Step | Result | Proof |
|---|---|---|
| Re-login to GitHub, then Test | PASSED twice (9 steps, about 54 s each) | Test Finished 7:43 PM, 7:53 PM, 7:56 PM |
| First Approve | App said it "couldn't be sent to your admin" (cloud had no passing test for this exact version). Nothing reached Fleet after two syncs. | Chat text 7:53 PM; Fleet empty |
| Second Test, then Approve | Worked. Publish events appeared, Fleet showed "Someone approved ... v1.0.0" | Audit 7:57 PM (Skill Publish Started/Succeeded) |
| Admin Release (Fleet, Operations group) | Worked. "Nothing is waiting for release" afterwards | Audit 7:58 PM: Release Started, Release, Stable Channel Changed, Release Succeeded |
| Sync in app, My workflows | Workflow appeared with a Run button | Screenshot, My workflows |
| Run 1 (repo conxa-qa-easy-e3a-r1) | Paused TWICE to ask a label question, then "Didn't finish" at the last click (Create repository) | Chat card, audit 8:01-8:02 PM |
| Run 2 ("Run again", same name r1) | No question this time, "Didn't finish" at the same last click | Audit 8:03 PM |
| Run 3 (new name conxa-qa-easy-e3a-r2) | "Didn't finish" at the same last click | Screenshot 8:05 PM |
| Check GitHub | Repos r1 and r2 do NOT exist. The form was filled correctly (private, README On, name "is available") but Create was never accepted. | github.com/kndemo9970?tab=repositories shows only e3a, e3a-t2, e3a-t3 and the old Provider_Website |

Result: WF-E3a released run = 0 of 3 passed. For a paying customer this workflow does not work, even though the test said "Test passed".

## 2. New bugs

### BUG-17 (high) - Approve is silently not delivered, and the person must re-test
- Click Approve right after a passing test. The app says "Approved. It couldn't be sent to your admin just now (The cloud has no passing test for this exact version yet. Test it again, then approve.)". The button shows a green "Approved" and the sidebar says "Approved - sending to your a...".
- Nothing reached the admin's Fleet page after two syncs. Only a second Test plus a second Approve worked.
- Why it matters: a normal employee will think the admin has it. The admin never sees it. Nobody is told.
- Proof: chat text 7:53 PM; audit has "Approved" at 7:53 PM but no Publish events until 7:57 PM.

### BUG-18 (high, pilot blocker) - Released run fails at the final click, but the same step passed in Test
- The last step "Click Create repository" fails in all 3 released runs. The run ends with "Didn't finish". The page itself is correct and the button is visible.
- In test mode the same click worked twice (repos e3a-t2 and e3a-t3 exist).
- Why it matters: this is the "wrong action / does not do the job" risk. The person thinks the repo was made, or must do it by hand.
- Proof: screenshots at 8:03, 8:04 and 8:05 PM; GitHub list shows no r1 or r2.

### BUG-19 (medium) - "Didn't finish" gives no reason
- The red failed step says only "Clicking a button". There is no sentence like "The Create button did not respond" and no next step except "Run again".
- Product rule says a failed step must end the run with a plain message. This breaks that rule.
- Clicking the red step shows nothing more.

### BUG-20 (medium) - Audit labels this failure as "unknown" and the dashboard does not count it
- Audit shows "Run Failed ... kind: unknown, reason: unknown" (run ids r_mxg87m8m_1m7lf and r_mxg88r5s_00l51 at 8:01-8:02 PM).
- A question from the app (see BUG-12) is logged as "Run Failed" plus "Run Paused", even though it is not a failure.
- The Audit tile says "Failures of a known kind 0%" while "3 runs did not finish". So the dashboard looks calm while runs break.
- There is still no "Run Ok" for these runs (they did not pass), and BUG-01 (missing Run Ok) stays open for the other workflows.

### BUG-12 update - the label question now also hits released runs
- Run 1 asked "Step 2 uses 'Repository name *'. The page no longer shows it" and then asked AGAIN at step 3, even though the card says "Your answer is kept for this workflow and used next time".
- Runs 2 and 3 did not ask. So the answer is kept only after the second ask.
- A normal employee cannot tell what "Repository name*" vs "Repository name *" means. The only safe answer is the first option, and the second option stops the run.

### BUG-02 update - the sidebar still says "Approved - waiting for release" after Release Succeeded and two syncs
- Seen again at 7:59 PM in the app sidebar while the audit already said "Release Succeeded".

## 3. New UX improvements

- UX-16: Pressing "Done" on a failed card turns it back into the input form with the OLD repo name still filled in. The failure is gone from the chat. A person can press Done again and try to make the same repo.
- UX-17: "Run again" starts at once and reuses the old repo name without showing it. For a "cannot be undone" workflow it should show the values first.
- UX-18: The in-app browser pane opens and covers half the window during a run. It is clear what is happening, but the person cannot work in the app while it runs.
- UX-19: The form card says "This one can do something that cannot be undone, so press Done yourself." That is good. But after Done there is no second confirmation before the final click, so the safety text and the real flow do not match what the test showed ("Yes, go ahead").
- UX-20: The Operations group page says "1 of 4 not verified" for Shopify with "Couldn't confirm this session". The text is fine, but it does not say what to do next except "Check now".

## 4. Things that worked well

- No AI call appears in the audit during any run (AI Job lines are only at compile/edit time).
- Release dialog and Fleet "Waiting for release" list are clear.
- The test warning "this test did the real thing. Remove it in the app if it was test data" is honest and helpful.
- The page was filled correctly every time (private, README on, name check "is available").

## 5. Test data to clean up (needs the owner's OK before deleting)

GitHub account kndemo9970 (all private):
- conxa-qa-easy-e3a (made during recording)
- conxa-qa-easy-e3a-t2
- conxa-qa-easy-e3a-t3
- conxa-qa-easy-e3a-t1 does not exist
- conxa-qa-easy-e3a-r1 and -r2 were NOT created
- Provider_Website is older and is not ours. Do not touch.

Deleting a repo cannot be undone, so I will not delete anything until the owner says yes.

## 6. Still to do

- Data-leak check: expand the hidden "+2 / +3 / +5" audit fields on run events (not yet expanded).
- Mouse / keyboard / clipboard / focus rule during a run: not proven. My own test tool types through the clipboard, so this needs a clean check.
- WF-E2a (Google Forms), WF-E3b (Jira), WF-E3c (Shopify; session shows "not verified").
- All nine recovery breaks RC-E1a to RC-E3c.
