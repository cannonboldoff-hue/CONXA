# Plan: "Conxa is busy", a close button for the sign-in browser, and Google kept when signing in to another app

Date: 2026-12-10. Status: plan only, no code changed. The causes below were read from the code and from this computer's runtime log (`data/logs/runtime.log`, 10:22–10:25 UTC).

## What the person saw

1. **"Conxa is busy with another run. Try again in a moment."** on My applications, after pressing Sign in.
2. **Jira asked for Google again.** The person signed in to Google, pressed Sign in on Jira, and chose "Sign in with Google". Google asked them to sign in again, though Google was already signed in.
3. **Wanted:** a ✕ close button at the top right of the sign-in browser. Closing it ends the sign-in.

Out of scope (owner, 2026-12-10): "Could not confirm the sign-in" on GitHub and Jira.

## Causes

**1. Busy.**
- `cmd_group_sign_in` (`conxa-builder/python/handlers/group_sign_in.py:89`) takes the one run lock (`handlers/my_workflows.py::_LOCK`). It holds the lock while `authenticate` waits up to `wait_seconds: 600`.
- Any other Sign in, run or schedule is turned away with "busy" for those 10 minutes.
- The close button of the browser pane only folds the pane for a sign-in. In `BrowserPane.tsx:417`, `onClose` calls `closeRun` only for a finished test run that is not the person's own. Every other run is just `setFolded(true)`. The sign-in keeps waiting, out of sight.
- A sign-in tab that does close is reopened once. `beginInteractiveAuth` (`runtime/app/browser.js:1734`) opens a fresh window on `attempt === 0`. So even a real close does not end it.
- Log evidence: `authenticate` for Jira started at 10:24:29, and its tab was still being watched at 10:24:55 (`login_signal_inconclusive`). The screenshot was taken at 10:25.

**2. Google asked again.**
- Every app's cookies live in one bucket file (`runtime/app/session_bucket.js`), so the store is already shared.
- Sign in on My applications sends `app_id` and `force: true`.
- `getAuthContext` (`browser.js:1824`) narrows the group to that one app.
- Under `force`, `getGroupAuthContext` (`browser.js:406`) sets `stored: null` so the app starts signed out.
- That `stored` is the whole bucket, so Google's cookies are dropped from the seed (`browser.js:445`). Jira's sign-in browser opens with no Google sign-in.
- A run's own sign-in gate does not use `force`, so it is not affected.

## Steps

**Step 1: Keep the other apps' sign-ins on a forced sign-in** (`runtime/app/browser.js`).
- In the `opts.force` branch (`:406`), stop pushing `stored: null`. Push the stored state with this app's own cookies and origins removed instead. Its own are the ones on its login and success hosts (`_domainBelongsToHost`, the same hosts `refreshAppState` uses).
- The app still opens signed out. Google and every other app stay in the seed, so "Sign in with Google" is one click.
- Google's own forced sign-in removes the Google hosts, so it still starts clean (same rule as `builder_bucket.py::google_seed`).
- Known limit: an app whose sign-in cookies sit on a host that is neither its login host nor its success host may open still signed in. The judge then sees signed in and saves, which does no harm. Add a `shortcut:` comment.

**Step 2: A closed sign-in in the app ends it** (`runtime/app/browser.js`).
- In the retry branch of `beginInteractiveAuth` (`:1734`), do not reopen when the session is a host panel (`session.hostOwned`). In the app, a closed panel is always the person's choice.
- The handle settles as `abandoned` and `authenticate` returns at once with that app `closed`. `cmd_group_sign_in` releases the lock in its `finally`.
- A launched browser outside the app keeps its one reopen, as today.

**Step 3: A real ✕ on the sign-in browser** (`conxa-builder/electron/renderer/src/components/shell/BrowserPane.tsx`).
- For a sign-in run, show `X` with the label "Close and cancel sign-in", not the fold icon.
  - A Build chat sign-in already has `kind: 'signin'` and panel controls from `SignInCard` (`FlowCards.tsx:67`). The ✕ calls the card's own `flowSignInCancel`, so it matches the Cancel button.
  - A My applications sign-in is a runtime panel run with the default kind `test`. The pane needs to know it is a sign-in. **Decide while building:** either have the runtime open the view with `kind: "signin"` for `authOnly`, or mark it from the renderer that started it.
  - Taking the first option means `selectPanelRun` (`store/browserStore.ts:124`) must stop hiding a sign-in run that has no flow card.
  - Either way, ✕ calls `window.conxa.panel.closeRun({ runId })`.
- Every other run keeps today's close button.

**Step 4: Say what happened on My applications** (`MyApplicationsPage.tsx`, `group_sign_in.py`).
- A cancelled sign-in shows "Sign-in cancelled. Nothing was changed." and not the busy line.
- Keep "busy" for a real run. Its wording becomes: "Conxa is running a workflow or another sign-in. Finish or close it, then try again."

**Step 5: Tests.**
- Runtime unit tests (`runtime/test/unit/`):
  - a forced sign-in of app B with a bucket holding A and B seeds A's cookies and none of B's;
  - a forced Google sign-in seeds no Google cookies;
  - a host-owned sign-in tab closed by the person settles `abandoned` with no second window.
- Run `cd runtime && npm test` and `cd conxa-cloud && pytest -q -n auto tests`.

**Step 6: Check by hand in the app.**
1. Sign in to Google on My applications.
2. Press Sign in on Jira and choose "Sign in with Google". It should not ask for Google's password.
3. Start a sign-in and press ✕. The browser closes and "Sign-in cancelled" shows.
4. Press Sign in again at once. There should be no busy message.
5. In the Build chat, start a sign-in and press ✕. The card shows Cancelled.

**Step 7: Docs.**
- Add a `FIX.md` entry.
- Add a line in `docs/TRD.md` on the forced sign-in seed and on a closed panel sign-in not reopening.
- Add the close button to `docs/UI-UX-Brief.md`.
- Leave everything uncommitted until asked.

## Files touched

| File | Change |
|---|---|
| `runtime/app/browser.js` | forced sign-in keeps other apps' cookies; no reopen for a host panel |
| `conxa-builder/electron/renderer/src/components/shell/BrowserPane.tsx` | ✕ that ends a sign-in |
| `conxa-builder/electron/renderer/src/store/browserStore.ts` | only if a runtime sign-in gets `kind: "signin"` |
| `conxa-builder/electron/renderer/src/pages/MyApplicationsPage.tsx` | "Sign-in cancelled" line |
| `conxa-builder/python/handlers/group_sign_in.py` | clearer busy wording |
| `runtime/test/unit/` | three tests above |
