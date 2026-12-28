# App Flow Document

> **Local-first change, 2026-12-05.** The per-company installer, the Conxa Execute app, the shared sync token and the outside-AI-app (MCP) hookup were removed. Computers receive workflows by signing in. Any older mention of those pieces below is history.

**Status:** Current as of 2026-08-08  
**Scope:** All major user flows across Build Studio, Conxa Cloud, and Runtime

---

## Table of Contents

1. [User Onboarding](#1-user-onboarding)
2. [Build Studio Login](#2-build-studio-login)
3. [Create a Workflow](#3-create-a-workflow)
3a. [Conversation-led workflow (Build Studio, 2026-10)](#3a-conversation-led-workflow-build-studio-2026-10)
4. [Group Page — Workflow Lifecycle Rail (Record, Compile, Review, Test)](#4-group-page--workflow-lifecycle-rail)
5. [Pipeline & Compilation](#5-pipeline--compilation)
6. [Workflow Editing (HumanEdit)](#6-workflow-editing-humanedit)
7. [Build Skill Package](#7-build-skill-package)
8. [Publish & Build Installer](#8-publish--build-installer)
10. [End-User Installation](#10-end-user-installation)
11. [Runtime Registration & First Sync](#11-runtime-registration--first-sync)
12. [MCP Skill Execution](#12-mcp-skill-execution)
13. [Execution with Recovery](#13-execution-with-recovery)
13a. [Scheduled Execution (Standalone Runner)](#12a-scheduled-execution-standalone-runner-prod-5)
14. [Skill Pack Update (Company Side)](#14-skill-pack-update-company-side)
15. [Skill Sync (Runtime Side)](#15-skill-sync-runtime-side)
16. [Runtime Self-Update](#16-runtime-self-update)
17. [Failure Recovery (End User)](#17-failure-recovery-end-user)
18. [Entitlement Gates (Trial, Machines, Distribution, BYOK)](#18-entitlement-gates-trial-machines-distribution-byok)

---

## 1. User Onboarding

```mermaid
flowchart TD
    A[Company signs up at www.conxa.in/dashboard] --> B[Clerk sign-up flow]
    B --> C{First-time login?}
    C -->|Yes| D[Download Build Studio installer]
    C -->|No| E[Record]
    D --> F[Run conxa-build-studio-setup.exe]
    F --> G[Build Studio launches]
    G --> H[First-run bootstrap starts]
    H --> I[Fetch deps-manifest from Cloud]
    I --> J[Download NSIS]
    I --> K[Download runtime-win.exe]
    I --> L[Install Playwright Chromium]
    J & K & L --> M[Bootstrap complete]
    M --> U{Update available?}
    U -->|Yes| V[Update Required screen blocks app]
    V --> W[User clicks Update now]
    W --> X[electron-updater downloads update]
    X --> Y[quitAndInstall — silent restart]
    U -->|No or check error| N[Build Studio login prompt]
    N --> O[User clicks Sign In]
    O --> P[Browser opens to Clerk]
    P --> Q[User authenticates]
    Q --> R[Token stored in OS keyring]
    R --> S[Build Studio shows Record]
```

**Notes:**
- Bootstrap (`services/bootstrap.py`) is idempotent. Re-running skips already-present dependencies.
- All downloads are SHA-256 verified against values from the cloud manifest.
- If on a corporate network, the bootstrap surfaces the exact URLs for IT whitelisting.
- The update check (step U) is fail-open: if GitHub Releases is unreachable, the app proceeds normally. Updates are mandatory — the app cannot advance past the Update Required screen without installing.
- On subsequent (non-first-time) launches the same gate applies: deps check is skipped (already installed), update check runs, then login or Workflow list.
- The Record page was removed (2026-08): the Workflow List (`/workflows`) is now the primary landing page. Its group cards drill into the Group Page (`/groups/:id`), which contains every recording/auth/compile/review/test control for that group's workflows inline — see §4. Root `/` redirects to `/workflows`; the old `/workflows/:id` per-workflow route (removed 2026-08-13) now redirects to the workflow's owning group.
- **Added 2026-08-22 — company domain step.** In the Cloud dashboard's own onboarding (`app/onboarding/`, "Clerk sign-up flow" step B above), Clerk's `<CreateOrganization>` now redirects to a new `/onboarding/company-domain` page before `/dashboard`, asking for the company's domain (used to name built installers, see `docs/Backend-Schema.md` §5.1c). Same free-text field, format-only validated as before — real ownership verification is still open, tracked as `TODO.md` PROD-6.

---

## 2. Build Studio Login

```mermaid
sequenceDiagram
    participant User
    participant Renderer as Build Studio Renderer
    participant Backend as Python Backend
    participant Clerk as clerk.conxa.in

    User->>Renderer: Click "Sign In"
    Renderer->>Backend: {type: "login"}
    Backend->>Backend: generate PKCE verifier+challenge
    Backend->>Backend: start HTTP server on port 52741
    Backend->>User: open system browser to Clerk authorize URL
    User->>Clerk: authenticate (email+password or OAuth)
    Clerk->>Backend: GET /cb?code=...&state=...
    Backend->>Clerk: POST /oauth/token (code + verifier)
    Clerk-->>Backend: access_token + refresh_token
    Backend->>Clerk: GET /oauth/userinfo
    Clerk-->>Backend: {sub, email, name, org_id}
    Backend->>Backend: store in OS keyring
    Backend-->>Renderer: {type: "result", result: {user_id, org_id, name, email}}
    Renderer->>Renderer: set auth state → show Record
```

**Refresh:** `auth_service.get_token()` checks expiry on every outbound API call. If within 60s of expiry, uses `refresh_token` to get a new `access_token` transparently.

---

### 1a. First-run welcome and practice tour (BUILD-79)

On a new computer, and after an update on one never asked, `/` opens `/welcome` until it is answered. Staff who only run get three cards (sign in to apps, run, schedule) and "Would you like a short tour?". People who build get the same question. Those who say yes pick one of four practice processes and a locked spotlight walks them: New workflow chat (filled in) → Send → sign in to the practice company (asked before recording, never Google) → record on the practice site → answer every question → test → Approve. Those who say no go to their usual tab (the builder's how-to-start page when nothing is built yet). While recording, the spotlight stays on the Recording card and the practice site draws blue notes in the browser that say what to click or type next; every other click does nothing, so every person records the same steps. Those identical recordings are compiled from stored model answers when they match the demo; a demo never asks a model (BUILD-118, BUILD-120). Replay: Settings → About. Progress is stored locally only.

**Chat in the guides (2026-12-28).** After **Approve**, the practice workflow is installed on this computer only and the guide goes on in the real Chat tab: **Send** (the request is already typed) → check the details → **Run now** → the job runs in the real browser (sign-in the first time) → the usual summary → **Finish tour**. Staff who only run pick one of the four demos and do the same Chat steps with a ready-made practice workflow.

## 3. Create a Workflow

```mermaid
flowchart LR
    A[User on Record] --> B[Click 'New Workflow']
    B --> C[Say its name, then who may run it]
    C --> D[Backend: cmd_create_workflow]
    D --> E[Create Workflow record in workflow_store]
    E --> F[Workflow ID assigned]
    F --> G[Workflow appears in list with status: needs_auth]
```

**Names.** A name is used by one workflow at a time. An archived one (by the person or the admin) does not hold it: the person who takes the name gets it, and the archived workflow is renamed "name (archived)".

**Data created:** `Workflow` model with `status="needs_auth"`, `auth=null`, `workflows=[]`.  
**Storage:** `data/workflows/{id}/workflow.json`

---

## 3a. Conversation-led workflow (Build Studio, 2026-10)

Each workflow has one continuous conversation (`/w/<id>`); the group page and Human Edit remain as places to work, but the thread is where the person is told what happened and what to do next. Source: `docs/Build-Studio-Conversation-Plan.md`; mockups: `docs/artifacts/build-studio-redesign/`.

```mermaid
flowchart LR
    N[New workflow chat<br/>name · group] --> S{App signed in<br/>for the group?}
    S -- no --> SI[Sign-in card<br/>browser panel]
    S -- yes --> R
    SI --> R[Recording card<br/>live rows · Pause · Changes each run?]
    R -- Finish --> C[Compile card<br/>real stages · queued · out of credits]
    R -- Discard / browser closed --> R2[Record again · Save N actions]
    C --> U[Understanding check<br/>task vs. recording · values that change each run]
    U --> Q[Clarify questions<br/>one at a time, up to 5 · Every question must be answered (no skip; the typed box is a third option: words that clearly name an option apply it, otherwise Studio turns the wish into a change card and the question closes only once that change is applied; unusable or unsafe wishes leave it open with a reason) and the open one is pinned above the composer. Test, Approve and Publish wait until every asked question is answered, and until any proposed chat change is applied or dismissed]
    Q --> SUM[Summary card]
    SUM --> T[Test inputs]
    SUM --> E[Human Edit<br/>Test changes]
    E --> T
    T --> TR[Test running<br/>guard pauses before steps that can't be undone; a watched released run asks the same way]
    TR -- sign-in expired --> SX[Paused: sign in again, test again]
    TR -- failed to find an element, and an input looks wrong --> IC[Ask: is this value right?<br/>input_check question]
    IC -- value was wrong --> T
    IC -- value is right --> AF
    TR -- failed --> AF[Find the cause<br/>explains why, proposes one fix]
    AF -- you press Apply, or type your own fix --> TR
    AF -- no fix I am sure about --> E
    TR -- stopped on purpose at a popup it has no answer for --> N[One card says so in plain words<br/>no guess, no model call]
    N -- you tell Conxa in chat, or fix it in Human Edit --> E
    TR -- passed --> A[Approve<br/>never publishes]
    A --> P[Publish page]
```

**A tour or notice the person closed while recording.** When the build thinks a click only closes a one-time tour, welcome notice or banner ("Skip tour", "Got it"), it asks "Does this appear every time, or only sometimes?". "Only sometimes" makes that step optional (skipped when it is not there); "Every time" keeps it as a normal step. The build only suggests; the answer is the decision, and it is a question like any other (it must be answered before test and approve).

**Where the workflow starts.** When the recording begins with getting to the app and signing in, those clicks are left out without asking: each run opens the first page after sign-in with the saved sign-in, and the chat says how many clicks are not repeated. Nothing about signing in is ever asked; a run that meets a sign-in page stops and asks for the sign-in then.

**Signing in while recording.** A site the person signs in to is added to the group and its sign-in is kept for building and testing only; a run asks for its own. When the recording stops, Conxa learns how to tell that each such site is signed in, from the sign-in page and then from the first page reached after it, with no extra click. An app already in the group with no check learns one the same way when the recording visits its website; after a failed try it waits for the next sign-in.

**When a recorded popup is a decision (outcome forks).** If the recording contained a popup that asked the person to choose ("file already exists: Replace / Keep both / Cancel"), Clarify asks one extra question per such popup — what should the workflow do when it appears: run one of its buttons every time, let the person running it choose each time (adds a setting), pause and ask, or stop. Choosing a risky button there is what authorises it to run unattended; until the question is answered a risky recorded choice pauses and asks. After the questions an optional card offers to **record the case where the popup does not appear**: a second, short recording is compared with the first by rule (no compile, no credit); the first recording and the author's answers are never touched. At run time the workflow looks for the popup for a few seconds, does what the policy says, and a popup it has never seen pauses and asks the person with only the buttons actually on screen. In a Build Studio test the question appears on the test card; only a person answers it. See TRD §11.4.

**How the questions are chosen (BUILD-65).** There is one list of questions, not two. Each one names what it settles (a value that may change, a popup, a step that cannot be undone, what "done" means) and which recorded action it is about, so the same thing is never asked twice and a question whose every answer changes nothing is not asked. With scoring on, things the harness is sure about are not questions: they appear under "Left as the compiler had it" in the summary and come back on "ask me". Everything it does ask must be answered; nothing is deferred to a later test. A decision popup and a step that cannot be undone always ask. After an answer changes the workflow, any question that change newly makes possible is asked straight away. Words typed to a question before the build are passed to the chat once the summary is shown, so they can become a change you can Apply or Undo. See TRD §11.

**The same entry made several times (2026-11-16).** When a recording fills in the same form several times in a row with different details (five records added one after another), the first question after the build is "You entered 5 items the same way, each with a different last name, email, … Each time this runs, should it enter a list it is given?". **Yes** turns the copies into one repeated step over a list that starts with the recorded rows; whoever runs it can change the list (the test card takes it as one row per line). Details typed the same every time stay fixed. **No** keeps every recorded value exactly as it was. Code finds the repeat and does the rewrite; the model only words the question. A repeated step that cannot be undone is approved once, before the list starts, if the person asks for approval, because nothing can stop between rows. See TRD §11.2.

**Where the browser is:** tests, recording and sign-in all draw into Studio's own browser panel on the right (BUILD-46, TRD §4.7a). After "Create and start recording" the panel docks in ("Getting ready"), shows the sign-in page first for every group app that is unconnected or whose saved sign-in has expired (amber edge, "Not recorded"). Studio notices the person is signed in by itself — once the sign-in tab leaves the login page it runs the same confirmation the **I'm signed in** button does — and carries on to the next app or the recording; the button and Cancel stay as the fallback. A cancelled sign-in never touches the app's saved one. Then it records (red edge, timer, Pause / Discard / **Finish and save**). Site-opened tabs appear as tabs in the panel; **Widen** folds the conversation to a rail. Finishing closes the panel and the inspector returns. Without the panel (or from a dialog that has nowhere to draw it) the old separate Chromium window is used. **What stays the same:** compiling and testing run on this computer; the cloud is used for the model proxy, credits and publishing. **Who decides:** the person approves; edits revoke approval; no step that can't be undone runs in a test unless a person allows it; Clarify answers and auto-fix changes go through the same gated edit commands as Human Edit. **When something is unavailable:** offline pauses compile/chat/publish, a stopped engine shows a restart notice, an expired sign-in pauses the test instead of failing it (see TRD §7.4b).

---

**Watching the recording (Engine v2 C2).** After Finish the "watching" card shows the video analysis. If the video
service is slow or down it does not stop with a button: the card says "Waiting for the video service. Next try 10:14. You
can close Studio.", compile and test stay blocked, and the same cloud job is polled again on a timer (up to 24 hours).
Closing and reopening Studio resumes it without uploading the video again. Only quota, trial, sign-in and unreadable-video
failures stop the card, with Retry and Record again.

## 4. Group Page — Workflow Lifecycle Rail

The Group Page (`/groups/:groupId`) is the primary interface for recording and managing every workflow in a group — there is no separate per-workflow page (removed 2026-08-13; see `docs/UI-UX-Brief.md` §2.3a). Each workflow's row carries a five-node `WorkflowStageRail` — Record → Compile → Review → Test → Ready to Package — where each node is the action for that stage, gated on the previous one's completion. New workflow checks only the group's Google sign-in (owner, 2026-12-22): if it is missing or expired it says "Sign in to Google first" and opens the group page, which starts that sign-in; a group with no Google app is not stopped. Any other application of the group that is missing or expired does not stop a recording: the person signs in to it inside the recording browser, and when they finish, that sign-in is kept for the app (Conxa also says in the chat if an app the workflow used is still not signed in, and that a test or run will ask for it first). When a recording stops, before any AI call, a sign-in to an app the group lacks shows "Please sign in inside the group"; OK opens the group page with that app's name and login address filled in, and the workflow carries on once the group is signed in. A person whose email is on no company sees "Your email is not on a company yet". Since 2026-12-07 the admin makes, renames and deletes groups on the website; the app pulls them and never creates or renames one.

### 4.1 Authentication is set up once per group, not per workflow

As of the Workflow Groups change (see `docs/TRD.md` §5.3), a workflow no longer records its own login — it inherits its group's app sessions. The same Group Page that hosts the workflow rows also hosts the group's own Applications panel (add/edit/remove apps, connect sessions); a workflow's Record node stays disabled with an explanatory tooltip until every app in its group is authenticated.

```mermaid
flowchart TD
    A[Group has apps with missing/expired sessions] --> B["Group page shows 'Connect' per app"]
    B --> C[User clicks Connect on an app]
    C --> D[Backend: cmd_start_group_app_auth]
    D --> E[Playwright launches Chromium at app.login_url]
    E --> F[User logs into the target website]
    F --> G["reached_wait_url is a passive hint only — the browser stays open"]
    G --> H[User clicks Done — the ONLY thing that ends the session]
    H --> I[Backend: cmd_finish_group_app_auth]
    I --> J["learn_auth observes LIVE / OUT / RELOAD, then self-tests the result"]
    J --> K{Self-test passed?}
    K -->|No| L["Window stays open — 'not confirmed yet, keep signing in' (or Save anyway: your word counts until a check finds you signed out)"]
    L --> H
    K -->|Yes| M[storageState + auth_definition saved to data/groups/group_id/auth/app_id.json]
    M --> N[Every workflow in the group flips to status=ready once all its apps are authenticated]
    N --> O{More unauthenticated apps in the group?}
    O -->|Yes| B
    O -->|No| P[Group ready — every workflow in it can record/run immediately]
```

**Key invariant:** each app's captured session lives at `data/groups/{group_id}/auth/{app_id}.json`. It is NEVER copied into the skill pack build output.

**Learning the sign-in signals (P0: Application Authentication Recording, 2026-09-25).** Step J above — `RecordingSession.learn_auth` — observes the app's `login_url` three ways (signed in, a fresh cookie-less context, and the just-saved session reloaded fresh) and keeps only the signals that differ between "signed in" and "genuinely signed out." That learned definition is what the runtime later evaluates directly, instead of guessing from a generic page-shape heuristic — see `docs/TRD.md` §5.3 ("Learned per-app authentication definitions") for the full mechanism, the definition's shape, and how a failed self-test surfaces in the wizard.

### 4.1a Recording a workflow starts pre-authenticated to every app in its group

`cmd_start_recording` merges every authenticated app's storageState in the workflow's group into one seeded Playwright context (`conxa_core.storage.storage_state.merge_storage_states`) before opening the recorder — so a recording that crosses several of the group's apps starts signed in to all of them, with no per-site login step during the recording itself. Only the group's Google sign-in has to be ready before recording can start (owner, 2026-12-22; `session.py::google_needing_sign_in`, probed when not checked in the last 10 minutes; a group with no Google app has no gate, and a start page that lands on Google's sign-in page is refused). Every other app — even the one the start address is on — is signed in to inside the recording when it is missing or expired: a start page that lands on that app's sign-in page marks it expired and opens anyway, the steps on the sign-in pages are dropped as before, and at Finish `recorded_sign_ins.add_and_learn` keeps the sign-in for that app only when the person got past its sign-in page (the old cookies of an expired app are never taken as a new sign-in). Nothing is copied into the run bucket: the first run asks for the sign-in (§4.1b), and the chat says so. The runtime is stricter and gates every run on the whole group — §4.1b below.

Recording no longer discards what happens to the session while it's open: it autosaves into the same merged file it was seeded from, and when the recording stops (or is cancelled), each app's slice of that file — cookies and local storage the app already owned, nothing a sibling app in the same group picked up — gets written back to that app's own saved session. Signing in once now actually holds: routine cookie rotation, a refreshed token, or the user re-authenticating mid-recording because the seeded session had gone stale all stick, instead of being thrown away the moment the recording window closes.

### 4.1b Testing/running a workflow needs every app in its group signed in — and never fails mid-run for a gap recording papered over

A workflow runs only when **every** app in its group is signed in (`docs/TRD.md` §5.3 "A group is the unit of sign-in", AUTH-14) — there is no per-workflow subset, so a compiled skill carries no `required_apps`. Recording holds the same rule (AUTH-16): before the recording browser opens, every app in the group must be connected and its saved sign-in must pass a check. Any app that is missing or expired gets its own sign-in step first, so a missing sign-in is never discovered halfway through a recording. Pre-flight validates every app's saved session (a recent check is remembered for a few hours), seeds the browser from all of them, and if more than one needs signing in, every login window opens together with one message naming all of them, rather than one window per run attempt. Build Studio's Run Test also refuses to run a pack built before the group's sign-in setup last changed (an app re-Connected under a new id, a sign-in definition learned) — rebuild the skill package first (`sign_in_setup_stale`, AUTH-15).

**A person's run that needs a sign-in, and the author's "confirm before" step.** The run card says "Waiting for you: sign in to <App>…" and Stop ends the wait at once. A "confirm before" step the author added asks the person "Go ahead?" in the run card (`computer_runtime.run_workflow`); yes continues past it and the step after it, no stops the run. Scheduled, list and unattended runs still stop cleanly. Saved files are copied into `Downloads/Conxa/<workflow>` and a list's results file straight into `Downloads`; a file already there is never replaced (the new one gets " (2)"). Conxa's own folder under `.conxa` keeps the originals: saved files in their run folder (deleted after 7 days), list results beside the list's journal. A click that closes a pop-up or banner ("Not now", "Close") gets the question "Should it be skipped when that is not there?" at Clarify (`clarify.is_dismiss_click`).

A session that expires **mid-run** normally fails the run outright and asks the person to call the skill again — re-authentication happens on that next call's own pre-flight check. An app whose sign-in was learned (has a saved `auth_definition`) is the one exception: the run instead opens a sign-in window automatically and resumes itself once the person finishes signing in, with no second call needed. See `docs/TRD.md` §5.3 ("Mid-run expiry now auto-retries").

### 4.2 Record a Workflow (inline action)

```mermaid
flowchart TD
    A["Group page, workflow row, group auth ready"] --> B["Record rail node is enabled (also for re-record when a recording already exists)"]
    B --> C[User clicks the Record node — a recording already exists triggers a re-record confirm first]
    C --> D[Backend: cmd_start_recording with workflow_id + auth_mode=false]
    D --> E[Load auth session from auth/auth.json]
    E --> F[Playwright launches with storageState]
    F --> G[Navigate to workflow.protected_url]
    G --> H[bridge.js injected into all frames]
    H --> I[User performs workflow steps in browser]
    I --> J[Events captured: click, fill, select, navigate, etc.]
    J --> K[User closes the browser, clicks 'Save Workflow Now']
    K --> L[Backend: cmd_stop_recording]
    L --> L2[Playwright context closes; each tab's recording.webm/recording-tab_N.webm renamed into place]
    L2 --> M[Events saved to sessions/session_id/events.jsonl]
    M --> N[Workflow updated with status=recorded]
    N --> O[Recording dialog closes, the row's rail advances to an enabled Compile node]
```

**Re-recording a workflow** is allowed at any time: clicking the already-recorded row's Record node opens a confirm ("your previous recording will be backed up"), and `cmd_start_recording` copies the previous session's folder (`data/sessions/<old-session-id>/` — events, screenshots, snapshots) to `data/backups/recordings/<workflow-id>/<timestamp>-<old-session-id>/` before the new recording replaces it. The copy is additive — the original session directory stays in place, because compiled skill packages and editor state may still reference blobs under it. The new session becomes the workflow's single active recording (`workflow.session_id`), so compile, recompile, and tests all use the latest take automatically. A failed backup never blocks a re-record.

**Event types captured by bridge.js:**
`click`, `dblclick`, `right_click`, `type`, `fill`, `focus`, `select`, `select_option`, `set_checkbox`, `set_radio`, `date_pick`, `drag_drop`, `keyboard_shortcut`, `upload`, `navigate`, `scroll`.
`tab_open`/`tab_switch`/`popup`/`frame_enter`/`frame_exit` come from the compiler/session, not the bridge. `dialog_accept`/`dialog_dismiss` come from Playwright's `page.on("dialog", ...)` in `session.py` (see below); `dialog_appeared` is declared but never produced.

**A native `alert`/`confirm`/`prompt` pauses the recording.** Chromium still shows the real dialog, but the recorder holds it open (never auto-answers it) and a Studio modal — pinned in front of the browser so it's never hidden behind it — shows the same message and asks for the answer (OK/Cancel, plus a text box for a prompt) the human would have given the real browser. Their answer is what gets recorded, replayed, and used to close the real dialog; a prompt's typed answer becomes a named input on the compiled skill so it can be answered differently at run time. Because the real dialog closes while its window is in the background, the browser window is briefly brought back to the front right after to clear any stale leftover image — never minimized. (Recording in Studio's own panel, the page is simply hidden while the Studio modal is open and comes back when it closes.) A dialog left unanswered for 2 minutes is auto-accepted so it can never freeze a recording.

Stop-recording no longer waits on video frame extraction — it only renames Playwright's raw `.webm`
files into place and returns. Frame extraction (for vision anchors) now runs at compile time, see §5.

**Recording across multiple tabs** works whether the site opens the new tab (a link or button
that opens `target="_blank"`) or the user does (Ctrl+T): every tab the browser context opens is
captured, not just the first. Open a new tab, do work there, switch back to the original tab and
keep going — all of it is recorded, in order, with each event tagged to the tab it happened on.
Compiling inserts a small marker step ("switched to a new tab" / "switched back to tab 1") at
each crossing, and at replay time the runtime follows the same tabs the recording did — waiting
for a tab the site is expected to open, or opening one itself for a tab the user opened manually.
A file downloaded in one tab can also be picked up and uploaded again in a later tab, in the same
run, with no extra step required. See `docs/TRD.md` §6.4, §7.1, §9.2.

**Recording a file upload** works exactly like any other step from the user's point of view: click the
page's upload control, pick a file, done — except the dialog that opens is the Studio's own, not
Chromium's native one, and it opens already pointed at the folder the most recent download landed
in (or its extracted folder, for a downloaded zip). Three earlier attempts to make Chromium's own
picker remember that folder never worked reliably, so recording now intercepts the picker request
and shows its own dialog instead — see `docs/TRD.md` §7.1. What gets recorded is the file's *name*,
never its path (browsers do not expose paths), so the compiled skill turns the upload into a required
`file_path` input the calling agent must supply at run time. See `docs/TRD.md` §9.4.

---

## 5. Pipeline & Compilation

```mermaid
flowchart TD
    A[User selects workflow, clicks Compile] --> B[Backend: cmd_compile]
    B --> C[Install LLM proxy router]
    C --> C2[Extract video frames from recording.webm]
    C2 --> D[Load raw events from events.jsonl]
    D --> E[pipeline/normalize.py]
    E --> F[pipeline/dedupe.py]
    F --> G[pipeline/enrich.py]
    G --> H[Normalized event list]
    H --> I[compiler/build.py: compile_skill_package]
    
    I --> J[workflow_intent: one text call for the whole workflow]
    J --> K[For each step:]
    K --> L[IdentityBundle: deterministic selectors]
    L --> N[validation_planner: Assertion list]
    N --> O[recovery_policy: RecoveryBlock]
    O --> P[confidence/layered: confidence score]
    P --> Q{More steps?}
    Q -->|Yes| K
    Q -->|No| R[Assemble SkillPackage]
    R --> S[Save to data/skills/skill_id/skill.json]
    S --> T[Update WorkflowWorkflow: status=compiled, skill_id set]
    T --> U[Compile complete — step count shown to user]
```

**Frame extraction (step C2):** runs once per compile against `recording.webm`, cutting 5 PNGs per
recorded event (`before_far/near`, `at`, `after_near/far`) via ffmpeg for the compiler's vision-anchor
step. It is idempotent — a frame already on disk from a prior compile attempt is not re-cut — and
isolated per event, so one event's extraction failure (e.g. a slow/timed-out ffmpeg call) does not cost
any other event its frames. A failed event falls back to deterministic, DOM-derived anchors instead of
vision-model anchors for that step only (`Vision anchors fell back for step N` in the compile log);
primary element selection is unaffected, since the `IdentityBundle` never reads vision output. Recompile
re-attempts only the events still missing frames.

**Fresh compile quota:** Before local compile starts, Build Studio reserves 1 compile credit through `POST /api/v1/usage/compile/reserve`. The reservation is committed before the first LLM-assisted pipeline/compiler stage. If compile fails before commit, Build Studio releases the reservation; after commit, the credit remains consumed.

**Recompile quota:** Existing workflows with `skill_id` skip compile-credit reservation. Their proxied LLM calls use `usage_class="human_edit"` and draw from the monthly Human Edit pool.

**LLM calls** route through `conxa_core.llm.get_router()`, which is replaced at compile time with `LLMProxyClient` forwarding to `POST /api/v1/llm/proxy/{text,vision}` with `usage_class` set to `compile` or `human_edit`.

**Real-time events** stream from backend to renderer during compilation:
- `pipeline_start`, `pipeline_done`
- `compile_step` with `step` and `status` fields
- `compiler_start`, `compiler_done`
- `api_call` — each LLM call
- `compile_error` — on failure

---

## 6. Workflow Editing (HumanEdit)

```mermaid
flowchart TD
    A[Compiled workflow in Build Studio] --> B[User opens HumanEdit screen]
    B --> C[Load workflow via cmd_get_workflow]
    C --> D[Render step list with thumbnails]
    D --> E{User action}
    E --> F[Edit step field] --> G[cmd_patch_step → update + revalidate]
    E --> H[Reorder steps] --> I[cmd_reorder_steps]
    E --> J[Insert step] --> K[cmd_insert_step]
    E --> L[Delete step] --> M[cmd_delete_step]
    E --> N[Update input variables] --> O[cmd_update_workflow_inputs]
    E --> P[Replace literal with variable] --> Q[cmd_replace_literals]
    E --> U1[Add/remove/reorder if_present body step] --> U2[cmd_insert_branch_step / cmd_delete_branch_step / cmd_reorder_branch_steps]
    E --> U3[Edit nested branch-body step field] --> U4[cmd_patch_step with path='branch.steps N ']
    E --> U5["Answer 'Optional popup?' in the review-questions dialog"] --> U6[cmd_confirm_optional_interstitial → step becomes try_dismiss branch]
    E --> V[Sign off workflow] --> W[cmd_sign_off_workflow → signed_off=true, edited_at=now]
    W --> Z[Auto-invoke skill_package_builder.build_skill_package, only_workflow_id=this workflow — see §7] --> AA[Return built=true; only this workflow's skill built — a sibling workflow that isn't compiled/edited yet is never required or touched]
```

**Patch gate:** Each edit increments the skill version. `revalidate_step()` checks that selector and intent remain coherent after the patch.

**Three-tier review surface (2026-07-10 redesign):** the workflow list, per-step panel, and a new
Diagnostics dialog now separate what an *approver* needs to see (branch-body sub-steps, safety
badges, a workflow-level compile-health banner, the compiled "Workflow plan" tool pane showing
`intent_graph`) from what a *skill engineer* needs (a per-step "Reliability" section: recovery
behavior, element fingerprint, current identity signals) from what *support* needs (integrity
hashes, LLM router stats). All of it is read-only projection through the existing
`cmd_get_workflow`/`_skill_response` chokepoint — see `docs/Implementation-Plan.md` §1.11 and
`research-analysis/Human-Edit-vs-Skill-Package.md` for the full audit and design rationale.

**Branch-step authoring:** `if_present`/`try_dismiss`/`wait_for_one_of` (§10.7 of `docs/TRD.md`)
are now insertable from the Add-action menu. `if_present`'s nested body gets a dedicated editor
(add/remove/reorder + per-step field edits via the new `path`-addressed `cmd_patch_step`); nested
steps cannot patch `recovery`/`validation` since branch bodies are best-effort and never enter
recovery. `try_dismiss`/`wait_for_one_of` show read-only summary badges only — no authoring UI
for their candidate/option lists yet.

**Agent step authoring (Engine v2 C4; Browser-Use style, 2026-11-06):** `agent_span` (§11.7 of `docs/TRD.md`) is
insertable from the Add-action menu. It replaces the old AI Review step. It has no selector to pick and no
post-condition to assert, so its config block replaces the usual selector/Validation panels: the generic Value field
(labelled "What the agent should get done"), the actions the agent may use (click, type, pick, scroll, press a key, go
to an address, go back, open / switch / close a tab), an optional "goal is reached when" check, a budget (most actions,
give up after N seconds), and an optional **answer**: a preset (a person says yes first; yes or no with a reason; a piece
of text; one choice from a list; custom JSON), the name later steps use, files to show, and what to do if no usable
answer arrives. Untick every action to make it a plain question. The agent sees the page, the steps already done and
those still to come, and can go to any address, so the editor says plainly that it needs an agent (cannot be scheduled)
and that the agent must ask the person before pressing anything that sends, pays, deletes or publishes. Testing one in
Build Studio: with "let AI answer" on, the sandbox's own model works through it (metered); a "person says yes first"
question and any "allow this button?" request go to the tester, never to the model; with it off the test stops at the
step. Old workflows that still hold an AI Review step must be re-created as a question span and rebuilt.

**Hand-over step authoring (EXEC-21, hand-over shape, 2026-09-15):** `handover` (§10.10 of
`docs/TRD.md`) is the agent step's human sibling in the Add-action menu — same "no selector, no
Validation panel" shape, but the generic Value field (labelled "Message shown to the person" here,
rather than an output binding name) is the message a person sees on the pause banner, since that's
the one thing every hand-over must have and it's the field every action-kind editor already
renders. On-failure is narrower than the agent step's (abort / continue — no "use a default", since a
hand-over produces no answer value). Testing one in the Build Studio requires an actual person: the
sandbox forces a visible browser and shows the same in-page banner a production run would, and the
tester clicks it themselves to resume — there is no cloud-proxy stand-in the way the agent step's
sandbox answerer provides, because nothing but a person can do what a hand-over step exists for.

**"Treat as optional?" suggestion (recording-next-steps.md Priority 2, 2026-07-10):** the recorder
now observes (never probes) whether a step's target sat inside what looked like an optional
interstitial — a dialog or cookie/consent banner — during recording, and flags it advisory-only;
the step still compiles and executes as a normal required step regardless. When flagged, Human Edit
asks an unskippable "Optional popup?" question in `ReviewQuestionsDialog.tsx` (the same dialog that
asks the for-each loop questions). Answering Yes
calls `cmd_confirm_optional_interstitial`, which rewrites the step into a real `try_dismiss` branch
(candidates seeded from the step's own recorded selector plus the recorder's observed container) —
the same executor path `try_dismiss` steps already use (§10.7 of `docs/TRD.md`). This is the only
way a branch step gets created from a live recording without hand-editing JSON: the compiler never
converts a flagged step on its own, honoring "branch steps compile only from observed states +
human confirmation."

**Once, sometimes, every time (owner, 2026-12-26).** While building, Conxa asks how often a recorded popup should happen, and
the same for a click the AI was unsure about. Questions of one kind come as one card with a row per step ("Which of these
steps can’t be undone?" with the doubtful ones ticked), and a plain typed answer in chat gives the same result; an unclear one
leaves the card open. During a watched run, a popup that was not recorded is asked about, or the person deals with it on the
page and presses Done; Conxa then asks how often that should happen and repeats it on this computer. The admin gets it as a
waiting version, unless something was typed by hand or the steps only make sense with what the page showed; those stay on
this computer. If Conxa could not remember what was done, it says so. Nobody watching and no saved answer: the run stops and names the popup.

**Auto-build on sign-off (2026-07 workflow redesign, Phase 1):** sign-off no longer just flips a flag. `cmd_sign_off_workflow` re-checks, after persisting `signed_off`/`edited_at`, whether every workflow belonging to the workflow is compiled and signed off — the same condition `workflow_builder.build_workflow` already gates on (§8). If so, it calls `build_workflow` itself, so the package exists the moment the gate is satisfied instead of requiring a separate visit to a build page (there is no such page anymore — see §8). The gate itself is unchanged; this only moves *when* the already-existing build call happens to fire.

Deterministic Human Edit actions are available without quota: patch, reorder, delete, input edits, validation edits, sign-off, and editing a step's selectors and validation by hand. LLM-assisted actions such as selector regeneration (the 1-click fix), visual re-anchor, semantic repair, and raw-recording recompile require remaining Human Edit pool.

**Human Review Copilot (BUILD-26, 2026-09-10):** Human Edit gains a conversation. A floating
launcher (bottom-right by default, freely draggable anywhere on screen, position persisted)
opens a chat card without leaving the step list — deliberately not the Tools rail, which opens
as a shared modal and would hide the step being discussed. A "new session" button archives the
outgoing conversation to disk (`copilot_sessions.jsonl`, §5.10a of `docs/Backend-Schema.md`)
before clearing it, so switching topics never silently loses the prior thread. A reviewer types
a question ("why did step 3 fail?",
"give me a better assertion for step 5") and the copilot answers grounded in real evidence: the
compile report, the recovery cascade's own log of what it tried, a live element inventory, and —
when the most recent Studio test run failed — the screenshot taken at that moment. It may propose
a change as an accept/reject diff (never applying anything itself), restricted to a step's
`value`/`input_binding`/`intent`/`semantic_description`/`validation.assertions` — never a
selector, same boundary as every other LLM path in this product. Accepting one runs through the
exact same `cmd_patch_step` a manual edit uses (its own undo entry, its own quota draw from the
Human Edit pool); rejecting logs the decision without touching the compiled skill. Switching to a
different step while a proposal is pending prompts a "you'll lose this" confirmation — discarding one this way still counts as a
rejection, not a silent drop. See `docs/UI-UX-Brief.md` §2.7 and `docs/TRD.md` §7.4.

**Verify fix (BUILD-26 stage e, 2026-09-10):** after accepting a proposal, a **Verify fix** button
appears — clicking it first shows a count of the workflow's non-reversible steps ("this run
performs N steps that commit or destroy data") with **Run anyway** / **Cancel**; nothing runs
against the real system until the reviewer clicks through that confirmation. Confirming rebuilds
the skill package and retests the workflow, streaming the same progress lines a manual Run Test
does into the chat, then shows a verdict: **Fixed** (the retest passed), **Still failing** (the
same step still fails), or **Progressed** (a different step now fails). A reviewer-initiated
cancel mid-retest shows no verdict at all — it is neither a pass nor a failure worth recording.

**Overlay-aware proposals (BUILD-26 stage f, 2026-09-10):** when a Studio test run hits an
unexpected overlay (a popup, a banner) that blocks a step — whether or not it ultimately recovers
— the runtime remembers what it saw. A reviewer can then ask "add a condition for that popup" and
the copilot proposes inserting a conditional branch (dismiss it, or check for it before a step)
built from that actual observation — never a guessed selector. The proposal renders the same
accept/reject diff as any other, just describing an inserted step instead of a field change.

---

## 7. Build Skill Package

**Trigger (revised 2026-08, re-scoped 2026-08-19):** there is no longer a "Build Skill Package" page or button. `cmd_build_skill_package` (and the `skill_package_builder.build_skill_package` call it wraps) fires automatically the moment sign-off's gate check passes for **that one workflow** — a sibling workflow that isn't compiled/edited yet is never required or touched — or manually via the Inspector drawer's "Rebuild package" action (also single-workflow scoped) or the Publish page's per-skill "Rebuild" action. 1 Workflow = 1 Skill = 1 Skill Package = 1 independent version history = 1 independent release: `build_skill_package(workspace_id, only_workflow_id=...)` compiles just that workflow into its own subtree of the shared local package directory, merging into (never replacing) whatever sibling skills were already built there. An explicit full-workspace rebuild (`only_workflow_id=None`) still exists as a maintenance action but is no longer the path sign-off or Publish use.

```mermaid
flowchart TD
    A[Sign-off completes for one workflow, or user rebuilds that one skill from the Inspector/Publish page] --> B[Backend: cmd_build_skill_package, skill_slug=this workflow]
    B --> C[Read only this ONE compiled + signed-off workflow]
    C --> D[skill_package_builder.build_skill_package, only_workflow_id=this workflow]
    D --> E["Create/reuse output/{workspace_dir_slug}-skill-package/ folder"]
    E --> F[Merge this workflow's entry into skill_package.json — sibling skills' entries untouched]
    E --> I["Write {skill_slug}/execution.json, recovery.json, inputs.json"]
    I --> M["Copy to data/skill-packs/{workspace_dir_slug}/{group_id}/{skill_slug}/ — sibling skills' directories untouched"]
    M --> N[Merge skills/skill_groups into pack.json — union, not replace]
    N --> O[Skill package build record saved]
    O --> P[Build complete — this skill ready to publish]
```

**Security check:** Build output directory is scanned for `auth.json`. If found, the build is **refused** with `auth_file_in_build_input` error.

---

## 8. Publish

> **Update 2026-12 (two-tab shell):** there is no Publish page or step for authors. Approving a passing test signs the workflow off and sends it to the admin as the next version automatically (`flow_approve` returns `submitted`, `version`); if the send fails it is retried after the next sync. The admin still releases. The text below describes the older Publish page and the underlying submit it now calls.

**Publish is the primary, mandatory release action — and publishing is not
the same as deploying.** Build Studio only ever gets a version to Conxa
Cloud as an immutable, versioned artifact; a Cloud admin's explicit
Release/Deploy action is what actually activates it and starts customer
machines receiving it. Build Installer is a secondary, optional action for
distributing an already-published skill package as a standalone `.exe`.

```mermaid
flowchart LR
    subgraph Studio["Build Studio (BUILD/PUBLISH plane)"]
        S1[Workflow] --> S2[Compile] --> S3[Test] --> S4[Publish]
    end
    subgraph Cloud["Conxa Cloud (RELEASE/DEPLOYMENT control plane)"]
        C1["Ready for Release"] --> C2[Review: diff, test status, artifact] --> C3["Release / Deploy"] --> C4["Desired Version"]
    end
    subgraph Runtime["Runtime (customer machine)"]
        R1[Sync] --> R2[Verify] --> R3[Install] --> R4[Execute] --> R5["Report Status"]
    end
    S4 --> C1
    C4 --> R1
```

### 8.1 Publish Skill Package (Build Studio, Primary)

The Publish page is scoped to ONE selected skill (workflow) via a skill
picker: release candidate → what will change (deterministic diff against
that skill's own previous version) → version + release notes → publish. Every
skill has its own independent version number (a brand-new skill's first
publish is v1.0.0, no previous-version requirement) and its own publish/test
gate — publishing "Create a Lead" never requires, checks, or touches "Update
Opportunity," even if "Update Opportunity" is failing its tests. Full
mechanism in `docs/TRD.md` §5.5; API contracts in `docs/Backend-Schema.md`
§5.1d.

If the selected skill hasn't passed its test, the Publish page offers **Run test** inline (step 1) — the same test runner as the Group Page — and keeps the release form locked until it passes.

```mermaid
flowchart TD
    A[Skill package built; user visits Publish, picks a skill] --> A2["Studio previews: proposed version, diff vs. THIS skill's current stable, artifact hash"]
    A2 --> B[User enters version + release notes + clicks Publish]
    B --> C[Backend: cmd_publish_skill_pack, skill_slug=selected skill]
    C --> D["Read only this skill's own files from data/skill-packs/{workspace_dir_slug}/{group_id}/{skill_slug}/"]
    D --> E["POST .../skills/{skill_slug}/skill-packs/upload to Cloud"]
    E --> F{Cloud: duplicate version or unchanged artifact — checked against THIS skill's own history?}
    F -->|Yes| F2[409 — reject, Studio shows why, Publish button stays enabled to retry]
    F -->|No| G["Cloud: write this skill's own immutable per-version snapshot"]
    G --> H["Cloud: version-history row status=ready; register this skill+group in Cloud's Groups/Workflows index"]
    H --> I["Cloud: return {tracking_token, sync_url, version} — the stable channel is NOT moved"]
    I --> J[Rewrite local pack.json with tracking + sync_endpoint]
    J --> K["Studio shows a bare confirmation: 'v{version} is Ready for Release in Conxa Cloud' — no deployment/audit UI rendered here"]
```

A failed publish (step F2, or a failure inside G-H) never creates a "ready"
row — the UI states plainly that nothing was uploaded and what version failed.
Because every step above is scoped to one skill, a failed publish (or a
failing test gate) for one skill never blocks, retests, or republishes any
other skill. Build Studio never renders release history, deployment status,
or an audit log — those, along with Release/Deploy and Rollback, are
Cloud-only (§8.1a).

### 8.1a Release, Deploy, Rollback, and Deployment/Audit — Conxa Cloud (Primary)

Everything downstream of "uploaded to Cloud" lives in the Cloud dashboard
under Skill Packages → Group → Workflow, never in Build Studio:

- **Ready for Release**: every "ready" version for the selected workflow,
  each with its diff against the previous release, its test status
  (`tests_passed`, reported by Build Studio at publish time), and its
  artifact hash.
- **Release / Deploy**: a Cloud admin picks a "ready" version and confirms
  (current stable, target, effect shown explicitly). This is the *only*
  action anywhere in the product that moves a skill's stable channel forward
  — it refreshes that skill's files in the mutable mirror runtimes actually
  sync from, records its `component_versions` entry, and flips the version
  row to "published." Admin/owner only, enforced server-side
  (`require_admin`), same gate as publish and rollback.
- **Rollback**: from Release History, an admin/owner picks a previous
  *already-published* version of the same skill and confirms. No artifact is
  rebuilt or re-uploaded — that skill's stable channel pointer moves back to
  the already-immutable snapshot, and only that skill's files in the mutable
  mirror plus its own `component_versions` entry are refreshed from it; no
  other skill's channel, files, or version history is touched, and the
  company-level `pack.json` (target_url, tracking) is left as-is. **Rollback
  is always scoped to one workflow/skill — never the whole group.**
- **Deployment dashboard**: desired (stable) version vs. what each registered
  machine last reported, derived only from data the runtime actually reports
  (`runtime_registrations`) — never fabricated. Per-machine status is one of
  `up_to_date`, `pending` (hasn't synced to the desired version yet),
  `failed` (the runtime reported a sync error — checksum mismatch or
  download/activation failure — that it hasn't since recovered from),
  `offline` (not seen in 30 days), or `unknown` (a registration that predates
  per-skill version reporting).
- **Audit log**: every publish, release, rollback, and channel-change event
  for the selected skill, attributed to the user who did it — a durable,
  unbounded per-skill event log (mirrored into the global audit ring buffer
  the rest of the dashboard already uses).
- **Archive / Restore**: this is "delete a workflow" in Skill Packages, and it
  is deliberately non-destructive. An admin/owner archives a workflow from its
  page header; the workflow drops out of every installed customer's AI
  assistant (`list_skills`) at their next sync, but nothing already on a
  customer's machine is deleted, and the workflow's version history and
  release stay exactly as they were. Restore reverses it in one click — no
  republish needed. While archived, Release and Rollback are unavailable for
  that workflow (the server rejects both), and the workflow shows dimmed with
  an "Archived" badge instead of its usual status everywhere it's listed.

Runtimes pick up a Release or a Rollback at their next regular delta-sync —
the sync mechanism itself doesn't know the difference between the two, only
that the stable channel moved. Archiving works the same way: the workflow
simply stops appearing in what the server reports, and the runtime's regular
sync brings its own list back in line — no separate "delete" message is ever
sent to installed machines.

## 9. End-User Installation

```mermaid
flowchart TD
    A[Customer receives Company-Agent-Setup.exe] --> B[Run installer - no UAC]
    B --> C["NSIS installs conxa-runtime.exe + keytar.node into conxa-runtime\<version>\, creates conxa-runtime\current junction"]
    C --> D[NSIS installs app layer into conxa-app\<version>\, creates conxa-app\current junction]
    D --> E[NSIS runs conxa-runtime\current\conxa-runtime.exe --install-playwright with CONXA_DIR=$PROFILE\.conxa]
    E --> F["NSIS installs skill-packs to $PROFILE\.conxa\skill-packs\company\{skill}\<version>\, creates a current junction per skill"]
    F --> G[NSIS generates a PowerShell script that merges a conxa entry into claude_desktop_config.json]
    G --> H[Same entry merged into ~/.claude.json for Claude Code, if it already exists]
    H --> I[Customer restarts Claude Desktop]
    I --> J[Claude Desktop starts conxa-runtime\current\conxa-runtime.exe via MCP stdio with CONXA_DIR env var]
    J --> K[Runtime finds Chromium + skill packs via CONXA_DIR]
    K --> L[list_skills tool available in Claude]
```

**Install scope:** Per-user (`RequestExecutionLevel user`), installs to `$PROFILE\.conxa` (i.e. `%USERPROFILE%\.conxa`). No admin elevation required. Correctly resolves to the logged-in user's profile (avoids the elevated-admin-wrong-profile bug).

**Versioned layout:** Every component the installer lays down (host exe, app layer, each skill) is its own versioned directory with a `current` directory junction pointing at it — see TRD.md §4.5. Junctions are used (rather than a plain flat copy) because this is the exact same on-disk convention the runtime's self-updater writes into later; the installer's initial install and every subsequent update speak the same layout from day one. Directory junctions don't require admin rights or Developer Mode, unlike true NTFS symlinks.

**MCP registration:** The installer writes directly into `claude_desktop_config.json` via a generated PowerShell script that does a non-destructive JSON merge (preserves any existing `mcpServers` entries). The registered `command` points at `conxa-runtime\current\conxa-runtime.exe` — a stable path that is written **once**, at install time, and never rewritten; every future self-update simply flips the `current` junction to a new version directory, so Claude Desktop's config never needs to change again. The script auto-detects the Microsoft Store/MSIX install path (`%LOCALAPPDATA%\Packages\Claude_*\LocalCache\Roaming\Claude\`) and falls back to `%APPDATA%\Claude\` otherwise. If `~/.claude.json` (Claude Code) already exists, the same entry is merged there too; it is never created if absent.

**CONXA_DIR wiring:** The MCP entry written into `claude_desktop_config.json` (and `~/.claude.json`) sets `env.CONXA_DIR = $PROFILE\.conxa` — the same `INSTALL_DIR` used during install. `server.js` derives `PLAYWRIGHT_BROWSERS_PATH` and `SKILL_PACKS_DIR` from `CONXA_DIR`, so the runtime always finds the `.exe`-installed Chromium and skill packs.

**Uninstall asymmetry:** The `.exe` uninstaller removes `$PROFILE\.conxa` (when no other companies' skill packs remain) and the HKCU uninstall registry key, and also removes the `conxa` entry from `claude_desktop_config.json` and `~/.claude.json` via the same PowerShell-merge approach — no manual cleanup needed in Claude Desktop's UI. `RMDir /r` on a tree containing directory junctions removes each junction as a single reparse-point entry without recursing into its target (standard Win32 behaviour); since every `current` junction points at a version directory that is itself a normal subdirectory of the same tree being removed, nothing survives and nothing is ever deleted through an unintended path.

---

## 10. Runtime Registration & First Sync

```mermaid
flowchart TD
    A[conxa-runtime.exe starts via conxa-runtime/current junction] --> B[Resolve CONXA_DIR + CONXA_DATA_DIR]
    B --> B2[bootstrap.js: GET manifest.json signature-verified, update conxa-app if newer — see §16]
    B2 --> C[bootstrap.js: version_manager.resolveCurrent for conxa-app, min_host check, load server.js]
    C --> D[Load skill index from skill-packs/ cache]
    D --> E[Connect MCP to Claude Desktop]
    E --> F[Async: POST /telemetry/runtime-start fire-and-forget]
    E --> G[Async: manifest_manager.checkForUpdates for conxa_runtime — reuses the manifest bootstrap already fetched]
    E --> H[Async: syncSkillPacks — per-skill delta, 4s timeout]
    H --> I[For each company in skill-packs/:]
    I --> J[getToken from OS keychain]
    J -->|No token| K[Skip — log warning]
    J -->|Has token| L["GET /skill-packs/{co}/delta?since={per-skill version map}"]
    L -->|All skills no_change| M[Up to date]
    L -->|Some skills changed| N[Per changed skill: write to <skill>/<version>/, activate — others untouched]
    N --> O[Update pack.json last_synced]
    O --> P[Reload skill index]
    P --> Q[Sync complete]
```

**No token-acquisition step needed:** the runtime authenticates to Conxa Cloud using the **installer-embedded sync token** — a `secrets.token_urlsafe(32)` string minted at publish time and written into `pack.json` (see `docs/TRD.md` §5.4, `docs/Auth-and-Updater.md` §1.3). It's sent as `Authorization: Bearer` on every delta-sync request straight out of the installer, with no keytar lookup and no user login required. This superseded an earlier design (a Clerk-token/`setup_company` challenge-URL flow) that would have required an in-app completion step — that flow was replaced before shipping, so there is no first-sync gap to close here.

---

## 11. MCP Skill Execution

```mermaid
sequenceDiagram
    participant User
    participant Claude as Claude Desktop
    participant RT as Runtime (MCP)
    participant Browser as Playwright Browser
    participant Cloud as Conxa Cloud

    User->>Claude: "Submit my expense report for last week"
    Claude->>RT: list_skills
    RT-->>Claude: [{company: "acme", slug: "submit_expense", inputs: [...]}]
    Claude->>RT: get_skill_inputs(skill="submit_expense", company="acme")
    RT-->>Claude: {inputs: [{name: "period", type: "string", required: true}]}
    Claude->>User: "What period? (e.g. 'last week', '2025-05')"
    User->>Claude: "last week"
    Claude->>RT: execute_skill(skill="submit_expense", company="acme", inputs={period: "last week"})
    RT->>RT: load execution.json + recovery.json
    RT->>RT: load storageState from cache/sessions/, validate against protected_url
    alt session missing or expired
        RT->>Browser: open ONE Chromium, a sign-in tab per missing app (valid apps untouched)
        RT-->>Claude: returns at once: "Authentication required — sign in to <apps>" + run_id
        User->>Browser: signs in (SSO / MFA / CAPTCHA — take as long as needed)
        Browser-->>RT: detected automatically, tab closes, session saved
        Note over RT,Claude: the workflow then starts BY ITSELF in the same Chromium —<br/>Claude does not run it again, it polls get_execution_status(run_id)<br/>for the result. Closed tab / failed sign-in is reported by name, and can be retried.
    else session valid
        RT->>Browser: launch Chromium (headed by default)
        loop For each step
            RT->>Browser: executeStep() with resolveElement()
            Browser-->>RT: success or failure
            RT->>RT: verifyAssertions()
            RT->>RT: writeCheckpoint()
            RT->>Cloud: POST /tracking/{co}/events (async)
        end
        Browser-->>RT: workflow complete
        RT->>Browser: close
        RT-->>Claude: {content: [{type: "text", text: "Done. Expense report submitted."}]}
        Claude-->>User: "Done. Expense report submitted."
    end
```

A step failing mid-execution with a login redirect (session expired) follows the same
pre-flight-only pattern: `isAuthFailure()` detects it and `execute_skill` fails immediately, telling
Claude to call it again — that next call runs the pre-flight gate above, which opens the login
window and waits — then resume with `resume_from`. See `docs/Auth-and-Updater.md` §1.3.

**Dry-run (PROD-3-DRYRUN).** When a skill's last step is a hard-to-undo action (delete a record,
send a payment), the user can ask to preview it first: `execute_skill(..., dry_run: true)` runs
every ordinary step normally but, on reaching the destructive one, only confirms its target is
still findable — it never clicks/submits it. The response names exactly what it held back
("Dry run: 1 committing step skipped — Click 'Delete invoice'"), and the user decides whether to
re-run for real. See `docs/TRD.md` §9.7.

---

## 12. Execution with Recovery

Before step 0, the runtime runs an **advisory pre-execution drift check** (`runtime/drift.js`):
it looks for the pack's recorded structural landmarks on the live page and, if most are gone
(a redesign signal), emits a `drift_detected` telemetry event that surfaces on the vendor
dashboard's `/drift` queue. This **never blocks** — execution proceeds straight into the per-step
loop below and normal recovery still applies. See TRD §9.7.

```mermaid
flowchart TD
    A[executeStep for step N] --> B[resolveStep: IdentityBundle over live DOM]
    B --> C{Tier A: timing and obstruction — same element, never a guess}
    C -->|Resolved| D[withLocator: perform action]
    C -->|Fail| F{Recovery ceiling ≥ 3?}
    F -->|No — Build Studio| N[Deterministic failure: report, no agent handoff]
    F -->|Yes — Claude/MCP| G0[Tier B armed round: ranked digest + screenshots + recorded context]
    G0 --> J[Claude resumes: execute_skill resume_from + step_overrides candidate_index/selector]
    J --> P{Park still live and fingerprint matches?}
    P -->|No| Q[Refuse resume: ask agent to restart the skill]
    P -->|Yes| K[Adopt parked page; resolve nominated index → derived selector; validate against fingerprint]
    K --> R{Unique match above margin?}
    R -->|No| S{Page fingerprint unchanged across 2 consecutive rounds?}
    S -->|Yes| T[Stagnation stop: fail deterministically, no further paid rounds]
    S -->|No| G0
    R -->|Yes| D
    D --> L[verifyStep: check the step's post-condition assertions]
    L -->|All required pass| M[tracker.emit tier_ok + continue]
    L -->|Required fails| G0
```

**Two behavioural tiers, not four.** Tier A is in-process and free: exception ladder, a11y re-probe,
transient retry, re-hover, dialog-scope. It may change *when* or *where* it looks; it never settles
for a different element — with one qualification: the **a11y re-probe** does re-resolve by
accessible name, so it can land on a different node (through the same fingerprint scoring and
uniqueness margin as primary resolution). That distinction is what gates a destructive step: it
runs every Tier A stage EXCEPT the a11y re-probe. See "Destructive steps get Tier A minus
re-identification" below. Tier B is one armed agent payload — ranked digest plus screenshots plus
recording-time context — not a text-only round followed by a later vision round. A failed step gets
at most two Tier B rounds; round two carries what round one nominated. The runtime never calls
Claude Desktop; each round is a *response* the client answers with its own `execute_skill` resume.
Studio sandbox sets `CONXA_MAX_RECOVERY_TIER=2` so a step that survives Tier A fails deterministically.
See `docs/TRD.md` §10.1.

**Destructive steps get Tier A minus re-identification (PROD-3, revised 2026-09-02).** The line for
an irreversible step (pay / delete / submit — `identity_bundle.destructive`, set at compile time) is
*re-identification*, not tier. It may retry the **same** element under different timing or a
narrower scope; it may never be re-resolved to a different one:

| Tier A stage | re-tries | destructive step |
|---|---|---|
| L1 exception ladder | the recorded identity (scored) after one targeted remedy | runs |
| a11y re-probe | a node matched by **accessible name** | **skipped** — can land elsewhere |
| transient (+250 ms) | the recorded identity (scored) | runs |
| re-hover → retry | the recorded identity (scored) | runs |
| dialog scope | `primarySelector` inside an open dialog (scored), only when the page-wide look found no single element | runs |

This replaced a blanket halt before all of Layer 2. That halt was written when Layer 2 still
contained a fallback-selector walk and a fuzzy text match — both picked a different element by text
affinity and clicked `.first()` with no uniqueness gate. Once those were deleted, blocking the
remaining same-selector stages while still allowing L1's identical same-selector retry was an
accident of where the gate sat, not a safety property. Double-dispatch protection is unaffected and
orthogonal: the EXEC-24 action guard still refuses any re-dispatch whose first attempt may already
have landed.

An unhealed destructive step is still terminal — `run.js` marks it `destructiveHalt` regardless of
which stage it stopped at, so `server.js`'s `parkable` predicate keeps it out of the agent park. A
`step_overrides` candidate pick is re-identification by another name.

**Validated closing edge:** the agent's `step_overrides` pick (a `candidate_index` nomination from
the ranked digest, or an explicit selector) is never applied blind. A nominated index is resolved to
a derived selector captured when the digest was built; it is then scored against the step's recorded
fingerprint the same way `resolver.js` scores a compiled signal — a unique match is accepted, a
multi-match must clear the uniqueness margin, and a no-match/ambiguous pick is rejected back into a
fresh recovery request rather than silently acting on the first match. Separately, the parked page
itself is only trusted if a cheap page-state fingerprint (url + interactive-element count + a
body-text hash) still matches what was captured at park time — a page that has drifted while the
agent was reasoning is discarded, and the resume is refused outright rather than silently continuing
mid-plan on a fresh, different page. And if the page stops changing entirely across consecutive
recovery rounds, the stagnation hard cap refuses to spend further tokens. See `docs/TRD.md` §10.1.

**Re-verified recovery:** a "resolved" in Tier A above isn't the end of the story for a
consequential step — every remedy that re-runs the action re-checks the post-condition
(`verifyStep`) before being counted as recovered (`runtime/run.js` `recoverWithSelector`). A
verify-fail skips the exception-ladder single-remedy retry (re-running the same action against the
same, already-checked DOM can't fix it) and continues the rest of Tier A (a11y / re-hover / dialog).
See `docs/TRD.md` §9.5/§10.4 for the assertion vocabulary and the re-verify wiring.

---

## 12a. Scheduled Execution (Standalone Runner, PROD-5)

Skills can fire on a schedule with **no chat application open**. Schedules live only on the
customer machine (Horizon-2 doctrine — the cloud holds neither schedules nor work items); the
scheduler daemon drives the same runtime engine a chat host would. Full architecture:
`docs/TRD.md` §4.8.

**Creating a schedule (two doors, one store):**

```mermaid
flowchart TD
    A[User: run this every weekday at 6am] --> B{Where?}
    B -->|Chat app open| C[Agent calls create_schedule]
    C --> D[server.js validates skill + cron,<br/>encrypts inputs, writes local record]
    B -->|No chat needed| E[schedule add --skill S --cron 0 6 * * 1-5]
    E --> D
    D --> F[next_run_at computed - done]
```

**Firing (the part that works while you sleep):**

```mermaid
flowchart TD
    A[Autostart .lnk at sign-in] --> B[conxa-runtime.exe schedule daemon<br/>tray icon appears]
    B --> C[Tick every 30s]
    C --> D{Due slot?}
    D -->|none| C
    D -->|due within grace| E[Spawn engine if idle<br/>execute_skill watch:false _trigger:scheduled]
    D -->|past grace| F[Record ONE skip,<br/>fast-forward to next firable slot]
    D -->|engine full| G[Defer - retry next tick]
    E --> H[Engine: auth pre-flight, platform lock,<br/>run steps, recovery cascade - all unchanged]
    H --> I[Record last_run + advance slot bookkeeping]
    G --> D
    F --> D
```

Guarantees worth knowing as a user:

- Two schedules touching the **same target app never run at the same time** — even when one was
  started from a chat and the other by the scheduler (cross-process file locks). Different apps
  run fully in parallel, up to five at once.
- Missed slots after the runner was off are caught up **only within `catchup_grace_minutes`**
  (default 60) — an always-on runner waking after a week skips instead of burst-firing.
- The tray icon can pause/resume everything, run a schedule now, or quit; every click becomes a
  command file the daemon consumes — the tray is view-only by construction.
- `runner setup` registers autostart and prints the power settings a runner machine wants
  (never sleep on AC); `runner doctor` health-checks the whole chain.

---

## 13. Skill Pack Update (Company Side)

```mermaid
flowchart TD
    A[Company re-records or edits a workflow] --> B[Compile new version]
    B --> C[Build workflow with new version string]
    C --> D[Build Studio: publish only]
    D --> E[POST /api/v1/workflows/publish]
    E --> F["Cloud writes this skill's immutable snapshot + version row, status=ready"]
    F --> G["Cloud admin reviews in Skill Packages → Group → Workflow, clicks Release"]
    G --> H["Cloud: mutable mirror + component_versions updated; stable channel moves — see §8.1a"]
    H --> I[Customer runtimes detect version change on next sync]
    I --> J[Delta delivered, files updated atomically]
    J --> K[New skill version active on next execution]
```

**No re-installer needed** for content-only updates — once released, the runtime's delta sync
handles delivery automatically. **Publishing alone never reaches step H** — see §8.1/§8.1a for why
that split exists and who does each half.

---

## 14. Skill Sync (Runtime Side)

```mermaid
flowchart TD
    A[Runtime cold start or refresh_skills tool call] --> B[Iterate skill-packs/ directories]
    B --> C[Read pack.json — get sync_endpoint; read each skill's OWN version from its current/version.json]
    C --> D[Get company token from keytar]
    D --> E["GET {sync_endpoint}?since={JSON map of skill:version}"]
    E --> F{Per-skill delta response}
    F -->|all skills no_change| G[Up to date — skip]
    F -->|some skills action=update| H[Download all changed skills' files in parallel first]
    H --> I[For each changed skill:]
    I --> J[Write files to skill-packs/co/skill/<version>/, SHA-256 verify each]
    J --> K[version_manager.activate — flip that skill's current junction, prune old versions]
    K --> L{Activation OK?}
    L -->|Yes| M[Add to activated list; clear that skill's last_sync_errors entry]
    L -->|No| N["Discard the partial version dir — that skill's current is untouched; record last_sync_errors[skill]={code, at}"]
    M --> O[Update pack.json last_synced + last_sync_errors]
    N --> O
    O --> P[Reload skill index]
    P --> Q["Next phone-home reports last_sync_errors alongside skill_versions — feeds Cloud's Deployment dashboard 'failed' status (§8.1a)"]
```

Each skill is compared and activated **independently** — republishing one skill never redownloads or re-touches the others (see TRD.md §5.8). A checksum mismatch or a download/activation failure for one skill is recorded (`code`: `checksum_mismatch` | `download_failed` | `activation_failed`) and cleared the moment that skill next activates successfully — it never blocks or delays any other skill's sync.

---

## 15. Runtime Self-Update

```mermaid
flowchart TD
    A[Runtime cold start — bootstrap.js, before the app layer is loaded] --> B[Fetch GET /api/v1/manifest.json — no local TTL, every launch fetches]
    B --> C[Verify Ed25519 signature against baked-in public key]
    C -->|Invalid| D[Discard — fall back to last verified cache, or skip check]
    C -->|Valid| E[decideUpdate conxa_app: semver + min_host floor + minimum_versions floor + rollout bucket]

    E -->|update decided| L[Download zip on a tight budget — 2 retries x 5s, launch-blocking]
    L --> M[SHA-256 verify, extract to conxa-app/<version>/, validate server.js present]
    M --> N[version_manager.activate — flip conxa-app/current, prune old versions]
    N --> O[Live on THIS launch — server.js has not been require'd yet]
    E -->|no update, or any failure| P[Fall through — current junction left untouched]

    O --> Q[require conxa-app/current/server.js]
    P --> Q
    Q --> R[startupSync: decideUpdate conxa_runtime, reusing the manifest bootstrap already fetched]

    R -->|update decided| F[Download exe + keytar.node into conxa-runtime/<version>/]
    F --> G[SHA-256 verify each file]
    G --> H[Spawn new exe --selfcheck with its own CONXA_DIR]
    H -->|Fails| I[Abort — current untouched, old host keeps running]
    H -->|Passes| J[version_manager.activate — flip conxa-runtime/current, prune old versions]
    J --> K[Takes effect on the NEXT process spawn — a process cannot replace its own running binary]
```

Because each new version lands in its own directory rather than overwriting whatever file the *currently running* process loaded from, activation never needs to wait for a "safe restart" — there's nothing running that could be disrupted by it.

The two legs are timed differently on purpose. The app layer is checked *before* anything loads it, so a new app version takes effect on the same launch that downloaded it — which is why its download budget is deliberately small and every failure is swallowed rather than surfaced. The host exe can't possibly apply until the next spawn, so it keeps a generous retry budget and runs in the background alongside skill sync. See `docs/TRD.md` §5.7.

---

## 16. Failure Recovery (End User)

```mermaid
flowchart TD
    A[Skill execution fails at step N] --> B{Recovery tiers exhausted?}
    B -->|No| C[Recovery attempted - see §13]
    B -->|Yes| D[Runtime sends wf_fail telemetry event]
    D --> E[Cloud records failure: fsi=step N, fc=error code]
    E --> F[Runtime returns failure result to Claude]
    F --> G[Claude reports to user: what failed + why]
    G --> H{User action}
    H --> I[Fix manually then say continue] --> J[execute_skill with resume_from=N]
    H --> K[Cancel] --> L[Execution state cleared]
    H --> M[Ask Claude for help] --> N[Claude diagnoses + suggests action]
```

**Execution state:** `data/executions/{id}/checkpoint.json` records the last successfully completed step. On resume, execution starts from `resume_from` step index with the same browser session if still open.

---

## 17. Entitlement Gates (Trial, Machines, Distribution, BYOK)

Added 2026-08-08 for the capability ladder (`docs/PRD.md` §11, `docs/TRD.md` §13.5). These gates sit in
front of steps 6 (Pipeline & Compilation) and 9 (Build Installer & Publish) above — they don't replace
those flows, they can block entry into them.

```mermaid
flowchart TD
    A[Build Studio calls a cloud-gated action] --> B{Which action?}
    B -->|Compile / LLM proxy call| C[Send X-Conxa-Machine header]
    C --> D{Known machine, or under machines limit?}
    D -->|No, new device at limit| E[402 machine_limit_exceeded]
    D -->|Yes| F{Free plan, trial expired?}
    F -->|Yes| G[402 trial_expired]
    F -->|No| H[Proceed: compile reserve / LLM proxy call]
    H --> I{compile_pool = premium and BYOK configured?}
    I -->|Yes| J[Route to workspace's Azure OpenAI deployment]
    I -->|No| K[Route to shared pool: free, starter, or pro tier]

    B -->|Installer upload| L{distribution=external requested?}
    L -->|Yes| M{Plan distribution = external?}
    M -->|No| N[402 distribution_not_permitted]
    M -->|Yes| O{white_label requested?}
    L -->|No| O
    O -->|Yes| P{Plan white_label = true?}
    P -->|No| Q[402 white_label_not_permitted]
    P -->|Yes| R[Upload accepted, branded]
    O -->|No| S[Upload accepted, Conxa-branded]
    R --> AE{filename given explicitly?}
    S --> AE
    AE -->|Yes| AF[Use given filename]
    AE -->|No, plan = free| AG[Random unbranded filename]
    AE -->|No, plan != free| AH{Installer domain set?}
    AH -->|Yes| AI[Use domain-based filename]
    AH -->|No| AJ["Fallback: slug-Workflow-Setup.exe"]

    B -->|Dashboard / audit / drift route| T{Workspace ops_tier vs. route's requirement}
    T -->|Below requirement| U[403 ops_tier_required]
    T -->|Meets requirement| V[Route returns data]

    B -->|Build installer, before staging icon| AK{logo_path supplied?}
    AK -->|No| AL[Build without custom icon]
    AK -->|Yes| AM{Plan = free, or entitlements check fails?}
    AM -->|Yes| AL
    AM -->|No| AN[Build with supplied icon]
```

**First-time machine registration.** A brand-new device registers itself on its first gated call — there
is no separate "register this machine" step in the Studio UI. Settings shows the resulting device list
(`GET /entitlements/machines`) and lets an admin revoke one (`POST /entitlements/machines/revoke`); a
revoked machine re-enters through the limit check on its next call, it doesn't silently reappear.

**Trial banner.** While `trial_expired` is false but `trial_ends_at` is set, Studio and the dashboard
show a countdown; once expired, the same building actions above 402, with a plain-language upgrade
prompt (`docs/UI-UX-Brief.md`).

**Audit trail** (2026-12-05): every run on a signed-in computer arrives as an entry saying who ran which workflow, on which
computer, and whether it finished. The admin filters by person, workflow, outcome and date. Nothing can be removed.

**Running from a list** (2026-12-05; a conversation since 2026-12-28): **Run from list** on a workflow's row in My workflows
opens that workflow's chat, and Conxa asks one thing at a time. No AI is used. It asks for a CSV or Excel file, then only about
the columns it is not sure of (a required field may not be left out), then about each row that needs a look (type the right
value, leave the row out, or check again after correcting the file), and last "This runs X 41 times. Shall I start?". Rows run
one at a time with **Stop after this row**, and the results file appears under the chat. The message box is hidden while a
question waits, so nothing typed there can reach an AI; every answer has **Change**, and **Cancel** ends the conversation. A
half-finished one carries on when the chat is opened again (after 12 hours, or once a newer request is in the chat, it waits
for **Carry on**). A file edited between two answers is checked again from the start: skipped rows and typed values are
dropped, the columns are kept. A file attached in chat opens the same conversation and still waits for the person's yes.

**Scheduling** (2026-12-28): **Schedule** on a workflow's row, **New schedule** on the Schedule page (which first asks which
workflow) and **Schedule it** on a chat card open the same kind of conversation: what time (a clock, or a typed exact time),
how often (one time only, every day, every weekday), which day for a one-time run, then each value the workflow needs, then
"Every weekday at 9:00 AM. Shall I schedule it?". Nothing is saved before that yes. A password is typed into a hidden box and
never written into the chat. A time asked for in chat that is none of the three ("every Monday") is kept exactly. A workflow
with a "confirm before" step says it cannot run by itself.

**List dates and numbers; lists by themselves** (2026-12-06): when a column holds dates or numbers Conxa shows how it reads them (day/month/year and so on) with **Change**; where it cannot tell, the cell is typed as written unless the person says. At the last list question, **Run lists like this by themselves** asks when (a time every day or weekday, or as soon as a list arrives) and which folder: at that time Conxa runs the newest list there, even with Conxa closed, moves the finished list to a "done" folder, and stops with a plain reason and a notice if the columns changed or a row needs a look. It also says so plainly when the file was still being saved at that time (nothing runs; it is picked up next time), when a row was started but never finished because Conxa closed (named, to check by hand, never run again), and when a finished file cannot be moved because another program has it open.

**Which way round a date is** (2026-12-13): when the file itself does not show it, a date is read the way the recorded
date box takes it, and the list card says so. An earlier file's answer is never reused.

**Untidy lists and odd column names** (2026-12-10): when a list is opened Conxa matches the columns itself, in this order: what the person chose last time (for every column still in the file), the same name, a known synonym ("Name of Assessee" for a client name), a close spelling, and what is inside the column (a column full of PANs is the PAN column). A guess that is not sure is asked about ("Is “Alpha” the right column for Client name?") and nothing is checked, run or scheduled until the person says yes or picks another column; a field with no match is asked "Which column holds it?". No AI is asked about columns (the button was removed 2026-12-28). Before each row runs, Conxa tidies the cells (extra and invisible spaces, capital letters in PAN and GSTIN, separators in phone numbers, the ".0" Excel adds to IDs) and says how many it changed; a password column is never touched. A row whose value still does not fit (a PAN with nine characters) is asked about with the reason; the person types the right value or leaves the row out ("Leave all N rows out" too), and the results file marks left-out rows. A list that runs by itself never guesses and never skips: a missing column or an unfixed row stops it with the reason (extra or moved columns are fine).

**Chat** (2026-12-05): on My workflows a person can type what they want. The app shows what their workflows are, how recent

**Closing Conxa with runs waiting** (2026-12-13): on reopening, the chat card says the run was not started, or was cut
short, and offers Run again; nothing starts by itself. A run's browser shows only in the chat that started it, and other
chats offer "Open".

**A line of runs in chat** (2026-12-12). A message that names two or more workflows one after another ("run A, then B, then C", at most 5; the same workflow may repeat with another value) becomes one card listing them, with a form for what each still needs and one "Run in this order" button. They run one at a time on this computer (`store/runQueue.ts`): the next starts only after the one before it finished well. A failure or Stop ends the line and asks "Carry on with the next one?"; nothing carries on by itself. A workflow that cannot be undone waits for the person's own press. "Auto approve" never starts a line. A single run started while another is going also waits its turn and says so.
runs went, or the filled-in form to run or schedule one; their button does it. A line under the box says whose AI gets the
message. Scheduled workflows are listed with a Remove button.

**Asking during a run** (2026-12-05): if a popup needs a decision while a person is watching their run, the app shows the
question with the buttons to choose from; the run continues from their answer. A scheduled run never asks: it stops and this
computer shows a notification.

**Asking when it is not an exact match** (2026-12-06): when a run reaches something that is not what was recorded, Conxa acts
on its own only if it is at least 90% sure. A list option the run was told to pick but that is not quite in the list ("QR"
when the list has "QR Recent"), or a button that now has another name ("Save" is now "Save changes"), is a question for a person
who started and is watching the run: "Which one did you mean?" or "Is this the right one?", with the closest first and **None
of these, stop the run**. The answer is kept for that workflow and used next time, and the result says so. A scheduled
run, a list row, a dry run or a step that cannot be undone never asks: it stops, nothing is clicked, and the run says which name
it saw instead. A list stops at the first row that needs a choice; the person runs that row by itself, then continues.

**Whose AI** (every plan, 2026-12-05): the admin opens **Settings** in the dashboard and picks Conxa's AI or the company's own
for **Building AI** and **Running AI**. With the company's own, their computers call it directly; if it does not answer, the
job fails and Conxa's AI is not used instead. For building, the admin also says whether Conxa may still watch recording
videos. A builder checks the model in the app: **Settings → Test this model**.

**Plan-aware installer naming and icon**, added 2026-08-09 (`docs/TRD.md` §13.6, `docs/Backend-Schema.md`
§5.1c): a Free-tier installer that predates this feature would run and update on any machine — an
earlier same-day attempt at hard-locking that (machine-hash stamped into `pack.json`, checked by the
runtime and the delta-sync endpoint) was reverted for blocking legitimate reinstalls, so no such lock
exists today (see `TODO.md` CLOUD-3, reopened). What ships instead is cosmetic, not restrictive: Free
gets a randomly-named, unbranded `.exe` with no custom icon; paid plans get a filename derived from a
workspace-set (but not yet ownership-verified — see `TODO.md` PROD-6) installer domain, and may embed a
custom icon.

---

### App maps (2026-10-24)

Every compile (and every later edit or undo of a compiled skill) updates the maps of the apps the workflow touched: `write_skill` → `conxa_compile.app_graph` → `data/app_graphs/<workspace>/<host>/`. Deleting a workflow takes its part out. Publishing a skill (`cmd_publish_skill_pack`) then shares the maps with teammates through Conxa Cloud (`services/app_graph_sync.py`, best-effort — a failed sync never fails a publish). **App maps** in the sidebar opens the viewer (UI-UX-Brief addendum), which also syncs once when it opens. While recording, a control that other workflows saw a decision popup after posts one “Heads up” line in the conversation; after compiling, the same knowledge becomes a “cover it here too?” question that, if accepted, adds a popup step that asks a person. Agents see the web app each workflow works in (`list_skills`, the note written into each registered agent host). See TRD §11.5.

---

## Flow Summary

| Flow | Trigger | Systems Involved | Duration |
|---|---|---|---|
| Onboarding | First Build Studio launch | Build Studio, Cloud | ~5 min |
| Login | User clicks Sign In | Build Studio, Clerk | <30s |
| Record auth | Workflow setup | Build Studio, Target website | 2–5 min |
| Record workflow | Workflow setup | Build Studio, Target website | 5–30 min |
| Compile | After recording | Build Studio, Cloud LLM proxy | 1–10 min |
| Build installer | After compile | Build Studio, Cloud | 1–5 min |
| Customer install | .exe runs | Runtime, Claude Desktop | 2–5 min |
| Skill execution | Claude tool call | Runtime, Target website | 10s–5 min |
| Recovery | Step failure | Runtime, Cloud (LLM at T3+) | +2–30s |
| Skill update | Cloud admin releases a "ready" version | Build Studio (publish), Cloud (release), Runtime (next sync) | <15s sync after release |
| Runtime update | Cold start check | Runtime, Cloud | Background |
| Entitlement gate | Every compile/LLM/installer call | Build Studio, Cloud | <200ms |

## 18. People, Approval, Sign-in and Sync (2026-11-28)

1. **Invite.** Admin → People → email and roles. Conxa emails them a one-time sign-in link (7 days). It opens `/welcome` already signed in, with no password: an admin goes straight to the dashboard, everyone else sees "Open Conxa" / "Download Conxa". A used or old link says so and offers Sign in.
2. **Give access.** Admin → a group → "Who has access": see, create, edit, send for approval, run.
3. **Build.** A Builder signs in to Build Studio (no seat: a plain "ask your admin" screen), syncs their groups, records and tests, then "Send for approval".
4. **Approve.** Admin → Approvals: approve the group, then "Approve and release" each workflow, or reject with a reason the Builder sees.
5. **Run through an AI agent.** The installer, or the agent's first workflow list, shows a code; the person confirms it at `/connect`; their groups' workflows download.
6. **Run in the Conxa app.** Only workflows the person may run are listed.
7. **Remove.** Admin → People → Remove access: signed out at once; their computers empty at the next sync.
8. **Delete a group.** Admin → group → Delete: shows what stops and who loses it; type the name. It can be restored.


### Admin flows after the dashboard redesign (2026-12-07)

- **Sign up.** The admin signs up with Clerk, then fills one company form (company, name, phone, position) before the dashboard opens. An email already used as a Conxa employee lands on a calm page with Open Conxa, Download Conxa and Sign out.
- **Add a person.** Admin → Approvals, left half: who, what they can do (groups to run, groups to build; a build group is also a run group), then a sentence that says exactly what will happen. The right half lists everyone with access and holds Change access, Make admin, Remove admin rights, Remove from company, Resend and Cancel invitation. A switch on the form invites someone straight in as an admin (no groups to pick); an admin can make another admin, and can take admin rights away from any other admin but never the last one or their own. Groups are made, renamed, deleted and restored only on the website, in Workflows.
- **A fix.** When an AI repairs a failed run with the person's OK, the Dashboard shows a card: what broke, why, how it was fixed. The admin deploys it (a sentence names the computers), can undo for 60 seconds on the card and later from Fleet → History, or taps Not now (hidden for a day, still in Fleet → Waiting).
- **Computers.** Fleet → Computers is the one list; signing one out frees its place under the plan's limit.

## Getting and running shared workflows (2026-12-05)

1. The admin approves a workflow and releases it to a group.
2. A member of that group opens Conxa, signs in, and opens **My workflows**. Conxa downloads what they may run.
3. They fill in the values and press **Run**. The run happens on their computer. If a website asks them to sign in, the run waits and starts by itself afterwards.
4. If the admin takes access away, the workflows leave the computer at the next refresh.
   If a popup nobody recorded appears, the run asks: the person picks one of its buttons and fills any text box it has. Conxa remembers that on this computer and does the same next time, in scheduled runs too (never for anything that deletes, pays or sends). When the run gets past the popup, the answer is also sent to the admin, and the run says so. On the website it shows as a new version waiting, with what will be pressed and typed; if the admin releases it, everyone gets it. If the admin rejects it, or rolls it back later, every computer forgets it at its next sync and asks again.
   If something a step clicks is not on the page (a banner that does not always show) and the next step can go ahead, a watched run asks "Skip it and go on?". A yes is remembered and sent to the admin the same way as a popup answer.
5. The last 50 runs are kept (Chat can say how recent ones went; there is no list on the page). They are kept only on this computer (`computer/run-history.json` in the account folder), without the values typed into the form.
6. If a run failed or its result is wrong, **Report this problem** opens a report with that run's log. The person reads it, removes what should not leave, and presses **Send report**; it goes to the Conxa team by email. What the run read off the page is never in it. Typed values are hidden when the report is made from the run's own card.

## 19. Shell redesign flows (2026-12-06)
- **Saving.** Edits to a workflow sync in the background; the title bar says Saved, Saving, "Will save when back online" or "Not saved to the cloud yet. We'll keep trying." A Versions list shows older saves.
- **Approve.** Test the workflow, then Approve. The cloud refuses if the newest test did not pass on this exact build.
- **Sign-in.** Each group lists Google first, then its apps. Google is signed in once per computer and shared by all groups. A new computer starts with the company's app list.
- **Sign-in runs out mid-run (watched).** Restart if nothing changed anything; otherwise sign in on the open page, press Done, and the run carries on; otherwise stop with words.
- **Schedules.** Run now, Pause/Resume, and run when a new list arrives in a folder. A missing folder stops the run with a notice. A folder list that ran, or could not, is kept in the run history and said in a notice (2026-12-13).
- **Updates.** A quiet "Restart and update" banner; never during a run, recording or test.

## Changes of 2026-12-13

- A list with a "confirm before" step asks one yes up front. A list attached in chat is checked but waits for Run.
- A one-time schedule can be made from chat ("today at 11:00") or in the guided conversation ("One time only").
- Reject on the dashboard asks for a reason; the author sees "Your admin sent this back" in Conxa.

## Changing an approved workflow (2026-12-28)

Going back to a question with the pencil and picking a different answer, or testing after a change made in Human Edit or chat, opens "Version 2" of the chat. Version 1 stays readable. The approved workflow keeps running until the new one is approved and released. Looking, or picking the same answer again, opens nothing.
