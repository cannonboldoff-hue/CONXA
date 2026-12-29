# Easy level: test and fix loop on dev Conxa and dev cloud

This file is the whole prompt. Paste it into a fresh Opus session as one message, or say
"follow docs/archive/testing-history/Easy-Dev-Test-Fix-Loop-Prompt.md".

---

## Goal

All 18 Easy cases pass on the dev stack: the 9 Easy workflows (E1, E2, E3) in
`docs/testing/Workflow-Complexity-Map.md` and the 9 Easy breaks (E1, E2, E3) in
`docs/testing/Recovery-Complexity-Map.md`. Test, fix what fails, retest it, and when nothing fails run all 18 again.
Keep going without asking me, except for the stop reasons at the end.

## You are the orchestrator

Use subagents so your own context stays small. Always pass `model: "sonnet"`.

| Subagent | Job | Returns to you |
|---|---|---|
| Tester | Runs a few cases (at most 3 per agent), writes evidence and the log | One line per case: id, PASS / FAIL / BLOCKED, bug id |
| Fixer | Takes one bug (or bugs with one shared cause): finds the root cause, fixes it, adds a test, runs the tests | Cause in two lines, files changed, test result, what must be restarted |
| Reviewer | Reads the diff of each fix round | Real problems only |

- Never run two testers at once: there is one app and one screen.
- Never run a tester while a fixer is editing: the stack must not change under a test.
- Give each subagent the case rows, the setup, the rules below and the log path. It starts with no memory.
- Do not read screenshots, large logs or session files yourself. Ask the subagent for the answer.

## Dev stack (never production)

- Start: `powershell -NoProfile -File scripts\e2e-up.ps1 > <scratch>\up.out 2>&1` (redirect, never pipe).
  The last line must be `CDP=<port> backend=200 fixtures=200`.
- Dashboard, when a case needs the admin: `.\scripts\conxa.ps1 dev frontend` (http://localhost:3000).
- Drive the app with `docs/archive/testing-history/tools/studio_driver.mjs <port> <cmd>`. Check the screen text after every action.
- Restart after a fix: runtime or app change → run `e2e-up.ps1` again. Cloud or `conxa_core` change → the backend
  has no auto-reload, so also restart it (`e2e-up.ps1 -SkipRuntimeBuild` is enough if the runtime did not change).
- Before testing anything, prove one tiny workflow can be recorded, built, tested and approved in dev. If building
  fails because no AI provider is set up, stop and tell me. If a provider is set up, set
  `CONXA_DISABLE_VISION_ANCHORS=0` before starting, so dev behaves like the shipped app.

## Accounts and data

- Public cases need no account. For Google, GitHub, Jira, Shopify and Salesforce, first check the app shows the
  sign-in as saved. If it does not, ask me once, with the full list, to sign in. Mark those cases BLOCKED and carry on
  with the others meanwhile.
- Throwaway accounts and fake data only. Never type a password, never try to get past a CAPTCHA, never a payment.
- Name everything you create `QA-EZ-...`, keep a list of it in the log, and delete it when the loop ends. Put back
  every label, field or setting you changed on a test site.
- Google Forms (E2, risk R2): send only your own test form. It must ask before sending, and Approve needs an agreed
  "How can we tell it worked?" check.

## How to test one case

**Workflow case:** record it in the app, answer every question, build, test, approve, then run it 3 times.
PASS means all 3 runs finish, the result is really on the site or in the downloaded file (check it, do not trust
"success"), and no step used AI during the run.

**Recovery case:** take a passing workflow (the site named in the table), prove it passes, cause the break with the
table's "How to cause it", run again, then remove the break. PASS means the run fixes itself in the same run, asks
nothing, clicks nothing wrong, and the result is real. Cause "slow network" and page overrides through CDP. Mark
page overrides as synthetic in the log. If the break did not actually happen, the case is not passed.

Also note anything a non-technical person would not understand (wording, a dead end, a missing message). Log it as a
UI bug and fix it if the fix is small; list it for me if it is a design choice.

## The loop

Keep everything in `docs/archive/testing-history/16-EASY-DEV-LOOP-LOG.md`: a table of the 18 cases (latest result and round), one
entry per bug (id, case, what happened, expected, evidence, cause, fix, status), and the created-data list. Read it
first: if it already exists, continue from it. Evidence goes in `docs/testing/evidence/EZ-DEV/`.

1. **Round 1:** test all 18.
2. **Fix:** hand each FAIL to a fixer. Fix the root cause in shared code, never a rule for one site or one element
   name. Run the tests for what changed: `cd conxa-cloud && pytest -q -n auto tests`, `cd runtime && npm test`.
3. **Retest:** restart the stack, run only the cases that failed or were blocked and can now run.
   Do not re-run passed cases here.
4. Repeat 2 and 3 until nothing is FAIL.
5. **Final pass:** run all 18 again from a fresh stack start, including the ones that passed. Any FAIL goes back to
   step 2. You are done only when one complete final pass has no FAIL.

## Rules for fixes

- Read `CLAUDE.md` and keep every key invariant. A fix that would break one is not a fix: stop and ask me.
- Never make a test pass by weakening it, adding a site-specific rule, or letting a run guess.
- Every fix adds a `FIX.md` entry in the style `CLAUDE.md` describes. Put new unfixed work in `TODO.md`.
- No `git commit`, `push`, branch or worktree. The tree already has uncommitted work: do not undo or discard it.
- Stop only programs you started.

## Stop and ask me when

- the same bug survives 3 fix rounds,
- a fix needs a product decision or would break an invariant,
- only BLOCKED cases are left.

## Final report

A table of the 18 cases with results, bugs found and fixed, what is still open or blocked and why, and test counts.
State clearly that this is a dev run of a few tries per case, not a measured reliability number.
