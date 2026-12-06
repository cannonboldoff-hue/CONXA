# Conxa Shell Redesign — Chat tab, Builder tab, two sign-in buckets

Status: **proposal, 2026-12-06.** Nothing here is built. Owner wishes are in the plain text; where a wish meets an existing rule (`CLAUDE.md` key invariants, `docs/TRD.md`), the clash is named in **Rule clashes** (§B.12) and **Open questions** (§B.13) instead of being silently decided.

Two parts:

- **Part A — UI/UX.** What a person sees and does.
- **Part B — Technical.** What has to change underneath, mapped to code that exists today.

Words used: **workspace** = one company. **Group** = a set of people plus the workflows released to them; the admin makes groups on the cloud. **Bucket** = one saved browser sign-in set (explained in A.6). **App** = a website a workflow uses, such as GST or Gmail.

---

# Part A — UI/UX

## A.1 The one idea

Conxa has two tabs at the top of the left sidebar:

| Tab | For | Default screen |
|---|---|---|
| **Chat** (default) | Everyone. Talk to Conxa, run workflows, schedule them. | A new chat |
| **Builder** | Authors (and the admin). Record, answer questions, test, approve. | The "new workflow" form |

- Staff with run permission and no builder seat see **only Chat**; the Builder tab is not shown to them.
- The sidebar changes with the tab. The area to the right of the sidebar changes with what is open.
- The browser is always on the **far right**. It slides in from the right edge when something needs it (a run, a recording, a sign-in) and goes away when closed. The space between the sidebar and the browser (the **middle column**) is for the chat, the form, the plain-language log or the workflow.

```
┌──────────────┬──────────────────────────────┬─────────────────────────┐
│ [Chat][Build]│                              │                         │
│ + New chat   │      MIDDLE COLUMN           │      BROWSER            │
│ My workflows │  chat / form / run log /     │  (slides in from right  │
│ ─ Pinned     │  workflow                    │   only when needed)     │
│ ─ Chats      │                              │                         │
│ Schedule     │                              │                         │
│ ─ footer     │                              │                         │
└──────────────┴──────────────────────────────┴─────────────────────────┘
```

## A.2 Chat tab

### Sidebar, top to bottom

1. **New chat** button. This is the default screen when the app opens.
2. **My workflows** button. Opens the list of workflows this person may run.
3. **Pinned** section (only shown if something is pinned): pinned chats.
4. **Chats** section: chat history, newest first. This part scrolls.
5. **Schedule** button, fixed under the chat list so a long history never pushes it out of reach.
6. Footer: Settings, workspace name, sync status (as today).

### Chat screen

Looks and feels like any AI chat: a message list, one text box at the bottom, Send. Nothing technical.

- Conxa may suggest a workflow in words ("I can run *Download GST returns* for you"). It only proposes; a button the person presses runs it (rule today: `run_chat.py`). The suggestion shows the workflow's own form with values filled in, **Run** and **Schedule it**.
- What goes to the AI is unchanged: workflow names, input names, whether recent runs finished, and the person's message. Never what a run read or returned.
- The approved workflows a person can use are called **skills** inside the chat. "My workflows" is the same list as a page.

### Chat history

- The **name** of a chat is the first thing the person typed, cut to about 40 characters. No AI call is spent on naming.
- Each chat row has a small menu: **Pin**, **Rename**, **Archive**. (No delete in the first version; archive hides it, and it can be found again through Search.)
- **Pinned** chats move to the Pinned section and leave the Chats list.
- An **Archived** link at the bottom of the Chats section opens archived chats; **Unarchive** puts them back.
- Chat history stays on this computer. It is never sent to the cloud.

### My workflows

1. The page lists every workflow released to this person's groups, grouped by group name, with a search box.
2. **Click a workflow →** the middle column shows its page: name, a short plain description, the **input form** (one field per input; passwords hidden), and a big **Run** button. Under the form, a quiet "Run from a list" and "Schedule" for those who want them (they exist today).
3. **Fill the form, press Run →**
   - the browser slides in from the **right to left**;
   - the run starts in it;
   - the form is replaced by the **run log** in the middle column.
4. **Run log, in plain words.** One line per thing happening, e.g. "Opening the GST portal", "Typing the return period", "Downloading the file". Lines appear live and each gets a tick when done. When finished: one plain result sentence, any saved files, any warnings. A **Details** link opens the technical log (steps, timings, engine messages) for those who want it. Default view has no selectors, step IDs or stack traces.
5. **If a run needs the person** (a popup that needs a decision, a sign-in that expired): an amber box in the log with the question and one button per choice. Never a pre-selected answer.
6. **After a run:** the browser stays on the final page so the person can check; **Run again** and **Close browser** buttons sit under the result.

### Schedule

- The **Schedule** button opens a page listing what runs by itself: workflow, when or what triggers it, last result, **Pause** and **Remove**.
- **New schedule**: pick a workflow, fill its inputs, then pick a **trigger**:
  - **At a time** — a time, days of the week (weekdays only option). *Exists today.*
  - **When a file arrives in a folder** — pick the folder. *The folder part exists for lists; a folder-watch trigger is to be confirmed in code.*
  - **When another workflow finishes** — *suggested, not asked for; leave out of the first version unless the owner wants it.*
  - **Run now** — a test button on every schedule.
- A scheduled run is **unattended**: it never asks. If it needs a decision or a sign-in it stops cleanly and shows a desktop notice (existing rule: ask if watched, stop if not).

## A.3 Builder tab

### Sidebar, top to bottom

1. **New workflow** button (default screen, A.4).
2. **App maps** (as today).
3. **Search** (Ctrl K, as today).
4. **Pinned** section: pinned workflows.
5. One section **per group the person may build in**, titled with the group's name. Under each, its workflows. Every workflow row **is its own conversation** (what the person chats about while building it). Row menu: **Pin**, **Rename**, **Delete**. A small glyph shows state (ready / needs you / failed / in progress), same shapes as today.
6. Footer as Chat.

Groups are created by the admin on the cloud dashboard; the Builder tab can only list them. There is no "New group" button in the app.

### A.4 New workflow (the default Builder screen)

A short form:

| Field | Notes |
|---|---|
| **Name** | Checked against the cloud as the person types (after a short pause). If the name is taken in this workspace, the field turns amber: "A workflow called this already exists. Pick another name." Start recording stays off until the name is free. |
| **Group** | A dropdown of the groups this person may build in. |
| **Start address** | The first site the workflow opens. |
| **What should it do?** | One optional sentence, in plain words. |

Under the form: **Start recording**.

**First time in a group on this computer:** pressing Start recording first shows **Sign in to your apps** (A.6), because the recording browser needs its sign-ins. After that it goes straight to recording.

### A.5 Building a workflow: it behaves like an artifact

The workflow is a living thing that **improves in versions, saved to the cloud in the background**. The person never presses Publish, and there is no Publish button or Publish page.

1. **Record.** The browser slides in from the right. The recording card (red dot, timer, captured count, Pause, Discard, **Finish and save**) is in the middle column as today.
2. **Compile.** Starts by itself after Finish. A progress card says what is happening in plain words. When done, **version 1** is saved to the cloud quietly. The person sees only a small "Saved" tick.
3. **Questions.** Conxa asks what it does not know (rules as today: every question must be answered, no skip, no defer). Each answer may change the workflow → a new version is saved quietly ("Saved", tick). A small **Version** dropdown near the title lists versions (v1, v2, …) for those who want to look; a person never has to touch it.
4. **Test.** Test runs in the browser on the right, with the same plain-language log as a normal run. The test result (passed or failed, which step failed, nothing the person typed or the page showed) is saved to the cloud quietly.
5. **Approve.** The **Approve** button appears **only after a test passed** on the current version. Any change after the test removes the button until the workflow is tested again.
6. **After Approve:**
   - the workflow shows up under **My workflows** and as a skill in **Chat** for its author, who can run it from there;
   - on the cloud it is waiting for the admin, who releases it to groups (A.8). Until then no one else gets it.
7. **Offline.** Builder keeps working. A small "Will save when back online" note shows; versions upload when the connection returns.

What the person never sees: draft saving, version numbers on uploads, upload errors that retry on their own. If a save keeps failing for more than a few minutes, one calm line: "Not saved to the cloud yet. We'll keep trying."

## A.6 Sign-ins: two buckets per group

The old way (a sign-in for each app inside each group, set up on the group page) **goes away**. Replace it with **two buckets per group, per computer**:

| Bucket | Used for | Opened from |
|---|---|---|
| **Builder bucket** | Recording and testing workflows of that group | Builder tab |
| **Chat bucket** | Running workflows of that group | Chat tab |

A bucket is like a person's own Chrome: sign in once, and the browser remembers. **Google sign-in is mandatory** and comes first, the same way people sign in to Chrome itself, so "Sign in with Google" works on other sites. Then the person signs in to every other app the group's workflows use, one after another, in the browser on the right.

### A.6.1 First setup of a bucket

- **Builder tab → pick group → "Sign in to all the apps you will use in this group's workflows."** The browser slides in with a checklist beside it in the middle column:
  1. **Google** (required; the list cannot be finished without it)
  2. Apps this group already uses (listed by the admin's earlier work or other authors' workflows), each with a **Sign in** button
  3. **Add another app** (type an address)
  4. **Done** — saves the bucket.
- **Chat tab → before the first run in a group:** the same screen for the Chat bucket, with the same mandatory Google step. After that it never asks again unless something expired.
- Each sign-in is detected automatically ("Signed in to GST — detected automatically"); the person is never told to press a button unless detection fails.

### A.6.2 A sign-in runs out during a run

1. The run **stops**. It does not fail and it does not guess.
2. The browser opens that app's **login page** (not the first page of the workflow) and stays there.
3. The middle column says in plain words: "Your GST sign-in ran out. Please sign in again; we'll carry on."
4. When Conxa sees the person is signed in, it **continues** (or **restarts**, see B.7 for when each is safe).
5. A **scheduled or unattended run** does not open a window. It stops and puts up a desktop notice naming the app. The person signs in next time they open Conxa and the run can be restarted from the log.

### A.6.3 Keeping the next sign-in cheap

While signing in, Conxa quietly notes, per app: the **login address** and **how to tell that the person is signed in** (an address reached, a cookie, or something on the page). Those two facts (no password, no cookie value) are saved for the group, so the next person's setup starts from a ready list and expiry is spotted fast. Nothing about this is shown on screen.

## A.7 Everyday rules for the whole app

- Plain words by default (no selectors, step IDs, logs, config). Technical depth sits one click behind **Details** / **Advanced**.
- Anything a technical person does in Human Edit can be asked for in plain words in the builder chat, and the reverse.
- Never claim "100% reliable". Show measured numbers where numbers appear.

## A.8 Cloud side (admin only, in the dashboard)

- **Groups:** the admin creates groups at set-up and any time later, names them, adds people. People get Chat access to workflows released to their groups, and Builder access to groups where they hold a builder seat.
- **Releases:** an approved workflow waits in the admin's list. The admin picks groups and **Release**. Nobody else gets a workflow without this.
- **Name rule:** workflow names are unique inside a workspace; the cloud is the judge (A.4).
- **People assigned to groups** is the only thing that decides what a person sees. No per-group app sign-ins are configured on the cloud any more; only the login addresses and signed-in signals from A.6.3 are kept.

## A.9 Things to leave out of the first version (said plainly)

- Delete for chats (archive is enough).
- "After another workflow finishes" trigger.
- A visible cloud-version history page (only the small Version dropdown).
- A "New group" button in the app.

## A.10 Every start: sync with the cloud and check for updates

Each time Conxa is opened (and again each time it is restarted, including after an update), it does two things by itself, in this order:

1. **Update check.** Conxa asks the cloud whether a newer version of the app, or of the engine that runs workflows, exists.
   - **None:** nothing is shown.
   - **Available:** a calm banner at the top of the window: "A new version of Conxa is ready." with **Restart and update** and **Later**. Choosing Later never stops anything the person is doing; the banner returns at the next start. *Today a new app version is mandatory and blocks the app until applied (`UpdateRequiredScreen`); whether it stays blocking is open question O-11.* A run in progress is never cut off: the update waits until it ends.
   - **Engine updates** (the part that runs workflows) download quietly and apply at the next start; the person sees nothing.
2. **Sync.** Conxa pulls from the cloud everything this person is allowed to have and pushes anything waiting:
   - workflows released to the person's groups, new versions of ones they already have, and removals (a workflow released away, or a revoked sign-in, empties the computer);
   - the person's groups and permissions, which can change what tabs and workflows they see;
   - each group's app list (A.6.3);
   - draft versions and test results that could not upload earlier (A.5, offline case).

The sidebar footer shows one small line: "Syncing…" then "Up to date · just now". On failure: "Couldn't reach the cloud. Using what's on this computer." and Conxa keeps working with the last copy. Syncing never blocks the first screen; the app opens at once, and Chat and My workflows fill in when sync finishes. A person can press **Sync now** in the footer at any time.

---

# Part B — Technical

All paths are from the repo root. "Today" means the `local-first` branch at commit `1747bb65`.

## B.1 Shell and routes

Today (`conxa-builder/electron/renderer/src/components/shell/Sidebar.tsx`): one nav with Chat, My workflows, Publish, App maps, Chats and Groups, for everyone. New:

- Add a **mode** (`chat` | `builder`) at the top of the sidebar, remembered per computer. Default `chat`.
- **Chat mode nav:** `/chat` (new chat), `/my-workflows`, Pinned, Chats (`/chat/:id`), Schedule (`/schedule`).
- **Builder mode nav:** `/new` (new workflow form, default), App maps, Search, Pinned, per-group sections of workflows (`/w/:workflowId`).
- Show the Builder tab only when `me.can_build` (the permission already derived from `services/access.py`; the client reads it, never decides it).
- **Remove** the `/publish` route and its Sidebar entry (`pages/PublishPage.tsx`) once auto-sync and Approve land (B.8). Remove the "Groups" create button and the Group page sign-in pane (`components/SignInPane.tsx`, `GroupMenu.tsx`, `NewGroupDialog.tsx` sign-in parts, the Connect flow in `pages/GroupPage.tsx`).
- The browser column keeps its existing behavior (`components/shell/BrowserPane.tsx`, `useNativeViewRegion.ts`): 75 % of the window, a native view, hidden while a dialog is open. The slide-in is a renderer animation of the column width; the native view's region is updated each frame by the existing hook. Needs a check that the animation does not trip the "never shrink a view to 0×0" rule (`browser_panel.js`): animate the column, keep the view's own size fixed, `setVisible(false)` when closed.

## B.2 Chat storage (local only)

- New local store `chats` in the Python backend (SQLite via `conxa_core` DB or a small JSON store under the app data folder), one row per chat: `id`, `title`, `created_at`, `updated_at`, `pinned`, `archived`, `messages[]`.
- `title` is set once, from the first user message, `strip()` and cut at 40 characters on a word boundary; `rename` overwrites it.
- Handler additions in `conxa-builder/python/handlers/` (new `chats.py`, same registration style as `runs.py`): `chat_list`, `chat_get`, `chat_rename`, `chat_pin`, `chat_archive`. IPC names mirror the existing handler pattern.
- Chat payload to the model stays `conxa_compile/run_chat.py::payload` unchanged. Chat history is **not** in `studio_sync_files.allowed_path`; add a test that it stays out.

## B.3 Run screen and plain-language log

- Workflow page = today's card in `components/myWorkflows/` plus the input form; click on the list row opens it in the middle column (route `/my-workflows/:id`).
- On **Run**: renderer asks the browser panel to open (`kind: "run"`; today kinds are `test | record | signin`, `BrowserPane.tsx` and `docs/TRD.md` §4.7a), then calls the existing run handler (`handlers/runs.py` → `computer_runtime.run_workflow`).
- **Plain log source.** The runtime already emits step events. Each compiled step carries a human description from the compile stage (what the person did). Map the events to lines `{ step_id, plain_text, state: running|done|failed|needs_you, ts }`. Rules: use the step's own words; never put a typed value, page text, label or address in a line unless the person already sees it in the form they filled in (usage reports carry codes and counts only, `tracker.js::reportFields`; the on-screen log is local but must not be copied into any report). **Details** shows the existing technical stream.
- Add a derived `plain_log` stream in `computer_runtime` (Python) rather than changing `runtime/` events, so the engine contract stays one version. If a step has no description, the line falls back to the action kind ("Clicking a button").

## B.4 Schedule and triggers

- Reuse `scheduler_daemon.js` (MCP client over stdio; scheduled runs pass `watch: false`, `_trigger: "scheduled"`).
- UI at `/schedule` lists the daemon's schedules (list, pause, remove, run-now).
- Triggers: `time` (built), `folder_arrival` (needs a file-watcher in the daemon, same unattended rules, one run at a time per computer, journal per file so a file is never run twice — same promise as list rows, `run_list.py`). Mark any trigger that fails closed if the watched folder is missing.
- Unattended runs: stop-and-notify behavior unchanged (`desktop_notify.js`).

## B.5 Builder: new workflow, name check

- `NewWorkflowPage.tsx` becomes the default Builder route. Fields as A.4. Group list comes from `/api/v1/me/groups` (the groups the signed-in person may build in; the server filters, `services/access.py`).
- **Name check:** `GET /api/v1/workflows/name-check?name=…&workspace=…` (auth: the person's own token; the workspace comes from the token, not the query). The server normalises (`strip`, collapse spaces, case-insensitive, Unicode NFKC) and returns `{available: bool}`. The same check runs again, authoritative, on the create call: a loser of a race gets `409 name_taken` and the form shows the same amber message. Debounce 400 ms.
- **Offline:** the field cannot confirm. Show "Can't check the name offline" and let the person continue; the create call on reconnect is the real check, and a clash then asks for a rename without losing the recording.
- Docs to update: `docs/TRD.md` (endpoint), `docs/Backend-Schema.md` (unique index on `(workspace_id, normalized_name)`).

## B.6 Buckets

### B.6.1 What a bucket is

One **encrypted Playwright storage state file per `(workspace_id, group_id, kind)`** on this computer, `kind ∈ {builder, chat}`. It is the same format the engine already seeds and captures (`host_view.py::seed_storage_state` / `capture_state`, `storage_state.merge_storage_states`), only keyed differently:

- Today: `cache/sessions/{co}__{appId}_state.json` (one per app).
- New: `cache/sessions/{workspace}__{group}__{kind}_state.json` (one per bucket).

Encryption stays AES-256-GCM, key in the OS keychain (`docs/TRD.md` §5.3).
A bucket is **never uploaded**: `studio_sync_files.allowed_path` must reject it (already rejects saved sign-ins; add a test with the new filename). Because of this, **every person signs in on their own computer**; a bucket does not travel with the workflow.

### B.6.2 Seeding and saving

- A recording or test run seeds from the **builder** bucket; a normal, scheduled or chat run seeds from the **chat** bucket. A bucket file is read at session start into the run's own browser session (CDP, as today) — never into the person's own Chrome.
- On a sign-in screen, the panel runs with `kind: "signin"` (exists) against a **scratch session**, and on **Done** the result is merged into the bucket file with `os.replace` from a `.pending` file (keep the existing pending-file rule, so a cancelled sign-in never overwrites a good bucket).
- After a successful run, write back refreshed cookies **only if** the bucket was the source (so rotating tokens stay alive). *Proposed; needs a check that the write-back does not race another run on the same bucket (one run per computer by default, so a lock file next to the bucket is enough).*

### B.6.3 Google first

- The checklist's first row is fixed to Google. **Done** is disabled until a Google sign-in is detected (cookie `SID`/`__Secure-1PSID` present on `.google.com`, or the account page reached).
- **Risk (needs a real test):** Google blocks sign-in in browsers it thinks are automated ("This browser may not be secure"). Conxa signs in inside Electron's own web view, not a Playwright-launched browser, which is the best case, but we must test it before committing. If it fails on real accounts, fallbacks to decide with the owner: (a) hide automation markers in the sign-in view only (no-detection-evasion rule applies; I would not do this), (b) sign in through the installed Chrome with a Conxa profile, then import cookies, (c) make Google non-mandatory and only required when a workflow needs it.

### B.6.4 The app list for a group (no session data)

Keep a **per-group list of apps** on the cloud, now with no session: `{ id, name, login_url, success_signal }`, where `success_signal` is the existing learned `auth_definition` (`learn_auth`). Added automatically when a person signs in to a new site in the builder bucket (host + login URL + the signal Conxa observed). Written through the same sync path as other group metadata. Stored fields are checked by the existing scrubber: no cookie names that carry values, no page text. Edit rights: authors can add, the admin can remove.

### B.6.5 What a workflow says it needs

The build already writes `manifest.visited_apps` (ids of the group's apps matching the start address and the recorded hosts). Keep it. It becomes the list the **run pre-flight** checks against the **chat bucket**: for each app, run its `success_signal` probe in a hidden page; missing apps are collected and shown as the sign-in checklist (A.6.1). A browser checked for fewer apps is never reused for a skill that needs more (existing rule).

### B.6.6 Removal list (old sign-in model)

- Group page Connect flow, `SignInPane`, per-app "Connect" buttons, `cmd_start_group_app_auth` / `cmd_finish_group_app_auth` / `cmd_cancel_group_app_auth` in the Python handlers (replaced by bucket sign-in commands: `bucket_signin_start`, `bucket_signin_finish`, `bucket_signin_cancel`).
- Per-app `GroupApp.captured_at`, `checked_at`, `run_expired_stamp` session bookkeeping (replace by per-app `expired` on the bucket).
- The "amber host · no sign-in chip" is kept: it now means "this app is not in the group's list".
- Migration: on first launch of the new version, existing per-app session files are merged into the group's **builder** bucket and **chat** bucket (copy to both; they are the same person's sessions) and the old files deleted after the merge succeeded. If merge fails, keep the old files and show nothing.
- Rule "a pack without `groups`… fails" (TRD §5.3) stays; the `groups` list in the manifest now carries the app list from B.6.4 instead of per-app sessions.

## B.7 Mid-run expiry: stop, show the login page, resume or restart

Today: an app fault (`run.js::detectFault`) ends the run, and `_meta["conxa/session_expired"].apps` names the apps. New state: **`needs_sign_in`**, a parked run, not a failed one.

1. Engine detects expiry (login page reached, 401/403 on the app, or the app's `success_signal` no longer true). It stops before the step acts, records `parked: {reason: "sign_in", app_id, step_index}` and emits the same `session_expired` meta.
2. The host panel navigates to the app's `login_url` and keeps the run's page open (the panel is a host-owned page; the existing size and shield rules apply; the input shield is lifted with `handover.js::disarm` because the person must type).
3. A watcher polls `success_signal` (and the leave-the-login-page autosave already used by sign-in). On success: save the refreshed state into the **chat** bucket (or builder bucket for a test/recording run).
4. **Continue vs restart (rule, not a guess):**
   - **Continue from the failed step** when the failed step is the first step on a page the person is signed in to and nothing irreversible ran before it in this run → resume at that step on its original tab (`tabs.js::resolveStepPage`; if the tab is gone the step fails, no fallback).
   - **Restart from the beginning** only when no step with an effect has run (read-only so far).
   - Otherwise **stop** and say so in words ("Part of this already ran. Start again from the log to be safe"); list rows run by a loop keep the existing journal rule: a row written to the journal is never run twice, so a restart skips finished rows.
   - If a person is watching and both choices are legal, **ask** (two buttons). Nobody is watching: never ask, never choose a consequential path; stop and notify.
5. Test and recording runs use the same machinery with the **builder** bucket.

## B.8 Auto-sync of drafts, Approve, and release

Rules that stay (do not work around): the cloud never records, compiles or executes; nothing is released without the admin; a submitted version number is never overwritten; sync moves only what `conxa_core/studio_sync_files.py` allows (never video, screenshots, downloads or saved sign-ins).

### B.8.1 Draft revisions

- Each time the local pipeline produces a changed compiled workflow (compile done, a question answered, an edit, Human Edit save), upload it as a **draft revision** to the cloud through the existing studio-sync path, in a background queue (debounced 2 s, retried with back-off, persisted so a quit does not lose it).
- Draft revisions use a **separate counter** from submitted version numbers. Overwriting a draft revision is fine (latest wins); a submitted version number is never touched.
- A draft is visible only to its author and to the admin as "in progress". It is never downloaded by other computers.
- A recording that lives on another computer (arrived by sync without video) keeps the existing rule: no rebuild.

### B.8.2 Test results to the cloud

On test finish, post `{workflow_id, draft_revision, outcome, failed_step_index?, started_at, duration_ms, step_counts}`. Never a typed value, page text, screenshot, address or file name (same restraint as `tracker.js::reportFields`). The Approve button's server-side check uses it: `outcome == passed` on the **current** draft revision.

### B.8.3 Approve

- `lifecycle.allowed_actions` (`conversation/lifecycle.py`) drops `publish`; the Approve step offers `approve` after a passed test. Existing line 153 maps `approved` to `["test","edit","publish"]`; change `publish` to nothing (or to `release request` if the owner wants the author to nudge the admin).
- **Approve** = freeze the current draft revision as a new **submitted version** (numbered, never overwritten) and mark it available to the author's own Chat. This reuses the existing submit endpoint so approval, audit and admin queue stay the same. Rename the author button from "Submit" to **Approve** in the UI only.
- The admin sees it under "Waiting for release" and releases to groups. Permissions follow `released_group_id` (`services/access.py`). AI fixes keep their own path (`POST /workflows/{gen}/ai-fixes`, `ai_fix_guard.check`).
- Chat skills and My workflows list: approved-by-me workflows plus anything released to my groups; the sync (`runtime/sync.js`, signed-in token, `POST /computer-sign-in`) is unchanged.

### B.8.4 The Publish page

Remove it, and the `Publish` count badge in the sidebar. The admin's "Waiting for release" list stays in the cloud dashboard only.

## B.9 Groups and people (cloud)

- Groups already exist (`services/access.py`, group permissions). Add or confirm: admin creates groups from the dashboard's setup flow and the Team page; people assigned with a role per group (`run`, `build`).
- `/api/v1/me` returns the person's groups with permission flags; the app reads that, never infers it.
- A token with a `client_id` is never admin (unchanged). The app has no group-create or role-edit UI.

## B.10 What changes in docs

- `docs/UI-UX-Brief.md`: new §12 shell (two tabs), My workflows run screen, Schedule page; remove §2.11 Publish.
- `docs/App-Flow.md`: author flow without Publish; sign-in flow with two buckets.
- `docs/TRD.md`: §5.3 (workflow groups and sign-in) rewritten for buckets; §16 (approve and release) for draft revisions and Approve; new `name-check` endpoint.
- `docs/Backend-Schema.md`: draft revision, unique name index, group app list without session fields.
- `docs/Security.md`: new gaps if any are opened by B.6.3 and B.8.2.

## B.14 Start-up sync and update check

Mostly existing machinery; this section fixes the order and the rules.

**Order on every launch (cold start, restart, after an update):**

1. Window opens at once from local data. Sign-in gate as today (`renderer/src/App.tsx`: deps bootstrap → update check → sign-in → legal acceptance → routes). Dev builds skip the update check (`IS_DEV`, unchanged).
2. **Update check** (`docs/Auth-and-Updater.md` §2.1): cloud `studio-manifest` + electron-updater `latest.yml`. New behavior only if O-11 is answered "quiet": instead of the blocking `UpdateRequiredScreen`, show the non-blocking banner (A.10) and apply on **Restart and update**; keep the blocking screen only when the manifest sets a `min_app` floor that the running version is below (same idea as the engine's `min_host` floor). Never apply an update while a run, recording or test is active (`CONXA_MAX_CONCURRENT_RUNS` slot or recording flag set); queue it.
3. **Engine self-update** (`runtime/bootstrap.js` + `server.js`): fetched fresh on every launch, signed manifest verified (Ed25519, `CONXA_MANIFEST_SIGNING_KEY`), `min_host` enforced twice, last verified cached manifest used on network failure. Unchanged.
4. **Sync** in the background, after sign-in, through `runtime/sync.js` with the person's own token (`POST /computer-sign-in`; there is no shared sync key). Steps, each independent so one failure does not stop the others:
   a. **Pull** workflows: skill-pack delta sync (`docs/Auth-and-Updater.md` §2.2 "Skill pack delta sync"); a revoked sign-in is answered with an empty list so the machine empties.
   b. **Pull** `/api/v1/me`: groups, roles, permission flags; the renderer re-derives which tabs show (Builder tab on `can_build`).
   c. **Pull** each group's app list (B.6.4).
   d. **Push** the draft-revision queue and pending test results (B.8.1, B.8.2), oldest first, idempotent by `(workflow_id, draft_revision)`.
   e. **Push** the usage audit lines queued while offline (codes and counts only).
5. Status goes to the sidebar footer through the existing `SyncStatus` component (`components/shell/SyncStatus.tsx`): `syncing | ok(last_at) | offline | failed(reason)`. Plain text only; reason behind a details link.

**Rules**

- **Non-blocking.** The first screen never waits on sync. Execution waits only on the startup sync the engine already awaits before `execute_skill` (typically under 1 s; failures fall through to cached data, `docs/TRD.md` ~l.405).
- **Offline is normal.** No cloud → cached workflows, local chats, queued pushes. A cloud answer of "revoked" is the only thing that empties the computer; a network error never does.
- **Same timing for a restart as a first launch.** "Restart" after an update is a normal launch: it runs the whole list again.
- **While running.** A sync that finds a newer version of a workflow does not swap it under a run in progress; the run finishes on the version it started with, and the new one is used from the next run. A workflow removed by the admin mid-run is removed after the run.
- **Periodic re-check.** The same sync also runs when the window regains focus after more than 15 minutes, and by **Sync now**; update check repeats every 6 hours while the app stays open, so a computer left on for days still hears about an update. *(Intervals are proposals; confirm in O-12.)*
- **Local-only data never leaves.** Chats, buckets and typed values are not part of any push (B.2, B.6.1, B.8.2).
- **Logging.** One line per launch in the local log: update result, each sync step's outcome and duration. No names or values.

**Docs:** `docs/TRD.md` (startup order), `docs/Auth-and-Updater.md` §2.1 if the blocking screen changes, `docs/UI-UX-Brief.md` (banner, footer line, Sync now), `docs/App-Flow.md` (launch flow).

## B.11 Build order (suggested)

1. **Shell:** two tabs, new sidebars, routes, remove Publish page. No behavior change underneath.
2. **Chat store:** local chats, auto-title, pin, rename, archive.
3. **Run screen and plain log;** the slide-in browser.
4. **Name check** endpoint and form.
5. **Buckets:** storage, sign-in checklist, Google first, pre-flight against the chat bucket, migration of old sessions, removal of the old sign-in UI.
6. **Mid-run expiry** (B.7).
7. **Draft auto-sync, test result upload, Approve,** and the admin's "Waiting for release" list.
8. **Schedule page** polish and folder trigger.
9. **Start-up sync order, update banner, footer status and Sync now** (B.14). Steps 4d and 4e depend on step 7.

Each step ships on its own and is tested before the next (reproduce → fix → verify; never re-run passed cases).

## B.12 Rule clashes (where a wish meets an existing rule)

| Wish | Rule it touches | How this spec keeps both |
|---|---|---|
| "Published to cloud in the background, no Publish button" | "Nothing is released without the admin. A submitted version number is never overwritten." | Background upload is a **draft revision** the admin and author alone see. Only **Approve** makes a submitted version; only the **admin** releases it. |
| "Test results go to the cloud" | "A run sends the cloud only an audit line." | Test results carry outcome, failed step number, duration, counts only; no values or page content. Needs the owner's yes (O-3). |
| "Author clicks Approve" | The admin "approves" today. | Rename in the UI only; the admin's step is called **Release**. Needs the owner's yes (O-2). |
| "Two buckets per group" | "Studio sync moves only what `studio_sync_files.py` allows. Never … saved sign-ins." | Buckets stay on the computer, per person. They do not follow a workflow. |
| "Stop, open login page, continue or restart" | "An app fault … ends the run before any recovery." | Expiry becomes its own stop reason (`needs_sign_in`), a parked run; other faults still end the run. Resume rules in B.7 keep "a row is never run twice". |
| "Google sign-in is mandatory" | None, but a risk (B.6.3) | Test with real accounts before building around it. |
| "Chats history" | "Customer's data stays with the customer." | Chats stay on this computer; nothing syncs. |

## B.13 Open questions for the owner

1. **O-1. Schedule position.** The owner asked for Schedule *below* Chats. This spec pins it under the chat list so history never hides it. OK?
2. **O-2. Word "Approve".** Today the admin approves and the author submits. Use **Approve** (author) and **Release** (admin) in the UI?
3. **O-3. Test results to the cloud.** Confirm what may leave the computer: outcome, failed step number, duration, counts. Nothing else.
4. **O-4. Google mandatory.** Keep it mandatory even if Google refuses sign-in in Conxa's browser for some accounts (B.6.3)?
5. **O-5. Same person in many groups.** Two buckets per group means one person in three groups signs in to Google three times. Share one Google sign-in across groups (one extra "Google" bucket), or keep fully separate?
6. **O-6. Chat access for authors.** Can an author run their own approved-but-unreleased workflow from Chat, as the owner described? (Assumed yes in A.5.)
7. **O-7. Archive vs delete for chats.** Archive only in the first version (assumed).
8. **O-8. Name rule.** Unique across the whole workspace (assumed), not just inside the group?
9. **O-9. Restart vs continue.** Is the rule in B.7 step 4 what the owner wants, or should the person always choose?
10. **O-10. Triggers.** Only time and "file arrives in folder" in the first version?
11. **O-11. Update behavior.** Keep today's rule (a new app version blocks the app until applied), or show a quiet "Restart and update" banner with a blocking screen only below a minimum version?
12. **O-12. Re-check timing.** Update check every 6 hours and sync on window focus after 15 minutes: right, or different?
