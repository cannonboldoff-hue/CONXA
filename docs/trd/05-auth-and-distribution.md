# 5. Authentication & Distribution

## 5.1 Auth Systems

| System | Mechanism | Storage | Identity provider |
|---|---|---|---|
| Conxa app | Clerk PKCE OAuth | OS keyring (`keyring`, service `conxa-studio`) | Clerk (`clerk.conxa.in`) |
| Cloud API | Clerk JWT via PyJWT + JWKS | stateless | Clerk |
| Cloud frontend | Clerk Next.js SDK | session cookie | Clerk |
| Runtime → Cloud, workflow sync | Per-person machine token (`cxa_…`) from `POST /computer-sign-in` | `data/identity/agent_<ws>.json` | Conxa Cloud |
| Runtime → Cloud, telemetry | Tracking token, one per workspace | `pack.json` | Conxa Cloud |
| Runtime → target platforms | Playwright storageState per app | AES-256-GCM files, key in OS keychain | The platform itself |

End users sign in to their own target platforms. Each person signs in to Conxa once per computer, and only their groups' workflows download (§16.5).

## 5.2 Build Studio Login & Legal Gate

```mermaid
sequenceDiagram
    participant Studio as Renderer
    participant Backend as Python backend
    participant Browser as System browser
    participant Clerk as clerk.conxa.in

    Studio->>Backend: {type:"login"}
    Backend->>Backend: PKCE verifier + challenge; listen on 127.0.0.1:52741
    Backend->>Browser: open authorize URL
    Browser->>Clerk: /oauth/authorize?code_challenge=…
    Clerk->>Browser: redirect 127.0.0.1:52741/cb?code=…
    Browser->>Backend: GET /cb?code&state
    Backend->>Clerk: POST /oauth/token (code + verifier)
    Backend->>Clerk: GET /oauth/userinfo
    Backend->>Backend: store tokens in OS keyring
    Backend-->>Studio: {org_id, user_id, name, email}
```

`auth_service.get_token()` refreshes transparently within 60 s of expiry. Every protected call sends `Authorization: Bearer`, verified by the middleware (§3.4) and turned into a `Principal` by `saas.py::principal_from_request()`.

**Startup gate chain** (`renderer/src/App.tsx`): deps bootstrap → mandatory update → Clerk sign-in → legal acceptance → routes. Acceptance comes after sign-in so the record names an identified user.

1. `legal_status` → `GET /api/v1/legal/current` (`{version, documents:[{id,title,url,sha256}]}`) and `GET /api/v1/legal/acceptance`.
2. If not accepted: blocking Terms & Privacy screen. `legal_accept` → `POST /api/v1/legal/acceptance` with `document_hashes`; the cloud verifies them against frozen per-version snapshots and writes once.

**Fail-closed:** if the cloud is unreachable, Studio shows a blocking retry screen (a Conxa outage stops Studio from opening). Unpackaged dev builds skip the gate. Contracts: `docs/Backend-Schema.md` §5.11, §7.

## 5.3 Workflow Groups & Target-Platform Sign-In

### 5.3.1 Model and pack contract

A **WorkflowGroup** (`conxa_core.models.workflow.WorkflowGroup`, `storage/group_store.py`) is a business-domain folder ("Sales") that owns workflows and the apps they sign in to. Each **GroupApp** has `name`, `login_url`, `success_url`, a captured session path, `captured_at` (a session file exists), `checked_at` (last live verdict), `last_error`, `detect_warning`, and an optional learned `auth_definition` (§5.3.5).

- Every workflow belongs to exactly one group (`Workflow.group_id`); the workspace's `Default` group catches ungrouped ones (`workflow_store._migrate_workspace` assigns on read).
- Auth is captured **once per app, per group**. A group with no apps is valid: its skills run ungated.
- **A group is also the unit of permission and approval** (§16).
- **A group holds the sign-ins; a run needs only the ones it visits (2026-12-05).** The build writes `manifest.visited_apps` (the ids of the group apps matching the workflow's start address and recorded hosts). Pre-flight checks and asks for those only; other saved sessions are still seeded. The field is omitted, meaning every app, for a recording with no visited hosts or a workflow that calls another. A browser checked for fewer apps is never reused for a skill needing more.
- **The group definition also travels in each skill's `manifest.json` (`group`).** Delta sync never rewrites `pack.json.groups`, so `sync.js` adds or replaces the group from the manifest; a group created after install reaches the machine this way. Skills released before this need one new release.
- **An expiry names its app.** `_meta["conxa/session_expired"].apps` lists `{id, name}`; Studio marks only those. A run-proven expiry stays until a new sign-in replaces the saved session (`GroupApp.run_expired_stamp`); a lighter probe cannot clear it.

`pack.json` carries:
- `groups`: `[{id, name, apps: [{id, name, login_url, success_url, auth_definition}]}]`, the single source of truth for sign-in.
- `skill_groups`: `{skill_slug: group_id}`, the path index. Skills live at `skill-packs/{ws}/{group_id|_default}/{skill_slug}/` in both Studio build output and the runtime.

Each skill's `manifest.json` carries `group_id` and, when non-empty, `unclaimed_hosts`.

**No fallback.** A pack without `groups`, or a skill whose group is missing, fails at run time ("No sign-in group found … rebuild the pack in Build Studio"). `build_skill_package` refuses to build a workflow whose group was deleted.

**Touched apps and unclaimed hosts.** `Workflow.visited_hosts` holds hostnames a recording navigated (main frame + tabs), extracted by `recorder.session_common.extract_visited_hosts` at save time (and stored as `SkillMeta.visited_hosts` at compile). `group_store.apps_for_workflow(apps, target_url, protected_url, *visited_hosts)` matches by **site** (last two labels; IPs exactly) against each app's `login_url`/`success_url` and feeds the group page's platform chips (`cmd_get_group.used_apps`). It no longer gates recording, which requires every group app (§5.3.3). `group_store.unclaimed_hosts(...)`, from the same inputs, returns hosts no app covers. Warnings are non-blocking:
- Studio shows an amber "host · no sign-in" chip.
- The runtime returns `unclaimed_hosts` + `warning` from `authenticate` and emits a `no_signin_configured_for:<hosts>` `test_phase` during pre-flight.

**Host locks** (`runtime/app/target_hosts.js::resolveTargetHosts`) cover every group app's host (§4.6).

**Groups come from the cloud.** Only the admin makes, renames and deletes groups, on the website. The app pulls them at each sync (`shared_google.pull_groups`) and never creates or renames one (`403 groups_admin_only`); the only local-only group is the practice group (§16.3).

**Group summary** (`cmd_list_groups`): `{id, slug, name, workflow_count, stages, workflow_preview, apps_total, apps_authenticated, ready, created_at, updated_at}`. `stages` counts `derive_workflow_stage` values and `workflow_preview` holds the first 3 workflows; both come from already-loaded data (`docs/UI-UX-Brief.md` §2.3).

**Success-URL wildcard.** `{}` in `success_url` means "anything after" (`vercel.com/{}`). `recorder.session_common.url_matches_pattern(url, pattern, exclude_prefix)` is the single matcher. In the runtime, `success_url` is only a navigation hint (`_protectedUrlOf`: `success_url` → learned landing address → `login_url`); detection never reads it (§5.3.4).

### 5.3.2 Connecting an app (Build Studio)

1. `cmd_start_group_app_auth` launches the recorder in `auth_mode` at `login_url` with `wait_for_url=success_url`. `reached_wait_url` is a **passive hint only**; nothing auto-stops the session on it.
2. While the window is open, the recorder saves storage state once per distinct URL whenever the top page navigates off the login page (`_auth_saved_url`; sets `auth_captured`). It saves then, not at teardown, because once the `disconnected` handler clears `browser_open` a teardown save would hang CDP. `auth_captured` is informational: many login pages redirect once on load.
3. **Only the user's Done ends the session.** `GroupAuthWizard` polls `get_recording_status` every 1 s and auto-finishes only on browser close or a poll error. It offers Done and Cancel.
4. `cmd_finish_group_app_auth`:
   - requires a real session (`_has_captured_session`: at least one cookie or localStorage origin), otherwise `auth_capture_failed` ("You closed the login window before signing in…");
   - runs learning (§5.3.5). A failed self-test returns `{confirmed:false, reason}` and keeps the window open. "Save anyway" (`force:true`) skips learning;
   - persists `data/groups/{group_id}/auth/{app_id}.json` and marks the group's workflows `ready` once every app is connected. Sets `detect_warning` when `success_url` was never reached (amber note on the app card).

**Pending file.** While a sign-in runs, the recorder autosaves to `{app_id}.pending.json`, never the saved `{app_id}.json`. `cmd_finish_group_app_auth` promotes it with `os.replace` once captured, and `cmd_cancel_group_app_auth` deletes it. Before this, the teardown save of a cancelled or half-done sign-in overwrote a working saved sign-in.

**The sign-in tab's URL is live.** Playwright's sync API takes in browser events only while its thread is inside a Playwright call. A sign-in's pump loop makes none, so `page.url` (and `current_url`, `reached_wait_url`, the leave-the-login-page autosave) stayed on the first page forever. `RecordingSession._idle_sync` waits through `page.wait_for_timeout` in `auth_mode` instead of `time.sleep`.

**Automatic confirmation (conversation flow).** `workflow_flow.py::_flow_watch_sign_in` runs beside each waiting sign-in card. It polls the session's `current_url` every 1.5 s. Once the tab has been on a login-shaped page (`conxa_core/login_paths.py`: login and sign-in segments plus SSO hops) and then leaves it, or `reached_wait_url` is set, it runs the same confirmation as the button (`_flow_finish_sign_in` → `cmd_finish_group_app_auth`, which self-tests against a signed-out context, so a page that only looks done is not accepted). It checks once per page (query ignored), and an early "not confirmed" is silent. On success it opens the next app's sign-in or the recording. A lock plus a "card still waiting" check keeps the button and the watcher from both finishing. The Group page's Connect wizard still finishes on its own Done.

A hand-closed browser leaves any existing `auth_definition` untouched. `cmd_update_group_app` clears `auth_definition` when `login_url` changes.

**Freshness.** `captured_at` never expires, so `check_group_sessions_sync(targets, group_apps)` runs a bounded headless probe (`_probe_group_sessions_sync`): ONE throwaway Chromium holding the merged saved sessions of every app in the group (newest file first), one tab per checked app, stealth options on (`STEALTH_CONTEXT_OPTIONS`, `navigator.webdriver` masked), the same browser model a run uses. "Check now" on one app loads the whole group's sessions too. A second, cookie-less context fetches each login address as a signed-out visitor sees it (the baseline; skipped for an app with a learned rule). Every tab opens the app's `probe_url`/`login_url`, and the verdict is `auth_learning.classify_session`, the Python twin of `login_signals.js::classifySession` (the rule is listed in §5.3.4 and locked by the shared fixture `runtime/test/fixtures/session_check_cases.json`, run by `test_login_signals.js` and `test_session_check.py`). Only a positive confirmation is `ready`. `expired` is a missing/corrupt state or positive sign-in evidence. A navigation error, driver failure, probe timeout (30 s hard deadline) or unrecognised page is `unverified`, never `ready`. `ready`/`expired` stamp `checked_at` (and `last_error` on expiry) via `set_group_app_checked`; `unverified` clears `checked_at`, sets `check_note`, and leaves `last_error` alone, so it neither reads as signed in nor locks recording. A sign-in saved without the self-test (Save anyway, window closed by hand) is likewise left unverified. `group_auth_status(group)` is cheap and read-only; it reports `state`, `verified` (`checked_at` set; the answer does not age, 2026-12-18), `check_note`, and `apps_verified` (the only count the UI shows as "signed in"). Probes run from `cmd_start_recording` (which re-checks answers older than 600 s), the user's "Check now" and one background pass per group after the app starts (`applicationsStore.checkOnLaunch`, both `cmd_check_group_app_auth`), never on page load.

### 5.3.3 Recording with group auth

- **Seeding:** `cmd_start_recording` merges every captured app's state (`storage_state.merge_storage_states`: cookie union, per-origin localStorage merge) into one context.
- **Gate:** `handlers/session.py::google_needing_sign_in(group)` requires only the group's Google app (id `google`) to be captured and positively confirmed; a group with no Google app has no gate (owner, 2026-12-22; it replaces the start-address rule of 2026-12-05, which replaced the whole-group rule AUTH-16). It probes Google when not checked in the last 600 s, bounded at 30 s. `cmd_start_recording` raises `auth_required` before any browser opens; `workflow_flow.py::_flow_missing_apps(for_recording=True)` uses the same function, and `group_auth_status` returns `start_ready` (Google alone; `ready` still means every app) for the New workflow page and the group page. `group_apps_needing_sign_in(group, workflow)` (the apps the start address is on) is kept for "sign in, then test again". **Another app that is missing or expired is signed in to inside the recording:** a start page that lands on its sign-in page marks it expired and carries on (Google's own sign-in page still refuses); an unreadable saved sign-in of such an app marks it expired and is not seeded. At Finish, `recorded_sign_ins.add_and_learn` returns the app (`existing`), and `save_sign_ins` slices its cookies into the builder bucket only when the recording got past its sign-in page (`signed_in_pages`, never just the old cookies still in the seeded session). The run bucket is never filled from it (see Sign-in buckets): the chat says the first run asks, and names an app the workflow used that is still not signed in (`workflow_flow._flow_say_unsigned_apps`).
- **Pre-flight only:** no mid-recording auth checks and no periodic autosave (`context.storage_state()` is heavy and made the window flicker). If a site logs out mid-recording, the user signs back in inline.
- **Write-back:** the recorder autosaves once at teardown to `merged_group_state.json`. `_refresh_group_app_sessions` then splits it per app with `storage_state.refresh_app_state` (keeping only domains/origins that app already owned), writes each app's file and calls `mark_group_app_unverified` (clears `checked_at` only). Cookie rotation and mid-recording re-logins stick, but the write-back never vouches for a session: an app that ended the recording signed out keeps its expired verdict and is probed again at the next gate. (It used to go through `set_group_app_auth`, which stamped every app freshly verified and hid an expired sign-in from the next record click.)

**Value and suggestion safety (2026-12-05).** An extract whose recorded text was a number carries `extract.expect: "number"` and fails on words. A read-back whose every signal counts along the page raises the `position_capture` question (keep, or leave it out). A list option clicked right after typing, whose words contain what was typed, carries `handler_hints.suggestion_input` (capability `suggestion_pick`): at run time the one `[role=option]` containing that input is clicked; none or several fail. The matches are counted once the list does not say it is loading (`aria-busy`, a "Loading more" row) and has read the same, numbers aside, for a second, and again after any wait for the row to become clickable; a list not still within 10 seconds stops the step (`handlers.js::pressWhenStill`, 2026-12-27). When several fit: if the typed words are fixed, the person confirmed the pick, the row itself was clicked (an option or menu item, not something inside a row) and the step can be undone, the one row that reads exactly like the recorded one is taken (`resolution.js::entityRoots`); otherwise a watched run asks which row, up to eight visible ones that read differently, for that run only, and every other run stops (`handlers.js::nameTiedRows`, PG-22, 2026-12-27). When that input is later given up ("nothing changes", Human Edit), `input_mutations.merge_skill_inputs` turns the pick into the recorded fixed words (`suggestion_text`; MD-22). `list_skills` syncs first (resting five minutes after a success), so a new release appears without a restart.

### 5.3.4 Runtime pre-flight

`browser.js::getAuthContext(company, authManager, {groupId})` → `_resolveGroup` against `pack.json` → `getGroupAuthContext`:

- **Sessions** are keyed `${workspace_id}__${appId}` (`auth_manager.js` functions all take the key). **Precedence is newest-mtime-wins at read time** (`_loadSessionForKey`): a `_raw_state.json` newer than its encrypted sibling (Studio re-staged a session, or an SG-11 plaintext fallback) wins and is promoted to encrypted immediately (`test_session_precedence.js`).
- **Seeding** merges every stored app session, newest first, because `mergeStorageStates` keeps the first cookie per name/domain/path and a stale shared SSO cookie must not win (`test_session_auth.js`).
- **Validation:** only apps without a fresh stamp are probed, as throwaway tabs of the run's own session browser (`_probeInSession`). Stamps live in `<sessions>/_auth_validation_cache.json` for `CONXA_AUTH_VALIDATION_TTL_MS` (default 10 min, equal to the recording gate's 600 s) and record the session file's mtime, so a fresh login invalidates them (`test_auth_validation_cache.js`). `test_phase` markers `group_auth_validate_start`/`_done` reach Studio's Run Test log.
- **Detection** (pre-flight, the prover, and Build Studio's Check now / Check all / recording gate, §5.3.2) navigates to `probe_url`/`login_url`, never `success_url`, then applies ONE rule, `login_signals.js::classifySession` (Python twin `auth_learning.classify_session`), returning `ready` / `expired` / `unverified`. Pre-flight counts only `ready` as signed in. The first check that fires wins:
  1. the page is not http(s) (navigation never completed) → `unverified`;
  2. the app has a learned definition → `evaluateAuthDefinition` `yes` → `ready`, `no` → `expired`; when it cannot tell, only sign-out evidence (3, 4, 6 below) moves the answer to `expired`, otherwise `unverified` (the success page and baseline are the generic path's proof, not this one's);
  3. a visible password box → `expired`;
  4. a sign-in word as a whole path segment at any depth (`login|log-in|signin|sign-in|logon|signon|sso|oauth|oauth2|auth|authorize|authenticate|servicelogin|session-expired`) → `expired`. No host or IdP lists;
  5. `success_url` matches (the part before a literal `{}` is a prefix) → `ready`;
  6. a visible sign-out control (Sign in / Log in / Sign up / Get started / Continue with … / Sign in with …) → `expired`;
  7. a baseline exists (`_signedOutBaseline`: the login URL fetched in a fresh incognito context, cached for the TTL) and the page's address differs from it → `ready`; the same address → `unverified`;
  8. no baseline and a host-owned session (the app's own panel), which cannot open a cookie-less context → `ready` (the accepted weaker fallback); no baseline otherwise → `unverified`.
  Between loading and step 3, a page that still looks like sign-in (3 or 4) is re-read every 200 ms for up to 3 s (`_settleOffLogin`), so a client-side redirect off the login page can finish.
- **Sign-in:** one Chromium per session (§4.6). Every missing/expired app gets its own sign-in tab at `login_url`, in the same context the run then uses, so earned cookies are already in place. The message counts the group's apps and names the missing ones. An app whose sign-in is already pending returns `already_open` before any session or probe, so a repeat call can't start a second session.
- **On success:** only the login tab and pages it opened (`opener()` chain) close. The app's slice is written immediately (`refreshAppState`: its previous domains/origins, its own login/success hosts on first login, and cookies no other app claims, such as the IdP's) and the stamp is set.
- **Failure:** a closed tab or browser, a timeout (`LOGIN_WAIT_MS`, 10 min), or a failed launch ends the wait with a specific reason (`describeAuthWait`) and discards the half-signed-in session. A launch failure returns `launch_failed` results (`authenticate` reports `failed`).
- **Headless limitation:** a chat-triggered `watch:false` run needing a human opens its own visible window (a second Chromium) and doesn't park it.

Host comparisons remain only for attribution (`captureReAuth`, `refreshAppState`); `_hostOf` strips a leading `www.`.

### 5.3.5 Login-completion detection

A live sign-in is watched by `_waitForSessionLogin` / `_waitForInteractiveAuth`, both driven by one shared ladder in `login_signals.js` so they can't drift. For a launched session the wait polls every page of the context (sign-in in another tab, popups, SSO hops all count). A host-owned session (the app's own panel) only watches pages its own login created, since Electron's context is shared (EXEC-45).

**With a learned `auth_definition`,** the ladder is replaced: a throwaway-tab probe (`_probeAuthDefinitionVerdict`) must return a confident **yes**. "No" and "unsure" keep waiting until timeout.

**Otherwise, the generic ladder:**

1. **Before snapshots**, taken in `beginInteractiveAuth` in a throwaway tab before the login window opens (so they can't race a fast sign-in): the judge's `beforeSnapshot` (`{url, hasPasswordBox}`) and the `ticketBaseline` (cookie names + storage key counts, never values). If the before snapshot is already not login-shaped, `alreadySignedIn` saves at once.
2. **Lookouts:** `passwordGone`; `newTickets` (the context's ticket signature changed from the baseline); `landed` (a level check: the login tab no longer looks like a login). A **pause sign** (OTP-shaped inputs or `autocomplete="one-time-code"`) suppresses everything while visible.
3. **`onSignIn` (mid-flow):** `_sampleLookouts` records each own tab's first sign-in state and latches `progressed` once it changes while still on a sign-in page. `ladderVerdict` returns `wait/on_sign_in` ahead of every rung while this holds. An untouched login tab never blocks, so a sign-in finished elsewhere is still found.
4. **Judge** (`_judgeVerdict`): asked only when a new lookout has fired since the last ask, or this login's tabs moved to a different page, and never while `onSignIn`. It re-fetches the login entry URL in a throwaway tab (focus-less, hidden in the app's panel) and runs `judgeFromSnapshots(before, after)`: login-shaped → **no**; different and not login-shaped → **yes**; same address → falls back to the baseline compare, which may only answer **yes**.
5. **Backup rule:** only when `judgeSettled` (the judge answered for the page the person is on now): 2+ lookouts held for `CONXA_LOGIN_BACKUP_AGREE_MS` (default 10 s) saves.
6. **Human override:** a file `<CONXA_DIR>/login-done/<workspace_id>__<appId>.cmd` saves unconditionally. It's rooted at `CONXA_DIR` because the app's window process knows that path but not `CONXA_DATA_DIR`. It's written by `conxa-runtime login-done <key>` (host subcommand) or the panel's per-tab Done button. The renderer only sees `isLogin`; `browser_panel.js::loginDone` looks up the key server-side, threaded via `loginKey` on sign-in tab creation.

**After "save":**
- **Timekeeper** (`_waitForTicketsCalm`): two consecutive matching ticket samples after the decision, or `CONXA_LOGIN_TIMEKEEPER_BUDGET_MS` (default 5 s).
- **Prover** (`_proveSession`): re-tests the captured state in an isolated `browser.newContext({storageState})` (a fresh tab of the shared context in the app's panel). Failure doesn't block the save; it surfaces as `login_warnings`. Runs in parallel with the account-name probe, and is skipped in the panel's shared context when the judge already said yes (the judge's re-ask is the same fresh-tab load). Verifying page loads (baseline, judge, prover) time out at 8 s (`VERIFY_NAV_TIMEOUT_MS`); a failed baseline fetch falls back to "not login-shaped" (`noBaselineOk`), never to signed in past a password box. My applications' Sign in returns `confirmed` (no `login_warnings`) and the page then skips its own Check; a sign-in-only call (`authenticate`) under a host panel closes the panel's run (`host_browser.closeRun`, op `close_run`) instead of leaving a blank view. A forced sign-in (`opts.force`, My applications) seeds the browser with the bucket minus that app's own login/success-host cookies (`_withoutHosts`), so Google and other apps stay signed in and "Sign in with Google" is one click. A host panel closed by the person ends the sign-in (`beginInteractiveAuth` does not reopen it, outcome `abandoned`) and `group_sign_in` frees the run lock; a launched browser outside the app keeps its one reopen. In the app a closed sign-in tab ends the wait even when the app has a learned sign-in check (`browser.js::_closedEndsWait`), so the run lock is not held for the whole 10-minute wait, and a busy answer names a sign-in that holds it (`my_workflows._busy`).
- **Account name** (`page_scripts.js::accountNameProbe`, the only text-reading probe): best-effort, surfaced as `signed_in_as`.
- **Landing address:** `_writeLanding` remembers the first real post-login origin (never login-shaped) as a navigation hint.

**Decision log:** every terminal outcome (`judge_yes`, `lookouts_agreed`, `human_override`, `timeout`, `closed`, `gone`, `abandoned`, `rejected_url`) is appended to `<CONXA_DIR>/logs/login_signals.log` (`login_decision_log.js`, `{ts, key, decision, waitedMs}`, size-capped) for tuning. It has no reader. `LOGIN_HUMAN_PROMPT_MS` (25 s) only logs `login_signal_inconclusive`.

Accepted trade-offs: a person who starts in the login tab and finishes elsewhere resolves via override or by closing that tab. A site whose login URL still shows a form to signed-in visitors never auto-completes, and pre-flight reads it as signed out anyway.

Design reference: `docs/artifacts/login-desk.html`.

### 5.3.6 Learned authentication definitions

An optional per-app rule Build Studio observes, replacing the generic guess. `None` means the ladder above applies unchanged.

**Learning at Done.** First the person's own page must agree (`auth_learning.still_signing_in`): read twice about a second apart, it must keep the same address (no redirect or loop still running), show no password box, not be a code step (the shared `page_scripts.js::pauseSignProbe` rule, embedded verbatim in `PROBE_SCRIPT`; agreement test `conxa-cloud/tests/test_sign_in_step_agreement.py` over `runtime/test/fixtures/sign_in_step_cases.json`), and show more than a handful of controls (a robot check, terms, approve on your phone, choose a method). Structure only, no words. Otherwise Done is refused with one plain message and nothing is saved. Then, while the browser is open, `RecordingSession.learn_auth(login_url, existing)` observes the probe URL three ways: **LIVE** (a new tab of the signed-in context), **OUT** (cookie-less context), and **RELOAD** (fresh context from the just-saved state). If `existing` still passes `self_test` against these observations it's returned **unchanged** (so a routine Reconnect doesn't look like a setup change). Otherwise `conxa_compile.sign_in.auth_learning.learn(live, out)` keeps only signals that differ between LIVE and OUT, and `self_test` must see LIVE→yes, OUT→not yes, RELOAD→yes. When the sign-in address learns nothing that survives the self-test, the same three observations are repeated at the app's success address (`success_url`, the part before any `{}`) before giving up; a definition the app already has is tried first at its own `probe_url`. `learn_auth` is a cross-thread request/poll bridge to the recorder's sync-Playwright thread.

**Shape:** `{version, probe_url, signed_out: {final_path, markers, password_box, doc_denied?}, signed_in: {final_path, endpoints, doc_ok?}, session_keys, journey_hosts}`. `doc_ok`/`doc_denied` (the page's own HTTP status, e.g. `"2xx"` signed in, `"500"` signed out) are written only when the two sides answer a different status class, so every other definition stays byte-identical. A pure function of its observations: no timestamp, no cookie values, bodies, or query strings. UI markers with account-specific names are filtered (`_clean_markers`). Ships in `pack.json` `groups[].apps[]`.

**Evaluation:** `login_signals.js::evaluateAuthDefinition` mirrors `auth_learning.evaluate()`; both suites run the shared fixture `runtime/test/fixtures/auth_definition_cases.json`. Five signal classes, each yes/no/null (`doc`: the learned signed-out status is "no", the signed-in class is "yes"; null when the observer reports no status):
- **url**: exact match to the learned signed-in or signed-out path;
- **network**: a learned endpoint (`:id`-templated) returns its ok or denied status class;
- **dom**: a password box is "no"; absence of all signed-out markers is "yes";
- **session**: a learned cookie name is present (weak; never alone, never a veto).

**Yes** requires 2+ positive classes including one that isn't session. Any "no" vetoes. An OTP-shaped page is always "unsure". `browser.js::_gatherDefinitionObservation` navigates to `probe_url` with a response listener attached first; it serves pre-flight, the prover, and the judge.

### 5.3.7 Waiting, scheduled runs, and mid-run expiry

**A run waiting for sign-in detaches.** `execute_skill` returns at once with "Authentication required — please sign in to X in the browser window that just opened … the workflow then starts on its own — do not run it again … check progress with get_execution_status (run_id: …)" plus `_meta["conxa/awaiting_auth"]`. It releases its host lock, and `_detachUntilSignedIn` waits in the background (`AUTH_DETACH_MAX_WAIT_MS`, 25 min; 10 min per tab). When every app is signed in it re-issues the same request with internal `_run_id` (so the caller's id stays valid) and `_after_auth` (no second detach), reusing the parked warm session. Outcomes land in `run_registry.js`'s recent-results ring. On failure the result is "Authentication failed or was cancelled…" naming the app, and the workflow never starts. An identical waiting request is joined (`findAwaiting`), not duplicated; `cancel_execution` reaches waiting runs and wakes the wait at once (`run_registry.requestCancel` calls the wait's `wake`), so Stop ends the run as cancelled instead of after the sign-in tab times out. A detached run sends no `wf_fail` of its own (it is not over); it ends through the resumed call, or the app records the stop or timeout (`audit` `run_stopped` / `run_finished` with `reason`). A watched run asks for the sign-ins of the apps its workflow visits only (`manifest.visited_apps`), as a scheduled run does. A run's end is reported twice (the computer's `run_finished`/`run_stopped`, the runtime's `run_ok`/`run_failed`), both carrying the engine run id; `saas.claim_run_end` keeps the first and drops the second, so a run has one end line. An extract step with `extract.below_heading` reads the nearest table or list after the element it points at (`page_scripts.readRows`); only the author's answer in Clarify sets it (`proof_mutations.widen_read_to_rows`). One item of a repeated list is widened by the answer "I meant the whole list" (`extract.whole_list` + `rows_selector`, the recorded row binding's container; `readRows` `container`). A cell read from a table (recorder `extras.column_header`) is named for its column, bound to its row by another cell of that row (`entity_binding._is_table_cell_read`) and carries `extract.column`; the runtime reads the cell under that header in the one row that shows the identifier, and none or several rows fail (`handlers.js::readRowCell`, `page_scripts.cellByColumn`); the author's answer "the row for a name I type each time" makes the identifier the `row_name` input. The Builder list shows "Released · recent runs failing" when the last three runs of a released workflow on this computer all failed (`computer_runtime.recently_failing`). In the app, a person's run follows the wait (`computer_runtime.run_workflow`, `on_wait`) and the run card says which app to sign in to. Awaiting runs hold a browser session but no run slot.

Not detached: scheduled runs, `wait_for_auth: false` (Build Studio's Run Test passes this, so a late login can't start an unattended sandbox run), launch failures, and runs resumed after their wait.

**Scheduled runs never prompt.** `server.js` passes `noPrompt`. `getGroupAuthContext` closes the session and returns `{authPending:false, expiredApps, message}` without `beginInteractiveAuth`, producing a `session_expired` failure naming the apps. The scheduler stores it as `last_run.message`.

**Mid-run expiry fails fast.** `run.js::isAuthFailure` short-circuits on a login redirect before the recovery cascade. `captureReAuth` resolves the dead app by the failing page's URL, then `manifest.target_url`, then `group.apps[0]` (logs `reauth_app_resolved`), clears that app's validation stamp (`auth_cache.clearValidation`) so the next call re-validates for real, and builds an app-named message. No window opens mid-run.
- If the resolved app has a learned definition (`hasAuthDefinition`), no window was opened, agent recovery is enabled, and this isn't already a retry (`args._mid_run_reauth`), `server.js` fires one background `execute_skill` under the same `run_id` with `resume_from: failedAt` and replies "opening a sign-in window now". That call runs the normal pre-flight and detaches like any sign-in.
- Otherwise the person calls `execute_skill` again.

**Run Test drift guard.** Run Test executes the built pack but stages the live group's sessions. `cmd_test_workflow` calls `handlers/protocol.py::_sign_in_setup_drift` (each live app's `id`, `login_url`, `success_url`, and `auth_definition` against the pack's `groups`) and raises `sign_in_setup_stale` ("Sign-in setup for the X group changed after the last build … Rebuild the skill package before testing."), the sign-in twin of `workflow_stale`.

Tests: `test_login_signals.js`, `test_login_multisignal.js`, `test_reauth_app_resolution.js`, `test_group_gates_every_app.js`, `conxa-cloud/tests/test_pipeline_gates.py::TestSignInSetupDrift`, `test_auth_learning.py`, `test_build_studio_backend.py` (finish-auth cases).

**Person confirmation (2026-11-15).** On a site whose signed-in and signed-out pages look the same (or answer an error at the same address), learning finds nothing to keep and the check can never confirm. "Save anyway" (`force:true`) now calls `group_store.set_group_app_person_confirmed`: `person_confirmed_at` and `checked_at` are stamped and `check_note` says "Confirmed by you". While `person_confirmed_at` is set, an `unverified` probe verdict keeps the app usable (`set_group_app_checked` restamps `checked_at`). With no learned rule, an `expired` read from the generic probe is downgraded to `unverified` too: on exactly the sites that needed the person's word, a sign-in form shows whether signed in or not, so it is not evidence against them. An app with a learned rule (`auth_definition`) that says signed out clears the confirmation and blocks recording. The pack carries `person_confirmed` per group app, and `runtime/app/browser.js::_isAuthenticated` honours it for an app with no learned rule (a run that really is signed out is caught mid-run by the sign-in-redirect check). A window closed by hand is still left unverified. Not done: probing the success address and the document HTTP status as extra learned signals (the person's word covers those sites meanwhile).

## 5.4 Runtime Tokens & Session Encryption

**Machine token.** `POST /api/v1/computer-sign-in` issues a `cxa_…` token for one person on one computer (`services/agent_auth.py`; only its hash is stored, in `agent_tokens`). Signing in again on the same computer replaces it. The sync and artifact routes accept only this token and serve only the groups that person may run. There is no company-wide key; `pack.json` carries none, and an old one is removed when the app writes the file.

**Tracking token.** `secrets.token_urlsafe(32)`, one per workspace (`tracking_tokens[workspace_id]`), returned by publish and by `computer-sign-in` with `tracking_url`; sent as `X-Tracking-Token`.

The machine token can only read that person's released workflows. The tracking token can only add telemetry. In local dev (`SKILL_AUTH_REQUIRED=false`) validation is skipped.

**Session encryption.** Target-platform storageState is encrypted at rest with AES-256-GCM using a per-machine key (32 random bytes per company, stored in keytar service `conxa-session`, HKDF via `auth_manager.js::_deriveKey()`). Neither token can open a session file.

## 5.5 Publishing & Release

**Endpoint generation.** Publish, sync and telemetry addresses carry a generation (`installer_version`, a small allow-list such as `v1`/`v2`; the name is older than the current design). It is written into `pack.json` and never reassigned (`docs/Backend-Schema.md` §5.1a).

**Per-skill versions.** 1 workflow = 1 skill = 1 independent version history and release. Publishing, releasing, or rolling back a skill never touches another skill.

**Publishing is not deploying.** Build Studio can only send a version for approval (a Builder with `submit` on the group); only an admin in the dashboard can release it. A version number is never overwritten (§16.3).

```mermaid
sequenceDiagram
    participant Studio as Build Studio
    participant Cloud as Conxa Cloud
    participant Admin as Cloud admin

    Studio->>Cloud: POST …/skill-packs/upload {files[], skill_pack_version, skills[]}
    Cloud->>Cloud: 409 if version exists (unless status ready/pending)
    Cloud->>Cloud: 409 skill_pack_artifact_unchanged if byte-identical
    Cloud->>Cloud: 1. immutable snapshot (skillpack_release_files KV + disk)
    Cloud->>Cloud: 2. version row status="ready"; upsert skillpack_known_skills
    Cloud-->>Studio: 200 {tracking, sync_url, version} — ready, not live
    Admin->>Cloud: POST …/releases/{version}/release
    Cloud->>Cloud: require status "ready" (else 400 release_not_ready)
    Cloud->>Cloud: 3. refresh mutable mirror; fold skill into pack.json skills/skill_groups
    Cloud->>Cloud: 4. refresh component_versions + signed manifest
    Cloud->>Cloud: 5. move stable channel pointer (the activation)
    Cloud->>Cloud: 6. row → "published", is_latest bookkeeping
```

- **Write ordering is the safety property.** Every write that can fail happens before the channel moves. A failure at steps 3–5 leaves the channel untouched and the row `ready`, so the release can be retried without republishing. A `ready` version waits indefinitely; there's no auto-promote.
- **Rollback** (`…/releases/{version}/rollback`, admin): requires a `published` row, reads its immutable snapshot, moves the channel, and refreshes mirror, component versions, and manifest. Nothing is rebuilt. The prior version becomes "superseded" by derivation. Always one skill; there's no group rollback.
- **Archive / unarchive** (`…/skills/archive|unarchive`, admin): removes the slug from `pack.json`'s `skills`/`skill_groups` union, so runtimes drop it from `list_skills` next sync (`skill_loader.js` indexes strictly against `pack.skills`). Nothing on disk, no version row, and no channel changes. Sets `archived` on `skillpack_known_skills` and records `skill_archived`/`skill_unarchived`. While archived, release and rollback return 409 `skill_archived`.
- **Deployment "failed" status:** `runtime/sync.js` records `pack.json.last_sync_errors[slug]` (`checksum_mismatch` | `download_failed` | `activation_failed`) and clears it on the next success. `sync_errors.js` sends it at phone-home (not sticky). `GET …/deployments` shows `failed` only while the installed version still lags the desired one.
- **Deterministic diff** (`app/services/release_diff.py`) aligns steps by semantic key (type/tab/frame/selector), not position, so a re-healed selector reads as "modified". Stdlib `difflib` only, byte-identical output, so the preview before sending and the `…/diff` endpoint agree.

Contracts and KV shapes: `docs/Backend-Schema.md` §5.1d. Product flow: `docs/App-Flow.md` §8.

## 5.6 Skill Sync

**Sign-in sync (2026-12-05, local-first LF-1).** The Conxa app signs the computer in as the person: `POST /api/v1/computer-sign-in` returns a machine token (`cxa_…`, §5.4), the sync endpoint and the tracking block. `conxa_compile/running/computer_runtime.py` writes them into the account's own runtime folder (`<account>/computer/`): `pack.json` with no key in it, and `data/identity/agent_<ws>.json`. `conxa-runtime sync` then downloads only released workflows in groups the person may run; a revoked person's computer is answered with an empty list. A run is the runtime's normal `execute_skill`, recovery capped at tier 2.

```mermaid
sequenceDiagram
    participant RT as Runtime (sync.js)
    participant Cloud as Conxa Cloud

    RT->>RT: read pack.json (sync_endpoint) + this person's machine token
    RT->>RT: since = {skill_slug: installed version} from nested skill dirs
    RT->>Cloud: GET …/skill-packs/delta?since={json} (Bearer machine token)
    Cloud->>Cloud: look the token up → person → groups they may run; compare each skill independently
    Cloud-->>RT: {skills: [{name, group, action:"no_change"} | {name, group, version, action:"update", files}]}
    loop each updated skill
        RT->>RT: write files to <skill>/<version>/ (.tmp → SHA-256 verify → rename)
        RT->>RT: version_manager.activate(keep: 3, requiredFiles: manifest.json)
    end
    RT->>RT: write pack.json (.tmp → rename); reload skill index
```

- `_build_delta()` (`skillpack_update_routes.py`) reads only **released** state (`pack.json` skills + `component_versions`); `ready` versions are invisible. `group` comes from `skill_groups` (fallback `_default`).
- A changed skill ships all its files (`execution.json`, `recovery.json`, `inputs.json`, `manifest.json`, `validation.json`); no per-file diff within a skill.
- **Legacy flat layout:** the client only checks nested paths, so a skill synced under the old flat `skill-packs/{ws}/{slug}/` redownloads once into the nested path. The cloud serves files still stored at an old flat path while reporting the resolved `group`.
- Rate limiting is KV-backed (`rate_limits` namespace), shared across instances. No Redis (`docs/Security.md` SG-04).
- Sync is skipped if it ran in the last 5 minutes; failures fall back to cached skills.

## 5.7 Runtime Self-Update

One **Ed25519-signed manifest** (`GET /api/v1/manifest.json`) drives everything. `manifest_manager.js` fetches it on every launch (last verified copy on failure), verifies it against a public key baked into the host exe at build time, and decides per component using:
- semver;
- `min_host` (an app version never activates on a host too old for it; refused outright rather than activated and rolled back);
- `minimum_versions` (forces an update regardless of rollout);
- a deterministic rollout bucket, `sha256(install_id + component) mod 100 < rollout.percentage`, stable across polls.

A bad signature is treated like a network failure.

`version_manager.js::activate()` validates the new version, flips `current`, and prunes beyond retention while protecting the version live just before. `rollback()` flips `current` back.

| Component | Where | Behavior |
|---|---|---|
| `conxa_app` | `bootstrap.js`, pre-load | Download zip, extract to `conxa-app/<version>/`, require `server.js` present, `activate()`, live this launch. Tight budget (2 retries × 5 s), failures swallowed. `manifest_manager.js`, `http_client.js`, `install_identity.js`, `version_manager.js` are baked into the host for this (the last also ships in the app zip for `sync.js`) |
| `conxa_runtime` | `server.js` `startupSync`, post-load, reusing `global.__conxaManifest` | Download `conxa-runtime.exe` + `keytar.node` to `conxa-runtime/<version>/`, spawn `--selfcheck` with its own `CONXA_DIR` (must exit 0 regardless of checksum), `activate()`. Effective next cold start. Generous budget (backoff, up to 2 min per attempt) |
| Chromium | `--install-playwright` | `playwright-core/cli` inside the exe, idempotent, run via `conxa-runtime/current/conxa-runtime.exe` |

While a host update is staged but not yet running, the update gate refuses new runs (§4.2).

## 5.8 Data Ownership

| Data | Owner | Location |
|---|---|---|
| Workflows, raw events, compiled skills, built packs | Conxa app | `accounts/{key}/data/…` (§2.3) |
| Saved sign-ins used for building and testing | Conxa app (local only) | `data/auth/builder.json` (§16.9) |
| Published skill files + release snapshots | Cloud | `skillpack_files__{ws}` / `skillpack_release_files__…` KV (durable) + `data/skill-packs/` disk cache |
| Machine and tracking tokens | Cloud | `agent_tokens` (hashes), `tracking_tokens` KV |
| Telemetry | Cloud | `tracking/{ws}` KV |
| Installed skills | End-user machine | `~/.conxa/skill-packs/` |
| Platform sessions | End-user machine | `%APPDATA%/Conxa/cache/sessions/` (encrypted) |
| Session encryption keys | End-user machine | OS keychain (keytar) |

**Render disk is ephemeral** (free plan, wiped on idle or redeploy). Local disk is a fast-path cache; Postgres-backed KV is the source of truth, and handlers rehydrate on miss (`_ensure_skill_pack_on_disk`).
