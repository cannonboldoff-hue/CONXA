# Plan: Sign in on My applications opens a second, signed-out window after a sign-in that worked

Date: 2026-12-10. Status: plan only, no code changed. The cause was read from the code and from this computer's runtime log (`~/.conxa/accounts/<account>/computer/data/logs/runtime.log`, 11:10–11:13 UTC).

## What the person saw

1. On My applications they pressed Sign in on Jira and signed in. Conxa accepted the sign-in.
2. The browser at once showed the Atlassian "Log in to continue" page again.
3. Jira still said "Could not confirm the sign-in". The page's top line said "Sign in to Jira in the window that just opened, then run the skill again."
4. They closed the browser with ✕ and pressed Check on Jira. It said Signed in.

So the first sign-in was saved and works. Conxa then asked for it a second time, and did not tell the page it had worked.

## Evidence (runtime log)

| UTC | Line | Meaning |
|---|---|---|
| 11:10:51 | `tool_call authenticate`, `group_auth_validate_start:Jira` | Sign in pressed |
| 11:10:52 | `group_auth_validate_done:0/1_valid`, `network_checked: 0` | Forced: Jira counted as not signed in without a check, window opens |
| 11:11:18 | `login_signal_inconclusive` | Person is signing in |
| 11:11:52 | `group_auth_validate_start:Jira`, **no new `tool_call`** | Sign-in captured (Jira session file written at this second), then the same `authenticate` call checks again |
| 11:11:52 | `group_auth_validate_done:0/1_valid`, `network_checked: 0` | Forced again: counted as not signed in without a check, **a second window opens** |
| 11:12:53 | `check_sign_ins` | Person pressed Check: the saved session is valid |

## Cause

`runtime/app/server.js:982`, in the `authenticate` tool. After every window reports `captured`, it calls `getAuthContext(workspaceId, authManager, authOpts)` a second time to confirm. `authOpts` still has `force: true` (set at `:961` for a My applications Sign in).

Under `force`, `getGroupAuthContext` (`runtime/app/browser.js:419`) always marks the app not signed in, strips its own cookies, and opens a new sign-in window. So the confirm step can never pass for a forced sign-in:

- a second, signed-out window opens (the screenshot);
- `authenticate` returns `status: "waiting"` with the "window that just opened" message (`browser.js:523`);
- `cmd_group_sign_in` (`group_sign_in.py:101`) sees `signed_in: false`, so `MyApplicationsPage.tsx:28` neither marks Jira signed in nor checks it;
- the second window is left open with nobody waiting on it.

The bug came in with `c320cac0` (the commit that added `force`). It hits every app signed in from My applications, not only Jira. A run's own sign-in and the Build chat do not pass `force`, so they are not affected.

## Steps

**Step 1: The confirm check after a capture is never forced** (`runtime/app/server.js:982`).
- Call it with `{ ...authOpts, force: false }`.
- `force` is about opening the window. Once the person has signed in, the new session is checked like any other: validation cache first, else one live probe in the same browser.
- One-line comment saying why.

**Step 2: Test** (`runtime/test/`).
- A case for the `authenticate` tool with `force: true` and an app whose window reports `captured`:
  - it returns `status: "signed_in"`;
  - it opens exactly one sign-in window.
- Put it in the nearest harness that already drives the `authenticate` tool (`test/e2e/integration_auth_detached.js` or `integration_group_auth_error_surfacing.js`). **Decide while building** which one can fake a capture with the least setup.
- Run `cd runtime && npm test` and `cd conxa-cloud && pytest -q -n auto tests`.

**Step 3: Check by hand in the app.**
1. My applications, press Sign in on Jira, sign in.
2. The browser closes, no second login page opens, and Jira shows Signed in at once (no Check needed).
3. Repeat for GitHub and Shopify.
4. Press Sign in on Jira again with a good saved sign-in. It still opens the window, signed out (the `force` behaviour is kept).

**Step 4: Docs.**
- Add a `FIX.md` entry.
- No TRD change: the documented behaviour of a forced sign-in does not change, only the bug is removed.
- Leave everything uncommitted until asked.

## Not in this plan

- "Could not confirm the sign-in" for GitHub and Shopify at 4:37 PM came from the start-up Check, not from a Sign in. If it stays after this fix, it needs its own look (the 2026-12-10 plan left it out of scope).
- A sign-in window left open when `authenticate` returns `waiting` is not closed. After Step 1 this no longer happens on a successful sign-in, so no change is planned.

## Files touched

| File | Change |
|---|---|
| `runtime/app/server.js` | confirm check after capture runs without `force` |
| `runtime/test/e2e/` (one file) | forced sign-in returns signed in, one window |
| `FIX.md` | one entry |
