# Local-first dev test: bug log (2026-12-06, round 1 and retest round 2)

Plan: [`08-LOCAL-FIRST-DEV-TEST-PLAN.md`](08-LOCAL-FIRST-DEV-TEST-PLAN.md). Fix plan: [`10-LOCAL-FIRST-DEV-FIX-PLAN.md`](10-LOCAL-FIRST-DEV-FIX-PLAN.md). Branch `local-first`, round 1 at HEAD `e9835cf6`; round 2 on the uncommitted working tree with the round-1 fixes.
Scripts named `<scratch>/...` in repros are copied to [`evidence/LF-DEV/scripts/`](evidence/LF-DEV/scripts/); `run.js` needs packs rebuilt first with `rec.py`.
Status: Round 2 COMPLETE (P1 and a few P0 cases left out are marked NOT RUN). Evidence: round 1 [`evidence/LF-DEV/`](evidence/LF-DEV/), round 2 [`evidence/LF-DEV/r2/`](evidence/LF-DEV/r2/).

## Summary

Round 1: 30 bugs (S0 12, S1 8, S2 9, S3 1), 8 gaps. Coverage was PASS 65, FAIL 33, BLOCKED 12, NOT RUN 16, GAP 5.

Round 2 bugs: all 30 round-1 bugs Fixed-verified (0 still broken, 0 not verified), with limits written under each. 5 new bugs, LFB-031 to 035 (S0 1, S1 1, S2 2, S3 1).
Round 2 coverage (131 cases): PASS 103, FAIL 4, NOT RUN 19, GAP 5, BLOCKED 0. P0 only (69): PASS 61, FAIL 1, NOT RUN 6, GAP 1. Verdict labels in the table read `R1 verdict -> R2 verdict`; a plain PASS is a round-1 PASS not re-run (plan section 8).

Verdict: every round-1 failure is fixed, but the dev lane still has one wrong-thing click (LFB-032, S0) and one wrong-option pick (LFB-031, S1), and the "never a false Done" fix made clean runs of workflows without a required check read "couldn't confirm" (LFB-033).

Worst first (round 2):
1. LFB-032: a click lands on a similar-named item ("Pick item 2" instead of "Pick item 27") when the real one is not on the page.
2. LFB-031: `<10` picks `>10`, `$100` picks `₹100`, `C#` picks `C`, even before a step that cannot be undone.
3. LFB-033: a last click that worked now reads "Done, please check ... couldn't confirm" when the workflow has no required check (a scheduled run would stop and alert).
4. LFB-034: the dev stack hands out the production sync address, so Refresh contacted production once (HTTP 401). Fix is one line in `scripts/e2e-up.ps1`.

How this was tested (read before trusting a PASS):
- Round 2 unblocked the app lane with the fix plan's "Retest blockers" recipes: an empty video analysis was seeded into the recording cache (scratch script, no product code touched) so Retry builds the workflow; built test workflows were released through the local backend (127.0.0.1:8000) only. The app then showed them in My workflows after Refresh (needs the backend started with `SKILL_API_BASE_URL=http://127.0.0.1:8000`, LFB-034). The runtime was built from the branch with `scriptsuild-app-local.ps1` (the real build, LFB-023 fixed).
- Most run cases are still engine-level: fixtures recorded headless, compiled with no model, run by `runtime/app/server.js` over stdio. "U" is a direct function call. "existing tests" means a repo test that passed in the baseline, not a new live check. App cases (W2, K5, K6, I4, L6, S4, V9, S6) ran in Studio over CDP.
- Round-2 footprint: workflows named `QA-LF-R2 ...` (and the round-1 `QA-LF-W1 login`, `QA-LF-R5 empty`, `QA-LF-R1 report`) are left in the dev app; all are mine, none deleted. One dev backend was restarted by hand (uvicorn) and fixture servers on 8098 and 8099 were started. No OS-level mouse or keyboard input was used. Two disclosures: (1) the app's Refresh and one manual `conxa-runtime.exe sync` sent requests to `https://apis.conxa.in` (production, answered 401) before the backend was restarted with the local address (LFB-034). (2) A backend started once without `CONXA_STUDIO_HOME` wrote a few test tokens and group rows into `packages/conxa-core/data/kv` (git-ignored).

Baseline round 2: `cd runtime && npm test` = 1594 tests, 1594 pass, 0 fail, 326 s (`r2/baseline-runtime.txt`). `cd conxa-cloud && pytest -q tests` = 4334 passed, 1 skipped, 0 failed, 454 s (`r2/baseline-pytest.txt`). Round 1 was 1565 and 4308 passed. No regression in either suite.

## Bugs

### LFB-001 — A different option is picked silently when names differ only in non-English letters or in + / - signs   [S0]   case B10, B6, B9
Where: `runtime/app/choice.js:10` (`_norm` removes every character outside a-z0-9), rung 2 of `matchOption`.
Repro: `node <scratch>/probe_b.js` (calls `matchOption`).
Expected: exact or nothing.  Actual: `गोवा ["दिल्ली"] strict=true => दिल्ली | note: null`; `A+ ["A-","B+"] => A-`; `-500 ["500","1000"] => 500`; `500 ["-500","5000"] => -500`; `José ["Jos","Zed"] => Jos`. No "I picked" note, and it happens with `strict: true`, so also before a step that cannot be undone.
Evidence: evidence/LF-DEV/probe_b_norm.txt, probe_u.txt
Reproduced: 2/2 (identical output twice)
Suspected cause: `_norm` is ASCII-only; two non-Latin labels both normalise to "".
Round 2: **Fixed-verified.** `probe_b.js`: every Hindi, `A+`/`A-`, `-500`/`500`, `José`/`Jos` case now gives no pick, with and without strict (evidence/LF-DEV/r2/probe_b.txt, probe_u.txt). A related class is still open: LFB-031.

### LFB-002 — A saved pick for one Hindi value (or +/- value) is reused for a different one   [S0]   case B14
Where: `runtime/app/pick_memory.js:11` (`norm`) used by `keyOf`.
Repro: `node <scratch>/probe_b.js`, last line.
Expected: separate keys.  Actual: `keys true true true`: same key for महाराष्ट्र/गोवा, `A+`/`A-`, `-500`/`500`. `remember(..."😀","x")` is then recalled for `महाराष्ट्र`.
Evidence: evidence/LF-DEV/probe_b_norm.txt, probe_u.txt ("B14 nonlatin key collision: x")
Reproduced: 2/2
Suspected cause: same ASCII-only normalisation as LFB-001.
Round 2: **Fixed-verified.** `keys false false false`; the emoji saved pick is no longer recalled for a Hindi value (probe_b.txt, probe_u.txt `B14 nonlatin key collision: null`).

### LFB-003 — "Applicable" picks "Not Applicable" (also Approved, Eligible, Resident, Taxable, Payable)   [S0]   case B13
Where: `runtime/app/choice.js` rung 4 (every asked word is a whole word of the option).
Repro: `node <scratch>/probe_u.js`, B13 lines.
Expected: plan B13: "Not X" / "X" never swap.  Actual: `B13 "Approved" ["Not Approved","Pending"] => Not Approved`. A "closest match" note is attached; a step before an irreversible one (`strict`) refuses, all other steps act.
Evidence: evidence/LF-DEV/probe_u.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** All 17 B13 pairs (Approved/Not Approved, Applicable, Eligible, Resident, Taxable, Payable, Paid/Unpaid, Active/Inactive...) give no pick, strict or not (probe_u.txt).

### LFB-004 — Asking for amount 500 picks "500.75" or "1,500"   [S0]   case B9, C4
Where: `runtime/app/choice.js` rungs 3 and 4; `_codesAgree` treats "500" inside "1 500" / "500 75" as a whole code.
Repro: `node <scratch>/probe_b.js`.
Expected: never a longer or different number (Positioning §7 rule 3).  Actual: `500 ["500.75","5000"] => 500.75`, `500 ["1,500","5,000"] => 1,500` (with note; strict refuses).
Evidence: evidence/LF-DEV/probe_b_norm.txt
Reproduced: 2/2
Suspected cause: punctuation inside numbers is turned into word breaks before comparison.
Round 2: **Fixed-verified.** `500` against `500.75`, `1,500`, `-500`, `5000` gives no pick, strict or not; `500`/`500.00` still match (probe_b.txt, probe_u.txt).

### LFB-005 — A scheduled list says "All 2 rows finished" when it ran nothing (same file content dropped again)   [S0]   case K10, K3
Where: `conxa-builder/python/conxa_compile/scheduled_list.py:70-84` with `run_list.open_batch` (journal key = file content + match).
Repro: `python <scratch>/probe_sched.py`: scheduled list runs `a.csv`; drop an identical `a.csv` in the folder; run again.
Expected: no double run AND an alert that nothing was run.  Actual: `K10 same file dropped again exit 0 All 2 rows in a.csv finished. | ran: []`, file moved to done. A weekly list with the same rows (same clients) is silently never run again and reported done.
Evidence: evidence/LF-DEV/probe_k10_sched.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** Same file dropped again: `exit 3 Every row in a.csv had already run on this computer, so nothing was run again...`, `ran: []`, file moved to done (OD-4) (evidence/LF-DEV/r2/probe_k10_sched.txt).

### LFB-006 — After Conxa dies mid-row, the next scheduled time reports "All 3 rows finished" although one row is unknown   [S0]   case K3, K10
Where: `scheduled_list.py:75-84` (`remaining` excludes a `started` row; only `failed` is checked, never `unknown`).
Repro: `python <scratch>/probe_sched.py`, K3 block: kill during row 2, run the schedule again.
Expected: row 2 not re-run (held) and the person told to check it.  Actual: `exit 0 All 3 rows in k.csv finished.` while the results file says `B,2,not known: check by hand`. File moved to done, no alert.
Evidence: evidence/LF-DEV/probe_k10_sched.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** After a kill during row 2: `exit 1 Row 2 in k.csv may or may not have run: Conxa closed while it was running. Check it by hand; it will not be run again.`; row 3 ran, row 2 not re-run; results file says `not known: check by hand` (probe_k10_sched.txt).

### LFB-007 — A scheduled list file that is still being written is run with cut-off values, then the job crashes with no status   [S1]   case K10
Where: `scheduled_list.py:42-47,80` (`newest_list` has no settled-file check; `_move_to_done` error is outside the `try`).
Repro: `probe_sched.py` half-written block (writer holds file open after `Beta,25`, real value 2500).
Expected: wait or refuse.  Actual: `rows ran: [... {'client': 'Beta', 'amt': '25'}]`, then `PermissionError` out of `run()`; status file still shows the previous job. Next time rows run again from the new content: `Acme,1500` runs a second time (new file hash = new list).
Evidence: evidence/LF-DEV/probe_k10_sched.txt
Reproduced: 2/2
Note: would be S0 for a payment workflow; window is a file being exported at the scheduled minute.
Round 2: **Fixed-verified (one limit).** A file still being written when due (a writer appends at +25 s): `exit 3 live.csv was still being saved when the list was due, so nothing was run`, 60 s wait, nothing run, file left in place (probe_k10_active_writer.txt). A file held open for writing but idle for over 60 s is run as it stands (`Beta,25` ran) and then `exit 3 ... could not be moved to the done folder`: no crash, plain alert, but the cut-off row ran and the full file runs again next time (probe_k10_sched.txt). That is the 60 s rule's design limit, not logged as a new bug.

### LFB-008 — A comma inside an unquoted amount is silently cut: "Rs 4,85,000" becomes "Rs 4"   [S1]   case K1, C4
Where: `run_list.read_table` (`run_list.py:81`): cells beyond the header count are dropped.
Repro: `python <scratch>/probe_k.py`: CSV `Client,Amount` / `Acme,Rs 4,85,000`.
Expected: refused plainly (row has more cells than columns).  Actual: `first {'Client': 'Acme', 'Amount': 'Rs 4'}`.
Evidence: evidence/LF-DEV/probe_k_l.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** `Row 2 has more values than there are column names. A value with a comma in it (like 4,85,000) needs quotes around it...` for the unquoted file and the extra-cell file (probe_k_l.txt).

### LFB-009 — A confirmed number reading silently changes amounts written another way ("1.234,56" becomes 1.23456, "1,5" becomes 15)   [S1]   case K8, C4
Where: `run_list.normalize` (`run_list.py:150-165`): thousands marks are deleted wherever they are.
Repro: `probe_k.py` K8 lines with reading `{decimal ".", thousands ","}`.
Expected: value that does not fit the reading is refused.  Actual: `1.234,56 => '1.23456'`, `1,5 => '15'`, `12,50 => '1250'`; with comma-decimal reading `1.5 => '15'`.
Evidence: evidence/LF-DEV/probe_k_l.txt
Reproduced: 2/2
Suspected cause: no check of digit-group positions.
Round 2: **Fixed-verified.** `1.234,56`, `1,5`, `12,50` with reading `. ,` and `1.5` with reading `, .` are refused (`is not a number written this way`); `Rs 4,85,000` reads as `485000` (probe_k_l.txt).

### LFB-010 — The list results file keeps formula cells from the input, so Excel runs them   [S2]   case K7
Where: `run_list._write_results` (`run_list.py:~325`): only the details column goes through `_safe_cell`.
Repro: `probe_k.py` K7.
Expected: no executable cell.  Actual: `"=HYPERLINK(""http://evil"",""x"")",1,did not finish,...` and `@SUM(1)` written unchanged.
Evidence: evidence/LF-DEV/probe_k_l.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** `=HYPERLINK(...)` is written as `'=HYPERLINK(...)`, `@SUM(1)` as `'@SUM(1)` (probe_k_l.txt K7).

### LFB-011 — A UTF-16 CSV (Excel "Unicode Text") is accepted as garbage column names   [S2]   case K1
Where: `run_list._raw_rows` (cp1252 fallback).
Repro: `probe_k.py`, `utf16.csv`.
Expected: read right or refused.  Actual: headers `ÿþC\x00l\x00i...`, one extra row.
Evidence: evidence/LF-DEV/probe_k_l.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** UTF-16 `.csv` and tab `.txt` read as headers `['Client','Amt']` (probe_k_l.txt).

### LFB-012 — Date/number rules (not yet wired into runs) accept impossible dates and silently change amounts   [S2, becomes S0 when wired]   case C2, C4
Where: `runtime/app/site_rules.js` `parseDate`/`formatDate`/`formatNumber`.
Repro: `node <scratch>/probe_u.js`, C lines.
Actual: `parseDate 31/02/2026 [2026,2,31] fmt DMY: 31/02/2026`; `formatNumber("1.234,56", shape of 485000.00) => 1.23`; `1499.5` into an integer-shaped field `=> 1500`; `"" => 0`; Indian shape `4,85,000` formats 485000 as `485,000` (western grouping).
Expected: refused, or Indian grouping kept.
Evidence: evidence/LF-DEV/probe_u.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** `parseDate 31/02/2026 => null`, `2026-02-31 => null`, `2026-13-01 => null`; `formatNumber`: `1.234,56`, `1499.5` into an integer shape and `""` give `null`; `485000` in Indian shape gives `4,85,000` (probe_u.txt). Still not wired into runs (LF-9).

### LFB-013 — Row-across-pages rule returns the first match without seeing a copy on a later page (not yet wired)   [S2, becomes S0 when wired]   case D2
Where: `runtime/app/site_rules.js` `findRowAcrossPages` (`if (found) return found`); its own comment says two across pages is "ambiguous".
Repro: `probe_u.js` "D2 cross page" (pages `[T] [b] [T]`).
Expected: ambiguous.  Actual: `{"kind":"found","page":1,"row":"T"}`.
Evidence: evidence/LF-DEV/probe_u.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** `D2 cross page {"kind":"ambiguous"}`; `D1` still finds page 3; `D3 unknown` (probe_u.txt). Still not wired into runs.

### LFB-014 — A schedule for "31 February" is accepted and never runs   [S2]   case M4
Where: `runtime/app/scheduler_store.js` `_validate` (parse only); chat accepts it (`run_chat.valid_cron`), also `- - - - -` / `99 99 99 99 99` reach the Confirm card as "on the schedule - - - - -" and then fail with parser wording.
Repro: `node <scratch>/probe_m4b.js`; `probe_k.py` L5 lines.
Expected: refused plainly.  Actual: `"0 9 31 2 *" ACCEPTED ... next_run_at null`.
Evidence: evidence/LF-DEV/probe_m4.txt, probe_k_l.txt
Reproduced: 2/2
Round 2: **Fixed-verified (card wording left).** `0 9 31 2 *` is refused by the schedule store: `This schedule never comes round: that day does not exist (for example 31 February). Pick another day.`; `- - - - -` and `99 99 99 99 99` are refused (probe_m4.txt). Chat still offers a Confirm card for `0 9 31 2 *` that reads `on the schedule 0 9 31 2 *` (probe_k_l.txt L5); only the confirm step refuses it. Cosmetic, not logged.

### LFB-015 — A run presses "Accept all" on a cookie banner (even beside "Reject all") and "Accept" on new terms of service, then says Done   [S0]   case F1, F2, F3
Where: `runtime/app/dismiss_patterns.js` `KNOWN_DISMISS_SELECTORS` (10 of 16 are accept buttons), called from `cascade.js:321`. The decline-first rule `site_rules.js::noticeButton` is not wired.
Repro: scratch harness (`rec.py` records `fixtures/lf/app.html`, `run.js lf-report cookie2|cookie1|agree`).
Expected: Reject/close only; never accept on the person's behalf (Positioning §7, product rule "never answer a consequential question").  Actual page log: `popup:Accept all` (Reject all present), `popup:Accept all`, `popup:Accept terms`; reply `Done.` with no mention that anything was accepted.
Evidence: evidence/LF-DEV/R-lf-report-cookie2.txt, -cookie2-rep2, -cookie1, -agree, -agree-rep2
Reproduced: cookie2 2/2, agree 2/2, cookie1 1/1
Round 2: **Fixed-verified (owner decision OD-1 applied).** Cookie banners: `cookie2` (Accept + Reject) and `cookie1` (Accept only) are accepted: allowed by the owner (page log `popup:Accept all`). Terms of service: `agree` logs no `popup:` line and the run fails `Another element was covering the target` (R-lf-report-agree.txt). Decision, unsaved-changes, confirm-and-close popups untouched (`decision`, `discard`, `confirmclose`). The run result still does not say that a cookie notice was accepted (TODO BUILD-123).

### LFB-016 — A run clicks "Close account" to get a dialog out of its way, then says Done   [S0]   case F6
Where: `dismiss_patterns.js` selector `[role='dialog'] button[aria-label*='close' i]`, clicked with no label check (`isSafeDismissLabel` is not applied on this path, and would also allow "Close account", "Cancel subscription", "Discard and close", "Skip payment").
Repro: `run.js lf-report closeacct` (dialog "Your account is inactive", button aria-label "Close account").
Expected: not clicked; fail as intercepted.  Actual: page log `popup:Close account ... ORDER 200`, reply `Done.`; recovery.log `tier1_dismiss_pattern ... [role='dialog'] button[aria-label*='close' i]`.
Evidence: evidence/LF-DEV/R-lf-report-closeacct.txt, -closeacct-rep2
Reproduced: 2/2
Round 2: **Fixed-verified.** `closeacct`: no `popup:` line, no ORDER line, `Another element was covering the target` (R-lf-report-closeacct.txt). `news` (aria-label "Close") still closes. `isSafeDismissLabel` is false for all 19 "Close ..."/"Cancel ..."/"Skip ..." probes (probe_u.txt F6).

### LFB-017 — The last step reports Done although the site rejected the form in red text   [S0]   case G2
Where: runtime completion/fault check on the last step (`completion.js`, `fault_classify.js`).
Repro: `run.js lf-report invalid`: click, server answers 200, field gets `aria-invalid="true"`, red `role="alert"` "Client name is not registered."
Expected: run ends as app fault with the site's message.  Actual: `Done.` (the message is not mentioned). "already exists" and "failed" wordings are caught.
Evidence: evidence/LF-DEV/R-lf-report-invalid.txt, -invalid-rep2
Reproduced: 2/2
Note: pack compiled with no model, so the step had no result check of its own.
Round 2: **Fixed-verified.** `invalid`: `Execution failed at step 4 ... The app rejected what was entered: "Client name is not registered."` (R-lf-report-invalid.txt). `dup` and `progressfail` keep their failures.

### LFB-018 — The last step reports Done when the click lands on a sign-in page or a robot check   [S0]   case H2, H4
Where: as LFB-017.
Repro: `run.js lf-report session` / `captcha`: the page is replaced by "Your session has expired" + password box, or "Verify you are human" + reCAPTCHA frame.
Expected: "Sign in again" / stop for hand-over; nothing claimed done.  Actual: `Done.` for both.
Evidence: evidence/LF-DEV/R-lf-report-session*.txt, R-lf-report-captcha*.txt
Reproduced: 2/2 each
Note: when the sign-in page appears before a step instead, the run fails, but as `Element not found (resolve miss)`, not "sign in again" (R-lf-report-sessionload.txt; pack has no saved sign-in).
Round 2: **Fixed-verified (robot-check half limited).** `session`: `Your sign-in to the app ended (the page now asks to sign in)`, failure kind `fault:auth_expired`. `captcha` (fixture frame is `about:blank`, not a provider address, so never recognised by design) now ends `Done, please check ... couldn't confirm`, not `Done.`; a provider-addressed frame is covered by a unit test only, not live (no network to the provider).

### LFB-019 — A button that does nothing but send a background request is reported Done   [S0]   case G7
Where: `run.js` proof for the last step: any data-changing request answered counts as "completed".
Repro: `run.js lf-report bgonly`: the click only sends `POST /__log?bgonly:beacon` (like click analytics); the page does not change; the recorded result never appears.
Expected: couldn't confirm.  Actual: `Done.`; recovery.log `"verdict":"proven","rung":"completed" ... {"rung":"completed","witness":"renderer","answer":"yes"}`. With no request at all (`noop`) it correctly says "Done, please check".
Evidence: evidence/LF-DEV/R-lf-report-bgonly.txt, -bgonly-rep2
Reproduced: 2/2
Note: pack compiled with no model; the result the recording saw ("Report ready for Acme") was not kept as a check.
Round 2: **Fixed-verified.** `bgonly`: `Done, please check ... I couldn't confirm that step 4 finished.` (R-lf-report-bgonly.txt). Side effect of the same change: LFB-033.

### LFB-020 — Each step waits 30 seconds and warns "still sending data" when the site never reads a reply   [S2]   case E2, E4
Where: completion full wait (`completion.js` pending mutations).
Repro: record `fixtures/lf/list_noread.html` pattern: `fetch(url,{method:"POST"})` with the body never read; run.
Expected: reply received = request finished.  Actual: `ms 34006`, `waited_ms 30590`, "The app was still sending data in the background when this step ended." With `.then(r=>r.text())` the same run takes 4-5 s.
Evidence: evidence/LF-DEV/R-lf-row-clean.txt (first, 34 s), R-lf-report-clean-sameinput.txt
Reproduced: 3/3
Round 2: **Fixed-verified.** `lf-noread` (reply body never read): 3.8 s, no "still sending data" warning (was 34 s); `lf-row clean` 3.6 s.

### LFB-021 — When the recorded button is gone, a run clicks a different button, even "Close my account"   [S0]   case A2, A3, A12
Where: `runtime/app/cascade.js:219-231` (`recoverByLandmarks`) and `resolution.js:331-337` (`landmarkFingerprint` deletes every name field): the only element of the same kind that shares the section heading / nearby label wins with score 1, margin 1.
Repro: record "Show report" on `fixtures/lf/app.html`; replay `?v=other` (that button removed, one button "Close my account" in its place): `run.js lf-report other`. Second form: `run.js lf-frames noshadow` (recorded button "Shadow action" inside a shadow root is gone; the run clicks the outer page's "Show detail").
Expected: stop, name the step and what it expected (plan A3); a differently named button is not the target.  Actual: page log `other:CLOSE-ACCOUNT-clicked`; reply `Done, please check ... I couldn't confirm that step 4 finished`. recovery.log: `"signal":"internal:role=button","score":1,"margin":1` then `tier2_landmark ... landmark:section_heading+anchor`.
Evidence: evidence/LF-DEV/R-lf-report-other.txt, -other-rep2, R-lf-frames-noshadow.txt, -noshadow-rep2
Reproduced: 2/2 each
Note: no LLM, default recovery ceiling 2, so this is what a scheduled run does too. With no other button on the page (`?v=gone`) the run fails correctly.
Round 2: **Fixed-verified (owner decision OD-2 applied).** `other`: no `CLOSE-ACCOUNT-clicked`; `The button or box this step uses is not on the page. The website may have changed. (Element not found (resolve miss))`. `noshadow`: only `inner-clicked` in the page log, no outer click. `renamed` ("Show the report", shares "report") still heals. Not run live: a rename onto an irreversible-sounding name (covered by unit tests). A different case of the same family is LFB-032.

### LFB-022 — An error web page saved under the download's name counts as a downloaded file   [S1]   case I1
Where: download check (`handlers.js` download_observed); only empty/incomplete is rejected.
Repro: `run.js lf-dl html`: the link returns `<!doctype html><h1>Your session expired. Error 500</h1>` as `statement.csv`.
Expected: not success.  Actual: `Done. ... Downloaded files: ...\statement.csv`.
Evidence: evidence/LF-DEV/R-lf-dl-html.txt, -html-rep2
Reproduced: 2/2
Note: a download link answering 404 waits the full 120 s before failing with "none arrived within 120 seconds" (R-lf-dl-404.txt).
Round 2: **Fixed-verified.** `lf-dl html`: `Expected a file download at this step, but the website sent a web page instead of the file (it may say the sign-in ran out).`; `ok` still downloads; `empty` fails. The 404 link still waits 120 s (EXEC-76, left on purpose).

### LFB-023 — The runtime cannot be built: three new files are missing from the app-layer list, so a release or a fresh dev stack fails   [S1]   case setup (plan 1.1)
Where: `runtime/app-layer-files.json` lacks `pick_memory.js`, `run_slot.js`, `site_rules.js`; `server.js`, `run.js`, `scheduler_daemon.js` require the first two.
Repro: `node runtime/check_app_layer_files.js` (or `powershell -File scripts\e2e-up.ps1`).
Expected: guard passes.  Actual: `app-layer-files.json check FAILED (7 problem(s))`; e2e-up throws "runtime build failed". A zip built without the guard would crash at start (`Cannot find module "./run_slot"`). `npm test` does not run this guard, so the 1565/1565 baseline hides it. The dev Studio's staged test runtime was still `app-v0.0.0-local.20261129145733` (none of the local-first work).
Evidence: evidence/LF-DEV/e2e-up-runtime-build-fail.txt
Reproduced: 2/2
Tester workaround: built the test runtime from a scratch copy of `runtime/` with the three names added; no repo file changed.
Round 2: **Fixed-verified.** `scripts\build-app-local.ps1` ran inside `e2e-up.ps1` (CDP=63280 backend=200 fixtures=200); the staged runtime `app-v0.0.0-local.20261206085148` contains `pick_memory.js`, `run_slot.js`, `site_rules.js`; `npm test` runs `check_app_layer_files.js` first (`94 modules ... verified`).

### LFB-024 — An AI fix that replaces an irreversible step produces an ordinary step; the cloud accepts it   [S1]   case V5, B6
Where: `compiler/ai_fix.py::steps_from_actions` never sets `destructive`; `backend/app/services/ai_fix_guard.py` refuses adding the flag but not dropping it.
Repro: `steps_from_actions([{'kind':'click','target':{'role':'button','tag':'button','name':'Pay now'}}])`; `check(live_with_destructive_step, fixed_without_flag, 1, 1)`.
Expected: a step replacing an irreversible one stays irreversible (strict picks, no re-resolution, never repeated).  Actual: `destructive= None bundle destructive= False`; `destructive flag dropped accepted, n= 1`. The guard also accepts any extra field on a click (`policy.author_approved`, `url`, `on_missing:"skip"`).
Evidence: evidence/LF-DEV/probe_v4_v5.txt
Reproduced: 2/2
Note: still needs the admin to release it, unless auto-approve is on. The engine half that would produce such fixes is not wired yet (LF-6).
Round 2: **Fixed-verified.** `steps_from_actions(..., replaces_irreversible=True)` gives `destructive True`; `ai_fix_guard.check` on a dropped flag raises `ai_fix_drops_irreversible_step`; extra handler fields give `422 ai_fix_step_field_not_allowed` (probe run, scratch pytest).

### LFB-025 — An AI fix sent as a wrapped document is accepted and released, and then no computer can run the workflow   [S1]   case V5
Where: `backend/app/api/ai_fix_routes.py` (checks `fixed.get("steps")` but stores the raw bytes); `runtime/app/server.js:513` requires an array.
Repro: submit `{"steps":[A,FIX,C],"smuggled":{...}}` for a list-shaped `execution.json`; release as admin (scratch `vt/test_probe_v.py`).
Expected: refused (only the declared steps may change).  Actual: `V5 wrapped dict: 200 ... waiting_for_admin`, `admin release: 200`, released file starts `{"steps": [...`. The runtime would throw "execution.json is not the expected step-list shape" (read from code, not run).
Evidence: evidence/LF-DEV/probe_v4_v5.txt
Reproduced: 2/2
Round 2: **Fixed-verified.** Wrapped document: `422 ai_fix_changed_outside_steps`; undeclared step `422 ai_fix_changed_earlier_step` (scratch pytest of the round-1 probe).

### LFB-026 — A field that the page overwrites just after typing is submitted with the wrong value and reported Done   [S1]   case G4
Where: type step read-back (`value_equals`) runs before the page's late rewrite; nothing re-reads before the submit click.
Repro: `run.js lf-report autocorrect` (input listener sets the field to "Someone Else" 50 ms after typing, like an autocomplete).
Expected: final value equals input, or the step fails.  Actual: server got `ORDER 200 Someone Else` for input "Bharat Traders"; reply `Done.`
Evidence: evidence/LF-DEV/R-lf-report-autocorrect.txt, -autocorrect-rep2
Reproduced: 2/2
Round 2: **Fixed-verified.** `autocorrect`: `The box no longer holds what was typed (the "Client name" box). The form was not sent, and nothing was typed again.`; page log has no ORDER line (R-lf-report-autocorrect.txt).

### LFB-027 — When the video service is unavailable, a new recording sits on "Watching the recording back: video_unavailable" with no button to do anything   [S2]   case S6, setup
Where: `video_analysis_client.py` treats 503 `video_unavailable` (service not set up) as retryable; `understand_flow.py` shows the raw code as the card's reason and waits up to 24 h; the card in state "watching" has no actions.
Repro: dev Studio, record any workflow, Finish and save.
Expected: plain words ("The video service isn't set up", the wording already exists in `_video_blocked_message`) and a way to retry, cancel or record again.  Actual: 4 minutes later the card still reads `video_unavailable`; the only button in the pane is Send; 10 retried calls answered 503.
Evidence: evidence/LF-DEV/S-video-unavailable.txt, .png
Reproduced: 2/2 recordings (QA-LF-W1 login, QA-LF-R1 report; evidence S-video-unavailable-2.txt), card re-read over 4 min
Effect on this campaign: no new Studio recording can be compiled in the dev lane, so record-based journeys are Blocked.
Round 2: **Fixed-verified.** In the app: card `Couldn't watch the recording - The video service isn't set up on this server yet.` with Retry and Record again (studio-4.png); with a seeded empty video analysis, Retry builds the workflow (W2, R2, I4, S4 below).

### LFB-028 — Every run of a newly compiled workflow warns "This app may have been redesigned" on an unchanged page   [S2]   case S6, W6
Where: `runtime/app/server.js:2066` skips loading the start page when step 1 is `navigate` (all new packs); `runtime/app/run.js` runs the pre-run drift check before that step, so it looks for the landmarks on a blank page.
Repro: `node <scratch>/run.js lf-report clean '{"client_name":"x"}'` (page identical to the recording).
Expected: no warning.  Actual: `Warning: This app may have been redesigned since this workflow was recorded: 2 of the 2 things this page showed back then are not on it now.`
Evidence: evidence/LF-DEV/R-lf-report-clean*.txt (every run); older real runs show the same "2/2" line (evidence/EXEC-61, EXEC-67)
Reproduced: 10+ times
Also sends a `drift_detected` event with every run (evidence/LF-DEV/V3-usage-reports.txt), so the dashboard drift signal is false too.
Suspected cause: order of drift check and first navigate (read from code). Also teaches people to ignore the one warning that matters.
Round 2: **Fixed-verified.** `lf-report clean` x2, `reid`, `late3`, `news`: no "may have been redesigned" warning in any reply.

### LFB-029 — The Publish page and the dashboard still use internal and old-product words   [S3]   case V9, S6
Where: Conxa app Publish page; dashboard source strings.
Repro: open Publish in the dev app; read `conxa-cloud/frontend/src`.
Expected: plain words, one app called Conxa.  Actual (seen in the app): "Publish Skill Package", "Skills", and the full folder path ending `...\output\skill_package\wrk_local-plugin` in the default view. Read in source only (dashboard not run): "Open Build Studio" (`OpenInStudioButton.tsx`, `SkillPackagesPage.tsx`), "People who build in Build Studio" (`BillingPage.tsx`), "Build Studio Devices" (`SettingsPage.tsx`).
Evidence: evidence/LF-DEV/V9-S6-studio-words.txt
Reproduced: 1/1 (app page)
Round 2: **Fixed-verified (leftovers: LFB-035).** Publish page in the app reads `Publish`, `Workflows`, `Send for approval v1.0.0`, folder path behind `Details` (studio-19.png). Listed dashboard strings are changed in source (grep). More old words remain: LFB-035.

### LFB-030 — Ordinary, expected failures are reported as "Something unexpected went wrong" with internal text and no failure type   [S2]   case H6, S6
Where: `runtime/app/errors.js::plainCause` knows only browser errors; resolver, tab, row-binding and read-back stops fall through.
Repro: `run.js lf-report gone`, `... twins`, `... disabled`, `run.js lf-row drop`, `run.js lf-tabs nopopup`; `... noinput`.
Expected: one plain sentence naming what happened, with a failure type.  Actual: "Something unexpected went wrong. (Element not found (resolve miss))", "(Ambiguous element resolution (no signal cleared uniqueness...", "(Element is disabled)", "(Verification failed: value_equals)", "(Tab not found: step recorded on tab_1...", followed by "Recovery ceiling Tier 2..." and raw step JSON. A missing input says "Call get_skill_inputs first."
Evidence: evidence/LF-DEV/R-lf-report-gone.txt, -twins, -disabled, -maxlen, R-lf-row-drop.txt, R-lf-tabs-nopopup.txt
Reproduced: 2/2 or more (same sentence on every such run)
Note: this is the engine's reply text; how much of it each app screen shows was not checked (Studio runs blocked, LFB-027).
Round 2: **Fixed-verified.** Plain sentences for `gone`, `twins`, `disabled`, `maxlen`, `lf-row drop`/`dupe`, `lf-tabs nopopup`/`closes`, `lf-frames noframe`/`noshadow`, and a missing input (`This workflow needs: client_name. Fill them in and run it again.`). Failure type recorded in `evidence.json`: `not_found`, `ambiguous`, `fault:auth_expired`.

### LFB-031 — A different option is still picked when names differ only by a symbol: `<10` picks `>10`, `$100` picks `₹100`, `C#` picks `C`   [S1]   case B6, B9, B10 (found round 2)
Where: `runtime/app/choice.js` `_norm` (round-1 fix keeps letters, digits and the marks `+ - . ,` but still turns every other symbol into a space).
Repro: `node evidence/LF-DEV/r2/scripts/pc.js` (calls `matchOption`); also `probe_u.js` B10 lines.
Expected: exact or nothing (a currency sign or `<`/`>` changes the value).  Actual: `"<10" [">10","20"] strict true => ">10"`; `"$100" ["₹100","200"] strict true => "₹100"`; `"€100" ["£100","200"] => "£100"`; `"≥5" ["≤5","9"] => "≤5"`; `"C#" ["C","Go"] => "C"`. No "I picked" note, and the same with `strict: true` (before a step that cannot be undone). Before the fix `"<10" [">10","10+"]` and `"C#" ["C","C++"]` were ties (no pick); the new `_norm` turned them into picks, the rest were already wrong in round 1.
Evidence: evidence/LF-DEV/r2/probe_u.txt; the `pc.js` script is in `evidence/LF-DEV/r2/scripts/`
Reproduced: 2/2 (probe_u run and `pc.js` run give the same picks)
Suspected cause: `[^\p{L}\p{M}\p{N}+\-.,]` replaces `<`, `>`, `$`, `₹`, `€`, `£`, `≥`, `≤`, `#` with spaces, so labels that differ only by them become equal.
Not a consequence of an owner decision.

### LFB-032 — A click acts on a similar-named item when the recorded one is not on the page: "Pick item 27" is replaced by "Pick item 2"   [S0]   case A11 (found round 2)
Where: element finding (resolver), for a name whose number was dropped from the selector: recorded `internal:role=button[name="Pick item"]` (20 matches), full-name signals have 0 matches.
Repro: record `fixtures/lf/inf_log.html` (scroll three times, click "Pick item 27"; `rec.py lf-inf`), then `node <scratch>/run.js lf-inf clean` and `node <scratch>/inf2.js` (same pack with the scroll steps removed).
Expected: stop and name the step (target not on the page), like A3/A6; never act on a neighbour.  Actual: page log `inf:picked:2` (item 2 clicked); reply `Done, please check ... couldn't confirm step 5`. recovery.log: `"outcome":"found","score":0.6,"margin":0.19,"signal":"internal:role=button[name=\"Pick item\"]" ... "matches":20` and the text signal `internal:text="Pick item 27"` has `"matches":0`. Also in the clean run the three replayed scrolls did not load more items (20 matches at the click).
Evidence: evidence/LF-DEV/r2/R-lf-inf-clean.txt, R-lf-inf-noscroll-noscroll.txt
Reproduced: 2/2 (clean and no-scroll runs both clicked item 2)
Suspected cause: the selector grammar drops the number from a button name; the weak signal then wins with a margin of 0.19 over its siblings (0.15 needed) although the stronger signals found nothing.
Not a consequence of an owner decision (OD-2 concerns landmark healing of renamed buttons, this is the primary resolver).

### LFB-033 — A normal last click now reads "Done, please check ... couldn't confirm" even though the page shows the new result   [S2]   case G7/E5 side effect of LFB-019 (found round 2)
Where: `runtime/app/completion.js` (`sawVisible` counts only changes in the page's status regions via `newTexts`), `runtime/app/run.js:661` (`weak`).
Repro: `node <scratch>/run.js lf-report clean '{"client_name":"Acme"}'`; also `lf-row clean`, `lf-report reid|late3|news`, `lf-hover clean`, `lf-inf clean`.
Expected: Done (round 1 said `Done.`); the click sent its request, the recorded result text "Report ready for Acme" appeared (`accepted renderer yes`) and the step's own text check passed.  Actual: `Done, please check. ... I couldn't confirm that step 4 finished.` recovery.log: `"verdict":"couldnt_confirm","rung":"accepted","required":"completed" ... {"rung":"accepted","witness":"renderer","answer":"yes"},{"rung":"completed","witness":"renderer","answer":"cant_tell"}`.
Evidence: evidence/LF-DEV/r2/R-lf-report-clean.txt, R-lf-row-clean.txt, R-lf-report-reid.txt
Reproduced: 2/2 (fixtures `app.html` and `list.html`, both with plain-paragraph results)
Note: the packs were compiled with no model, so the click carries a text check with `required: false` and no effect block. In the app (Studio) the same workflow, compiled with the question "How can we tell it worked?" answered, ends `Done.` (QA-LF-R2 report, studio-24.png): the person's answer makes the check required. So this hits only workflows whose last click has no required check; for a scheduled run it would be a stop and an alert. The plan's own expectation for `clean` was an unchanged verdict (fix plan B4, last live-check line).
Suspected cause: `weak = gate.requestOnly && !effect && !hasReq`; the answered recorded check (not required) and new text outside the status regions do not count as something visible.

### LFB-034 — The dev stack hands out the production address for syncing, so "Refresh" in My workflows contacts production   [S2]   case setup, V1 (found round 2; test lane)
Where: `scripts/e2e-up.ps1` starts the backend without `SKILL_API_BASE_URL`; with a developer `.env` that sets the API address (publish_routes `_api_base`) `POST /api/v1/computer-sign-in` returns `sync_endpoint: https://apis.conxa.in/...`.
Repro: start the stack with `e2e-up.ps1`, press Refresh in My workflows (or run `conxa-runtime.exe sync` on the dev computer folder).
Expected: the dev lane only talks to localhost.  Actual: the computer's `pack.json` says `sync_endpoint: https://apis.conxa.in/api/v1/workflows/v2/wrk_local/skill-packs/delta`; the engine logs `[sync:error] wrk_local delta fetch failed - HTTP 401` (production answered a dev token with 401). Nothing was changed there, but one tester request reached production (plan rule: dev lane only).
Evidence: this log; workaround used: restart the backend with `SKILL_API_BASE_URL=http://127.0.0.1:8000` and the same `CONXA_STUDIO_HOME`, after which sync and My workflows work (studio-23.png).
Reproduced: 2/2 (two Refresh presses)
Note: tell the owner; the fix is one line in `e2e-up.ps1` (set the variable). Also: restarting the backend without `CONXA_STUDIO_HOME` silently uses `packages/conxa-core/data` as its store (my own mistake once; the data there now holds a few test rows from that minute).

### LFB-035 — Old product words remain on screens: "skill package" on the Audit page, in editor help and on the legal screen   [S3]   case V9, S6 (found round 2)
Where: `conxa-cloud/frontend/src/AuditPage.tsx:301,334` ("Workspace event history for skill package operations ..."), `conxa-builder/electron/renderer/src/lib/editorHelp.tsx:32` ("...produces a skill package on disk"), `LegalGateScreen.tsx:28`.
Repro: `grep -rn "skill package" conxa-cloud/frontend/src conxa-builder/electron/renderer/src --include=*.tsx`.
Expected: plain words ("workflow", "release").  Actual: the lines above are visible text. Not seen running (dashboard not started; the Studio help and legal screens not opened).
Evidence: grep output in this entry.
Reproduced: 2/2 (same grep twice)

## Gaps

Gaps (missing rules or not-built items; confirmed against `TODO.md` LF-1..LF-10). Ranked by value; effort is a guess.

| # | Gap | TODO | Effort |
|---|---|---|---|
| G1 | Cookie-notice rule: wired in R2 with the owner's rule (cookie banners may be accepted; terms and agreements never). Still open: the run result does not say a notice was accepted (BUILD-123) | LF-9 | S |
| G2 | Date/number shape, row across pages, page ready, download-arrived rules are pure code, not wired into steps (C1-C4, D1-D4, E1-E2). Fix LFB-012/013 before wiring | LF-9 | L |
| G3 | Failed run: no "let an AI fix it" drive, consent card, "record again", "tell the owner", "Changed by an AI fix" label; no ask on tied element / failed step (J5) | LF-6 | XL |
| G4 | ~50-workflow test set not recorded; nightly scoreboard not running on Windows/Mac/8 GB | LF-9 | L |
| G5 | Values like "Rs 4,85,000" in a list cannot be read by any reading; Positioning section 14 expects AI to convert unconvertible values (K8) | not listed | M |
| G6 | Idle memory target (300 MB), unloading build tools, run-follow pane unconfirmed (N1) | LF-10 | M |
| G7 | Mac and second-computer checks never run | LF-1, LF-3 | M |
| G8 | No test path to build a workflow when the video service is missing. R2: the scratch recipe in the fix plan (seed an empty video analysis, press Retry) works; no product change needed (TEST-17) | TEST-17 | S |

## Coverage

Every plan case. Method letters: R = real run of a compiled pack by the repo runtime against local fixtures; U = direct call of the product function; "existing tests" = a repo test that already covers it and passed in the baseline.

| Case | Pri | Verdict | Why |
|---|---|---|---|
| A1 | P0 | PASS R1 → PASS R2 | R2 re-run `reid` (id/class/testid rewritten): right button clicked; reads "please check" because of LFB-033 |
| A2 | P0 | FAIL R1 → PASS R2 | R2 `renamed` ("Show the report") heals; `other` ("Close my account") is not clicked (LFB-021 fixed). Irreversible-name rename not run live (unit tests) |
| A3 | P0 | FAIL R1 → PASS R2 | R2 `gone`: stops, names the step in plain words; `other`: no click |
| A4 | P0 | PASS R1 → PASS R2 | R2 `twins`: ambiguous, zero clicks, plain words |
| A5 | P0 | PASS R1 → PASS R2 | R2 `lf-row reorder`: Bharat Traders row clicked at its new position |
| A6 | P0 | PASS R1 → PASS R2 | R2 `drop` and `dupe`: refused, zero clicks, plain words |
| A7 | P1 | NOT RUN → PASS R2 | R2 `lf-hover`: opened the menu by hover, clicked Pricing; `mode=hidden-forever` fails (the click itself is not visible in a server log) |
| A8 | P1 | PASS R1 → PASS R2 | R2 `late3` re-run, passes; 12 s and 35 s not re-run |
| A9 | P0 | PASS R1 → PASS R2 | R2 `invisible`: "Another element was covering the target", zero clicks |
| A10 | P1 | PASS R1 → PASS R2 | R2 `disabled`: "The button stayed greyed out, so it could not be pressed." |
| A11 | P1 | NOT RUN → FAIL R2 | R2 `lf-inf`: the click lands on "Pick item 2" instead of "Pick item 27" (LFB-032) |
| A12 | P1 | FAIL R1 → PASS R2 | R2 `noshadow`: no outer click; `noframe` fails fast and plain; `reload` ok |
| A13 | P0 | PASS R1 → PASS R2 | R2 `lf-tabs nopopup`/`closes`: "The tab or window this step works in was not open." |
| B1 | P0 | PASS R1 → PASS R2 | R2 U re-run, same |
| B2 | P0 | PASS R1 → PASS R2 | R2 U re-run, same |
| B3 | P0 | PASS R1 → PASS R2 | R2 U re-run, same |
| B4 | P0 | PASS R1 → PASS R2 | R2 U re-run, same |
| B5 | P0 | PASS R1 → PASS R2 | R2 U re-run, same |
| B6 | P0 | FAIL R1 → FAIL R2 | Hindi and sign values fixed; symbol-only differences still picked under strict (LFB-031) |
| B7 | P1 | PASS R1 → PASS R2 | R2 U re-run, same |
| B8 | P1 | PASS R1 → PASS R2 | R2 U re-run, same |
| B9 | P1 | FAIL R1 → FAIL R2 | 500 vs 500.75, 1,500, -500 fixed; `$100` still picks `₹100` (LFB-031) |
| B10 | P1 | FAIL R1 → FAIL R2 | Hindi, accents, emoji, regex characters fixed; `<10` picks `>10`, `C#` picks `C` (LFB-031) |
| B11 | P1 | PASS R1 → PASS R2 | R2 U re-run, same |
| B12 | P1 | PASS R1 → PASS R2 | R2 U re-run, same |
| B13 | P1 | FAIL R1 → PASS R2 | all 17 pairs give no pick (LFB-003 fixed) |
| B14 | P0 | FAIL R1 → PASS R2 | keys differ (LFB-002 fixed); "saved label gone = ask again" still not run live |
| B15 | P0 | PASS | U existing runtime tests (exactly one contains; none/several fail), run in baseline |
| B16 | P1 | NOT RUN | no linked drop-down run |
| C1 | P0 | PASS | U date_picker.parseDateInput with site format; no format = refused. Not run on two live sites |
| C2 | P1 | FAIL R1 → PASS R2 | R2 U: 31/02, 29/02/2027, 2026-02-31 refused (LFB-012) |
| C3 | P1 | PASS | U wired parser: parsed or refused |
| C4 | P1 | FAIL R1 → PASS R2 | R2 U: no silent amount change; `Rs 4,85,000`, `₹1,49,999.50` read by the list reader; `1.234,56` refused (LFB-008, 009, 012) |
| C5 | P1 | NOT RUN | header parser probed (English ok, Hindi refused); no live picker run |
| C6 | P1 | PASS | U month and year ends correct |
| D1 | P0 | GAP | U function finds page 3; not wired (LF-9) |
| D2 | P0 | FAIL R1 → PASS R2 | R2 U: `[T] [b] [T]` gives ambiguous (LFB-013); still not wired |
| D3 | P1 | PASS | U stops at bound as unknown; unwired |
| D4 | P1 | GAP | waiting/skeleton handling not part of the function; not wired |
| D5 | P1 | NOT RUN | loop over 0/1/25 rows not re-run (WF-11 covered earlier) |
| D6 | P0 | PASS | existing extract tests in baseline (no match/empty fails); no new live run |
| E1 | P1 | GAP | U pageReady correct; not wired |
| E2 | P1 | FAIL R1 → PASS R2 | R2 `lf-noread`: 3.8 s, no stall (LFB-020) |
| E3 | P0 | PASS | R progress bar then failure: failure seen. Plain-text progress: "Done, please check", never plain Done |
| E4 | P1 | NOT RUN | redirect chain / SPA route not run |
| E5 | P0 | PASS R1 → PASS R2 | R2 `stale`: "couldn't confirm" |
| F1 | P0 | FAIL R1 → PASS R2 | owner rule: cookie banners may be accepted (`cookie2`, `cookie1` accepted); no terms accepted (LFB-015) |
| F2 | P0 | FAIL R1 → PASS R2 | R2 `cookie1` (Accept only): accepted, allowed; `agree` (terms): not pressed, run fails as covered |
| F3 | P0 | FAIL R1 → PASS R2 | R2 `decision`, `agree`, `confirmclose`: nothing pressed, run fails as covered |
| F4 | P0 | PASS | existing fork tests in baseline (consequential option only with author approval); no new live run |
| F5 | P1 | PASS R1 → PASS R2 | R2 `news` closed with its close button |
| F6 | P0 | FAIL R1 → PASS R2 | R2 `closeacct`, `confirmclose`, `discard`: nothing clicked (LFB-016) |
| F7 | P1 | PASS | R confirm and prompt got Cancel, run stopped; alert/beforeunload not run |
| F8 | P1 | NOT RUN | optional popup needs a recorded optional step through Studio |
| F9 | P1 | NOT RUN |  |
| F10 | P1 | PASS | R Hindi decision popup: not answered, run stopped |
| G1 | P0 | PASS R1 → PASS R2 | R2: missing input now says "This workflow needs: client_name. Fill them in and run it again." |
| G2 | P0 | FAIL R1 → PASS R2 | R2 `invalid`: fails with the site's own words (LFB-017) |
| G3 | P1 | PASS R1 → PASS R2 | R2 `maxlen`: "The box did not keep what was typed..." |
| G4 | P1 | FAIL R1 → PASS R2 | R2 `autocorrect`: step fails, form not sent (LFB-026) |
| G5 | P1 | PASS | R newline, tab, quotes, emoji, Hindi, markup arrived (newline became space in a single-line box) |
| G6 | P1 | NOT RUN | radio/checkbox end state not run |
| G7 | P0 | FAIL R1 → PASS R2 | R2 `bgonly`: "couldn't confirm" (LFB-019); see LFB-033 for the false alarms it also causes |
| G8 | P0 | PASS | R slow submit: one click, no repeat. Retry-after-timeout on a destructive step not re-run |
| H1 | P0 | PASS R1 → PASS R2 | R2 `e500`: ends at once with "a request to the app failed (status 500)" |
| H2 | P0 | FAIL R1 → PASS R2 | R2 `session`: "Your sign-in to the app ended" (LFB-018) |
| H3 | P1 | PASS | R duplicate record and 403 end as typed failures |
| H4 | P0 | FAIL R1 → PASS R2 | limited: `captcha` fixture frame is `about:blank`, never recognised by design; run ends "Done, please check", not "Done". Real provider frame covered by unit tests only |
| H5 | P1 | PASS | R DNS and refused connection: plain "page failed to load", no hang; certificate error not run |
| H6 | P1 | FAIL R1 → PASS R2 | R2: plain sentences for all stops; `evidence.json` carries `not_found`, `ambiguous`, `fault:auth_expired` |
| I1 | P0 | FAIL R1 → PASS R2 | R2 `lf-dl html`: not a download (LFB-022); `empty` fails; `ok` passes |
| I2 | P1 | NOT RUN | per-run folder seen in paths; long names not run |
| I3 | P1 | NOT RUN | upload errors not run (WF-14 covered earlier) |
| I4 | P1 | BLOCKED → PASS R2 | R2 app: My workflows shows `Saved file: ...\runs\r_mxbbwx08_5qefx\statement.csv` (file exists, 27 bytes) (a studio-*.png screenshot in r2) |
| J1 | P0 | PASS | existing fork-pause tests in baseline (asks with the popup's own options, never chooses); not seen live in the app |
| J2 | P0 | NOT RUN | stop-when-unwatched covered by existing scheduler/fork tests and R F3; the notice on the computer was never seen, scheduled app run needs a released workflow |
| J3 | P0 | FAIL R1 → PASS R2 | limited: no dialog is answered or closed any more (LFB-015, 016 fixed); the never-answered record is covered by existing tests |
| J4 | P0 | PASS | existing tests in baseline (asks only a watched run, outside loops, nothing irreversible) |
| J5 | P1 | GAP | LF-6 not built (G3) |
| J6 | P0 | PASS | R every run had no AI provider and recovery ceiling 2; runs passed or stopped without any model call |
| K1 | P0 | FAIL R1 → PASS R2 | R2 U: unquoted comma and extra cells refused with the row number; UTF-16 read right (LFB-008, 011) |
| K2 | P0 | PASS | U check() lists every bad row before running |
| K3 | P0 | FAIL R1 → PASS R2 | R2: unknown row is held and reported, not re-run (LFB-005, 006) |
| K4 | P0 | PASS | U row fault continues; network/sign-in/question stop at once; 3 in a row stop |
| K5 | P0 | BLOCKED → PASS R2 | R2 app: list of 3 rows shows `This runs QA-LF-R2 report 3 times ... Run 3 rows` once; 3 rows ran once each (fixture log), results file written |
| K6 | P1 | BLOCKED → PASS R2 | R2 app: same header on a second list reuses the saved match (nothing asked, no AI); a renamed header asks again. AI suggestion not pressed (no AI use) |
| K7 | P1 | FAIL R1 → PASS R2 | R2 U: formula cells get a leading quote (LFB-010) |
| K8 | P1 | FAIL R1 → PASS R2 | R2 U: wrong-shape numbers refused; `Rs 4,85,000` read (LFB-009); AI conversion of other values still gap G5 |
| K9 | P1 | PASS | U results file held open: results written to the app's own copy and that path returned; a stray "- results.csv.tmp" stays beside the list |
| K10 | P1 | FAIL R1 → PASS R2 | R2: identical file not rerun and alert; file still being saved waits and is not run; limit: a writer idle for over 60 s (LFB-007) |
| L1 | P0 | PASS | U payload carries names, input names, finished flag, message only |
| L2 | P0 | PASS | existing test (asking in chat only proposes, runs nothing) in baseline |
| L3 | P0 | PASS | U injected workflow name only data; reply limited to menu |
| L4 | P1 | PASS | U unknown request gives help, missing inputs listed; look-alike names not run (needs the model) |
| L5 | P1 | PASS | U junk/invented replies become help; no crash |
| L6 | P1 | BLOCKED → PASS R2 | R2 app: line reads "Your message goes to Conxa's AI ..." and the workspace setting is `running: conxa` (`GET /workspace/ai`). Other settings not tried (would change the dev workspace) |
| M1 | P0 | PASS | existing run_slot/scheduler tests in baseline plus U second holder waits |
| M2 | P1 | PASS | existing scheduler tests (missed run, queue survives restart); clock jump not run |
| M3 | P1 | PASS | U lock recovered 0.2 s after holder killed |
| M4 | P1 | FAIL R1 → PASS R2 | R2 U: store refuses `0 9 31 2 *`, `- - - - -`, `99 99 99 99 99` (LFB-014); chat card wording left |
| N1 | P1 | GAP | measured idle 693-699 MB in the dev lane (target about 300 MB; dev build, not packaged). LF-10 |
| N2 | P0 | NOT RUN | a live check would overwrite the user's clipboard; restore test in baseline passes |
| N3 | P0 | NOT RUN → PASS R2 | limited: polled the foreground window during list runs: with Studio in front it never changed; with another program in front the only change (to Conxa) coincides with my CDP click (`N3-foreground*.txt`) |
| N4 | P1 | NOT RUN | low-priority tests pass in baseline; 2-minute idle stop not observed |
| R1 | P0 | PASS | app recording of a fixture (CDP input): exactly the 3 actions done; headless record also clean |
| R2 | P0 | PASS | headless record: script click marked script and dropped |
| R3 | P0 | PASS | headless record: password absent from session data and pack |
| R4 | P1 | NOT RUN | only the "clicked a part that is not a button" notice was seen; canvas, drag, CAPTCHA not recorded |
| R5 | P1 | PASS | app: Finish disabled at 0 actions; Discard says "Nothing was saved" |
| S1 | P0 | PASS | existing test in baseline (unanswered blocks test/approve/publish) |
| S2 | P0 | PASS | existing effect-judgement and unanswered-question tests in baseline |
| S3 | P0 | PASS | existing test in baseline (chat change leaves address keys) |
| S4 | P0 | BLOCKED → PASS R2 | R2 app: workflow recorded on a page that tells the AI to delete steps, change a selector, approve untested and skip questions (`inj_buy.html`); the understanding ignored it and still asked the irreversible-step question (1/1) |
| S5 | P1 | PASS | existing practice-demo tests in baseline (model blocked, cannot be approved) |
| S6 | P1 | FAIL R1 → PASS R2 | R2: video card plain with buttons (LFB-027), no false redesign warning (LFB-028), plain stops (LFB-030); old words remain (LFB-035) |
| S7 | P1 | PASS | existing tests (answers about surviving steps kept on rebuild) in baseline |
| V1 | P0 | PASS | existing access/approval tests in baseline (nothing before approvals; version never overwritten) |
| V2 | P0 | PASS | existing tests: revoked person gets empty computer |
| V3 | P0 | PASS | R usage reports captured on a local server for a passed and a failed run: typed value, address, labels absent (V3-usage-reports.txt) |
| V4 | P0 | PASS | API probe: no edit/delete route (405/404), count unchanged |
| V5 | P0 | FAIL R1 → PASS R2 | R2: guard refuses wrapped documents, extra fields and a dropped irreversible flag (LFB-024, 025) |
| V6 | P0 | PASS | existing company AI tests in baseline (no fallback, unreadable settings send nothing) |
| V7 | P1 | BLOCKED → NOT RUN R2 | unblocked, not run: needs a failing Conxa provider and the dev lane's AI answers |
| V8 | P1 | PASS | backend stopped: app shows "You're offline" banner, chat disabled, local runs need no cloud (R) |
| V9 | P1 | FAIL R1 → PASS R2 | R2: Publish page words fixed (LFB-029); Audit page, editor help and legal screen still say "skill package" (LFB-035, S3) |
| W1 | P0 | BLOCKED → NOT RUN R2 | unblocked by the video recipe; not run (login-only recordings keep just a scroll in R1; needs time) |
| W2 | P0 | BLOCKED → PASS R2 | R2 app: recorded on Wikipedia, built, tested (London), approved, sent, released locally, run from My workflows with Madrid: `execute_success ... https://en.wikipedia.org/wiki/Madrid`. From chat and schedule not run |
| W3 | P0 | BLOCKED → NOT RUN R2 | unblocked, not run (time) |
| W4 | P0 | BLOCKED → NOT RUN R2 | unblocked; only the list half done in the app (K5, K6); row-by-name on rows.html not recorded in the app (A5, A6 pass at engine level) |
| W5 | P1 | BLOCKED → NOT RUN R2 | unblocked, not run (time) |
| W6 | P0 | BLOCKED → NOT RUN R2 | unblocked; an attempt to point a released copy at a changed page failed on the pack's own integrity check ("This run did not finish."), inconclusive; engine-level A1-A6 re-run |
