# Plan: fix slow, stuck and false "Could not confirm" sign-in on My applications

Date: 2026-12-10. Status: plan only, no code changed. Causes below are read from the code, not yet reproduced (the logs on this machine hold only test entries).

## What the screenshot shows

1. **Slow verification after sign-in.** In `runtime/app/browser.js::_waitForSessionLogin`, the steps after the person signs in run one after another:
   - the lookout poll, every 1.5 s;
   - the judge, which opens a "verify" tab and loads the login page (up to 15 s);
   - the backup-agreement wait;
   - `_waitForTicketsCalm`;
   - capture;
   - `_proveSession`, which loads the login page again (up to 15 s);
   - the account-name probe.

   Then `MyApplicationsPage.tsx` runs `checkApplications` on success. That starts a headless browser, fetches a signed-out baseline and opens a probe tab. So the same sign-in is verified three times.
2. **Blank panel left open.** The Browser panel still shows `about:blank?conxa_run=aut…` after the sign-in finished. The login and verify tabs are closed, but the host panel keeps its empty tab and stays open.
3. **GitHub shows "Could not confirm the sign-in".**
   - `getGroupAuthStatus` marks an app "unconfirmed" when `_isAuthenticated` is not positive.
   - GitHub's `/login` redirects when you are signed in and has no password box.
   - The headless baseline fetch can be blocked or time out, and `_probeInSession` turns any error into false.
   - The same cause probably also produces the "a fresh check couldn't confirm the saved sign-in" warning from `proveOk === false`.
   - The result is a false "unconfirmed" right after a sign-in that worked.
   - All four apps show the same "Last checked 2:25:22 PM". That looks like one group-wide check, not GitHub's own.

## Steps

**Step 1: Reproduce (no code).**
Press Sign in on GitHub with logging on. Time each stage. Note whether `login_prove_failed` or `check_sign_ins_live_failed` appears. Capture what `_isAuthenticated` sees for GitHub: final URL, password box, baseline. This decides between "baseline blocked or timed out" and "GitHub's login page cannot be classified".

**Step 2: Stop re-verifying a sign-in that just passed.**
When the in-session sign-in is `captured` and the prover says OK, mark the app `signed_in` directly. In `MyApplicationsPage.tsx`, on `d.signed_in` set that app's state and skip `checkApplications`. Run Check only when `proveOk === false` or the sign-in was abandoned. `group_sign_in` (`handlers/group_sign_in.py`) must return `proveOk` to the page.

**Step 3: Cut the wait inside the runtime.**
- Run the account-name probe and `_proveSession` in parallel.
- Skip `_proveSession` when the judge already said "yes" against a real baseline and the same context seeds the run.
- Lower the verify-probe timeouts from 15 s to about 8 s.
- Measure before and after and report the numbers.

**Step 4: Close the panel automatically.**
After the sign-in settles, the host drops the empty `about:blank?conxa_run=aut…` tab and hides the panel when no run tab is left. Look first at `hostBrowser.release` and the `sessions.release` call in `settleOne` (`host_browser.js`, `browser_panel.js`). Keep the panel rules: `setVisible(false)`, never shrink to 0×0. The renderer also closes the Browser pane when the sign-in finishes.

**Step 5: Fix the false "unconfirmed" for GitHub (depends on step 1).**
- If the baseline is the problem: when the baseline fetch fails or times out, use the weaker "not login-shaped" check (`noBaselineOk`) instead of returning false.
- If classification is the problem: a login URL that redirects off the login address to the same site, with no password box, counts as signed in.
- If neither fits: learn an auth definition for GitHub so its own rule decides.
- Keep the rule that only a positive answer counts as signed in. A signed-out app must never show as signed in.
- Make "unconfirmed" say what to do ("Check again, or Sign in"), and show the real time of that check.

**Step 6: Tests and docs.**
- Runtime unit tests next to `runtime/test/unit/test_login_entry_url.js`:
  - a login URL that redirects when signed in;
  - a baseline fetch that times out;
  - tab cleanup that leaves no stray tab.
- A renderer test: after a successful sign-in, no second Check runs.
- Run `cd runtime && npm test` and `cd conxa-cloud && pytest -q -n auto tests`.
- Update `FIX.md`. Add a note to `docs/TRD.md` if the sign-in sequence changes.
- Leave everything uncommitted until asked.

## Open decision

Steps 2 and 4 fix the "slow" and "stuck blank page" problems. Step 5 depends on what step 1 finds. Run step 1 with a real GitHub sign-in first, or build steps 2 to 4 now and do step 1 after?
