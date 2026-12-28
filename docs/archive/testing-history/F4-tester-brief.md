# Easy final pass F4 - tester brief (2026-12-19)

This is the F2 brief with today's facts. Read `docs/archive/testing-history/F2-tester-brief.md` first and follow it, with "F2" read as "F4" everywhere (names, log headings, evidence prefix). Where this file differs, this file wins.

## Differences for F4
- Names: `QA-EZ-F4-W#` / `QA-EZ-F4-R#`. `QA-EZ-F4-W8 create ticket` already exists from a smoke test: do not reuse it, record W8 again as `QA-EZ-F4-W8b create ticket`.
- The owner may be asleep or away. Use the WAITING-FOR-OWNER rule for anything that needs them.
- New bug ids start at `EZ-94`.
- GitHub repos that hold earlier test issues may be gone. If a case needs a repository to file issues in, create `QA-EZ-F4-w7-run1` (or reuse your W7 repo). Do not delete any GitHub repository; the orchestrator does that at the end. No GitHub API or `gh`.
- NO CODE CHANGES. If `runtime/`, `conxa-builder/`, `packages/` or `conxa-cloud/backend/` would need a change, log the bug and mark the case FAIL.
- Do not restart or stop the dev stack. Cases run on this one stack.

## New behaviour on the final code
- A form in a dialog can ask at build time: "The page had already filled these in. Which must be set every time?" It must list only real dropdowns the person did not pick. For W8 tick Space as always "Team Astro (KAN)", leave Type unticked. For other cases report the items; answer "none" unless the case needs one. It is a FAIL only if it lists something that is not a dropdown, or one the person did pick.
- A run may ask "Which one did you mean?" when the list shows the wanted choice twice. Answer the "All Spaces" row.
- Every W8 ticket must be in space KAN.

## Turn every case into a script (owner, 2026-12-19)
The owner wants to re-run all 18 cases on the dev app later with no AI. For each case you run, save what you did as `docs/testing/tools/easy/<case>.mjs` (for example `W1.mjs`), runnable as `node docs/testing/tools/easy/W1.mjs <cdpPort>`.
- Put shared helpers in `docs/testing/tools/easy/lib.mjs`; reuse it and the existing `docs/testing/tools/` scripts. `run-all.mjs <cdpPort> [case...]` runs the cases one by one and prints one PASS / FAIL / BLOCKED line each.
- Two modes: default = full (record, answer the questions, build, test, approve, 3 runs, check the result, clean up); `--runs-only` = reuse the already approved workflow and only run it and check the result.
- Check the real result in code (file hash, page or API of the site), never the app's "success" alone. Exit non-zero on FAIL.
- Every new record uses a unique name (add a date-time suffix).
- Find things by text, role or selector, not screen coordinates, wherever the app and recorder accept it. Where the real mouse is needed, compute the position at run time.
- A sign-in, code, CAPTCHA or "Confirm access" page: print BLOCKED and what the person must do. Never type a password or code.
- No secrets, tokens or cookies in any file.
- Break cases (R1-R9): the script makes the break itself and checks the break really happened.
- If a script has not been replayed from start to finish, write `// not replayed yet` at its top and say so in your return.

- EZ-94 is open: chat can run another task with a near-identical name. Start runs from My workflows in scripts, and always check which task actually ran.
- Real data: a script replay must not send more Google Form responses, repositories or issues than it needs. Replay once; in replays of W4, W7, W8 and W9 use one run, not three.

## Not a FAIL (note it only)
- A harmless click newly flagged "cannot be undone" that only adds a "Yes, go ahead".
- Known wording items: EZ-73, EZ-75, EZ-57, EZ-79, EZ-56, EZ-61, EZ-91, EZ-82.
