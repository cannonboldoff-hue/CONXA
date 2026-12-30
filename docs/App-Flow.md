# App Flows

End-to-end flows for people, the cloud and the runtime, as they work today. Three places: the **Conxa app** (build and run), the **website** (admin only) and the **engine** (runs in the background on each computer). How each part works inside is in [`TRD.md`](TRD.md); every screen is in [`UI-UX-Brief.md`](UI-UX-Brief.md).

| § | Flow |
|---|---|
| 1 | [A company joins](#1-a-company-joins) |
| 2 | [A person gets Conxa and signs in](#2-a-person-gets-conxa-and-signs-in) |
| 3 | [First-run welcome and practice tour](#3-first-run-welcome-and-practice-tour) |
| 4 | [Build a workflow in one conversation](#4-build-a-workflow-in-one-conversation) |
| 5 | [Sign-in for a group's apps](#5-sign-in-for-a-groups-apps) |
| 6 | [Record](#6-record) |
| 7 | [Compile](#7-compile) |
| 8 | [Human Edit](#8-human-edit) |
| 9 | [Approve, release, roll back](#9-approve-release-roll-back) |
| 10 | [Get and run workflows](#10-get-and-run-workflows) |
| 11 | [When a run needs a person](#11-when-a-run-needs-a-person) |
| 12 | [Recovery and failure](#12-recovery-and-failure) |
| 13 | [Lists](#13-lists) |
| 14 | [Schedules](#14-schedules) |
| 15 | [Sync and updates](#15-sync-and-updates) |
| 16 | [Limits](#16-limits) |
| 17 | [Admin work on the website](#17-admin-work-on-the-website) |

---

## 1. A company joins

1. The admin signs up on the website with Clerk, then fills one company form (company, name, phone, position). Until it is saved every admin page is closed (`403 profile_incomplete`). Saving it creates the company.
2. The admin makes groups (**Workflows**) and adds people (**Approvals**): who they are, which groups they may run, which they may build in.
3. Conxa emails each person a one-time link (7 days). It opens `/welcome` already signed in, with no password. An admin goes to the dashboard; everyone else sees **Open Conxa** and **Download Conxa**. A used or old link says so and offers Sign in.

An email is an admin or an employee, never both. An employee's email on the website lands on a calm page with Open Conxa, Download Conxa and Sign out.

## 2. A person gets Conxa and signs in

One app for everyone. There is no company-specific installer and no licence key.

```mermaid
flowchart TD
    A[Download and run the Conxa installer] --> B[Conxa opens]
    B --> C[First start: fetch the engine and Chromium, SHA-256 checked]
    C --> D{Update waiting?}
    D -->|Yes, required| E[Update screen]
    D -->|No, or check failed| F[Sign In opens the browser]
    F --> G[Clerk sign-in, back to the app on localhost:52741]
    G --> H[Token kept in the OS keyring]
    H --> I[POST /computer-sign-in: this person on this computer]
    I -->|Plan is full| J[409 computer_limit: ask the admin]
    I -->|OK| K[Groups, workflows and app list come down]
```

What the person sees next depends on their groups: people who may build get the building tab, everyone gets Chat, My workflows, My applications and Schedule. A company's own computers are listed on the website; signing one out frees its place.

The token is refreshed by itself shortly before it expires. If the cloud cannot be reached the app says so and offers to try again. A corporate network that blocks downloads is shown the exact addresses to allow.

## 3. First-run welcome and practice tour

On a new computer, and after an update on one never asked, `/` opens `/welcome` until it is answered. Staff who only run get three cards (sign in to apps, run, schedule) and "Would you like a short tour?". People who build get the same question. Those who say yes pick one of four practice processes and a locked spotlight walks them: New workflow chat (filled in) → Send → sign in to the practice company (asked before recording, never Google) → record on the practice site → answer every question → test → Approve. Those who say no go to their usual tab (the builder's how-to-start page when nothing is built yet). While recording, the spotlight stays on the Recording card and the practice site draws blue notes in the browser that say what to click or type next; every other click does nothing, so every person records the same steps. Those identical recordings are compiled from stored model answers when they match the demo; a demo never asks a model (BUILD-118, BUILD-120). Replay: Settings → About. Progress is stored locally only.

**Chat in the guides.** After **Approve**, the practice workflow is installed on this computer only and the guide goes on in the real Chat tab: **Send** (the request is already typed) → check the details → **Run now** → the job runs in the real browser (sign-in the first time) → the usual summary → **Finish tour**. Staff who only run pick one of the four demos and do the same Chat steps with a ready-made practice workflow.

A practice workflow is installed on this computer only and never reaches the cloud, the admin or a model.

---

## 4. Build a workflow in one conversation

**New workflow** asks only who may run it, and not even that when the person may build in one group or came from a group page: they press **Start recording**. Conxa names the workflow when it is built; until then it is “New workflow 30 Dec 14:05”, and it can be renamed from the sidebar's “…” menu. A name from a chat draft is kept if it is free. A name belongs to one workflow at a time; an archived one does not hold it (the archived one becomes "name (archived)"). From then on the workflow has one conversation (`/w/<id>`), where the person is told what happened and what to do next. The group page and Human Edit stay as places to work.

```mermaid
flowchart LR
    N[New workflow chat<br/>group, only if there is a choice] --> S{App signed in<br/>for the group?}
    S -- no --> SI[Sign-in card<br/>browser panel]
    S -- yes --> R
    SI --> R[Recording card<br/>live rows · Pause · Changes each run?]
    R -- Finish --> C[Compile card<br/>real stages · queued · out of credits]
    R -- Discard / browser closed --> R2[Record again · Save N actions]
    C --> NM[Name it<br/>only a workflow made without a name]
    NM --> U[Understanding check<br/>task vs. recording · values that change each run]
    U --> Q[Clarify questions<br/>one at a time, every one must be answered]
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
    TR -- stopped on purpose at a popup it has no answer for --> ST[One card says so in plain words<br/>no guess, no model call]
    ST -- you tell Conxa in chat, or fix it in Human Edit --> E
    TR -- passed --> A[Approve<br/>sends it to the admin]
```

**Questions.** Every question must be answered before test and approve; there is no skip. The open one is pinned above the message box. A typed answer that clearly names a choice applies it. Otherwise Conxa turns the wish into a change card, and the question closes once that change is applied.

**A tour or notice the person closed while recording.** When the build thinks a click only closes a one-time tour, welcome notice or banner ("Skip tour", "Got it"), it asks "Does this appear every time, or only sometimes?". "Only sometimes" makes that step optional (skipped when it is not there); "Every time" keeps it as a normal step. The build only suggests; the answer is the decision, and it is a question like any other (it must be answered before test and approve).

**Where the workflow starts.** When the recording begins with getting to the app and signing in, those clicks are left out without asking: each run opens the first page after sign-in with the saved sign-in, and the chat says how many clicks are not repeated. Nothing about signing in is ever asked; a run that meets a sign-in page stops and asks for the sign-in then.

**Signing in while recording.** A site the person signs in to is added to the group and its sign-in is kept for building and testing only; a run asks for its own. When the recording stops, Conxa learns how to tell that each such site is signed in, from the sign-in page and then from the first page reached after it, with no extra click. An app already in the group with no check learns one the same way when the recording visits its website; after a failed try it waits for the next sign-in.

**When a recorded popup is a decision (outcome forks).** If the recording contained a popup that asked the person to choose ("file already exists: Replace / Keep both / Cancel"), Clarify asks one extra question per such popup — what should the workflow do when it appears: run one of its buttons every time, let the person running it choose each time (adds a setting), pause and ask, or stop. Choosing a risky button there is what authorises it to run unattended; until the question is answered a risky recorded choice pauses and asks. After the questions an optional card offers to **record the case where the popup does not appear**: a second, short recording is compared with the first by rule (no compile, no credit); the first recording and the author's answers are never touched. At run time the workflow looks for the popup for a few seconds, does what the policy says, and a popup it has never seen pauses and asks the person with only the buttons actually on screen. In a Build Studio test the question appears on the test card; only a person answers it. See TRD §12.4.

**How the questions are chosen.** There is one list of questions, not two. Each one names what it settles (a value that may change, a popup, a step that cannot be undone, what "done" means) and which recorded action it is about, so the same thing is never asked twice and a question whose every answer changes nothing is not asked. With scoring on, things the harness is sure about are not questions: they appear under "Left as the compiler had it" in the summary and come back on "ask me". Everything it does ask must be answered; nothing is deferred to a later test. A decision popup and a step that cannot be undone always ask. After an answer changes the workflow, any question that change newly makes possible is asked straight away. Words typed to a question before the build are passed to the chat once the summary is shown, so they can become a change you can Apply or Undo. See TRD §12.

**The same entry made several times.** When a recording fills in the same form several times in a row with different details (five records added one after another), the first question after the build is "You entered 5 items the same way, each with a different last name, email, … Each time this runs, should it enter a list it is given?". **Yes** turns the copies into one repeated step over a list that starts with the recorded rows; whoever runs it can change the list (the test card takes it as one row per line). Details typed the same every time stay fixed. **No** keeps every recorded value exactly as it was. Code finds the repeat and does the rewrite; the model only words the question. A repeated step that cannot be undone is approved once, before the list starts, if the person asks for approval, because nothing can stop between rows. See TRD §12.2.

**Where the browser is:** tests, recording and sign-in all draw into Studio's own browser panel on the right (BUILD-46, TRD §4.7a). After "Create and start recording" the panel docks in ("Getting ready"), shows the sign-in page first for every group app that is unconnected or whose saved sign-in has expired (amber edge, "Not recorded"). Studio notices the person is signed in by itself — once the sign-in tab leaves the login page it runs the same confirmation the **I'm signed in** button does — and carries on to the next app or the recording; the button and Cancel stay as the fallback. A cancelled sign-in never touches the app's saved one. Then it records (red edge, timer, Pause / Discard / **Finish and save**). Site-opened tabs appear as tabs in the panel; **Widen** folds the conversation to a rail. Finishing closes the panel and the inspector returns. Without the panel (or from a dialog that has nowhere to draw it) the old separate Chromium window is used. **What stays the same:** compiling and testing run on this computer; the cloud is used for the model proxy, credits and publishing. **Who decides:** the person approves; edits revoke approval; no step that can't be undone runs in a test unless a person allows it; Clarify answers and auto-fix changes go through the same gated edit commands as Human Edit. **When something is unavailable:** offline pauses compile/chat/publish, a stopped engine shows a restart notice, an expired sign-in pauses the test instead of failing it (see TRD §8.3).

**Watching the recording.** After Finish the "watching" card shows the video analysis. If the video
service is slow or down it does not stop with a button: the card says "Waiting for the video service. Next try 10:14. You
can close Studio.", compile and test stay blocked, and the same cloud job is polled again on a timer (up to 24 hours).
Closing and reopening Studio resumes it without uploading the video again. Only quota, trial, sign-in and unreadable-video
failures stop the card, with Retry and Record again.

**Changing an approved workflow.** Going back to a question with the pencil and picking a different answer, or testing after a change made in Human Edit or chat, opens "Version 2" of the chat. Version 1 stays readable. The approved workflow keeps running until the new one is approved and released. Looking, or picking the same answer again, opens nothing.

---

## 5. Sign-in for a group's apps

A group is the unit of sign-in. A person signs in to each of the group's apps once on a computer, not once per workflow. Google is signed in once per computer and shared by all groups. A new computer starts with the company's app list.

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

A recording starts signed in to every app of the group that has a saved sign-in. While it is open it autosaves into the same merged file it was seeded from, and when the recording stops (or is cancelled), each app's slice of that file — cookies and local storage the app already owned, nothing a sibling app in the same group picked up — gets written back to that app's own saved session. Signing in once now actually holds: routine cookie rotation, a refreshed token, or the user re-authenticating mid-recording because the seeded session had gone stale all stick, instead of being thrown away the moment the recording window closes.

**Before a run** every app in the group must be signed in. Missing or expired ones open as sign-in tabs in one browser; the run then starts by itself. A closed tab or a failed sign-in is named and can be tried again.

**When a sign-in runs out during a watched run:** start again if nothing had an effect yet; otherwise the person signs in on the open page, presses Done, and the run carries on; otherwise it stops and says why. Details: [`Auth-and-Updater.md`](Auth-and-Updater.md) §1.3.

---

## 6. Record

```mermaid
flowchart TD
    A[Start recording] --> B[Sign-in page first for any app whose sign-in is missing or expired]
    B --> C[Chromium opens in the app's own browser panel]
    C --> D[The person does the task once]
    D --> E[Each action appears as a row in the chat]
    E --> F{Finish or discard?}
    F -->|Finish| G[Events, screenshots and one video per tab are saved on this computer]
    F -->|Discard| H[Record again]
    G --> I[Compile]
```

**Re-recording a workflow** is allowed at any time: Record again opens a confirm ("your previous recording will be backed up"), and `cmd_start_recording` copies the previous session's folder (`data/sessions/<old-session-id>/` — events, screenshots, snapshots) to `data/backups/recordings/<workflow-id>/<timestamp>-<old-session-id>/` before the new recording replaces it. The copy is additive — the original session directory stays in place, because compiled skill packages and editor state may still reference blobs under it. The new session becomes the workflow's single active recording (`workflow.session_id`), so compile, recompile, and tests all use the latest take automatically. A failed backup never blocks a re-record.

**Event types captured by bridge.js:**
`click`, `dblclick`, `right_click`, `type`, `fill`, `focus`, `select`, `select_option`, `set_checkbox`, `set_radio`, `date_pick`, `drag_drop`, `keyboard_shortcut`, `upload`, `navigate`, `scroll`.
`tab_open`/`tab_switch`/`popup`/`frame_enter`/`frame_exit` come from the compiler/session, not the bridge. `dialog_accept`/`dialog_dismiss` come from Playwright's `page.on("dialog", ...)` in `session.py` (see below); `dialog_appeared` is declared but never produced.

**A native `alert`/`confirm`/`prompt` pauses the recording.** Chromium still shows the real dialog, but the recorder holds it open (never auto-answers it) and a Studio modal — pinned in front of the browser so it's never hidden behind it — shows the same message and asks for the answer (OK/Cancel, plus a text box for a prompt) the human would have given the real browser. Their answer is what gets recorded, replayed, and used to close the real dialog; a prompt's typed answer becomes a named input on the compiled skill so it can be answered differently at run time. Because the real dialog closes while its window is in the background, the browser window is briefly brought back to the front right after to clear any stale leftover image — never minimized. (Recording in Studio's own panel, the page is simply hidden while the Studio modal is open and comes back when it closes.) A dialog left unanswered for 2 minutes is auto-accepted so it can never freeze a recording.

**Recording across multiple tabs** works whether the site opens the new tab (a link or button
that opens `target="_blank"`) or the user does (Ctrl+T): every tab the browser context opens is
captured, not just the first. Open a new tab, do work there, switch back to the original tab and
keep going — all of it is recorded, in order, with each event tagged to the tab it happened on.
Compiling inserts a small marker step ("switched to a new tab" / "switched back to tab 1") at
each crossing, and at replay time the runtime follows the same tabs the recording did — waiting
for a tab the site is expected to open, or opening one itself for a tab the user opened manually.
A file downloaded in one tab can also be picked up and uploaded again in a later tab, in the same
run, with no extra step required. See `docs/TRD.md` §6.4, §7.1, §10.2.

**Recording a file upload** works exactly like any other step from the user's point of view: click the
page's upload control, pick a file, done — except the dialog that opens is the Studio's own, not
Chromium's native one, and it opens already pointed at the folder the most recent download landed
in (or its extracted folder, for a downloaded zip). Three earlier attempts to make Chromium's own
picker remember that folder never worked reliably, so recording now intercepts the picker request
and shows its own dialog instead — see `docs/TRD.md` §7.1. What gets recorded is the file's *name*,
never its path (browsers do not expose paths), so the compiled skill turns the upload into a required
`file_path` input the calling agent must supply at run time. See `docs/TRD.md` §10.4.

---

## 7. Compile

```mermaid
flowchart TD
    A[Recording finished] --> B[Reserve 1 build from the plan]
    B --> D[Clean the events: order, repeats, script-made actions out]
    D --> E[Each step: address built by code, checks, recovery]
    E --> F[Second opinion: what a step means, can it be undone]
    F --> G[Workflow saved on this computer]
    G --> H[Questions]
```

**What it costs.** A first build reserves one build credit before the work starts and commits it before the first AI call. If the build then stops for a reason that is Conxa's fault, the credit is refunded. Building the same workflow again uses AI credits instead.

**Which AI.** Building calls go through Conxa's proxy, or straight to the company's own AI when the admin chose that. There is no fallback from one to the other.

**App maps.** Every compile (and every later edit or undo of a compiled skill) updates the maps of the apps the workflow touched: `write_skill` → `conxa_compile.app_graph` → `data/app_graphs/<workspace>/<host>/`. Deleting a workflow takes its part out. Publishing a skill (`cmd_publish_skill_pack`) then shares the maps with teammates through Conxa Cloud (`services/app_graph_sync.py`, best-effort — a failed sync never fails a publish). **App maps** in the sidebar opens the viewer, which also syncs once when it opens. While recording, a control that other workflows saw a decision popup after posts one “Heads up” line in the conversation; after compiling, the same knowledge becomes a “cover it here too?” question that, if accepted, adds a popup step that asks a person. See TRD §12.5.

---

## 8. Human Edit

```mermaid
flowchart TD
    A[Built workflow] --> B[User opens HumanEdit screen]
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

**Branch-step authoring:** `if_present`/`try_dismiss`/`wait_for_one_of` (§12.1 of `docs/TRD.md`)
are now insertable from the Add-action menu. `if_present`'s nested body gets a dedicated editor
(add/remove/reorder + per-step field edits via the new `path`-addressed `cmd_patch_step`); nested
steps cannot patch `recovery`/`validation` since branch bodies are best-effort and never enter
recovery. `try_dismiss`/`wait_for_one_of` show read-only summary badges only — no authoring UI
for their candidate/option lists yet.

**Agent step authoring:** `agent_span` (§12.7 of `docs/TRD.md`) is
insertable from the Add-action menu. It has no selector to pick and no
post-condition to assert, so its config block replaces the usual selector/Validation panels: the generic Value field
(labelled "What the agent should get done"), the actions the agent may use (click, type, pick, scroll, press a key, go
to an address, go back, open / switch / close a tab), an optional "goal is reached when" check, a budget (most actions,
give up after N seconds), and an optional **answer**: a preset (a person says yes first; yes or no with a reason; a piece
of text; one choice from a list; custom JSON), the name later steps use, files to show, and what to do if no usable
answer arrives. Untick every action to make it a plain question. The agent sees the page, the steps already done and
those still to come, and can go to any address, so the editor says plainly that it needs an agent (cannot be scheduled)
and that the agent must ask the person before pressing anything that sends, pays, deletes or publishes. Testing one: with "let AI answer" on, the sandbox's own model works through it (metered); a "person says yes first"
question and any "allow this button?" request go to the tester, never to the model; with it off the test stops at the
step.

**Hand-over step authoring:** `handover` (§12.4 of
`docs/TRD.md`) is the agent step's human sibling in the Add-action menu — same "no selector, no
Validation panel" shape, but the generic Value field (labelled "Message shown to the person" here,
rather than an output binding name) is the message a person sees on the pause banner, since that's
the one thing every hand-over must have and it's the field every action-kind editor already
renders. On-failure is narrower than the agent step's (abort / continue — no "use a default", since a
hand-over produces no answer value). Testing one requires an actual person: the
sandbox forces a visible browser and shows the same in-page banner a production run would, and the
tester clicks it themselves to resume — there is no cloud-proxy stand-in the way the agent step's
sandbox answerer provides, because nothing but a person can do what a hand-over step exists for.

**"Treat as optional?" suggestion:** the recorder
now observes (never probes) whether a step's target sat inside what looked like an optional
interstitial — a dialog or cookie/consent banner — during recording, and flags it advisory-only;
the step still compiles and executes as a normal required step regardless. When flagged, Human Edit
asks an unskippable "Optional popup?" question in `ReviewQuestionsDialog.tsx` (the same dialog that
asks the for-each loop questions). Answering Yes
calls `cmd_confirm_optional_interstitial`, which rewrites the step into a real `try_dismiss` branch
(candidates seeded from the step's own recorded selector plus the recorder's observed container) —
the same executor path `try_dismiss` steps already use (§12.1 of `docs/TRD.md`). This is the only
way a branch step gets created from a live recording without hand-editing JSON: the compiler never
converts a flagged step on its own, honoring "branch steps compile only from observed states +
human confirmation."

**Once, sometimes, every time.** While building, Conxa asks how often a recorded popup should happen, and
the same for a click the AI was unsure about. Questions of one kind come as one card with a row per step ("Which of these
steps can’t be undone?" with the doubtful ones ticked), and a plain typed answer in chat gives the same result; an unclear one
leaves the card open. During a watched run, a popup that was not recorded is asked about, or the person deals with it on the
page and presses Done; Conxa then asks how often that should happen and repeats it on this computer. The admin gets it as a
waiting version, unless something was typed by hand or the steps only make sense with what the page showed; those stay on
this computer. If Conxa could not remember what was done, it says so. Nobody watching and no saved answer: the run stops and names the popup.

**Chat beside the editor.** The person can ask in words ("why did step 3 fail?", "use the date from the form"). The answer rests on the build report, the last test's evidence and the steps. It may propose a change as a card with accept and reject; nothing changes before the person accepts, and accepting goes through the same edit path as a change by hand. It can edit meaning (values, inputs, wording, checks) and never an element's address. After a change, the workflow is tested again.

**What costs AI credits.** Editing by hand costs nothing. Changes that ask a model use the AI credit pool.

---

## 9. Approve, release, roll back

```mermaid
flowchart LR
    T[Test passes on this exact build] --> A[Author approves]
    A --> S[Next version number, sent to the cloud: ready]
    A --> O[Runs on the author's own computer at once]
    S --> R{Admin}
    R -->|Release| L[Live for the groups]
    R -->|Send back, with a reason| B[Author sees the reason in Conxa]
    L --> RB[Roll back to an earlier version]
```

- **Approve is the author's sign-off and the send, in one step.** There is no Publish page. If the send fails it is retried after the next sync. The cloud refuses if the newest test did not pass on this exact build.
- **Nothing is released without the admin.** Release moves that one workflow's live version. A sent version number is never overwritten.
- **Roll back** moves one workflow to an earlier released version. Nothing is rebuilt; no other workflow is touched.
- **Archive** is how a workflow is taken away: it leaves people's lists at their next sync, its history stays, and Restore reverses it.
- **An AI fix** to a failed run goes the same way. The person says yes to the repair; the cloud rebuilds it from the live version and checks that only the named steps changed; the admin releases it. There is no automatic approval.

Computers pick up a release or a rollback at their next sync. The release screens show the version each computer last reported, never a guess.

---

## 10. Get and run workflows

1. The admin approves a workflow and releases it to a group.
2. A member of that group opens Conxa, signs in, and opens **My workflows**. Conxa downloads what they may run.
3. They fill in the values and press **Run**. The run happens on their computer. If a website asks them to sign in, the run waits and starts by itself afterwards.
4. If the admin takes access away, the workflows leave the computer at the next refresh.
   If a popup nobody recorded appears, the run asks: the person picks one of its buttons and fills any text box it has. Conxa remembers that on this computer and does the same next time, in scheduled runs too (never for anything that deletes, pays or sends). When the run gets past the popup, the answer is also sent to the admin, and the run says so. On the website it shows as a new version waiting, with what will be pressed and typed; if the admin releases it, everyone gets it. If the admin rejects it, or rolls it back later, every computer forgets it at its next sync and asks again.
   If something a step clicks is not on the page (a banner that does not always show) and the next step can go ahead, a watched run asks "Skip it and go on?". A yes is remembered and sent to the admin the same way as a popup answer.
5. The last 50 runs are kept (Chat can say how recent ones went; there is no list on the page). They are kept only on this computer (`computer/run-history.json` in the account folder), without the values typed into the form.
6. If a run failed or its result is wrong, **Report this problem** opens a report with that run's log. The person reads it, removes what should not leave, and presses **Send report**; it goes to the Conxa team by email. What the run read off the page is never in it. Typed values are hidden when the report is made from the run's own card.

**Chat.** On My workflows a person can type what they want. The app shows what their workflows are, how recent runs went, or the filled-in form to run or schedule one; their button does it. The message is read on this computer and sent to no AI. If no time was said, the schedule asks for it. Scheduled workflows are listed with a Remove button.

**A line of runs in chat**. A message that names two or more workflows one after another ("run A, then B, then C", at most 5; the same workflow may repeat with another value) becomes one card listing them, with a form for what each still needs and one "Run in this order" button. They run one at a time on this computer (`store/runQueue.ts`): the next starts only after the one before it finished well. A failure or Stop ends the line and asks "Carry on with the next one?"; nothing carries on by itself. A workflow that cannot be undone waits for the person's own press. "Auto approve" never starts a line. A single run started while another is going also waits its turn and says so.

**Closing Conxa with runs waiting**: on reopening, the chat card says the run was not started, or was cut
short, and offers Run again; nothing starts by itself. A run's browser shows only in the chat that started it, and other
chats offer "Open".

**Preview a risky one.** A dry run does every ordinary step, and at a step that cannot be undone only checks that its target is there. The result names what was held back (`docs/TRD.md` §10.7).

---

## 11. When a run needs a person

**A person's run that needs a sign-in, and the author's "confirm before" step.** The run card says "Waiting for you: sign in to <App>…" and Stop ends the wait at once. A "confirm before" step the author added asks the person "Go ahead?" in the run card (`computer_runtime.run_workflow`); yes continues past it and the step after it, no stops the run. Scheduled, list and unattended runs still stop cleanly. Saved files are copied into `Downloads/Conxa/<workflow>` and a list's results file straight into `Downloads`; a file already there is never replaced (the new one gets " (2)"). Conxa's own folder under `.conxa` keeps the originals: saved files in their run folder (deleted after 7 days), list results beside the list's journal. A click that closes a pop-up or banner ("Not now", "Close") gets the question "Should it be skipped when that is not there?" at Clarify (`step_naming.is_dismiss_click`).

**Asking during a run**: if a popup needs a decision while a person is watching their run, the app shows the
question with the buttons to choose from; the run continues from their answer. A scheduled run never asks: it stops and this
computer shows a notification.

**Asking when it is not an exact match**: when a run reaches something that is not what was recorded, Conxa acts
on its own only if it is at least 90% sure. A list option the run was told to pick but that is not quite in the list ("QR"
when the list has "QR Recent"), or a button that now has another name ("Save" is now "Save changes"), is a question for a person
who started and is watching the run: "Which one did you mean?" or "Is this the right one?", with the closest first and **None
of these, stop the run**. The answer is kept for that workflow and used next time, and the result says so. A scheduled
run, a list row, a dry run or a step that cannot be undone never asks: it stops, nothing is clicked, and the run says which name
it saw instead. A list stops at the first row that needs a choice; the person runs that row by itself, then continues.

---

## 12. Recovery and failure

Before the first step the engine compares the page with landmarks saved from the recording. A big difference is reported as drift; it never blocks the run.

```mermaid
flowchart TD
    A[Step] --> B[Find the element from its recorded identity]
    B -->|Clear winner| D[Act]
    B -->|None, or too close to call| C[Tier A: wait, clear what is in the way, look again]
    C -->|Found| D
    C -->|Not found| P{A person is watching and may be asked?}
    P -->|Yes| Q[Ask: is it one of these?]
    P -->|No| X[Stop, nothing guessed]
    Q --> D
    D --> V[Check the step's result]
    V -->|Holds| N[Next step]
    V -->|Does not| X
    X --> F[AI fix, only after the person says yes]
```

**Destructive steps get Tier A minus re-identification.** The line for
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

The tiers, their limits and the paid Tier B round are in `docs/TRD.md` §11. A normal run stays in Tier A and asks no AI.

**After a failure** the card says what failed and why, in plain words. The person can run again, carry on from the failed step, ask for an AI fix, or press **Report this problem**. The admin sees the failed run in the audit trail.

---

## 13. Lists

**Running from a list**: **Run from list** on a workflow's row in My workflows
opens that workflow's chat, and Conxa asks one thing at a time. No AI is used. It asks for a CSV or Excel file, then only about
the columns it is not sure of (a required field may not be left out), then about each row that needs a look (type the right
value, leave the row out, or check again after correcting the file), and last "This runs X 41 times. Shall I start?". Rows run
one at a time with **Stop after this row**, and the results file appears under the chat. The message box is hidden while a
question waits, so nothing typed there can reach an AI; every answer has **Change**, and **Cancel** ends the conversation. A
half-finished one carries on when the chat is opened again (after 12 hours, or once a newer request is in the chat, it waits
for **Carry on**). A file edited between two answers is checked again from the start: skipped rows and typed values are
dropped, the columns are kept. Where the named workflow takes a file, an attached spreadsheet is that file, and the filled card waits for the person's Run even with Auto approve on. A folder attached with the folder button, for such a workflow, becomes a list with one run for each file in it (other needed values come from the message, the same on every run). A file already tried for that workflow is left out and said so (a changed file counts as new). Where the workflow takes no file, a spreadsheet attached in chat with a message that names a workflow opens the same conversation by itself (with Auto approve on or off) and still waits for the person's yes.

**List dates and numbers; lists by themselves**: when a column holds dates or numbers Conxa shows how it reads them (day/month/year and so on) with **Change**; where it cannot tell, the cell is typed as written unless the person says. At the last list question, **Run lists like this by themselves** asks when (a time every day or weekday, or as soon as a list arrives) and which folder: at that time Conxa runs the newest list there, even with Conxa closed, moves the finished list to a "done" folder, and stops with a plain reason and a notice if the columns changed or a row needs a look. It also says so plainly when the file was still being saved at that time (nothing runs; it is picked up next time), when a row was started but never finished because Conxa closed (named, to check by hand, never run again), and when a finished file cannot be moved because another program has it open.

**Which way round a date is**: when the file itself does not show it, a date is read the way the recorded
date box takes it, and the list card says so. An earlier file's answer is never reused.

**Untidy lists and odd column names**: when a list is opened Conxa matches the columns itself, in this order: what the person chose last time (for every column still in the file), the same name, a known synonym ("Name of Assessee" for a client name), a close spelling, and what is inside the column (a column full of PANs is the PAN column). A guess that is not sure is asked about ("Is “Alpha” the right column for Client name?") and nothing is checked, run or scheduled until the person says yes or picks another column; a field with no match is first given to the small model on this computer, which may suggest a column from the names and the first row. It is often wrong, so its pick is asked about like any unsure guess. A field it cannot suggest either is asked "Which column holds it?". Nothing is sent to an AI service about columns. Before each row runs, Conxa tidies the cells (extra and invisible spaces, capital letters in PAN and GSTIN, separators in phone numbers, the ".0" Excel adds to IDs) and says how many it changed; a password column is never touched. A row whose value still does not fit (a PAN with nine characters) is asked about with the reason; the person types the right value or leaves the row out ("Leave all N rows out" too), and the results file marks left-out rows. A list that runs by itself never guesses and never skips: a missing column or an unfixed row stops it with the reason (extra or moved columns are fine).

**A step to confirm.** A list whose workflow has a "confirm before" step asks one yes before the first row, naming the step and the number of rows.

---

## 14. Schedules

Schedules live only on the computer that made them and run without the app open (`docs/TRD.md` §4.8).

**Scheduling**: **Schedule** on a workflow's row, **New schedule** on the Schedule page (which first asks which
workflow) and **Schedule it** on a chat card open the same kind of conversation: what time (a clock, or a typed exact time),
how often (one time only, every day, every weekday), which day for a one-time run, then each value the workflow needs, then
"Every weekday at 9:00 AM. Shall I schedule it?". Nothing is saved before that yes. A password is typed into a hidden box and
never written into the chat. A time asked for in chat that is none of the three ("every Monday") is kept exactly. A workflow
with a "confirm before" step says it cannot run by itself.

**When it fires**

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

- Two schedules touching the **same target app never run at the same time** — even when one was
  started by a person and the other by the scheduler (cross-process file locks). Different apps
  run fully in parallel, up to five at once.
- Missed slots after the runner was off are caught up **only within `catchup_grace_minutes`**
  (default 60) — an always-on runner waking after a week skips instead of burst-firing.
- The tray icon can pause/resume everything, run a schedule now, or quit; every click becomes a
  command file the daemon consumes — the tray is view-only by construction.
- `runner setup` registers autostart and prints the power settings a runner machine wants
  (never sleep on AC); `runner doctor` health-checks the whole chain.

- **Run now**, **Pause** and **Resume** are on the Schedule page. A missing folder stops the run with a notice.
- A scheduled run never asks. Where a watched run would ask a person, it stops and this computer shows a notification.

---

## 15. Sync and updates

**Workflows.** Every computer asks the cloud with the signed-in person's own token and gets only what that person may run.

```mermaid
flowchart TD
    A[Start-up or refresh] --> B[Iterate skill-packs/ directories]
    B --> C[Read pack.json — get sync_endpoint; read each skill's OWN version from its current/version.json]
    C --> D[Read this person's machine token]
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
    P --> Q["Next phone-home reports last_sync_errors alongside skill_versions — feeds Cloud's Deployment dashboard 'failed' status"]
```

Each skill is compared and activated **independently** — republishing one skill never redownloads or re-touches the others (see TRD.md §5.8). A checksum mismatch or a download/activation failure for one skill is recorded (`code`: `checksum_mismatch` | `download_failed` | `activation_failed`) and cleared the moment that skill next activates successfully — it never blocks or delays any other skill's sync.

A person whose access was removed gets an empty list, so the computer empties at its next sync.

**Unfinished work.** Edits to a workflow sync in the background; the title bar says Saved, Saving, "Will save when back online" or "Not saved to the cloud yet. We'll keep trying." A Versions list shows older saves. Video, screenshots, downloads, saved sign-ins and chats never leave the computer.

**The engine**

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

**The app** shows a quiet "Restart and update" banner; never during a run, recording or test. A version below the required one shows a full update screen at start.

---

## 16. Limits

| Limit | Where it is checked | What the person sees |
|---|---|---|
| Computers in the plan | Signing in on a new computer | `computer_limit`: ask the admin. A computer already signed in is never switched off |
| Builds in the month | Before a first build | Out of builds, with the reset date |
| AI credits in the month | Before an AI call | Out of AI credits; running workflows still works |
| Trial, 14 days | Building and AI calls | The trial is over; the admin picks a plan |

Plans and numbers: `docs/TRD.md` §14.5.

---

## 17. Admin work on the website

- **Add a person.** Admin → Approvals, left half: who, what they can do (groups to run, groups to build; a build group is also a run group), then a sentence that says exactly what will happen. The right half lists everyone with access and holds Change access, Make admin, Remove admin rights, Remove from company, Resend and Cancel invitation. A switch on the form invites someone straight in as an admin (no groups to pick); an admin can make another admin, and can take admin rights away from any other admin but never the last one or their own. Groups are made, renamed, deleted and restored only on the website, in Workflows.

- **A fix.** When an AI repairs a failed run with the person's OK, the Dashboard shows a card: what broke, why, how it was fixed. The admin deploys it (a sentence names the computers), can undo for 60 seconds on the card and later from Fleet → History, or taps Not now (hidden for a day, still in Fleet → Waiting).
- **Computers.** Fleet → Computers is the one list; signing one out frees its place under the plan's limit.

- **Remove a person.** Signed out at once; their computers empty at the next sync.
- **Delete a group.** Shows what stops and who loses it; the admin types the name. It can be restored.
- **Whose AI** (the company's own AI needs Business or Enterprise): the admin opens **Settings** in the dashboard and picks Conxa's AI or the company's own for **Building AI** and **Running AI**. With the company's own, their computers call it directly; if it does not answer, the job fails and Conxa's AI is not used instead. For building, the admin also says whether Conxa may still watch recording videos. A builder checks the model in the app: **Settings → Test this model**.
- **Audit trail**: every run on a signed-in computer arrives as an entry saying who ran which workflow, on which computer, and whether it finished. The admin filters by person, workflow, outcome and date. Nothing can be removed.
