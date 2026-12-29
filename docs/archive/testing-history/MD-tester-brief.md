# Medium level: tester brief (2026-12-20)

## Read first
1. `docs/archive/testing-history/17-CLOSE-EASY-THEN-MEDIUM-PLAYBOOK.md`: sections 1, 2, "What counts as a pass" and section 4.
2. `docs/archive/testing-history/20-MEDIUM-CONTINUE-PROMPT.md`: "Save every test as a script", "Case notes" and "Rules that never change".
3. `docs/testing/tools/easy/README.md`, `lib.mjs` and `W1.mjs`. The Medium scripts follow the same pattern.
4. Your case rows in `docs/testing/Workflow-Complexity-Map.md` and `docs/testing/Recovery-Complexity-Map.md`.

## The owner is asleep
(2026-12-23: when the owner is at the computer, a sign-in or sign-out is asked of the owner through the main session, and the case goes on. Site changes for MR1, MR2 and MR3b are made by you on the QA test items and put back; they are not a reason to block.)
Anything that needs the owner (a sign-in, a code, a CAPTCHA, a terms or consent acceptance, an admin change on a site, sending mail, a decision) is not done by you. Add a row to `docs/testing/WAITING-FOR-OWNER.md`, mark the case BLOCKED with the reason, and go on. Do not ask questions. Never type a password or a code. Never make a payment.

## Sign-ins (checked 2026-12-20 04:21)
Google, GitHub, Jira, Salesforce and HubSpot (shown as `app.hubspot.com`) are signed in on the Operations group page. Shopify was removed by the owner's order and is not used anywhere. If an application a case needs turns out not to be usable, use another application that tests the same thing (same level, same kind of break), and write the substitution and its reason in the log under "Substitutions".

## Rules
- **One try per case (owner, 2026-12-24).** Run each case once. If a try fails or breaks part way (a script error, a site change that would not apply, the app closing), put back what you changed, delete what you created, write it in the log and report. Never start the case again on your own, and never loop set-up, run and clean-up. Only the main session decides on a second try.
- Test only (step 1 and step 3 of the loop: test, Opus fix, retest). You do not investigate causes in the code or fix them; an Opus agent does that. No product code changes (`runtime/`, `conxa-builder/`, `packages/`, `conxa-cloud/backend/`). A product bug goes in the log under "Bugs" (ids `MD-01`, `MD-02`, ...; Happened / Expected / Evidence / Cause / Fix / Status; leave Cause and Fix empty for the Opus agent) and the case is FAIL.
- No `git commit`, `push`, `branch` or `worktree`. Never read or edit any `.env` file. Do not restart or stop the dev stack. Stop only programs you started.
- At most 3 cases. If the same blocker repeats 3 times, stop and return BLOCKED with the reason.
- Fake data only. Name everything `QA-MD-...`. List every created item in the log under "Created data and changes made on sites". Delete what you can in the site's own screens.
- Do not create new GitHub repositories when an existing `QA-EZ-...` repository in the test account can hold the test issues. Never delete a repository. No GitHub API and no `gh`.
- Never read or copy the content of the owner's real mail, calendar or customer records beyond what the case itself creates or a public or demo data set holds.

## Scripts
- One file per case in `docs/testing/tools/medium/` (`MW1a.mjs` and so on). Import from `./md.mjs` and call `runMd({...})`, which keeps Medium state and names apart from Easy. Medium-only helpers go in `docs/testing/tools/medium/helpers.mjs`; do not copy the Easy helpers.
- Write the script as soon as the case first works. A case is not finished until its script has been replayed from start to finish and checks the real result on the site or in the file. If it was not replayed, put `// not replayed yet` at the top and say so.
- Add to `docs/testing/tools/medium/selftest.mjs` a `node --test` check for every new verdict helper.
- Keep `docs/testing/tools/medium/README.md` up to date with the same tables as the Easy README.

## Environment
- The dev stack is up. The Conxa dev app CDP port is in your task. The computer is unattended, so the mouse is yours. Another script keeps the computer awake; do not stop it.
- Keep shell commands short (about a minute) where possible. Run long scripts in the background and wait for the notification.

## Report
Update the case table in `docs/archive/testing-history/18-MEDIUM-DEV-LOOP-LOG.md`, put evidence in `docs/testing/evidence/MD-DEV/`, and return one line per case: id, PASS / FAIL / BLOCKED, bug id, script replayed yes or no.
