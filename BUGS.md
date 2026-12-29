# Confirmed bugs

Open bugs from the live test rounds. Started in round 6 (2026-12-12, app 1.2.25, dashboard 747e066); this file did not exist before. Full steps and evidence: `docs/archive/testing-history/Easy-and-Medium-Retest-Findings-2026-12-12-round6.md`.

| ID | Severity | Status | Problem |
|---|---|---|---|
| BUG-49 | S1 | fixed; reader checked on the real GitHub page, full run not retested | A search results read leaves out repository names and still says "finished" (4 of 4 runs) |
| BUG-50 | S1 | fixed 2026-12-13, not retested live | While a run's browser is open, typing meant for the chat box goes into that web page (3 times; hand-check) |
| BUG-53 | S1 | fixed, seen live in dev 2026-12-13 | A list whose dates can be read either way starts without asking which way round |
| BUG-29 | S1 | fixed 2026-12-13, not retested live | Runs queued behind a stopped run do not start until "Done" is pressed |
| BUG-54 | S2 | fixed 2026-12-13, not retested live | A chat whose run had to wait never shows the result; a line of workflows stops after the first |
| BUG-55 | S2 | fixed; seen live 2026-12-13 (a cut-short run, and a message sent then Conxa closed 0.7 s later: kept, shown as unanswered) | Runs waiting their turn vanish without a word when Conxa is closed |
| BUG-56 | S2 | fixed 2026-12-13, not retested live | "Run now" on a schedule stops a list that is running, with no reason |
| BUG-57 | S2 | fixed, seen live in dev 2026-12-13 | The list page does not update after the list runs, until "Check the list" is pressed |
| BUG-58 | S2 | fixed 2026-12-13, not retested live | Test runs are logged on the Audit page as a computer with no one signed in |
| BUG-51 | S2 | fixed, seen live in dev 2026-12-13 | My workflows cannot be scrolled, so lower workflows and Recent runs are out of reach |
| BUG-52 | S2 | fixed 2026-12-13, not retested live | A "skip this step" answer waits for release reading as "approved", and the release box does not say a step will be skipped |
| BUG-43 | S2 | fixed 2026-12-13, not retested live | A read step stays tied to the result recorded; another search fails (GitHub; Open Library half not testable) |
| UX-37 | UX | fixed 2026-12-13, not retested live | A read value is named after something nearby ("Global navigation menu") |
| BUG-04 | S2 | fixed 2026-12-13, not retested live | Search repositories does not return each name with its stars (see BUG-49) |
| BUG-39 | S3 | fixed, seen live 2026-12-13: two-chat race and both workflows sent alone ran; the race was also forced inside the app | A chat card stays at "Run now" with no reason |
| UX-13 | UX | better, not closed. Live 2026-12-13: 34 s and 48 s; about 410 s when the cloud connection dropped, as a failed sync waits for the 5-minute timer | "Saving..." and "Syncing" stay for many minutes |
| BUG-21 | - | fixed 2026-12-13. Recording seen live; the run-side fix checked on the real page with the banner shown and hidden, not yet inside the app (needs an engine release) | The Open Library donation banner close is not recorded. Causes: a recording page was shrunk by a size override, so real mouse clicks inside a cross-site frame arrived unscaled; and `try_dismiss` ignored the recorded frame chain, found nothing and passed |
| BUG-09 | - | still happens | Several emails for one person on the People page |
| BUG-12 | - | still happens | app.conxa.in loads no page |
