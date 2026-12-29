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
3. **Schedule** button, directly under My workflows.
4. **Pinned** section (only shown if something is pinned): pinned chats.
5. **Chats** section: chat history, newest first. This part scrolls.
6. **Footer: the same as today, in both tabs.** Settings, workspace, compile credits and AI credits used, sync status. It does not change when the person switches tab.

**Settings opens as a pop-up window** over the app. It holds everything that is not day-to-day work, including the **Archived** page (chats and workflows the person archived; see below).

### Chat screen

Looks and feels like any AI chat: a message list, one text box at the bottom, Send. Nothing technical.

- Conxa may suggest a workflow in words ("I can run *Download GST returns* for you"). It only proposes; a button the person presses runs it (rule today: `run_chat.py`). The suggestion shows the workflow's own form with values filled in, **Run** and **Schedule it**.
- What goes to the AI is unchanged: workflow names, input names, whether recent runs finished, and the person's message. Never what a run read or returned.
- The approved workflows a person can use are called **skills** inside the chat. "My workflows" is the same list as a page.

### Chat history

- The **name** of a chat is a short title made **from** the first thing the person typed, not a copy of it: three to six plain words ("GST returns for April"), not the whole sentence. It appears a moment after the first answer and the person can **Rename** it at any time; a renamed title is never changed again.
- If the title cannot be made (offline, no AI answer), the chat shows the first words of the prompt, cut at a word, until a title arrives or the person renames it.
- Each chat row has a small menu: **Pin**, **Rename**, **Archive**.
- **Pinned** chats move to the Pinned section and leave the Chats list.
- **Archive** hides a chat from the list. Archived chats live in **Settings → Archived** (the footer's Settings pop-up). There, **Unarchive** puts a chat back in the list. There is no Archived link in the sidebar.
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
6. **After a run:** the browser **stays exactly as it ended** (same page, same tabs) until the person presses **Done** in the chat. Nothing closes it by itself, not a timer, not another run. **Done** closes the browser and returns the middle column to the workflow's page. **Run again** sits beside Done.
7. **A run with a list (for example a spreadsheet of 50 rows).** The run does not end when the first row succeeds. It goes on row by row and ends only after the **last** row (the 50th). The log shows "Row 7 of 50" and a count of done, failed and left. The result sentence and the **Done** button appear only when all rows have been tried (or the person pressed **Stop after this row**). How a failed row is treated stays as it is today.

### Schedule

- The **Schedule** button opens a page listing what runs by itself: workflow, when or what triggers it, last result, **Pause** and **Remove**.
- **New schedule**: pick a workflow, fill its inputs, then pick a **trigger**:
  - **At a time** — a time, days of the week (weekdays only option). *Exists today.*
  - **When a file arrives in a folder** — pick the folder. *The folder part exists for lists; a folder-watch trigger is to be confirmed in code.*
  - **When another workflow finishes** — *suggested, not asked for; leave out of the first version unless the owner wants it.*
  - **Run now** — a test button on every schedule.
- A scheduled run starts without the person. If it needs a decision or a sign-in it does **not stop**: it **pauses where it is** and waits. Conxa shows a desktop notice ("Download GST returns is waiting for you") and a badge on **Schedule**. When the person opens Conxa, the question appears in that run's log in the middle column (same amber box as a normal run, no pre-selected answer). Answering resumes the run from the same step. Until answered, the run holds its place; the browser stays open but hidden, and does not take over the screen. The Schedule page shows such a run as "Waiting for you".
- A paused scheduled run holds this computer's one run slot, so later schedules wait their turn and are shown as "Waiting for the earlier run". The person can always press **Stop this run** instead of answering. If nobody answers for **12 hours**, the run stops cleanly and the bell says so (A.11); after **1 hour** the admin is told.

## A.3 Builder tab

### Sidebar, top to bottom

1. **New workflow** button (default screen, A.4).
2. **App maps** (as today).
3. **Search** (Ctrl K, as today).
4. **Pinned** section: pinned workflows.
5. One section **per group the person may build in**, titled with the group's name. Under each, its workflows. Every workflow row **is its own conversation** (what the person chats about while building it). Row menu: **Pin**, **Rename**, **Archive**. Archived workflows live in **Settings → Archived**, where **Unarchive** and (for authors) **Delete for good** are found; delete is therefore one step behind, not removed. A small glyph shows state (ready / needs you / failed / in progress), same shapes as today.
6. **Footer: the same as the Chat tab and as today.** Settings (opens the pop-up), workspace, credits, sync status.

Groups are created by the admin on the cloud dashboard; the Builder tab can only list them. There is no "New group" button in the app.

### A.4 New workflow (the default Builder screen)

A short form:

| Field | Notes |
|---|---|
| **Name** | Checked against the cloud as the person types (after a short pause). If the name is taken in this workspace, the field turns amber: "A workflow called this already exists. Pick another name." Start recording stays off until the name is free. |
| **Group** | A dropdown of the groups this person may build in. |
| **Start address** | The first site the workflow opens. |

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

## A.6 Sign-ins: two buckets per computer

The old way (a sign-in for each app inside each group, set up on the group page) **goes away**. Replace it with **two buckets per computer** (built 2026-12-07: not per group; Google signed in once serves every group):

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
  4. **Finish** — saves the bucket; enabled once Google is done.
- **Chat tab → before the first run in a group:** the same screen for the Chat bucket, with the same mandatory Google step. After that it never asks again unless something expired.
- **Signing in to an app ends only when the person says so.** When Conxa sees that the person looks signed in, the row says "Looks signed in" with a green tick, and the **Done signing in** button beside it becomes active. Pressing **Done signing in** saves that app's sign-in and closes its tab. Conxa never moves on by itself, so a person who is still typing a one-time code is never cut off. If detection fails, the button is active anyway.
- **A new person on a new computer.** After they sign in to Conxa and the first sync arrives, every group they belong to already shows its app list from the cloud (A.6.3): "To use *GST Team* you need to sign in to: Google, GST portal, TRACES". Each row has **Sign in** and, where the group knows a sign-up page, **Create an account**. They do not need to find out which apps a workflow uses; the group says so before the first run or first recording.

### A.6.2 A sign-in runs out during a run

1. The run **stops**. It does not fail and it does not guess.
2. The browser opens that app's **login page** (not the first page of the workflow) and stays there.
3. The middle column says in plain words: "Your GST sign-in ran out. Please sign in again; we'll carry on."
4. The person signs in, then presses **Done signing in**. Only then does the run **continue** (or **restart**, see B.7 for when each is safe).
5. A **scheduled run** does the same but waits: it pauses, shows a desktop notice naming the app, and keeps its place until the person opens Conxa, signs in and presses **Done signing in** (A.2, Schedule).

### A.6.3 Keeping the next sign-in cheap

While signing in, Conxa quietly notes, per app: the **login address** and **how to tell that the person is signed in** (an address reached, a cookie, or something on the page). Those two facts (no password, no cookie value), plus the app's sign-up page when the author gives one, are saved for the group, so the next person's setup starts from a ready list and expiry is spotted fast. The list is what a new person sees first (A.6.1). The admin can also add or remove an app in the dashboard.

## A.7 Everyday rules for the whole app

- Plain words by default (no selectors, step IDs, logs, config). Technical depth sits one click behind **Details** / **Advanced**.
- Anything a technical person does in Human Edit can be asked for in plain words in the builder chat, and the reverse.
- Never claim "100% reliable". Show measured numbers where numbers appear.

## A.8 Cloud side (admin only, in the dashboard)

- **Groups:** the admin creates groups at set-up and any time later, names them, adds people.
- **Who can use what (admin decides, per person):**
  - **Chat access:** may use the Chat tab, run and schedule workflows released to their groups.
  - **Builder access:** may use the Builder tab, and only in the groups the admin ticks for them.
  - A person can have either or both. Someone with neither sees "Ask your admin for access". The admin can change this at any time; the app picks it up at the next sync (A.10) and hides the tab.
- **Releases:** an approved workflow waits in the admin's list. The admin picks groups and **Release**. Nobody else gets a workflow without this.
- **Name rule:** workflow names are unique inside a workspace; the cloud is the judge (A.4).
- **People assigned to groups** is the only thing that decides what a person sees. No per-group app sign-ins are configured on the cloud any more; only the login addresses and signed-in signals from A.6.3 are kept.

## A.9 Things to leave out of the first version (said plainly)

- Delete for chats (archive is enough; Delete for good exists only for workflows, in Settings → Archived).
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

## A.11 Notifications: the bell

> **Changed 2026-12-06 (owner):** the bell is on the cloud dashboard only (admin lines). The app title bar has no bell. Lines below for the app bell are no longer built.

A **bell icon sits at the top right** of the window (in the title bar, on both tabs, the same place always), and the same bell sits at the top right of the cloud dashboard for the admin. A small number on it counts what is unread. Clicking it opens a list, newest first; each line is one plain sentence, a time, and a click target that opens the right place. **Mark all as read** sits at the top.

**What a person gets in the app bell:**
- A run is **waiting for you** (a decision, a sign-in, a tie), with the workflow's name. Click → that run's log with the question.
- A scheduled run **finished** or **failed**; a run you started that finished while you were elsewhere.
- A run **waited 12 hours and was stopped** because nobody answered.
- A new workflow was **released to your group**, or a new version of one you have.
- Your **Chat or Builder access changed**.
- A sign-in **expired** for an app (so you can fix it before the next run).
- An **update is ready** (same as the banner, A.10), or Conxa **couldn't sync**.

**What the admin gets in the dashboard bell:**
- A run in the company has been **waiting for a person for more than one hour**: "*Download GST returns* (scheduled, GST Team, Ravi's computer) has been waiting for an answer for 1 hour." It names the workflow, group, person and the reason in plain words (sign-in or decision), never the popup's own text. It updates to "stopped after 12 hours" if that happens.
- A workflow is **waiting for release** (approved by an author).
- An AI fix is waiting for the admin, unless auto-approve is on.

Rules:
- The bell is a list, not a gate. Nothing waits for a person to open it, and opening it never changes a run.
- The operating system's own pop-up notice (today's desktop notice) still appears for a run waiting for a person; the bell keeps the record.
- A line never holds a typed value, page text or file name. The bell is not a new place for private data.
- While the list is open, the browser on the right is hidden behind it, as it is for any pop-up.

---

# Part B — Technical

All paths are from the repo root. "Today" means the `local-first` branch at commit `1747bb65`.

## B.1 Shell and routes

Today (`conxa-builder/electron/renderer/src/components/shell/Sidebar.tsx`): one nav with Chat, My workflows, Publish, App maps, Chats and Groups, for everyone. New:

- Add a **mode** (`chat` | `builder`) at the top of the sidebar, remembered per computer. Default `chat`.
- **Chat mode nav:** `/chat` (new chat), `/my-workflows`, Pinned, Chats (`/chat/:id`), Schedule (`/schedule`).
- **Builder mode nav:** `/new` (new workflow form, default), App maps, Search, Pinned, per-group sections of workflows (`/w/:workflowId`).
- **Footer is shared by both modes** and unchanged (Settings, workspace, credits, `SyncStatus`). **Settings** opens `components/shell/SettingsDialog.tsx` as a pop-up; add an **Archived** section to it: tabs "Chats" and "Workflows", each row with **Unarchive**, and for workflows **Delete for good** (reuses `DeleteWorkflowButton`, so the technical path stays, one step behind). No Archived entry in the sidebar.
- Show the Chat tab only when `me.can_chat` and the Builder tab only when `me.can_build` (the permission already derived from `services/access.py`; the client reads it, never decides it).
- **Remove** the `/publish` route and its Sidebar entry (`pages/PublishPage.tsx`) once auto-sync and Approve land (B.8). Remove the "Groups" create button and the Group page sign-in pane (`components/SignInPane.tsx`, `GroupMenu.tsx`, `NewGroupDialog.tsx` sign-in parts, the Connect flow in `pages/GroupPage.tsx`).
- The browser column keeps its existing behavior (`components/shell/BrowserPane.tsx`, `useNativeViewRegion.ts`): 75 % of the window, a native view, hidden while a dialog is open. The slide-in is a renderer animation of the column width; the native view's region is updated each frame by the existing hook. Needs a check that the animation does not trip the "never shrink a view to 0×0" rule (`browser_panel.js`): animate the column, keep the view's own size fixed, `setVisible(false)` when closed.

## B.2 Chat storage (local only)

- New local store `chats` in the Python backend (SQLite via `conxa_core` DB or a small JSON store under the app data folder), one row per chat: `id`, `title`, `created_at`, `updated_at`, `pinned`, `archived`, `messages[]`.
- `title` starts as the first user message cut at 40 characters on a word boundary (the offline fallback). After the first assistant reply, a background call asks the **same AI the chat uses** (the admin's choice for everyday help; no fallback to Conxa's AI when the company has its own, `services/company_ai.py`) for a title of 3 to 6 words from that first message only. The call sends nothing but the person's own first message (already allowed by `run_chat.py::payload`), no workflow data. Result replaces the fallback unless `title_locked` is set. `rename` sets `title_locked = true`; the title is never regenerated after that. On failure the fallback stays.
- `archived` rows are listed only by the Settings → Archived page (`chat_list(archived=true)`), never in the sidebar.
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
- Triggers: `time` (built), `folder_arrival` (needs a file-watcher in the daemon, same pause rules (B.7a), one run at a time per computer, journal per file so a file is never run twice — same promise as list rows, `run_list.py`). Mark any trigger that fails closed if the watched folder is missing.
- **Unattended runs pause, not stop (owner decision 2026-12-06, replaces "stop if not watched" for scheduled and triggered runs).** See B.7a.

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

Keep a **per-group list of apps** on the cloud, now with no session: `{ id, name, login_url, signup_url?, success_signal }`, where `success_signal` is the existing learned `auth_definition` (`learn_auth`). Added automatically when a person signs in to a new site in the builder bucket (host + login URL + the signal Conxa observed). Written through the same sync path as other group metadata. Stored fields are checked by the existing scrubber: no cookie names that carry values, no page text. Edit rights: authors can add, the admin can add or remove in the dashboard. `signup_url` is optional and entered by an author or the admin; it is never guessed by code. **A new computer gets this list in its first sync (B.14 step 4c)**, and the renderer opens the sign-in checklist (A.6.1) for any group whose chat or builder bucket does not exist yet, before the first run or recording, with every app named.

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
3. A watcher polls `success_signal` only to show "Looks signed in" and enable **Done signing in**. It never resumes the run. The person presses **Done signing in** (panel control op, same seam as today's "I'm signed in"); only then is the refreshed state saved into the **chat** bucket (or builder bucket for a test/recording run) and the run resumed. The button is enabled even when detection did not fire.
4. **Continue vs restart (rule, not a guess):**
   - **Continue from the failed step** when the failed step is the first step on a page the person is signed in to and nothing irreversible ran before it in this run → resume at that step on its original tab (`tabs.js::resolveStepPage`; if the tab is gone the step fails, no fallback).
   - **Restart from the beginning** only when no step with an effect has run (read-only so far).
   - Otherwise **stop** and say so in words ("Part of this already ran. Start again from the log to be safe"); list rows run by a loop keep the existing journal rule: a row written to the journal is never run twice, so a restart skips finished rows.
   - If both choices are legal, **ask** (two buttons). If nobody is at the screen (a scheduled run), the same question is **parked** (B.7a), never answered by code; a consequential choice is never taken on anyone's behalf.
5. Test and recording runs use the same machinery with the **builder** bucket.

### B.7a Pausing instead of stopping (scheduled and unattended runs)

Owner decision 2026-12-06: an unattended run that needs a person **pauses and waits**. It does not stop. This replaces the rule "scheduled, triggered or unattended runs stop cleanly and alert" (`CLAUDE.md` Popups; `desktop_notify.js`) and needs `CLAUDE.md`, `docs/TRD.md` and the memory note updated when built.

- **What pauses:** an expired sign-in (B.7), a decision popup (`outcome_fork` the author never approved, `_meta["conxa/fork"]`), a near-match tie (`run.js::askWhichOption`), an irreversible step that needs a confirm, an `agent_span` confirmation. One parked state, `waiting_for_person`, with a `question` object (plain text, choices, which step).
- **What does not change:** nothing is ever answered on anyone's behalf; no pre-selected choice; no AI answers it. Never-pause-by-default for runs the author recorded as simple stays: a run pauses only where, today, it would have asked a watching person or stopped.
- **Where it waits:** the engine process stays alive, the host-owned browser page stays open but hidden (`setVisible(false)`, never 0×0, so the page behaves the same on or off screen). The step is not started; page state is untouched. The run holds its run slot and its per-computer lock (heartbeat lock file continues to be written, so other processes do not treat it as dead).
- **Telling the person:** `desktop_notify.js` notice naming the workflow and what is needed; a badge on Schedule; the Schedule page row says "Waiting for you"; opening the run shows the question in its log. Clicking the notice opens Conxa at that run, starting the app if it is closed (the scheduler daemon runs without the window).
- **Answering:** the answer goes back as the existing control message, the run resumes at the same step on the same tab (`tabs.js::resolveStepPage`). **Stop this run** is always offered.
- **Limits (decided 2026-12-06):** a paused run keeps the run slot, so every later schedule on that computer queues. After **12 hours** with no answer the run is **stopped cleanly** as "no one answered", with an audit line (`run_stopped`, code `no_answer_12h`), and the slot is freed. 12 hours is the default; the admin can change it in the workspace settings (stored with the other workspace settings, read at sync; the run reads it when it pauses, so a change applies to runs that pause afterwards).
- **Telling the admin:** at **1 hour** of waiting, the computer sends one `run_waiting` event (B.16). At the 12-hour stop it sends `run_stopped`. The admin sees both in the dashboard bell.
- **List runs:** a pause inside row N keeps rows 1..N-1 as done in the journal; the row is written to the journal before it runs and is never run twice, so resuming continues the same row, and a later restart skips finished rows.
- **Rule for watched runs:** unchanged: they ask at once, in the log.
- **Tests:** a scheduled run that hits each pause reason, with no one at the screen, waits and, after the answer, finishes; the 12-hour cap stops it; closing and reopening Conxa while a run is parked finds the question; two schedules queue behind a parked one.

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
- **Admin grants Chat and Builder access, per person.** Two switches on the Team page (and in the invite flow): **Chat access** (`can_chat`) and **Builder access** (`can_build`, with a list of the groups the person may build in). Roles and group permissions come only from `services/access.py`, never from what a client says; the new flags live there. A token with a `client_id` still cannot grant them.
- `/api/v1/me` returns the person's groups with permission flags and `can_chat` / `can_build` (+ buildable group ids); the app reads that, never infers it. Both are re-read at every sync (B.14 step 4b). Removing Builder access hides the tab at the next sync; drafts already saved stay on the cloud for the admin. The server also rejects a draft upload, name check or approve from a person without `can_build` for that group (`403`).
- Group app list (B.6.4) is edited by the admin in the dashboard (add, remove, set sign-up page).
- A token with a `client_id` is never admin (unchanged). The app has no group-create or role-edit UI.

## B.10 What changes in docs

- `docs/UI-UX-Brief.md`: bell and notification list (A.11); new §12 shell (two tabs), My workflows run screen, Schedule page; remove §2.11 Publish.
- `docs/App-Flow.md`: author flow without Publish; sign-in flow with two buckets.
- `docs/TRD.md`: §5.3 (workflow groups and sign-in) rewritten for buckets; §16 (approve and release) for draft revisions and Approve; new `name-check` endpoint.
- `docs/Backend-Schema.md`: draft revision, unique name index, group app list without session fields.
- `docs/Security.md`: new gaps if any are opened by B.6.3, B.7a (a parked run holds a slot) and B.8.2.
- `CLAUDE.md` Popups section and memory note `nothing-pauses-by-default`: scheduled runs pause, not stop (B.7a). `docs/Audit-and-Control.md`: new events (B.15). `docs/Backend-Schema.md`: `can_chat`, `can_build`, group app `signup_url`, audit events.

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

## B.15 Audit log: everything built or run is recorded

Owner decision 2026-12-06: whatever is built or run is written to the audit log. Today the audit trail is the run telemetry (`wf_start`, `wf_fail`, `policy_block`, …, `docs/Audit-and-Control.md`) and the dashboard Audit page (`app/(protected)/audit/page.tsx`). This extends it to building and to the new states.

**Events (one append-only line each; actor = signed-in person, plus workspace, group, workflow id, version or draft revision, time, result code):**

| Area | Events |
|---|---|
| Build | `wf_created`, `recording_finished`, `compiled`, `draft_saved` (revision number only), `question_answered` (question id, not the answer), `test_finished` (outcome, failed step number), `approved`, `archived`, `unarchived`, `renamed`, `deleted` |
| Admin | `released` / `unreleased` (groups), `access_changed` (who, chat / build flags), `group_changed`, `app_list_changed` |
| Run | `run_started` (trigger: `manual`, `chat`, `scheduled`, `list`; row count), `run_paused` (reason code), `run_resumed`, `run_finished` (result code; rows done / failed), `run_stopped` (by person, by cap, by fault) |
| Sign-in | `bucket_saved` (group, kind, app ids), `sign_in_expired` (app id) |
| Schedule | `schedule_created`, `schedule_changed`, `schedule_removed`, `schedule_paused` |
| App | `update_applied` (versions), `sync_failed` (step, code) |
| Waiting | `run_waiting` (reason code, minutes; sent at 60 minutes), `run_stopped` with `no_answer_12h` |

**What an event never holds:** a typed value, page text, a label, an address, a file name, a cookie, a password, a chat message or an AI answer (same restraint as `tracker.js::reportFields`). Names of workflows and apps are allowed (they are the company's own).

**Delivery:** each event gets a client-made `event_id` (UUID), is written to a local queue first, and goes to the cloud at once when online, otherwise at the next sync (B.14 step 4e). The cloud ignores a repeated `event_id`. The queue is persistent, so a quit or a crash loses nothing; a run whose events could not be delivered still shows in "started vs completed vs abandoned" (existing reconciliation).

**Reading:** the admin sees all events for the workspace in the dashboard Audit page, filterable by person, group, workflow, area and date. An author or runner sees their own recent activity from Settings → Activity (read only). Retention follows the existing policy (`docs/Audit-and-Control.md` §4). The person cannot delete an event (§1 of that doc).

**Tests:** build a workflow end to end and check each event appears once; kill the app mid-run and check the queue delivers at the next start; a repeated upload makes no duplicates; no event contains any value from a fixture run.

## B.16 Notifications and the bell

**In the app (title bar, top right):** a bell button in `components/layout/WindowTitleBar.tsx`, shown for everyone signed in. A popover list opens under it. A native browser view floats above every DOM element, so while the list is open the panel uses the same hide-the-view rule as dialogs (`useNativeViewRegion`); closing it brings the view back exactly as it was.

**Local store:** table `notifications` in the local DB: `id`, `kind`, `text` (one plain sentence), `route` (where a click goes, e.g. `/schedule/run/:id`), `created_at`, `read_at`, `source` (`local` | `cloud`), `dedupe_key`. Handlers in `conxa-builder/python/handlers/` (new `notifications.py`): `notification_list`, `notification_mark_read`, `notification_mark_all_read`. A `dedupe_key` such as `run_waiting:<run_id>` stops a second line for the same thing. Notifications are **local to this computer** and are not synced up; nothing in them is stored in chat history.

**Where they come from**
- **Local events:** run finished or failed, run waiting for a person, 12-hour stop, sign-in expired, update ready, sync failed. Raised by the same code that writes the audit event (B.15), so a bell line and an audit line cannot disagree.
- **Cloud events for this person:** a release to their group, a new version, an access change. They arrive in the sync (B.14 step 4b) in a `notices[]` list with a server id; the client keeps the last seen id to avoid repeats.

**Admin bell (cloud dashboard):**
- Table `notifications` in the cloud DB: `workspace_id`, `audience` (`admin`), `kind`, `text`, `ref` (workflow id, group id, person id), `created_at`, `read_by`, `dedupe_key`.
- `GET /api/v1/notifications` (admin only, from `services/access.py`; a token with a `client_id` is never admin), `POST /api/v1/notifications/read`.
- **`run_waiting` rule:** the computer posts `POST /api/v1/events` with kind `run_waiting` when a parked run reaches **60 minutes**. Payload: `run_id`, `workflow_id`, `group_id`, `trigger`, `reason_code` (`sign_in` | `decision` | `tie` | `confirm`), `minutes`. **No question text, no app page text, no values.** The server turns it into one admin line (dedupe `run_waiting:<run_id>`) and updates it on `run_stopped` with `no_answer_12h`.
- **Offline:** the 1-hour post is queued with the audit queue (B.15) and sent at reconnect; the server uses the event's own time for "waiting since".
- **Who counts as admin:** the company's admins (the dashboard; more than one is allowed since 2026-12-12). Group owners and email are not part of this version.
- The dashboard bell reuses the Audit page's filters on click (jump to that run's timeline).

**Tests:** a parked run raises the person's line at once and the admin's at 60 minutes, once; answering clears nothing silently but marks the line "answered"; the 12-hour stop edits the admin line; a repeated post makes no duplicate; no payload contains question text; the popover hides the browser view and restores it.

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
10. **Audit events** (B.15). Start the event queue at step 1 so later steps emit from day one; the dashboard filters can come last.
11. **Pause-not-stop for unattended runs** (B.7a), after step 6 (it reuses the same parked state).
12. **Access switches** (Chat access, Builder access, B.9) before step 1 ships to real users: without them the tabs cannot be gated.
13. **The bell** (B.16): local list first with run-waiting and run-finished lines; cloud lines and the admin bell after audit events (step 10) exist.

Each step ships on its own and is tested before the next (reproduce → fix → verify; never re-run passed cases).

## B.12 Rule clashes (where a wish meets an existing rule)

| Wish | Rule it touches | How this spec keeps both |
|---|---|---|
| "Published to cloud in the background, no Publish button" | "Nothing is released without the admin. A submitted version number is never overwritten." | Background upload is a **draft revision** the admin and author alone see. Only **Approve** makes a submitted version; only the **admin** releases it. |
| "Test results go to the cloud" | "A run sends the cloud only an audit line." | Test results carry outcome, failed step number, duration, counts only; no values or page content. Needs the owner's yes (O-3). |
| "Author clicks Approve" | The admin "approves" today. | Rename in the UI only; the admin's step is called **Release**. Needs the owner's yes (O-2). |
| "A scheduled run must ask and stay, pause not stop" | `CLAUDE.md` Popups: "a scheduled, triggered or unattended run stops cleanly and alerts" (owner 2026-12-05). | Owner decision 2026-12-06 replaces it (B.7a). Safeguards kept: nothing answered for anyone, a 12-hour cap, an admin alert at 1 hour (B.16), one run slot, hidden page. Docs and memory to be updated when built. |
| "Chat title made from the first prompt" | Chat sends the AI only names, input names, recent run outcomes and the person's message. | The first message is the person's own, so it may go; nothing else is added. Company AI never falls back to Conxa's. |
| "Everything built or run goes to the audit log" | "A run sends the cloud only an audit line." | Audit lines carry who, what, when and result, with codes and counts only (B.15). |
| "Two buckets per group" | "Studio sync moves only what `studio_sync_files.py` allows. Never … saved sign-ins." | Buckets stay on the computer, per person. They do not follow a workflow. |
| "Stop, open login page, continue or restart" | "An app fault … ends the run before any recovery." | Expiry becomes its own stop reason (`needs_sign_in`), a parked run; other faults still end the run. Resume rules in B.7 keep "a row is never run twice". |
| "Google sign-in is mandatory" | None, but a risk (B.6.3) | Test with real accounts before building around it. |
| "Chats history" | "Customer's data stays with the customer." | Chats stay on this computer; nothing syncs. |

## B.13 Open questions for the owner

1. **O-1. Schedule position.** *Answered 2026-12-06: Schedule sits directly under My workflows.*
2. **O-2. Word "Approve".** Today the admin approves and the author submits. Use **Approve** (author) and **Release** (admin) in the UI?
3. **O-3. Test results to the cloud.** Confirm what may leave the computer: outcome, failed step number, duration, counts. Nothing else.
4. **O-4. Google mandatory.** Keep it mandatory even if Google refuses sign-in in Conxa's browser for some accounts (B.6.3)?
5. **O-5. Same person in many groups.** Two buckets per group means one person in three groups signs in to Google three times. Share one Google sign-in across groups (one extra "Google" bucket), or keep fully separate?
6. **O-6. Chat access for authors.** Can an author run their own approved-but-unreleased workflow from Chat, as the owner described? (Assumed yes in A.5.)
7. **O-7. Archive vs delete.** *Answered 2026-12-06: archive for chats and workflows, in Settings → Archived; chats have no delete, workflows keep Delete for good there.*
8. **O-8. Name rule.** Unique across the whole workspace (assumed), not just inside the group?
9. **O-9. Restart vs continue.** Is the rule in B.7 step 4 what the owner wants, or should the person always choose?
10. **O-10. Triggers.** Only time and "file arrives in folder" in the first version?
11. **O-11. Update behavior.** Keep today's rule (a new app version blocks the app until applied), or show a quiet "Restart and update" banner with a blocking screen only below a minimum version?
12. **O-12. Re-check timing.** Update check every 6 hours and sync on window focus after 15 minutes: right, or different?
13. **O-13. How long may a paused scheduled run wait?** *Answered 2026-12-06: 12 hours, then stop cleanly with an audit line. Admin can change it.*
14. **O-14. Who is told.** *Answered 2026-12-06: yes. The admin is told after 1 hour of waiting, in a bell at the top right (app and dashboard). Email and group owners are not included.*
