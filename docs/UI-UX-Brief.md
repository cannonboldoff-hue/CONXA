# UI/UX Brief

> **Local-first change, 2026-12-05.** The per-company installer, the Conxa Execute app, the shared sync token and the outside-AI-app (MCP) hookup were removed. Computers receive workflows by signing in. Any older mention of those pieces below is history.

**Status:** Current as of 2026-08-15 (multi-tab recording: `WorkflowViewer.tsx` now renders a tab-boundary divider wherever a step's tab changes — see §2.7; Group Page absorbed the Workflow Detail page — every workflow's record/compile/review/test/ready-to-package lifecycle now runs from its group's page via `WorkflowStageRail`, and the standalone per-workflow route was removed; Plugin→Workflow/SkillPack refactor 2026-08-12: Record page removed, Cloud dashboard's Plugins screen renamed to Skill Packages at `/packages`; capability-ladder pricing restructure from 2026-08-08: new `/pricing` page, removed skill-pack-slot meter — see `docs/PRD.md` §11)
**Scope:** Build Studio (Electron) + Cloud Dashboard (Next.js)

---

## Table of Contents

1. [UI Systems Overview](#1-ui-systems-overview)
2. [Build Studio Screens](#2-build-studio-screens)
3. [Cloud Dashboard Screens](#3-cloud-dashboard-screens)
4. [Navigation Structure](#4-navigation-structure)
5. [User Journeys](#5-user-journeys)
6. [UX Bottlenecks & Friction Points](#6-ux-bottlenecks--friction-points)
7. [Missing Experiences](#7-missing-experiences)
8. [Enterprise UX Considerations](#8-enterprise-ux-considerations)
9. [Recommended Improvements](#9-recommended-improvements)
10. [Runner Tray](#10-runner-tray-prod-5-2026-08-26)
11. [Conxa Execute (removed; history)](#11-conxa-execute-redesign-2026-10-01)

---

## 1. UI Systems Overview

Conxa has two distinct UIs:

| UI | Technology | Audience | Deployment |
|---|---|---|---|
| **Build Studio** | Electron + React (Vite) + TypeScript | Company engineers who build and publish skills | Windows desktop app |
| **Cloud Dashboard** | Next.js 16 + Tailwind 4 + shadcn/ui | Companies monitoring execution + managing billing | web (www.conxa.in/dashboard on Vercel) |

Both use:
- Tailwind CSS for styling
- shadcn/ui components (Radix UI primitives)
- Clerk for auth (different SDK: Electron uses custom PKCE; web uses `@clerk/nextjs`)
- TanStack Query (cloud dashboard) or direct IPC calls (Build Studio)

The production source of truth is:
- Build Studio: `conxa-builder/electron/renderer/src/`
- Cloud Dashboard: `conxa-cloud/frontend/`

(A `research/frontend/` prototype directory was referenced in earlier drafts of this doc — it does not exist in the repo; see `docs/Implementation-Plan.md` §1.8, marked MOOT.)

---

## 2. Build Studio Screens

### 2.0 Welcome and guided tour (BUILD-79)

**Shown until answered, on a new computer and after an update** (`lib/tourScripts.ts::welcomeFor`), whichever tab it would open on. People who build are asked "Would you like a short tour?" ("Yes, show me" opens the practice picker; "No, thanks" goes home, which with nothing built yet is the builder's how-to-start page). Staff who only run see three picture cards (sign in to your apps, run it, schedule it), each opening its page, and the same question for the Chat guide.

**Tour.** A demo picker (four business processes) and a spotlight (`components/tour/TourLayer.tsx`): everything is dimmed except the control the step names, one short sentence beside it, "Step N of M". Steps: **Send** on the normal New workflow chat (name, group and practice page filled in), sign in to the practice company, record, answer, Test it, Run test, Approve, closing pop-up. The recording and question steps are locked to their card in the left column, never to the browser (a native view covers anything drawn over it); the browser shows the practice site's blue notes and ignores clicks off the next control. No skip link. The lock never lifts on its own; if a control is missing for 15 s the note offers "Leave the tour". During a question the expected answers are the only clickable options. In the browser panel shortcuts, the right-click menu, new tabs, popups and the address bar are off; the window itself can always be minimized, resized or closed. Approval in a demo signs nothing off. If Conxa is closed mid-demo, the next start offers the picker again. If the practice group cannot be made, the picker says so and can be closed. Replay: Settings → About → "Replay a demo" (people who build only).

**Chat in the guides (2026-12-28).** The Chat steps use the real Chat tab, with “Run <practice workflow>” already typed: **Send** → the normal run card (its boxes fixed and **Schedule it** hidden during the guide) → **Run now** → the real browser on the right, sign-in the first time, any question before a step that can't be undone → the normal summary → **Finish tour**. A run that does not finish offers **Leave the tour**. Staff who only run pick one of the same four demos (the picker installs ready-made practice workflows) and get the Chat steps only. My workflows shows a “Practice” tag on them.

---

### 2.1 Setup Wizard (`SetupWizard.tsx`)

**Purpose:** First-run onboarding when dependencies are not yet installed.  
**Inputs:** None (reads bootstrap state from backend).  
**Outputs:** Progress events from `cmd_bootstrap`.  
**User goal:** Get dependencies installed without manual intervention.

**UX issues:**
- No estimate of download time per dependency.
- Failures show a URL to whitelist but no retry button — user must re-launch.
- No "already installed, skip" fast path feedback.
- Progress is event-driven but the UI doesn't persist across restarts (progress resets if app is closed mid-bootstrap).

---

### 2.1a Legal Gate (`LegalGateScreen.tsx`) — added 2026-08-29

**Purpose:** Blocking click-through acceptance of the Terms and Conditions and Privacy Policy before any route is mounted (PROD-17).
**Where it sits in the gate chain:** deps bootstrap → mandatory update → **sign-in** → **legal gate** → routes. It sits *after* sign-in because an acceptance is only evidence if it names the person accepting.
**Inputs:** The current version and document hashes fetched from the cloud, a summary of the key licence terms, links that open the hosted `/docs/terms` and `/docs/privacy` pages in the system browser, and a required "I agree" checkbox.
**Outputs:** An acceptance record written on Conxa servers against the signed-in user — identity, workspace, version, document hashes, server timestamp, IP, Build Studio version, machine identifier. Nothing is stored locally.
**User goal:** Understand what the licence permits, accept once, never be asked again.

**Behaviour:**
- Rendered inside `AppChrome` so the frameless window's title-bar controls still work while it blocks.
- **Fail-closed:** if the cloud cannot be reached, a blocking "Can't reach Conxa" screen with a Retry button appears instead — the app never assumes acceptance.
- Dev builds (`!window.conxa.isPackaged`) skip the gate entirely, the same escape the deps gate uses.
- Bumping `CURRENT_LEGAL_VERSION` on the cloud re-prompts every user, because acceptance is recorded per (user, version).

**UX issues:**
- A Conxa outage blocks Build Studio at launch even though recording and compiling are entirely local. This was a deliberate trade for enforceability; the retreat, if it bites, is to admit a user whose acceptance the server previously confirmed.
- There is no dashboard screen for the acceptance export yet — the rows are readable only through `GET /api/v1/legal/acceptances` and, in summary, on the Audit page.

---

### 2.2 Login Overlay (`LoginOverlay.tsx`)

**Purpose:** Prompt sign-in before showing the main app.  
**Inputs:** User clicks "Sign In" button.  
**Outputs:** Auth state set in `AuthContext`.  
**User goal:** Authenticate once and be remembered.

While the browser is open the overlay shows a "Cancel" link (`cancel_login`); cancelling returns to the plain button with no error. A timeout or failed sign-in shows plain text ("Click Sign in to try again"), keyed on the codes `login_timeout` / `login_failed` etc.; Sign in is the retry.

**UX issues:**
- No visual feedback that the browser has opened and is waiting.
- No timeout indicator (5-minute wait; user may not know the window expired).

---

### 2.3 Workflow List Page (`/workflows`)

**Purpose:** Primary landing page: browse Workflow Groups (business-domain folders — "Sales", "Marketing"), create a new group (since 2026-12-07 only the admin does that, on the website: the app shows no New group, Rename or waiting-for-approval state). Workflow-level create/search/delete moved to each group's own page (§2.3a).
**Inputs:** Workspace context; no selection required to load this page.
**Outputs:** A created group, or navigation to a specific group's page.
**User goal:** See the business domains at a glance and how far along each one's app logins are.

**Layout (2026-08-15 redesign):**
- Action strip: the **Compile credits** and **Human Edit pool** usage cards on the left (`UsageCards`, §2.3b), "+ New Group" on the right — the one clay-accented control on the page. "New Group" (here and the sidebar's Groups "+") opens a two-step dialog: **Name** the group, then list the **apps it signs in to** (name + sign-in page, quick-add chips). "Create group & sign in" lands on the group page with the first app's Connect already open; "Skip for now" creates the group and leaves signing in for later
- Empty-state panel (if no groups yet), otherwise a **folder grid**: a two-column grid whose rows are sized against the scroll container's own height (`.folder-grid`, `grid-auto-rows: minmax(260px, calc((100cqh − gap − padding) / 2))`), so **exactly four folders fill the viewport** and the rest are reached by scrolling. One column below the `sm` breakpoint.
- Each group renders as an actual **folder silhouette**, not a rectangle: a tab notch with an angled shoulder is cut out of the card via `clip-path` (`.folder-card`), with a second layer inset 1px (`.folder-card-inner`) supplying the hairline outline that follows the folder edge — `border` cannot follow a clip-path. Flat, no shadow, per `DESIGN.md` §4.
- Folder contents: the workflow count on the tab; group name; up to **three workflow names** with a shape-plus-color stage glyph and stage label, plus a "+N more" line (`workflow_preview`, capped server-side by `WORKFLOW_PREVIEW_LIMIT`); a one-line lifecycle summary covering *all* the group's workflows ("7 ready · 3 need review · 2 failed", from the `stages` map); and the auth readiness line ("● 5 of 5 apps connected" / "▲ 3 of 5 apps connected", per `DESIGN.md` §6's StatusDot convention).
- Hover lifts the folder 2px and brightens its outline; focus thickens the outline to a 2px clay trace (a clipped card cannot take a ring). Both have `prefers-reduced-motion` fallbacks.
- Clicking a folder navigates to that group's page.

**Components:** `WorkflowListPage`, `NewGroupDialog`, `FolderCard`, `FolderContents`, `StageBreakdown`, `UsageCards`.

**UX issues:**
- The three previewed workflows are the first three in storage order, not the three most in need of attention. The lifecycle summary line covers the remainder, and the group page has the full list.

---


### 2.3a Group Page (`/groups/:groupId`) — absorbed the Workflow Detail page, 2026-08-13

**Purpose:** A group's home and the sole per-workflow surface: manage its apps and their auth state, and run every stage of each workflow's lifecycle (record, compile, review, test, ready-to-package) without leaving the page.
**Inputs:** Group ID from route params.
**Outputs:** Added/removed/renamed apps, connected sessions, created/deleted workflows, renamed/deleted group, new recordings, compiled skills, sign-offs, test runs.
**User goal:** Get every app in the group signed in once, then take a workflow through its whole lifecycle from one screen.

**Layout (2026-08-13 redesign; refreshed 2026-08-15):**
- No action strip (2026-10-20): the **Compile credits** and **AI credits** usage cards sit in the window title bar, right of the group name (via `PageHeader`'s `titleBarActions`). Rename group / Delete group moved to a "…" menu on the group's row in the left sidebar (`GroupMenu` — shown on hover, always shown on the open group's row; hidden for the `Default` group). Deleting the open group returns you to the workflows list.
- **Sign-in screen refresh (2026-10-20):** the Applications column is no longer a boxed card — it's an open section with an "Applications" heading and one-line explanation, a summary row (status glyph + "N of N still need signing in", **Check all**, **+ Add app**), then flat app rows (name, with the same words as My applications, "Signed in / Sign in again / Not signed in / Not checked / Could not confirm the sign-in…  · site", and "Last checked" beneath it; full address in the tooltip; a not-signed-in row has a sign-in glyph, never a ticked shield; **Check all** shows only when at least one app is signed in). Only the app being signed in to gets a tinted row; a signed-in row shows **Check** (tests the saved sign-in) and **Open** (shows the app in the browser pane, already signed in; only **Close** ends it and nothing is saved back), and per-app Reconnect / Edit / Remove sit behind a "…" menu (in a group the company shares, Remove is replaced by the line "Only your admin can remove this application."), and the idle action reads **Sign in** (**Sign in again** when expired). **New workflow** (clay, the page's one primary action) moved out of the header into a "Record a workflow" box at the foot of the column. The browser pane lost its `>>>` arrows and two-line header; it now opens with one status line ("Waiting for you to sign in to GitHub", login URL on the right) above the docked Chromium. Design reference: `docs/artifacts/group-signin-redesign/`.
- Top-bar subtitle: "N of N apps connected · N workflows", plus "sign in to Google to start recording" while the group's Google sign-in is not ready (a record click needs Google only; any other app is signed in to inside the recording, owner 2026-12-22). The New workflow page's dialog reads "Sign in to Google first"; the "Record a workflow" card says so too
- Two-column body: **Applications** column (left, hugs its content) and **Workflows** column (right, flexes to fill)
- Applications column: a connection summary line ("All apps connected" / "2 of 4 still need signing in") above `GroupAuthWizard` in `editable` mode — one row per app (Connect walks unauthenticated apps in sequence), plus a pencil (edit name/login URL/success URL) and trash (confirm-then-remove) icon pair per row; a "+" icon button opens `AddAppDialog` (name + login URL only — no Success URL field; see below). Success URLs (edit-only now) support a literal `{}` wildcard (e.g. `vercel.com/{}` matches any path reached after login)
- **Learned sign-in (P0: Application Authentication Recording, 2026-09-25):** Connect no longer closes itself on reaching a configured success URL — **Done is the only way a Connect session ends.** Clicking Done tries to learn a structured sign-in definition from the session and self-tests it before saving; a definition that doesn't pass keeps the window open with an amber "Couldn't confirm you're signed in yet — finish signing in and click Done again" caption plus a **Save anyway** button (force-saves the session with no definition, same as before this feature existed). A row whose app has a learned definition shows no `detect_warning` regardless of whether a Success URL is set — see `docs/TRD.md` §5.3. While a sign-in is open the row shows a still key icon (the person's turn, not a spinner) and "Finish signing in in the browser window, including any code or extra step the site shows you, then click Done once your app has opened." While Done checks, the row says "Checking that you're signed in. On some sites this takes up to a minute." A Done while the person's own page is still a sign-in step (a password box, code boxes, a one-time-code field, a page with only a handful of controls such as a robot check, terms or "approve on your phone", or a page still redirecting) is refused with "The site is still on a sign-in step…" and never learns that page (2026-12-04). When Conxa cannot check an app by itself, the amber note says so in plain words with a **Sign in again** button and, in the group page, an "Or type the page address yourself" link to Edit, where the Success URL field has a hint.
- Session freshness (2026-08-15): opening the group page does **not** re-verify saved sessions — an earlier version fired a headless-Chrome recheck of every captured app on every page open, but that background probe had no timeout on most of its own steps and could wedge the whole backend (see `FIX.md`, same date). Freshness is now checked at the points it actually gates something: `cmd_start_recording` bounds the same probe to a hard 20s deadline per app and runs every captured app's check concurrently before a recording starts (not just the required ones — recording seeds every captured app's session). An app the probe finds expired gets `last_error` set, which flips its row from the ready-green treatment to a red "Session expired — sign in again" state with a **Reconnect** button (same re-auth flow as Connect); the group summary line and `groupReady` gate both count an expired app as not-ready, same as a never-connected one.
- **Verified vs. assumed (2026-08-16):** a green "ready" row means a saved session file exists — it does not by itself mean that session was recently confirmed to still work; `checked_at`/`verified` (`GroupApp`, `group_auth_status`) track that separately. `GroupAuthWizard` renders a ready-but-unverified app with an amber (not emerald) status dot, an "Not verified recently — may have expired" caption, and a **Check now** button in place of the empty action slot — a bounded, user-initiated probe of that one app (`cmd_check_group_app_auth`). The Applications panel header also gained a small **Check all** action next to the group's ready/blocked summary line, which probes every captured app in the group at once. The group header and Check all show green only when every app is verified (`apps_verified`); an inconclusive probe shows the amber row with its `check_note` and "Not signed in until confirmed", and an expired one shows red with a **Reconnect** button (Reconnect is also in the "…" menu for any ready app). A Connect whose self-test passed marks the app verified immediately; "Save anyway" now records "Confirmed by you" (the person's word counts on a site Conxa cannot check, until a check finds proof they are signed out, see `docs/TRD.md` §5.3); the answer otherwise stays until the next check, as on My applications (2026-12-18): Conxa checks every group's sign-ins once shortly after it starts (one group at a time), opening the page checks nothing, and a check carries on if you leave the page. The recording gate still re-checks answers older than 10 minutes.
- Workflows column: **two lines per workflow** — name, stage badge, small pill badges naming the app(s) the workflow targets (matched by hostname against the group's apps — replaced the old raw target-URL text), Inspector and Delete icon buttons on the first; the full-width `WorkflowStageRail` on the second. (Sharing one line is what made the rail read as five loose buttons instead of a pipeline.) **Platform tags (2026-08-23):** the pills now come from the backend's per-workflow `used_apps` — every group app whose `login_url`/`success_url` matches the workflow's start URLs *or* any hostname its recording visited (`Workflow.visited_hosts`, captured at "Save Workflow Now"). A workflow that starts in Render and links into Vercel mid-recording shows both `Render` and `Vercel` chips immediately after saving, before any compile; these tags are the same set the runtime uses to decide which concurrent runs must serialize against each other. The renderer keeps a start-URL-only fallback for payloads from before this field existed.
- `WorkflowStageRail` — five nodes joined by connector segments that fill with state: **Record → Compile → Human Edit → Test → Ready to Package**. Each node *is* the action for that stage, enabled only once its prerequisite is met (disabled nodes carry a tooltip explaining what's missing, and use `aria-disabled` rather than `disabled` so that tooltip stays reachable by mouse and keyboard). The single node that is actionable right now carries the clay accent — the one place clay is spent on the row:
  - **Record** — enabled once the group is fully authenticated and the workflow has no recording yet; opens `RecordWorkflowDialog` inline
  - **Compile** — enabled once a recording exists; opens the inline compile panel (`CompilePanel`) under the row. Once a skill already exists, the same node instead opens a "Recompile?" confirm (uses the Human Edit pool) before opening the panel in recompile mode. While another workflow is compiling the click is refused with a toast, since only one compile is tracked at a time (§2.8)
  - **Human Edit** — enabled once a skill exists; navigates to `/edit/:skillId?from=/groups/:groupId`. Renamed from "Review" on 2026-08-15 so the rail, the sidebar and the usage card all use one word for the same thing
  - **Test** — enabled once a skill exists, the shared skill package has been built, and the workflow isn't stale (edited since the last build); toggles an inline panel under the row that mounts `WorkflowTestRow` wholesale (same input dialog, group-auth gate, live log, and pass/fail badge as before — this is now the *only* place a workflow is tested, see §2.10 note below)
  - **Ready to Package** — enabled once the workflow's stage is `ready`; navigates to Publish Skill Package

**Components:** `GroupPage`, `GroupAuthWizard` (now with row-level edit/remove), `AddAppDialog`, `NewWorkflowDialog` (group-scoped), `WorkflowStageRail`, `RecordWorkflowDialog`, `DeleteWorkflowButton`, `WorkflowTestRow` (reused inline), `InspectorPage`, `UsageCards`.

**UX issues:**
- None known.

---

### 2.3b Usage cards (`UsageCards` / `MeterCard`) — added 2026-08-15

**Purpose:** Make the two metered resources the product bills on — **compile credits** and the **Human Edit token pool** — visible wherever workflow work happens, instead of only as hover-only pills on the group page.
**Inputs:** `get_usage` (`fetchEntitlements`), cached 30 s.
**Outputs:** None — read-only.
**User goal:** Answer "how much do I have left?" without hovering anything.

**Layout:** Two cards side by side in the action strip of the Workflows page and the Group page. Each leads with **remaining** as the largest figure ("20 left"), with used/limit secondary ("30 of 50"), a usage bar, and a "Resets 1 Sep · Team plan" footer. Unlimited meters read "Unlimited" with no bar.

**Behaviour:**
- Bar fill is neutral while healthy, **Caution Amber ≥ 75%**, **Alert Red ≥ 90%**; at ≥ 90% the footer is replaced by a plain-language warning ("Running low — 5 compiles left"). Clay is deliberately *not* used — it stays reserved for the page's primary action (`DESIGN.md` §2, The One Accent Rule).
- The cards refresh the moment a credit is spent: `AppChrome`'s compile event bridge invalidates the `entitlements` query on every backend `quota` event.
- When entitlements are unavailable the card says "Usage unavailable" rather than disappearing, so the strip does not collapse. (The compact `MeterBadge` pill, still used in the Human Edit toolbar, keeps its old vanish-on-unavailable behaviour.)

**Components:** `UsageCards`, `MeterCard`, `MeterCardShell` (all in `EntitlementMeters.tsx`).

---

### 2.5 Recording Feed (`RecordingFeed.tsx`)

**Purpose:** Live view of captured events during recording.  
**Inputs:** Active recording session.  
**Outputs:** Real-time event stream display.  
**User goal:** Confirm the recorder is capturing events correctly.

**UX issues:**
- Events are shown as raw JSON — not user-friendly (e.g. `{"action":"click","target":{"role":"button","inner_text":"Submit"}}`).
- No screenshot preview during recording (screenshots are captured but not shown live).
- No "pause recording" capability — only start/stop.
- No indication of iframe depth (user can't tell if the recorder is inside a frame).

---

### 2.6 Human Edit list (`HumanEditListPage.tsx`)

**Purpose:** Entry point for reviewing the selected automation's compiled workflows, needs-review-first.
**Inputs:** The shared workflow selection.
**Outputs:** A row per compiled workflow with its confidence summary (`compile_status`/`compile_min_confidence`, computed at compile time by `_build_compile_report` and persisted onto the workflow in `handlers/compile.py`) and a "Review" link into the per-skill editor below.
**User goal:** See which workflows most need a human look, in one glance, without opening each one.

New in the 2026-07 redesign (Phase 1) — previously the only way to reach a compiled workflow was via the workflow page or a direct `/edit/:skillId` link.

---

### 2.7 Human Edit editor (`HumanEditPage.tsx`)

**Purpose:** Review and edit compiled workflow steps before signing off.  
**Inputs:** Compiled skill ID.  
**Outputs:** Patched skill document.  
**User goal:** Verify each step is correct and parameterize inputs.

**Step Editor Redesign (2026-09-29) — the "one plain question per step" pass.** Built from the design boards in `docs/artifacts/step-editor-redesign/`. Several things below are now stale in ways worth flagging up front rather than line-editing every paragraph:
- `CompileHealthBanner.tsx` was **deleted**. Its "N steps below threshold" jump-chips became a quiet warn dot on the matching row in `WorkflowStepItem.tsx`; its "Details" button is now Diagnostics, reached via the header's **More** menu. **Header decluttered further (2026-09-29):** the subtitle's "needs N% confidence" and "Recompile to refresh" text were both dropped — the subtitle now only shows the step count and, when present, `statusWord` (compile issues / review recommended).
- The header's Tools rail (Suggestions / Input variables / Workflow plan / Diagnostics, each an always-visible segmented button) collapsed to: **Suggestions** as its own button (it carries a live count) plus a **More** popover holding the other three — quieter, and the AI-usage-credits badge moved inside that same popover instead of sitting in the toolbar. **Swapped back (2026-09-29):** **Workflow plan** and **Input variables** are now the two standalone header buttons (Suggestions' old spot); **Suggestions** moved into the **More** popover alongside Diagnostics, keeping its live count as a trailing number on that menu row.
- Alignment pass (2026-09-29, board in `docs/artifacts/human-edit-page-polish/`): that toolbar (Suggestions / undo-redo / More / Approve) now sits in AppChrome's single 64px header row after the title via `PageHeader`'s `inlineActions` prop, instead of a second strip below it. Step rows truncate their label to one line (full text on hover) with badges on one wrapping row underneath. The wizard's Element phase stacks copy → full-width screenshot → one action row (box size · Draw a new box · View recording screenshots · Yes, continue), and every step layout uses a 32px side padding.
- Tool-dialog pass (2026-09-29, boards `Variables`/`Plan`/`Diagnostics`/`Selectors` in the same folder; the `Loop` board was deliberately **not** implemented — `patch_gate.py` doesn't allow validation on a for_each step): Input variables, Workflow plan and Diagnostics open as a 760px auto-height modal with a clay icon tile; Plan and Diagnostics get a Close footer. **Input variables** shows spotted `{{ids}}` as clay pills, each variable as a one-line summary card (type / default / optional / sensitive, plus "Not used in any step" in amber) that expands in place to the full editor on click; JSON editing is still under "Advanced". **Workflow plan** is flat numbered rows with "Verifies: …". **Diagnostics** is flat label/value rows with a coloured status; skill id + copy, compat fingerprint and frame/shadow depth moved behind "Advanced". **Review selectors** is a flat list of radio rows ("Primary · Test ID" eyebrow, mono selector, durability dot) — **clicking a row makes it the primary**; edit/remove appear on hover, uniqueness/source badges moved into the durability tooltip, drag and arrow-key reorder still work. `RecoveryAnchorsCard.tsx` lost its card chrome and reads "Landmark to search near, if every signal above stops matching", with Save shown only when edited.
- `HowClaudeSeesThisPanel.tsx` — already dead code per the 2026-07-10 note below (confirmed still unmounted, then deleted 2026-09-29 along with four other unimported components: `ValidationEditor.tsx`, `ConfidenceBanner.tsx`, `ActionBadge.tsx`, `StatusDot.tsx`).
- `StepEditor.tsx` opens every step with a `StepEditorHeading`: a "Step N · <type>" eyebrow plus a plain-language question ("What should this step do?").
- `StepConfigForm.tsx`'s old "Action: X" card is gone — its Intent field is now a bare "Description" label (no card chrome), and Navigate's "URL" field is now "Page address". The raw selector list, selector-channel (CSS/ARIA/Text/XPath) card, frame-context card, anchors card and `ElementFingerprintCard` all moved behind a single closed-by-default "Advanced" `Collapsible` — nothing was removed, it's just out of the way until opened. The non-wizard step layouts (navigate/scroll/upload, if_present) wrap `RecoveryAnchorsCard` in its own closed-by-default "Recovery hints" disclosure the same way.
- `components/validation/AssertionEditor.tsx`'s check rows now show a hollow status circle + plain description + mono `type: "target"` + a **Blocks step** pill (replacing the old numbered-square + checkbox pattern) and an × remove button. The old single "+ Add check" button is now four one-tap quick-add chips (Text appears / Text disappears / Page address changes / Element state changes) plus a **More check types** popover for the rest of `ASSERTION_TYPE_GROUPS`. A newly-added check now defaults to `required: true` ("blocks step") instead of `false`, matching the redesign's framing that an added check is meant to actually verify something.
- `WorkflowHeader.tsx`'s left pane header is now a plain "STEPS" eyebrow + a brand text "+ Add step" button (no bordered button chrome); `TabDivider.tsx` now reads "New tab · host" instead of "Tab N — host".

**Components:**
- `WorkflowViewer.tsx` — step list with action/intent display; each row also renders a `BranchSummaryBadge` and safety badges (`allow_forced_action`/hover-chain — 2026-07-10) via `StepBadges`, and an indented collapsible `BranchSubList.tsx` under any `if_present` step, previewing its nested body (clicking a nested row selects the parent step and focuses that nested index — `editorStore.focusedBranchIndex`). **Tab-boundary dividers (2026-08-15, multi-tab recording):** `workflowViewer/TabDivider.tsx` renders a labeled rule ("Tab 2 — example.com") wherever consecutive steps' `StepEditorDTO.tab.id` differs, so a workflow that opens a new tab mid-recording reads as visibly crossing tabs instead of looking like one continuous page. Backend-only otherwise: `tab_open`/`tab_switch` markers already had labels in `describe.py`, unchanged.
- `StepEditor.tsx` — center pane: one scrollable page per step (2026-11-13; replaces `InlineRetargetFlow.tsx`, the 3-page Element / How it's found / Validation wizard, which was removed with its backend). A for_each loop shows its config plus its body; every other step shows `StepConfigForm.tsx` (fields, selectors and validation, all editable by hand), `components/branch/BranchBodyEditor.tsx` for `if_present`, and a collapsed Recovery hints card.
- `StepConfigForm.tsx` — edit intent, selectors, assertions for a step. **Intent field shows the workflow-plan prose (2026-08-25, BUILD-21):** the editable "Intent" input holds the workflow-intent graph's readable sentence (`StepEditorDTO.semantic_description` — the same source the Workflow plan panel renders), falling back to the machine token for steps compiled before prose existed; saves go through a new patchable `semantic_description` key (plain non-empty string) rather than the slug-validated `intent` key, and the machine token is shown as a read-only mono "Machine intent: …" hint under the field when it differs. **Validation card (2026-07, post-condition validation):** a self-contained "Validation" card (read-only wait-for description + the editable assertion list, via the shared `components/validation/AssertionEditor.tsx` — the row editor for the step's checks) with its own "Save validation" action, independent of the rest of the step form's single "Save step" submit. Hidden for scroll/marker steps (`editable_fields.validation`). Backed by `StepEditorDTO.validation.assertions`, newly surfaced by `step_to_dto` (previously only `wait_for`/`success_conditions` reached the client). Saved edits are gated by `conxa_compile/editor/patch_gate.py::validate_editor_patch`, now wired into `cmd_patch_step` — a manual edit that would drop a consequential step's only required assertion is rejected before it's persisted, not just flagged after the fact. **Reliability collapsible (2026-07-10):** a "Show reliability details" section (hidden by default, hidden entirely during the wizard's Phase 2 / for marker steps) mounting `StepIdentitySummary.tsx` (closes the `BUILD-4` gap — was built but never rendered), `RecoveryBehaviorCard.tsx` (plain-language recovery ladder from `StepEditorDTO.recovery_view`), and `ElementFingerprintCard.tsx` (`StepEditorDTO.fingerprint` — role/text/labels/testid/position + frame/shadow depth). **Agent step config block (replaced the AI Review block on 2026-11-06; see `docs/App-Flow.md`): goal, the actions the agent may use, an optional "goal is reached when" check, a budget, and an optional Answer section (preset, JSON, the name later steps use, files to show, what to do if no usable answer arrives). The text below describes the removed AI Review block and is kept for history:** **AI Review config block (2026-09-14, EXEC-13):** selected via the Add-action menu's new "AI Review" entry (category Validation), the form swaps in a dedicated field group in place of the selector/value fields every other action shows — a required **Question** textarea, an **Expected answer** preset select (yes/no + reason, a single text value, or no schema) that fills an editable raw-JSON schema textarea beneath it (the same "pick a preset, then hand-edit" pattern `ParameterizationDrawer.tsx`'s form↔JSON toggle uses), an **If a usable answer never arrives** select (Abort the run / Use a default value / Continue anyway) that reveals a **Default value** field only in the "use a default" case, and the existing generic **Output binding name** field (`action_spec.value_label`) unchanged below it. The Validation card and Selector channels card are both hidden for this step — a review checkpoint has no DOM target and no post-condition to assert. Saving validates the schema textarea as JSON client-side before it ever reaches `patch_gate.py`.
- `branch/BranchBodyEditor.tsx` (2026-07-10) — add/remove/reorder + per-step inline editing for an `if_present` step's nested body. Deliberately not built on `StepConfigForm` (whose `patchStep` calls are hardcoded to the top-level `step_index`); a standalone, path-aware editor instead, visually consistent with `StepConfigForm`'s card idiom. Reorder is up/down buttons, not drag-and-drop.
- `ConfidenceBanner.tsx` — a suggestions-lint rollup (errors/warnings/"looks solid", from `wf.suggestions`) described in the redesign doc as spanning the pane grid, but **not currently mounted anywhere** (confirmed via repo-wide search, 2026-07-10) — this description is stale; the component exists but is dead code. Distinct from `CompileHealthBanner.tsx` below, which *is* mounted and reads a different signal (`compile_report`, not lint suggestions).
- `CompileHealthBanner.tsx` (2026-07-10, mounted under the page header) — workflow-level status pill (`compile_report.status`) + min-confidence + clickable "N steps below threshold" chips (jump to step) + required-runtime, with a "Details" button opening the new Diagnostics tool tab.
- `WorkflowPlanPanel.tsx` (2026-07-10, new "Workflow plan" Tools-rail tab) — read-only `intent_graph`: goal, per-step intent + verification anchor, decision points, expected end state.
- `DiagnosticsPanel.tsx` (2026-07-10, new "Diagnostics" Tools-rail tab) — compile report detail, LLM router stats, compiler policy version, required runtime, structural-fingerprint presence, and the selected step's `stable_hash`/`compat_fingerprint`. Distinct from the landing page's "Diagnostics" card (raw backend metrics JSON, unrelated concept, still only on the no-skill-selected state).
- `HowClaudeSeesThisPanel.tsx` — read-only agent-contract preview (Tools rail)
- `ParameterizationDrawer.tsx` (redesigned 2026-07-31) — exports only `ParameterizationInlinePanel` now; the unused side-`Sheet` export was deleted. Declared variables render as a single-line-per-row table (name/label/type/default/optional/sensitive) instead of a six-field card, with the `{{`/`}}` braces built into the name input's frame rather than shown as a helper line below it — the same field is reused in "Turn a recorded value into a variable" (renamed from "Find & replace") so its second input can no longer be mistaken for free text. The header-level "+ Add" button is gone; a full-width dashed "New variable" strip appends a row instead, leaving "Save variables" as the tool's only primary action. A new "Optional" checkbox (auto-checked and disabled once a Default is set) marks a variable as not required at execution — see `docs/Backend-Schema.md` §3.1's `SkillInputVariable.optional`. The footer sits below the panel's own bounded scroll region (not the shared dialog `ScrollArea`), so it stays in view instead of scrolling out of reach — see `HumanEditPage.tsx`'s per-tool branch around the `variables` case.
- `SuggestionsPanel.tsx` — AI-suggested improvements
- `EntitlementMeters.tsx` — shows Human Edit pool for LLM-assisted edits
- `components/copilot/CopilotLauncher.tsx` + `CopilotPanel.tsx` (2026-09-10, BUILD-26) — the Human Review Conxa Copilot: a circular launcher (bottom-right by default, freely draggable anywhere on screen via native Pointer Events — `hooks/useDraggable.ts` — position persisted via browser storage) that opens a floating chat card above it, mounted as a sibling of the pane grid rather than a Tools-rail entry — that rail is a shared modal dialog and would hide the step list mid-conversation. The panel header's "new session" button archives the outgoing conversation to disk (`copilot_save_session` RPC) before clearing it. Per `DESIGN.md`'s One Accent Rule the launcher itself is a flat charcoal surface (clay is already spent on this page's Approve CTA); a small clay dot appears only when a proposal is pending, and clay returns on `ProposalCard.tsx`'s Accept button, because at that moment it genuinely is the current primary action. A pending proposal renders inline in the chat (before/after preview, Accept/Reject) and is a "you'll lose this" state — switching steps with one pending reuses `WorkflowViewer`'s existing discard-confirm `AlertDialog`, and discarding this way still logs a rejection rather than silently dropping it.
  - **Streaming, thinking indicator, edit-and-resend (BUILD-26 stage c).** The reply now types itself in word by word (`copilotStore.ts`'s `streamingText`, filled from `copilot_delta` backend events) instead of appearing all at once after a silent wait. Before the first chunk arrives there is nothing to show yet, so the panel renders `CopilotThinkingBubble` — three softly pulsing dots (`animate-pulse`, matching `skeleton.tsx`'s existing pulse convention; deliberately not `animate-bounce`, which reads as dated/tacky) — and swaps to the live streaming bubble on the first delta. Hovering any past question of yours reveals a small pencil icon (`CopilotMessage.tsx`); clicking it truncates the conversation back to that point, clears any pending proposal (it would otherwise reference a turn no longer in the transcript), and re-seeds the composer with the original text so you can correct it and resend, rather than piling a correction on top of an unrelated tangent.
  - **`components/copilot/VerifyCard.tsx` (BUILD-26 stage e).** Renders where `ProposalCard` was, right after a proposal is accepted. First shows a **Verify fix** button (`status-warn` outline, matching `DESIGN.md`'s existing warning token — no new color introduced); clicking it counts the workflow's non-reversible steps (no build, no browser yet) and swaps to a `status-warn`-toned confirm card naming the count with **Cancel** / **Run anyway**. Confirming streams rebuild+retest log lines into a small scrollable tail, then resolves to a **Fixed** (`status-ok`, `CheckCircle2`) or **Still failing**/**Progressed** (`status-warn`, `AlertTriangle`) verdict card with a Dismiss action. Nothing here auto-runs — every state transition out of idle is a deliberate click.
  - **Overlay-insertion proposals (BUILD-26 stage f).** `ProposalCard.tsx` gained a second render branch for `command: "insert_overlay_branch"` proposals — same Accept/Reject buttons, but the before/after preview describes an inserted branch step ("Insert try_dismiss after step N") rather than a field diff, since there is no existing field being changed.

**Re-target wizard removed (2026-11-13):** the Element / How it's found / Validation wizard, the Recording screenshots tool (and dragging a frame onto a step), and chat's "point step B at step A's element" action were all removed, front and back. Selectors, recovery hints and validation are edited directly in `StepConfigForm.tsx`; the 1-click fix (`compiler/patch.py`) remains the only AI path that rewrites selectors. Chat sends a request to change a step's element to Human Edit through a `needs_editor` link card.

**Layout (3-zone editor):** the redesign doc's plan called for a confidence banner (`ConfidenceBanner.tsx`) spanning the full width above the pane grid — a headline rollup of `wf.suggestions` — but that component was never actually wired in (confirmed 2026-07-10; see the Components list above). What **is** mounted there today, as of the 2026-07-10 redesign, is `CompileHealthBanner.tsx` — a different signal (`compile_report.status`/`min_confidence`, not lint suggestions), also serving as the page's first-seen trust indicator. Below it: a top toolbar (skill title + id/copy, version, undo/redo, Back, and the brand-clay **Approve** CTA — a `BadgeCheck`-iconed `variant="brand"` button, renamed from "Finish editing" — with a live "N unsaved" indicator driven by the editor store's `dirtySteps`), a slim entitlement-meter strip, then a resizable three-pane body: left **Workflow** step list (`WorkflowViewer`, now also showing branch sub-lists — see above), center **step editor** (`StepEditor.tsx`, embedding `StepConfigForm.tsx` — see below), right **Tools** rail, opened as a shared modal dialog keyed off a single `openTool` state rather than separate always-visible panes. The Tools rail is a vertical segmented control — Suggestions / Input variables / Recording screenshots / How Claude sees this / **Workflow plan** / **Diagnostics** (the last two added 2026-07-10) — with a framer-motion active indicator and cross-faded panels; each tool sits beside its own info affordance. **How Claude sees this** (`HowClaudeSeesThisPanel.tsx`) is a read-only preview of the compiled skill's "agent contract" (§10.1) — name (`package_meta.title`), a synthesized plain-language description built client-side from the steps' `human_readable_description` (via `compactStepLabel`, honestly framed as a summary, not the verbatim generated text), and required inputs (`wf.inputs`, reusing `rowsFromServerInputs`) — all from data already fetched for this page, no new backend calls. The "no skill" state is a guided landing with a Record → Compile → Edit → **Approve** explainer, a primary **Resume a skill** card, and a **Diagnostics** card whose raw metrics JSON is collapsed by default — a distinct, older concept from the new per-skill "Diagnostics" Tools-rail tab (raw backend metrics vs. this workflow's compile telemetry).

All three pane columns (`WorkflowViewer`'s aside, `InlineRetargetFlow`'s panel, the Tools `<aside>`) share one gradient-fill depth treatment (`linear-gradient(180deg,rgba(17,24,39,0.9),rgba(7,10,16,0.95))` + `ring-1 ring-inset ring-white/[0.03]`) applied inline rather than via the reusable `components/ui/panel-chrome.tsx` `PanelChrome` component, because these are flush grid columns against the pane resizer, not floating/inset panels — `PanelChrome`'s rounded corners + outer shadow are reserved for panels with margin around them (e.g. `StepConfigForm.tsx`'s cards use `PanelChrome`-equivalent styling via a shared `PANEL_CARD_CLASS`). Status colors (`--status-ok/warn/error`, `globals.css`) replace what were previously hardcoded emerald/amber/red/sky classes in `BuildPipelineStepper.tsx` and `SuggestionsPanel.tsx`'s severity badges — surfaced as `Badge`'s new `success`/`warning` variants (`destructive` already existed) and a new `Button` `brand` variant, both in `components/ui/`.

**Sign-off behavior (revised 2026-09):** **Approve** (renamed from "Finish editing," redesign doc §12 Phase 3) awaits `sign_off_workflow` and surfaces failure as a toast instead of silently swallowing it. If signing off completes the workspace's build gate — every workflow compiled and signed off — `cmd_sign_off_workflow` auto-builds the shared skill package (no separate Build Skill Package page visit); either way the editor navigates to the workflow's own group page (`GroupPage.tsx`), where its row's **Test** toggle is the way to run it — there is no standalone Test Skill page anymore (see §2.10).

**Compile → Human Edit is now a direct hop.** `CompilePanel.tsx` no longer waits for a "Review steps →" click once a compile finishes — it navigates straight into Human Edit (`history.replace`, so Back from the editor doesn't return to a finished compile) — but only when the panel watched the run finish; re-opening the panel on an already-finished compile just shows its logs. The moment Human Edit opens, a mandatory `ReviewQuestionsDialog` (one Yes/No question at a time, no close button, Esc and outside-click both no-op) walks the reviewer through every compiler-detected "generalize to a loop" suggestion and every recorder-flagged optional-popup hint still pending on this skill, before the editor becomes interactive. Answering everything makes the dialog disappear on its own (it recomputes its pending list from the live workflow after each answer); a workflow with nothing pending never shows it. A recompile regenerates fresh hints/suggestions, which is what "answered once per compile" comes from — there's no separate persisted "already asked" flag.

**Two-tier contextual help (`InfoHint` + `Tooltip`):** Every "i" affordance is a themed click-to-open popover (`components/ui/info-hint.tsx`) showing a plain-language **summary** for non-technical users plus an expandable **"Technical details"** section for power users. Help copy is centralized in `lib/editorHelp.tsx`. Short icon-button labels use a themed `Tooltip` (`components/ui/tooltip.tsx`) instead of native `title=`. Both build on Radix (`components/ui/popover.tsx`) and animate via the `.anim-pop` CSS layer in `globals.css`, degrading to instant under `prefers-reduced-motion`. The clay brand accent is the `--brand*` token set in `globals.css`.

**Resolved UX issues:**
- Tool affordances now carry first-class, themed help (summary + technical detail) rather than terse native tooltips.
- Validation/Suggestions/Variables/Screenshots/Selectors are switchable in a single animated rail; selected step uses the brand-clay highlight.
- Unsaved edits are now surfaced explicitly in the toolbar; the empty workflow shows an "Add first action" state.

**Remaining UX issues:**
- Saves are still per-step and implicit beyond the unsaved-count badge — no inline per-field "saved" confirmation.
- No diff view for a manual edit (can't see what changed from the compiled original) — a
  copilot-proposed change is the one exception (2026-09-10, BUILD-26): `ProposalCard.tsx` shows
  a before/after preview before it's applied. A manual `StepConfigForm.tsx` save still has none.
- No guided sign-off checklist before Finish.

---

### 2.8 Compile (`CompilePanel.tsx`) — inline panel under the workflow card (2026-09-28)

Compile/Re-compile opens a log panel under the workflow's row on the Group Page (same slot as the Test panel; only one of the two is open at a time). Clicking the card shows/hides whichever panel it has; hidden panels stay mounted so logs survive. Finishing a compile jumps to Human Edit. The old `/workflows/:id/compile/:sessionId` route was removed.

**Purpose:** Turn a recording into a skill — the user decides when to spend a compile credit.
**Inputs:** The Group Page's own Compile/Recompile rail node (`WorkflowStageRail` — see §2.3a); per-workflow session ID.
**Outputs:** Compiled skill ID + step count + the compile-confidence summary (see §2.7).
**User goal:** Compile (or recompile) a specific workflow without hunting for it.

`CompilePage.tsx` and its sidebar entry were removed as part of the Workflow Groups redesign — it only ever duplicated the Compile/Recompile buttons that already lived on the per-workflow page. Those buttons themselves were folded into the Group Page's `WorkflowStageRail` on 2026-08-13 when the standalone Workflow Detail page was removed. Triggering Compile or Recompile opens the inline `CompilePanel.tsx` (7-phase progress) under the workflow's row.

**Run ownership (2026-08-15):** the run itself lives in `store/compileStore.ts`, not in the page. `CompilePanel.tsx` is a *view* over it, and `AppChrome` holds the single app-wide subscription to compile events. Consequences:
- Navigating away no longer loses the run. The backend already ran each command on its own thread (`backend.py`), so the compile kept going; now the UI keeps up with it and reattaches on return.
- `start()` is idempotent on `workflowId:sessionId:mode`. Before this, remounting the page re-fired `cmd('compile')` — a second concurrent compile on the same recording, and a **second compile credit reserved**.
- Only one run is tracked at a time. `window.conxa.cmd` never exposes the backend request id, so streamed events carry nothing the renderer could correlate to a specific run; rather than plumb an id through main + preload, a second, different compile is refused while one is in flight (the rail toasts, and the panel shows an inline "Another workflow is compiling" message).
- Every backend `quota` event invalidates the `entitlements` query, so the usage cards (§2.3b) move as credits are spent.

**Meter behavior:**
- First compile consumes 1 compile credit.
- Recompile uses the Human Edit pool.

**UX issues:**
- Progress steps (normalize → dedupe → enrich → selectors → assertions → recovery → package) are shown but LLM sub-steps are hidden.
- No persistent compile history (only the most recent run is retained, and only for the session).
- Concurrent compiles are refused rather than queued — see the request-id note above for what would need to change to support them.

---

### 2.9 Build Installer Page (`BuildInstallerPage.tsx`) — REMOVED 2026-12-04

> The page, its `/build-installer` route and its sidebar entry were deleted from Build Studio. Installers are built by Conxa's cloud workflow, triggered from the dashboard. The text below is history.


**Purpose:** Advanced/secondary action — package an already-published skill pack release into a distributable NSIS installer. Most routine updates never need this at all; **Publish Skill Package** (§2.12) is the primary release action.
**Inputs:** Company slug, logo — no per-workflow selector; the page acts on the workspace's one shared skill pack, fetched via `fetchSkillPack()`. Version and release notes are no longer collected here — they're read from the workspace's latest published skill-pack release (via `fetchSkillPackVersions`).
**Outputs:** Installer path, cloud download URL (when the optional cloud upload succeeds).
**User goal:** Produce a distributable `.exe` for a release that's already shipped via Publish Skill Package.

**Gating (redesigned 2026-07, Phase 4):** the Build button is disabled — with an inline banner linking to Publish Skill Package — until a skill-pack release exists for the workspace (`cmd_build_installer` raises `skill_pack_not_published` server-side if `pack.json` has no `sync_token`, i.e. nothing has ever been published). This replaced the old flow where clicking "Build Installer" silently published the skill pack as a side effect via `Backend._publish_skill_pack_for_installer`.

**Cloud upload is optional (2026-07 redesign):** `cmd_build_installer` now catches any installer-upload failure and returns it as a non-fatal `cloud_upload_error`/`cloud_upload_error_message` field on the result — the page renders it as an amber warning banner, not a build failure, since the local installer was already built successfully and installer hosting will eventually move to Conxa's own cloud build pipeline.

**Meter behavior (removed 2026-07):** the installer-slot meter pill was removed from this page — slot gating now happens entirely at skill-pack publish time (§2.12), since installer upload is unmetered.

**Pipeline stepper:** now 2 stages ("Build Installer" / "Upload to Cloud") — the old 3rd "Publish Release" stage was removed since publish no longer happens here.

**UX issues:**
- `cloud_upload_error: installer_upload_too_large` still shows via the page's local `humanizeError()` map rather than the shared `errorMessages.ts` — pre-existing duplication, not touched by the 2026-07 redesign.

---

### 2.9a My workflows (`MyWorkflowsPage.tsx`, route `/my-workflows`) — added 2026-12-05

**Failed run in a chat** (2026-12-28): Close on a run that did not finish removes its card. The line left in the chat shows the reason and the values used (never passwords), with **Run again** (a new card in the same chat, filled in) and **Report this problem**.

**List rows** (2026-12-28): a wide list (`max-w-6xl`). Each row has the name, two lines of description (full text on hover) and **Schedule**, **Run from list** (only with fields) and **Run**, each opening the workflow's chat. The name is not a link: the single-workflow page was removed on 2026-12-28 and its old address goes to this page. The page scrolls with no scrollbar. While the first download runs, the grey rows say "Getting your workflows… The first time can take a minute."; Sync now pressed meanwhile waits for that same download. Every download also reloads My applications, which keeps the sign-in states it already knows.

**Report this problem** (2026-12-25): a quiet button on every ended run, good ones too (the chat's run card, the run page). It opens Report a bug (`/report-bug`, open to staff as well) with the note filled in and the run's log in an editable box: "This goes to the Conxa team when you press Send report, and not before." The person can change it or press **Remove this log**. This form has no AI tidy-up and no workflow picker. After sending it says "Report sent". The same button sits in the workflow chat (the report opens with that workflow picked) and in the New workflow chat (2026-12-27); those open the normal form, with no run log.

What the admin shared with this person, run on this computer. Opening the page (and **Refresh**) signs the computer in and downloads. Each workflow is a card with its inputs (passwords hidden), a **Run** button, and a plain result line; the engine's own message is behind that line. A result also lists any saved files and warnings. There is no list of past runs on this page (removed 2026-12-28). A run in chat keeps its steps under its summary line. A person with run permission and no Builder seat sees only this page, with **Sign out** beside Refresh. Asking during a run comes later (LF-6). The app is called **Conxa** on screen since 2026-12-05; older mentions of "Build Studio" in this brief mean the same app.


**Question card for a changed choice** (2026-12-06): the same `RunQuestion` card as a popup question (title, message, one button per choice), no new component. Titles: "Which one did you mean?" (a list option) and "Is this the right one?" (a button with another name). The message reads "Step 4 (Pick the report type): you asked for "QR". The list has no "QR". Closest first:" or "Step 6 (Save the client) uses "Save". The page no longer shows "Save". What it shows now, closest first:", then "Your answer is kept for this workflow and used next time." Buttons: the candidates, closest first, then "None of these, stop the run". Scores are not shown (they are in the run's recovery log); the run window is open, so the person can look at the page. A list that stops here says "Stopped at row N: it needs your choice. Run that row by itself, then continue."
---

**Guided conversations** (2026-12-28, `components/conversation/guided/`): Schedule and Run from list are conversations in the
workflow's chat. Conxa's questions read as messages, the person's picks as their bubbles with a small **Change** link, and the
one waiting question sits above where the message box was (the box is hidden until it is answered or cancelled). Choices are
full-width outline rows, never clay and never preselected; the one next action is clay. Every question has **Cancel**. A
conversation that was replaced or is older than 12 hours shows "This was left unfinished." and **Carry on**.

- **The clock** (`ClockPicker`): a flat round face, 208 px, with twelve round buttons and a thin hand; `9 : 00` above it switches
  between hours and minutes (00, 05 … 55), with AM / PM beside; picking an hour moves to minutes. Under it, "Or type the exact
  time" for any minute and for the keyboard.
- **Schedule**: which workflow (searchable above 8), time, how often, which day (Today / Tomorrow / Another day), one question
  per field (choices for a fixed set, **Choose the file** for an upload, a password box, **Leave it empty**), then the sentence,
  the values and **Yes, schedule it**. Done shows **See your schedules**.

**Run from a list** (2026-12-05; a conversation since 2026-12-28): **Choose the file**; a message with the row count, what was
tidied and the file's notes; "I will fill the fields like this:" with one line per field (column, example, how a date or number
is read, a warning in amber, **Change**); one question per unsure or missing column; one per row that needs a look (reason,
boxes and **Use this**, **Leave this row out**, **Leave all N rows out**, **Check again**, **Choose another file**); then
"This runs X N times. Shall I start?" with **Yes, run N rows**. Running is a card with the counts and **Stop after this row**;
rows already run say so and offer **Start this list over**, which asks again.

**List readings and schedule** (2026-12-06): **Change** under a date or number column offers example forms (31/12/2026,
1.234,56) and, where Conxa cannot tell, "Exactly as in the list". "Run lists like this by themselves" at the last list question
asks when (set time with the clock, or when a list arrives), which days and which folder; the result is one plain sentence
saying when and from where.

**List clean-up and guesses** (2026-12-10): a guessed column is asked ("Is “Alpha” the right column for Client name?",
**Yes, that's right** / **Pick another column**) before anything is checked. A quiet line says how many cells were tidied, with
up to five examples (row, field, before, after). "Left out: row 3, 7" has a **Put them back** link, and the counts add "N left
out by you". There is no AI column suggestion (removed 2026-12-28).

**Chat box** (2026-12-05): above the workflows. One line input, Send, and a sentence saying where messages go and that
run results never do. Answers are plain sentences or the workflow's own form with values filled in (button **Run** or
**Schedule it**). **Scheduled** lists what runs by itself, with **Remove**.

**A run that needs a decision** (2026-12-05): an amber box under the workflow with the popup's own words and one button per
choice; a choice that changes or removes data is red and says so. No answer is preselected.

### 2.10 Testing a workflow (no standalone page — `GroupPage.tsx`)

**Purpose:** Run a compiled workflow against the local runtime for validation.
**Where:** There is no dedicated Test Skill page (`TestSkillPage.tsx`, `WorkflowTestList`, and `workflowTestSummary()` were removed 2026-09-27, together with the `/test` route and sidebar entry). Testing happens from a workflow's own row on its group page: the row's **Test** toggle (§2.4/§2.5's group-page workflow row) mounts `WorkflowTestRow` inline — same input dialog, group-auth gate (`RunGateDialog`), live log, and pass/fail badge the old page offered, just scoped to one workflow instead of listing the whole workspace.
**Inputs:** Test inputs for that one workflow, entered inline. In the chat's Test inputs card a one-line box that gets text with line breaks (pasted, or Shift+Enter) turns into a multi-line box that keeps them, with the note "This has more than one line. The line breaks are kept and typed as they are." A table input is shown as lines (`Alice | Adams | …`) with its column names in plain words; the card's summary line cuts a long value to about 80 characters. An input an upload step reads is marked *File* and has **Choose file** and **Choose folder** under it, with "A folder uploads every file in it, where the page accepts many files."
**Outputs:** Pass/fail result, runtime output text.
**User goal:** Confirm the workflow works end-to-end before shipping to customers — reached immediately after approving it in Human Edit, with no intermediate stop.

**Cancel + elapsed time (EXEC-35, 2026-09-04):** each running test's "Testing…" label shows live elapsed time, and a Cancel button appears beside it — calls the runtime's `cancel_execution` MCP tool (via a `cancel_test_workflow` backend command that tracks the run's `run_id`) so a stuck or unwanted test returns to idle in a few seconds instead of only ever ending via the runtime's own 900s subprocess timeout.

**UX issues:**
- Runtime must be installed locally for testing — there's no inline message when it's not found (just `runtime_not_found` error code).
- No visual step-by-step progress during test execution.
- No "passed without AI recovery" caveat yet (Studio only exercises Tier A recovery, `CONXA_MAX_RECOVERY_TIER=2` — see `docs/App-Flow.md`); adding it is Phase 3 of the redesign.

---

### 2.11 Publish — the Release Center (`PublishPage.tsx`)

**Words (2026-12-06):** the page is titled **Publish** and speaks of workflows, not skills or packages. The built folder's path sits behind a **Details** line under the workflow's name. The dashboard says "Conxa", never the old product name, and its list of published work is titled **Workflows**.

**Purpose:** The primary, mandatory, version-controlled release-management action — ship a skill-pack update to customers who already have Conxa installed, via the runtime's delta-sync, with zero installer rebuild required. As of the release system (2026-08-19) this is a full enterprise release workflow, not a bare upload form: release candidate → what will change → where it will go → publish → release history → deployment status → audit trail.
**Inputs:** Version (semver), release notes — no per-workflow selector; the page acts on the workspace's one shared skill pack, fetched via `fetchSkillPack()`.
**Outputs:** Deterministic diff preview against the current stable release, immutable release history (version, status, artifact hash, publisher, `is_latest` — now tracking the *stable channel*, not "most recently published"), runtime deployment status, per-slug release audit trail, sync endpoint, tracking URL, workspace ID.
**User goal:** Ship a skill-pack change to customers as fast as possible, see exactly what's about to change before doing it, and undo a bad release without waiting on a rebuild.

**Shipped 2026-07 (Phase 4)**, replacing the Phase-1 stub. `Backend._publish_skill_pack_for_installer` was renamed to `_publish_skill_pack` and extracted from Build Installer's call chain into the new mandatory `cmd_publish_skill_pack` RPC, which this page calls via `publishSkillPack()`. Skill-pack upload is **mandatory** — publish fails the whole action if the cloud upload fails (`_CommandError("cloud_publish_failed", ...)`), by design (per the versioned-installer-architecture requirement).

**Release system (2026-08-19):** new pure-logic module `lib/releaseState.ts` (dependency-free, tested by `test/releaseState.test.mjs`) drives every derived UI state — candidate readiness, the publish button's compound gate, the idle/publishing/success/failure states, release badges (`stable`/`superseded`/`pending`/`failed`), and rollback eligibility. New components under `components/release/`: `DiffPanel` (the deterministic "what will change" summary + progressive-disclosure technical detail), `ReleaseHistoryTable` (with inline `RollbackDialog` — an explicit confirm showing current stable, target, and effect, gated to only render for a valid rollback target), `DeploymentPanel`, `ReleaseAuditLog`. `fetchSkillPackVersions()`'s response gained `current_stable`; new calls: `previewRelease()`, `fetchReleaseDetail()`, `fetchReleaseDiff()`, `rollbackRelease()`, `fetchDeployments()`, `fetchReleaseEvents()`.

**Two-step layout (2026-09-29):** the middle pane is now **1 Run the test → 2 Release details**. Step 1 is an amber card that embeds the same `WorkflowTestRow` used on the Group Page (inputs dialog, auth gate, cancel), so the test runs without leaving Publish; it needs the full Workflow record, fetched with `fetchWorkflow()` only while the test hasn't passed. When the test passes (`['skill-pack']` is invalidated on completion) it collapses to a green "Test passed" row and unlocks step 2. While locked, the form is disabled and the footer reads "Locked until the test passes"; Publish turns the brand color only when `canPublish` is true. The skill list uses shape+color glyphs (check = test passed, dashed circle = not passed — test status only, not published status), and "Publishing does not deploy" is a three-node flow strip (Publish from Studio → Ready for Release → Admin releases in Conxa Cloud). Mockup: `docs/artifacts/publish-skill-package-redesign/`.

**Publishing progress is honest, not animated.** The publish transaction is one opaque cloud call from the Studio's point of view — `stageChecklist()` only marks a checklist item done once a real `stage` event (`validated`/`uploading`/`published`/`failed`) has actually been observed from the backend, never guessing intermediate cloud-side progress it can't see (persist artifact / create release / move channel / write audit all happen server-side inside the single "uploading" step).

**Version history:** `fetchSkillPackVersions()` → `GET /api/v1/workflows/{installer_version}/skill-packs/versions` (workspace derived from Clerk session) — the version/release-comment/publishing-limit surface that moved here from Build Installer, per the original design brief. Republishing an already-used version number is rejected with `skill_pack_version_exists` (409); republishing a byte-identical artifact under a *new* version number is rejected with `skill_pack_artifact_unchanged` (409) rather than silently minting a no-op release.

**Deployment status is deliberately partial.** Only `up_to_date`/`pending`/`offline`/`unknown` are shown — `updating`/`failed`/`rolled_back` aren't derivable from what the runtime currently reports (state at phone-home, not sync outcomes), so the UI never fabricates them. A registration with no `skill_versions` field (an already-deployed runtime that hasn't self-updated to report it yet) reads as `unknown`, never a guessed `up_to_date`.

**Read-only cloud mirror:** the Cloud dashboard's Skill Packages detail page (`SkillPackageVersionsPage.tsx`) shows the same release history + deployment sections for visibility (e.g. a support engineer checking release state without opening Build Studio) — no publish or rollback controls there; those stay Studio-only.

**Meter behavior:** the header pill was repurposed 2026-08-08 from the now-removed skill-pack-slot meter
to compile credits remaining — there is no longer any limit on how many distinct product slugs a
workspace may publish under (`docs/PRD.md` §11). Trial-expired, machine-limit, and distribution/
white-label errors from a publish or installer-upload attempt surface through the same error-message
map as every other entitlement code (`lib/errorMessages.ts`) — no dedicated UI state per code yet.

**Shared components:** the log/result-card UI (`components/BuildLogUi.tsx`) is shared with Build Installer (§2.9) to prevent the two pages' visual language drifting apart. The "Built Packages" sidebar list (`components/PluginListSidebar.tsx`) this section used to reference was removed in the 2026-08-12 refactor — both pages became workspace-scoped with no per-automation selector, so there's nothing left to switch between.

**Known gap:** Build Studio has no client-visible role concept today (a local desktop tool, typically single-operator), so `canManageReleases()` in `releaseState.ts` is defined but not wired to a real "am I admin" check on this page — publish/rollback controls always render, and `require_admin` enforcement is entirely server-side. Not a security gap (the server never trusts the client), but a non-admin user would only discover they can't publish when the 403 comes back.

---

### 2.12 Inspector (`InspectorPage.tsx`, route `/workflows/:workflowId/inspector`)

**Purpose:** On-demand package-file browser and internals viewer for the selected automation — the demoted home for what used to be the top-level Packages page.
**Inputs:** The workflow id from the route, with `?from=` as the back target (opened from the Group Page's per-row "Inspector" icon button — see §2.3a). A full page, no longer a right-hand drawer; matches it to the built skill package by comparing the workflow's own slug against each packaged skill's `workflow_slug` (the link `list_skill_packages`/`list_skill_package_files` expose between a workflow and the shared package).
**Outputs:** Read-only file tree + preview; "Open in Explorer"; a "Rebuild package" action (calls `buildSkillPackage()`, workspace-scoped — the manual escape hatch now that building has no page of its own, since sign-off auto-builds in the normal case).
**User goal:** Audit built package contents when something needs a closer look — not part of the everyday flow.

Replaces `SkillPackagesPage.tsx` (2026-07, Phase 1), reusing its `PanelChrome`/`StructureTrieRows` tree components and `lib/skillPackageTree` helpers unchanged. Deliberately scoped down from the original page: no rename/delete, no resizable panes, no cross-workflow package list — those were package-*management* features for engineers auditing the whole `data/skill-packages/` tree, not part of what an Inspector needs to do for a single workflow. The bundle_root path and per-file paths now live only on this page, never on a default surface.

**UX issues (carried over):**
- Rebuild has no confirmation step (it's cheap and idempotent, but a stray click could surprise a user mid-review).
- No connection back to which workflow in the workspace produced which file — the tree is package-wide (shared across every workflow that compiles into it), not workflow-scoped.

---

### 2.13 Settings Page (`SettingsPage.tsx`)

**Purpose:** Show the signed-in account, workspace usage, and app/version info; sign out; check for app updates.  
**Layout:** Left section nav (Account, Usage, About; scrolls to the section) beside a content column capped at `max-w-3xl`. The nav is hidden below `md`.  
**Sections:**
- **Account** — initials avatar, name, email, organisation, Sign out.
- **Usage** — 2×2 grid of meters (seats, machines, compile credits, AI usage credits) with the used count large; metered meters also show a thin usage bar, unlimited ones do not.
- **About** — product, description, version, and software update (check / update now / download progress), plus Terms and Privacy links.

**Inputs:** None (read-only, plus Sign out and update actions).  
**User goal:** Confirm who is signed in, see what has been used, and keep the app current.

**UX issues:**
- The section nav highlights on click only (no scroll-spy).

---

## 3. Cloud Dashboard Screens

Source: `conxa-cloud/frontend/`

### 3.1 Marketing/Landing Page

**Path:** `app/(marketing)/page.tsx`  
**Purpose:** Public landing page for Conxa. Rebuilt 2026-08-06 as a **communication-first scroll story** for enterprise buyers (CEO/CTO/CIO/VP Eng/Ops) — the prior version was feature-led and never explained the problem before listing capabilities. Each section lands one idea and answers the question the previous one raised, at plain-language reading level.

**Rebuilt again 2026-08-12** around the pricing ladder (TODO.md CLOUD-10). The 2026-08-09 ladder rewrite
(`e7939b2`) had updated `/pricing`, the nav, the FAQ and the docs, but left this page carrying the old
positioning and no price at all. Two changes: the hero now leads with the business outcome and names the
four rungs, and `PricingTable` is mounted on the page itself. Twelve sections became ten — `Problem` +
`WhyAiNeedsIt` were one argument told twice, as were `OldVsNew` + `Outcomes`.

**Homepage v3 (2026-11-27).** Rebuilt from the concept in `docs/artifacts/homepage-v3/`; the copy and claims come from `docs/Homepage-Strategy.md`. Visual first: each section is a short headline and one moving picture. Components live in `src/components/marketing/home/`; animation is CSS-only (`home.css`, `hx-*` keyframes), wrapped by `HomeMotion`, which adds a "Pause motion" button (it also pauses the film) and, via `prefers-reduced-motion`, switches animation off. The nav keeps the shared `MarketingNav`/`MarketingFooter`. "Book a walkthrough" goes to `a `mailto:` link that opens an email to `SUPPORT_EMAIL` (`src/lib/contact.ts`) with a draft message, since no booking tool exists. Prices and plan names are read from `STATIC_PLANS`. The film and chapter thumbnails are in `public/marketing/film|shots/` and show practice data; replace them with demo-workspace captures before a public launch (strategy §8, §11). The fit section no longer names computer types: the owner removed the Windows and Mac/Linux tiles on 2026-11-27. The same day, all page copy was rewritten in plain everyday words for non-technical readers, with the layout unchanged (strategy change log). The nav says "Examples" for `#work` and "Your data" for `#data`.

**Section order (`app/(marketing)/page.tsx`):**

| # | id | Headline | Component |
|---|----|----------|-----------|
| 1 | — | Record a task once. Your AI repeats it. | `home/HomeHero.tsx` (16 s animation: record, five steps, AI repeats) |
| 2 | `film` | See the real app. | `home/HomeFilm.tsx` (26 s film + five chapter buttons) |
| 3 | `work` | What do you repeat? | `home/HomeWork.tsx` (four tabs, app-chain pictures) |
| 4 | `trust` | Websites change. Conxa doesn't guess. | `home/HomeTrust.tsx` (three repair scenes, a real quote, three safety scenes) |
| 5 | `compare` | Same steps, every time. | `home/HomeCompare.tsx` (two routes, icon table) |
| 6 | `data` | What leaves your computer. | `home/HomeData.tsx` (build / run switch, fine print folded) |
| 7 | `share` | Update it once. Every computer gets it. | `home/HomeShare.tsx` |
| 8 | `fit` | Will it work for you? | `home/HomeFit.tsx` |
| 9 | `pricing` | Run it as often as you like. | `home/HomePricing.tsx` |
| 10 | `faq` | Questions. | `home/HomeFaq.tsx` (native `<details>`) |
| 11 | `book` | Bring one task you repeat. | `home/HomeCta.tsx` |

The v2 sections (`Problem`, `Steps`, `SelfRepair`, `Processes`, `LocalFirst`, `DemoStory`) and their `.hm-*` CSS were removed.

`/pricing` still uses the original `PricingTable`, `Faq` and `FinalCta`. The homepage no longer uses the competitor matrix, the telemetry visuals or the product screenshots described below; the paragraphs are kept as history and for the copy constraints, which still apply. The "any agent" wording (MCP-compatible agents, including Claude) is intentional.

**Competitor matrix (`comparison`, added 2026-08-12 by request; removed from the homepage 2026-09-29).** `DESIGN.md` §6 lists dense
feature-matrix tables as a Don't — the legacy-RPA anti-reference. This section is a deliberate,
requested exception, kept narrow to avoid what that rule guards against: six capability columns, not
twenty, and every row carries a **"Beats us at:" concession** taken from `docs/PRD.md` §10. Keep both
properties. A matrix where one column wins every row reads as marketing and gets discounted wholesale;
the concessions are what make the rest of the table credible to a technical buyer, and they are also
what the sales material is built on ("a salesperson who can name a competitor's strength is trusted on
everything else they say"). Cells accept `Partly` / `n/a` / prose — do not force every cell into a tick
or a cross, because that overstates the claim. The PRD's separate rows for live-UI agents and browser
assistants are collapsed into one; that distinction matters in a sales conversation, not here. It
replaced the three "what breaks" cards that used to close `Reliability.tsx`, which made the same
argument in weaker form.

Two layout constraints on that table, both load-bearing: the scroll container must stay
`relative`, because the `sr-only` cells are `position: absolute` and would otherwise resolve their
containing block to the `relative` `<section>`, escape the scroller at their static position, and widen
the entire page on mobile; and the first column narrows below `sm` so a phone shows more than one data
column. A visible "scroll sideways" hint appears below `lg`.

**Telemetry visuals (`reliability`, removed from the homepage 2026-09-29):** this section reuses the **real dashboard viz components** rather
than drawing marketing approximations of them — `viz/ExecutionFlow.tsx` for a run whose certificate-upload
step self-heals at Tier A, and `viz/TierLadder.tsx` for where recovery finishes. It replaces three
hand-drawn static SVGs (`MaintenanceChart` / `LockMark` / `CostChart`) that used to live in `Outcomes.tsx`.
Two rules apply and must not regress: (1) the figures are **explicitly labelled illustrative** in visible
body text — there is no customer proof yet (`PRODUCT.md`; `docs/PRD.md` §8, "this is a diagram, not a
moat"), so they may never be captioned as measured results; (2) the dashboard components are used
**as-is**, wrapped for scale, never edited for marketing — the one change made was an additive
`showFootnote` prop on `TierLadder`, because its built-in footnote is `text-zinc-600` on Panel Black,
which is below the 4.5:1 body-text floor for this surface.

**Copy constraints (do not regress):** no SOC 2 / HIPAA / GDPR / ITAR / certification claims; recovery Tier B is described as *assisted*, never "fully autonomous" or "never breaks"; no invented metrics, customer logos, or testimonials; Windows-only runtime, macOS as roadmap. Allowed claims are the shipped ones — local execution, AES-256-GCM sessions in the OS keychain, credentials never in published skills, Ed25519-signed updates, admin-only publishing plus audit log, telemetry limited to event codes, unlimited free executions.

**Assets:** `DemoStory.tsx` embeds the product demo video (YouTube, click-to-play — the iframe is only injected on click, so it costs nothing at page load). Real product screenshots live in `public/marketing/screenshots/`, wired through `primitives/ShotFrame.tsx`: the four `shot_*.png` files are **cropped derivatives** of the originals — cropped both to stay legible at column width and, in the case of `shot_execution.png`, to remove the personal chat-history rail from the Claude Desktop capture. Keep the originals; re-crop rather than swapping in a raw full-window capture. `public/marketing/examples-stack.png` is an AI-generated illustration (Codex `image_gen`) whose background is exactly `#06080b`, so it composites seamlessly on the Void Black canvas — match that background on any replacement.

**Deliberately not used:** the dashboard capture (`dashboard.png`) shows a red "Attention needed" state, a 36% success rate, and single-digit workspace counts from a dev workspace. It is not on the page; the Reliability section renders the live viz components with illustrative data instead. Only put a dashboard screenshot on the homepage once its numbers represent real, healthy usage.

**Status:** Implemented with Framer Motion + Lenis. The Three.js `OrchestrationScene` was removed from the page (decorative only, no communication value); `3d/SplineScene.tsx` remains unused.

---

### 3.1.1 Public Docs (`app/(marketing)/docs/...`)

**Paths:** `/docs`, `/docs/[slug]`, `/docs/claude-automation`
**Purpose:** Public documentation and customer-facing policy pages for product behavior, security, privacy, terms, cookies, billing, acceptable use, data processing, and support.
**Inputs:** Static typed content from `src/content/publicDocs.ts`.
**Outputs:** Docs index, sidebar navigation, mobile docs navigation, page table of contents, related docs, drafting-reference links for policy pages, and crawler-facing `/robots.txt`, `/sitemap.xml`, and `/llms.txt` endpoints.
**User goal:** Understand how Conxa works, what data moves where, what policies govern use, and how to contact support before signing in.

**Status:** Public marketing route group; does not require Clerk auth. Includes a Claude automation docs page for LLM/search discoverability around Claude Desktop, MCP, local execution, and browser workflow automation.

---

### 3.1.2 Pricing Page (`app/(marketing)/pricing/page.tsx`)

**Path:** `/pricing`  
**Purpose:** Added 2026-08-08 for the capability-ladder repositioning (`docs/PRD.md` §11). Public,
unauthenticated. Renders `PricingTable.tsx`, which fetches `GET /api/v1/subscriptions/plans` client-side
(TanStack Query) and shows the four tiers as cards — Pro carries a "Distribution channel" ribbon,
matching the pricing sheet the restructuring was based on. Feature lists come straight from the API
response, itself derived from `PLAN_LIMITS`, so the page cannot show a number that isn't actually
enforced.

**One component, two hosts (2026-08-12).** `PricingTable` takes a `compact` flag. `/pricing` renders it
without: full cards plus the four explainer columns (compile credit, unlimited runs, model access by tier,
Human Edit credit). The homepage renders it with `compact`: the same four live tiers, but the explainer
columns are replaced by a "Compare every tier in full" link back here, so the homepage doesn't carry the
whole billing FAQ. **Do not fork the component** — the prices and feature strings are server-generated,
and a second copy drifts from the backend the day either changes. Both hosts share the TanStack query key
`['public-plans']`, so a visitor moving from `/` to `/pricing` costs no extra request.

**Two bugs fixed 2026-08-12** while verifying the homepage rebuild, both of which had shipped with the
original pricing page:

- `/pricing` was never added to `proxy.ts`'s `isPublic` route matcher, so Clerk middleware redirected
  every anonymous visitor to `/sign-in` — from the nav link, the footer, and the `sitemap.xml` entry the
  same commit added. The page was public in intent and in its static build output, but not in routing.
- `_plan_features` rendered Enterprise's numeric limits literally. Enterprise carries `0` in `PLAN_LIMITS`
  as a sentinel meaning "agreed per contract" (the real values live in billing metadata as contractual
  overrides), so the public card advertised "0 seats", "0 machines" and "0K Human Edit tokens". `0` now
  renders as contract language. Anything that formats a plan limit for display must handle this sentinel.

Also 2026-08-12: a feature the tier *withholds* ("No ops dashboard", "No analytics retention") now renders
with a muted dash instead of a cyan tick — a tick beside a negative statement read as "included".

**Status:** Implemented and linked from the marketing nav and the homepage. Loading/error states covered
(skeleton cards, inline error banner). Not yet built: a dedicated Enterprise "contact us" form (routes to
`/docs/support` instead) and inline plan-comparison tooltips explaining each capability row.

---

### 3.2 Cloud dashboard redesign (2026-12-07)

Built from `docs/Cloud-Dashboard-UIUX-Plan.md`. The admin is the only person here. Every screen has loading, empty and error states (error = what failed, the server's reason, "Reference: id" when there is one, and Retry). Status is always an icon plus a word. Confirmations are sentences that name the person, the workflow or group and the number of computers, never a browser dialog.

**Shell (`AppChrome.tsx`).** One sidebar list: Dashboard, Workflows, Approvals, Fleet, Impact, Audit, Usage & billing; the footer account button (initials, name, company) opens Settings. Workflows and Fleet show a small count of things waiting. The top right of every page is only Refresh ("Updated 2 min ago") and the bell. There is no organisation switcher and no avatar menu. On a phone-width screen the same list sits in a sheet. An employee email is sent to `/employee-email`; an unfinished company profile is sent to `/onboarding`.

**Settings (a pop-up, `?settings=account|company|ai|alerts|about`).** Account (name, company, Sign out, Switch company only when there is more than one), Company (read-only, "To change these, write to support"; details and storage behind a fold), AI (whose AI for building and for everyday running; switches; asks before closing with unsaved edits), Alerts (two switches that save on toggle), About. Back and Esc close it.

**Dashboard (`/dashboard`).** Top: one plain sentence ("All good. 1,184 of 1,206 runs this week worked.") with four quiet numbers (Runs, Worked, Needed a person, Failed), each with a small trend and "up/down on the period before", and "Computers online: 12 of 15". Below: **Needs you**, most urgent first. A waiting AI fix is a card with three sentences (what broke, why, how it was fixed), **Deploy fix to n computers** (asks first, then shows Undo for 60 seconds), **See what changed**, **Not now** (hides it for a day). Other rows: a workflow that failed, a run waiting for a person, a version waiting to be released (Release… asks which group when it has none), a sign-in that expired, success under the 95% aim. Range: 7, 30 or 90 days.

**Approvals (`/approvals`).** Left: add a person in three steps (who, what they can do, check and confirm). "Run workflows" and "Build workflows" are two group pickers; a group someone builds is also one they run ("also builds"). The last step reads out exactly what will happen in a sentence. Right: everyone with access, who runs and builds what, and Change access, Remove from company, Resend or Cancel invitation, each confirmed with a sentence. The admin row says "You · Admin".

**Workflows (three levels).** `/workflows`: group cards with a status word; this is the only place groups are created, renamed, deleted and restored. `/workflows/{group}`: the group's workflows as a sortable table, plus "Who can use this group" (let build, stop building, remove, give access). `/workflows/{group}/{workflow}`: header with version, status and one main action (Release… or Review fix), and tabs Overview (four numbers, how it is doing, weakest step, last five runs), Runs (filters live in the address), Steps, Versions & fixes (what changed in plain words, technical detail behind a fold) and Settings (archive and restore). A single run opens at `.../runs/{run}`. Old addresses under `/packages` and `/dashboard/workflows` redirect.

**Fleet (`/fleet?tab=waiting|history|computers`).** Waiting: fix cards you can tick and deploy together, then versions waiting for release. History: every fix and what happened, filters in the address, Undo while it is live. Computers: one list with "used of limit", Sign out this computer; at the limit it says so and links to Change plan.

**Impact (`/impact`).** "Conxa saved your team N hours / ₹X" over the range, where it came from by group or workflow, the sum worked out in one line, "Change the numbers" for the hourly rate, and a list of workflows left out because their by-hand time is unknown.

**Usage & billing (`/usage`, `#usage`, `#billing`).** A strip with plan, renewal date and three meters (AI use, Builds, Computers), then Usage and Billing sections. Cancelling a plan asks in a sentence.

**Sign-up.** `/onboarding` is one form (company, name, phone, position) shown after Clerk sign-up; `/employee-email` is the calm page for an email already used as a Conxa employee, with **Open Conxa** (opens the app; offers the download if it does not open), **Download Conxa** and a **Sign out** link.

### 3.8a Report a Bug Page (moved to the Conxa app's Builder tab, 2026-12-07; `renderer/src/pages/ReportBugPage.tsx`)

**Purpose:** Let any workspace member send a bug report — description, the page it happened on, a contact email, and file attachments (screenshots, a screen recording, logs) — straight to the team's inbox, without leaving the app. The dashboard no longer has this page.
**Inputs:** A large free-text description (required); an optional workflow picker (the whole workflow, with its recording, steps and chats but never saved sign-ins, goes as one zip, items that do not fit the size cap are named in the report); the sender's email is taken from the signed-in account, not typed; and up to 5 files (client-enforced 25MB combined size cap; the picker accepts images, video, `.log/.txt/.har/.json/.pdf/.zip`).
**Send button (two clicks):** the first click ("Tidy up with AI", `cmd_polish_bug_report`, task `bug_report_polish`, AI credits) rewrites the note into plain sections in the box for the person to edit; the second click ("Send report") sends. If the AI fails, the text stays and the next click sends it. Editing the text resets to the first click.
**Outputs:** `POST /api/v1/bug-reports` (`docs/Backend-Schema.md` §5.9b) sent from the app's backend (`cmd_report_bug`) straight to the cloud with the signed-in person's token. A success toast clears the form; a failed or oversized submission shows the error inline via the existing toast/error styling.
**User goal:** Report a problem with enough detail and evidence (a recording beats a description) without opening email or a separate tool.
**Status:** Implemented. Entry sits at the bottom of the Builder tab's sidebar, above the account button (same place the dashboard had it). No stored ticket or inbox in the dashboard — this is a stateless mailer; see TODO.md for a possible future in-app report list.

---

### 3.9 Audit Page (`app/(protected)/audit/page.tsx`)

**Audit filters (2026-12-05):** person, workflow, run outcome (any / finished / did not) and from/to dates, applied across the whole trail. Runs show as entries with the person, computer, workflow and failed step. There is no control to edit or delete an entry. The third summary tile is **Failures of a known kind**.


**Purpose:** Dedicated enterprise audit trail for workspace activity.
**Inputs:** Clerk auth context and `GET /api/v1/audit-events`.
**Outputs:** Summary counters, actor/resource coverage, latest event status, searchable and action-filtered audit table, metadata preview, and CSV export of the filtered result set.
**User goal:** Review who performed operational actions, when they happened, and which workspace resources were affected.
**Status:** Implemented as a protected route with a sidebar entry directly below Skill Packages.

---

### 3.10 Sign-In / Sign-Up

**Paths:** `app/sign-in/[[...sign-in]]/page.tsx`, `app/sign-up/[[...sign-up]]/page.tsx`, `app/onboarding/page.tsx`, `app/employee-email/page.tsx`  
**Purpose:** Clerk-hosted auth UI embedded in Next.js, then the company form (`CompanyProfileForm.tsx`) and the employee-email gate (see 3.2).

---

## 4. Navigation Structure

### Build Studio

One button per stage of the Workflows -> Human Edit -> Publish Skill Package ->
Build Installer flow (2026-08 Workflow Groups redesign), replacing the earlier
Record-centric sidebar (Record/Dashboard/Plugins/etc). The Workflows page (a
grid of Workflow Groups) is the primary landing page and entry point for all
recording/editing. **Compile has no sidebar entry or standalone page** — it
lives only on the `WorkflowStageRail` on each workflow's row on its group's
page. **There is no per-workflow detail page** (removed 2026-08-13) — every
action a workflow needs lives on its group's page. **There is no Test Skill
sidebar entry or standalone page either** (removed 2026-09-27) — testing is
a workflow row's **Test** toggle on its group page (§2.10), reached
immediately after Human Edit's Approve with no intermediate stop.

```
AppChrome (layout)
├── Sidebar
│   ├── Workflows (WorkflowListPage.tsx — app home and default route: browse/
│   │   create groups; §2.3)
│   │   └── [Group ID] (GroupPage.tsx — group's apps + auth, and every workflow's
│   │       full lifecycle rail (record/compile/review/test/ready-to-package)
│   │       inline per row — compile log (CompilePanel) and test panel open
│   │       under the row; create/search/delete workflows here; §2.3a)
│   ├── Human Edit (HumanEditListPage.tsx — compiled workflows, needs-review-first,
│   │   → /edit/[skillId] HumanEditPage.tsx, the per-skill editor — see §2.7 — opens
│   │       a mandatory ReviewQuestionsDialog first if the skill has pending loop/
│   │       optional-popup questions, or an open "enter each row of a list?" question
│   │       (answered through the conversation's own card); Approve returns to the
│   │       workflow's group page)
│   ├── Publish Skill Package (PublishPage.tsx — primary release action: workspace-scoped)
│   ├── Build Installer (BuildInstallerPage.tsx — secondary/optional, requires a published release)
│   └── Settings
└── WindowTitleBar (custom Electron title bar)
```

`/`, `/record`, `/plugins`, `/build`, and unknown routes all redirect to `/workflows`:
the Record page was removed (2026-08); all its controls are inline on the Group Page's
workflow rows. `/workflows/:workflowId` (the old per-workflow detail route) now redirects
to the workflow's owning group — kept only so existing deep links, the compile page's
"← Back", and Human Edit's `?from=` still resolve. The Workflow List page is the home for
group management. Build Installer is secondary and only offered after a skill package is
published.

### Cloud Dashboard

```
(marketing)/
├── / (landing page)
├── /docs
│   └── /docs/[slug]

(protected)/  [requires Clerk auth]
├── /dashboard
├── /workflows
│   └── /workflows/[group]
│       └── /workflows/[group]/[workflow]   (?tab=overview|runs|steps|versions|settings)
│           └── /runs/[runId]
├── /approvals
├── /fleet                                  (?tab=waiting|history|computers)
├── /impact
├── /audit
└── /usage                                  (#usage, #billing)
    (Settings is a pop-up: ?settings=account|company|ai|alerts|about)
    (old /packages, /people, /team, /settings, /billing, /dashboard/* redirect)

/sign-in
/sign-up
/onboarding
/employee-email
```

---

## 5. User Journeys

### Journey 1: First-time company engineer (Build Studio)

1. Downloads Build Studio. Runs setup wizard.
2. Signs in with Clerk (browser pop-up).
3. Creates first workflow (name + URL).
4. Records auth session (1–3 min).
5. Records first workflow (5–15 min).
6. Compiles (2–5 min — waits on LLM).
7. Reviews in HumanEdit — signs off.
8. Builds installer.
9. Distributes to first test customer.

**Time to value:** ~30 minutes from download to working installer.

**Current friction points:**
- Bootstrap progress is opaque (unclear if 2 or 20 minutes).
- Compile step has no time estimate.
- HumanEdit is the longest/hardest step — no guided review.

### Journey 2: Returning company engineer (update a workflow)

1. Opens Build Studio.
2. Navigates to existing workflow.
3. Re-records a workflow (auth is still valid).
4. Compiles new version.
5. Signs off.
6. Builds new installer version.
7. Publishes. Customers auto-update on next runtime start.

**Time to value:** ~15 minutes for a content update.

**Current friction:** No way to compare old vs. new compiled steps. Must rebuild installer even for content-only updates.

### Journey 3: Customer runs a skill

1. Installs the .exe.
2. Restarts Claude Desktop.
3. Asks Claude to run the skill.
4. Watches browser execute (headed mode default).
5. Claude confirms completion.

**Time to value:** Immediate after install.

**Current friction:** If the runtime token is not set (first-time), the skill sync silently skips. User may not know their skills need a token.

---

## 6. UX Bottlenecks & Friction Points

| Area | Friction | Impact |
|---|---|---|
| Compile step | No time estimate; LLM progress hidden | Users cancel thinking it's stuck |
| HumanEdit | No guided review checklist | Steps signed off incorrectly |
| Parameterization | Not discoverable | Workflows hardcoded; break on different users |
| ~~Runtime token~~ | ~~No in-app acquisition flow~~ | **Resolved** — installer-embedded sync token (`docs/Auth-and-Updater.md` §1.3, `docs/TRD.md` §5.4) needs no acquisition step at all |
| Error codes | Raw codes shown to user | Confusing (e.g. `cloud_unreachable` for quota exceeded) |
| Recording | No live screenshot preview | Can't confirm recorder is capturing correctly |
| Build → installer | Two steps not explained | Users confused about why two actions needed |
| Test workflow | Requires local runtime installed | No feedback when runtime missing |
| Compile quota | Quota exceeded shows as unreachable | Misleading error |
| ~~Workflow status~~ | ~~No pipeline visualization~~ | **Resolved 2026-07** — `handlers/status.py::derive_workflow_stage` + `StagePath`/`WorkflowStageBadge` replaced the three separate, inconsistent status fields with one derived stage rendered consistently across the workflow page and every stage page |

---

## 7. Missing Experiences

### 7.1 Runtime Token Acquisition — Resolved

This section previously described a critical gap: no in-app flow for the end customer to acquire a runtime auth token, with skill sync silently failing on new installations. That design (a Clerk-token/`setup_company` challenge-URL flow via `getAuthChallengeUrl()`) was superseded before shipping by the installer-embedded sync-token model — the token is minted at publish time, written into `pack.json`, and used directly by the runtime with zero user interaction. See `docs/Auth-and-Updater.md` §1.3 and `docs/TRD.md` §5.4 for the current model. There is no first-sync gap to close here.

### 7.2 Execution Visibility in Build Studio

The Build Studio has no view of execution history from deployed customers. Engineers must open the Cloud Dashboard separately to see telemetry. There's no "how are my customers doing?" view within the tool where the engineer lives.

### 7.3 Drift Alerts — Resolved

This section previously described the `structural_fingerprint` comparison as designed but not implemented in the runtime. It's now implemented: `runtime/drift.js` runs an advisory pre-execution drift check (see `docs/TRD.md` §9.7) and emits a `drift_detected` telemetry event that surfaces on the vendor dashboard's `/drift` review queue (Implementation-Plan §2.2) when it fires. This never blocks execution — it's a signal, not a gate.

### 7.4 Workflow Diff / Version History

No way to see what changed between two compiled versions of a workflow. Engineers cannot review the diff before shipping an update.

### 7.5 Onboarding Progress State

The Setup Wizard has no persistent state. If the app is closed mid-bootstrap, it restarts from scratch. Should save progress and resume.

### 7.7 Multi-SkillPack Build

A workspace can publish under many distinct company slugs (e.g. an agency running several clients), each with its own skill pack — there is no batch build/publish flow across them. Each company's skill pack must still be built and published individually.

### 7.8 Test Results Persistence

Test results (`last_test_status`, `last_test_error`) are saved to the workflow model but not surfaced prominently in the workflow list or dashboard.

### 7.9 Claude Dashboard Integration

No way to see runtime status from within Claude Desktop (other than calling `get_runtime_status`). A user-visible status summary would help diagnose issues.

---

## 8. Enterprise UX Considerations

### 8.1 Team Publishing (Missing)

Multi-engineer teams cannot currently:
- Share draft workflows before sign-off.
- Assign review tasks.
- See who compiled or built what.

### 8.2 Audit Trail

The Cloud Dashboard now has a dedicated `/audit` page with search, action filtering, summary counters, metadata preview, and CSV export over `GET /api/v1/audit-events`. Remaining enterprise hardening work is deeper event taxonomy, actor display names, and backend-level export pagination beyond the current loaded result set.

**Release events (2026-08-19):** every release-lifecycle action (publish start/succeed/fail, channel move, rollback start/complete) is mirrored into this same global audit log, so the `/audit` page needed no changes. But that log is a 500-entry ring buffer shared across every workspace — a busy tenant can evict another tenant's history. The Release Center's own Audit section (§2.11) reads from a separate, unbounded, per-slug source (`GET .../releases/events`) instead, which is the one to trust for a specific skill pack's full release history.

### 8.3 Offline Mode

The Build Studio can record and partially edit offline (events are local). Compilation requires the LLM proxy (cloud). There is no offline-first messaging to tell users what they can and cannot do offline.

### 8.4 Proxy / Corporate Network

Bootstrap surfaces download URLs for IT whitelisting, which is good. However, the Clerk auth flow opens a system browser and uses a fixed port range (52741–52750). Corporate proxy environments may block this. There's no proxy configuration UI.

### 8.5 Role-Based Access in Dashboard — Partially Resolved

`require_admin` is now enforced on publish, workflow create/delete, and bundle-release routes (`app/services/rbac.py`; Implementation-Plan §1.6). Fine-grained per-skill ACLs and a read-only analyst role for enterprise customers are still open — Phase 3, tracked in `TODO.md`.

---

## 9. Recommended Improvements

### Priority 1: Fix critical UX gaps (blockers for reliable use)

1. ~~**Translate error codes to human messages.**~~ **Resolved** (Implementation-Plan §2.8) — `errorMessages.ts` now maps `_CommandError` codes to user-friendly strings in the renderer.

2. ~~**Runtime token acquisition flow.**~~ **Resolved** — no acquisition flow is needed; see §7.1 above.

3. **Compile time estimate.** Before compilation starts, show an estimate based on event count: `~N steps → approximately M minutes`. Update the estimate as steps complete.

4. **Recording screenshots live preview.** During recording, show the most recently captured screenshot in a sidebar panel so engineers can confirm the recorder is working.

### Priority 2: Improve workflow quality (reduce errors in production)

5. **Guided HumanEdit checklist.** Add a checklist panel in HumanEdit: "Have you verified the selector for each step? Have you parameterized all user-specific values? Have you signed off?" Require checklist completion before sign-off.

6. **Parameterization auto-suggest.** During HumanEdit, analyze step values for user-specific patterns (email addresses, names, dates) and suggest parameterization. `{{email}}`, `{{date}}` pre-populated.

7. **Workflow pipeline visualization.** Replace the status text labels with a clear pipeline diagram: `Recorded → Compiled → Reviewed → Signed Off → Built → Deployed`.

8. **Test result persistence and surface.** Show `last_test_status` prominently per workflow. Add a "Test required before publish" gate.

### Priority 3: Operational improvements (efficiency for returning users)

9. **Bulk compile.** Allow selecting multiple recorded workflows and compiling them all in sequence with a progress bar for each.

10. **Installer version history.** Store installer builds with version, date, sha256 and show them in a list on the Build Installer page. (The backend has carried `GET /api/v1/workflows/{slug}/installer/versions` — now also `.../{installer_version}/{slug}/installer/versions` — since before this note was written; still not surfaced as a UI list on Build Installer. Still open.)

11. ~~**Publish without installer rebuild.**~~ **Resolved 2026-07.** Publish Skill Package (§2.11) publishes the updated skill pack directly via `cmd_publish_skill_pack`; Build Installer is now a fully separate, optional, secondary action gated on a release already existing. The runtime's delta sync handles delivery with zero installer rebuild.

12. **Execution dashboard widget in Build Studio.** Embed a mini execution dashboard in the Build Studio showing the last 10 runs across every workflow in the workspace, fetched from the Cloud API.

---

## 10. Runner Tray (PROD-5, 2026-08-26)

A native Windows system-tray icon for the standalone scheduler daemon
(`runtime/app/tray_windows.ps1` — PowerShell `NotifyIcon`, no Electron, no npm dependency).
It is deliberately **view-only**: every click writes a command file the daemon consumes, so
there is exactly one writer of scheduler state.

**Right-click menu** (rebuilt each time it opens):

| Item | Behavior |
|---|---|
| Status line (disabled) | "Conxa Runner: running" / "PAUSED" |
| Run now: `<schedule name> (<next run>)` | One per enabled schedule, max 8; fires an ad-hoc run that never disturbs slot bookkeeping |
| Pause / Resume scheduling | Global pause — in-flight runs finish, nothing new starts |
| Open logs folder | `explorer` on `<CONXA_DATA_DIR>/scheduler/logs` |
| Open schedules folder | `explorer` on the schedules directory |
| Quit Conxa Runner | Graceful shutdown via command file |

Double-click opens the logs folder. The tray exits itself when the daemon lock disappears or
goes stale, so it can never outlive its owner. Icon: a blue disc with a white "C", drawn in
code — no .ico asset to ship.

Known gaps (tracked in TODO.md): no per-schedule enable/disable from the menu yet; the status
line does not show the next fire time (state.json carries it; menu text kept short); macOS has
no tray.

---

## 12. Build Studio shell (conversation redesign, Phase 1, 2026-10-18)

The page-per-feature layout is replaced by a three-column shell (design source: `docs/artifacts/build-studio-redesign/`, plan: [`Build-Studio-Conversation-Plan.md`](Build-Studio-Conversation-Plan.md)). The conversation, recording, Clarify, test and system-state cards are described in §12–14 below.

- **Navigation (264 px, 220-320, folds to a 56 px rail):** Chat, New workflow (Ctrl N), Publish with a neutral count badge, Search (Ctrl K), Chats, then Groups. Every workflow appears in its group from the moment it is created, with a status glyph and a short note for unfinished ones. Footer: Settings, workspace, compile credits and AI credits used.
- **Inspector (320 px, 280-400, folds to a 44 px strip; workflow screens only):** lifecycle rows (Sign in, Record, Compile, Review, Test, Approve), details, and Human Edit. Clarify and Edit rows join when their backend exists.
- **Folding order:** inspector to strip, then navigation to rail, then the inspector becomes a sheet over the workspace; the workspace never drops below 520 px (`lib/panels.ts`). Dividers are focusable (arrow keys move 16 px) and double-click resets. Widths and open state are remembered per computer.
- **Keyboard:** Ctrl K search, Ctrl N new workflow, Ctrl \ fold navigation, Ctrl . fold inspector, Ctrl E Human Edit for the open workflow. Esc closes dialogs and never stops a run.
- **Status vocabulary:** `●` ready, `▲` needs you, `✕` failed, `◐` in progress, `○` not started, always shape plus colour (`lib/status.ts`). Until the lifecycle derivation lands (BUILD-37) the glyph comes from the existing workflow stage.
- **Interim pieces:** `/w/:workflowId` is a placeholder that links to the group page and Human Edit; `/chat` is a placeholder; New workflow is a small dialog. Known UX gap: the Publish badge counts signed-off workflows, not yet "approved and unpublished".

### 12.1 Test browser panel (BUILD-42)

When a test runs with **Show browser** on, the inspector folds to its thin strip, the left navigation narrows to its icon rail (neither is hidden), and a browser column opens beside the conversation (75 % of the window, not resizable; in a small window it gives up just enough to leave the conversation 320 px). It works like Chrome: a tab strip with each site's icon, title and ×, and **+** for a new tab; back / forward / reload (stop while loading); an address bar that takes a site or a search; right-click menus; and Chrome's keys (Ctrl+T, Ctrl+W, Ctrl+L, Ctrl+Tab, Ctrl+1–9, Ctrl+R, Alt+←/→). The browser is built like Claude's own: two thin rows (tabs with **+** and the widen and close buttons, then back / forward / reload and an address bar that shows just the site, e.g. `github.com`, until it is clicked) and the page filling the rest of the pane edge to edge, no bars, resizing with the pane (the page stays 1280 px wide at desktop layout; only its height follows). There is no status row, footer or coloured edge: live / finished, sign-in and recording state and their buttons live on the conversation's cards, and a finished test's browser is closed with the **×**. The page stays on the final screen after the run so the person can check the result; closing the panel (or starting another test) frees it. Hiding the panel folds it to a strip and does not stop the run; hiding or closing it brings navigation back exactly as it was. While the browser is open, the navigation toggle (title bar, Ctrl \) brings navigation back as its rail for that run only — the person's own navigation setting is never changed. The same applies to recording and sign-in (§12.2). While a dialog or sheet is open the page is hidden (a native view cannot be drawn over).

### 12.2 Recording and sign-in in the browser panel (BUILD-46, 2026-10-20)

Design: `docs/artifacts/in-app-recording-flow/` (7 screens). "Create and start recording" no longer opens a separate window; the same browser column docks in on the right.

- **New workflow chat:** asks the name, then who may run it (no full form; removed 2026-12-28). A group whose Google sign-in is missing gets "Sign in to Google in this group once" with a **Sign in** button.
- **Getting ready:** "Opening the site…" in the page area until the site's first page is up; each tab shows a spinner while it loads.
- **Sign-in:** one line asks for it ("Please sign in to {App} in the browser on the right. Recording starts by itself once you're in."; "again" when there was a saved sign-in, "The test runs again by itself" before a retest). The card says "Sign in to {App}", "Waiting for you to sign in" (the web address on hover) and carries **I'm signed in** / Cancel (and **Save anyway** when the check couldn't confirm). Pressing the button is rarely needed: once the sign-in tab leaves the login page the conversation confirms the sign-in itself and moves on ("Signed in to {App} — detected automatically"); an automatic check that comes too early is silent.
- **Recording:** the pane shows only the browser; the red dot, "Recording · mm:ss", the captured count and Discard / Pause (Resume) / **Finish and save** are on the conversation's Recording card (the tour's "finish recording" step points there). Paused: the card says nothing you do in the browser is recorded. The title bar shows a Recording / Paused chip, and its Browser button shows whether the panel is open.
- **Tabs:** the tab strip is the top row; a tab the site opened carries a **New** badge until it has been looked at.
- **Widen:** the widen button in the tab row gives the browser the room and folds the conversation to a 64 px rail (captured count, tab chips, **Show conversation**). While widened, the tab row also carries the one button a person must still be able to press: **Finish and save** (recording) or **I'm signed in** (sign-in).
- **Group page Connect:** the sign-in page opens in the right-hand browser, with its tabs and address bar; Done and Cancel stay on the app's row.
- **Deliberate deviations from the mockups** (a native view floats above every element): the paused state lives on the conversation card instead of an overlay on the page, and no "captured" outline is drawn into the page (it would also land in the video compile reads).
- **Fallback:** with no panel, or from a dialog that has nowhere to draw it (the run gate, the older record dialog), recording and sign-in open the separate Chromium window as before.

## 13. Human Edit inside the conversation shell (conversation redesign, Phase 6, 2026-10-18)

Human Edit keeps its job and its panes; it adopts the shell and the conversation.

- **Header:** "Back to conversation" (a labelled button, not an icon) when Human Edit was opened from a workflow's conversation (`?from=/w/<id>`); the primary button there is **Test changes** — it saves the open step, posts the test card into the thread and goes back. There is no Approve here: approval follows a passing test, in the conversation. Reached from the old group page instead, the legacy **Approve** remains until that flow is retired (BUILD-45).
- **Step editor:** one scrollable page per step (the Element / How it's found / Validation wizard was removed 2026-11-13). The raw selector editors live under the Advanced disclosure.
- **Step rows:** the step's name leads (the number stays as a small secondary badge) and each carries a type chip in the action's colour — pink for click/select, blue for type, purple for navigate, grey for scroll/hover; clay is never a step-type colour.
- **Chat versions (2026-12-28):** an approved workflow that was changed lists "<name> · Version 1" (marked Read only) above "<name> · Version 2" under its group. An old version opens with no message box, no buttons, and a link to the current one.
- **Conversation pane (replaces the floating copilot):** the workflow's own thread, 340 px (300–440, drag or arrow keys, double-click resets), hideable to a 44 px strip, scoped to the selected step (the composer says which). A proposed change is a card with the exact change and Apply / Undo, through the same gates as before; applying or undoing one reloads the editor. The card names the change in plain words ("Change the step's description"); "Show exact change" holds the field's own name and labelled Before / After values. A change to where a step acts (its element or page address) is never offered, and applying one is refused with a plain line pointing to Human Edit. Until the first words of a reply arrive, the reply line reads "Working on a reply" with a seconds count. **New conversation** (header button, shown once something was said since the last one) adds a divider line "New conversation · time" with "Conxa won't use the messages above in its replies. Questions and changes above still work."; nothing is removed and every card above keeps its buttons. **Edit** (small pencil link under the person's last message, shown only while nothing but Conxa's reply followed it and no reply is being written) opens the text in place with Cancel / Send; Send replaces that message and its reply with the new text and one new reply. On any other message there is no Edit (WF-12 12.7). A link to Human Edit reads "Open step N in Human Edit". The old copilot launcher, panel and verify card were removed; their history is imported into the thread once.


## 14. System states, Settings and first launch (conversation redesign, Phase 8, 2026-10-18)

Every state ends with a way forward. Built before this phase: loading skeletons (never a spinner over a blank page), recording discarded, browser closed mid-recording, compile failed, out of credits, waiting for another compile, test stopped by you, and creating a group inline in the sidebar. Added in this phase:

- **Offline.** A slim banner under the header: “You’re offline — compiling, chat and publishing wait until Conxa Cloud is back”, with **Try again** and **What still works**. The sidebar footer shows `✕ Offline`; Publish says “waiting to connect”; the composer is disabled with its reason; compile cards' **Try again** / **Compile now** are disabled. Recording, Human Edit, local tests and Approve keep working.
- **Engine stopped.** The workspace is replaced by “Build Studio’s engine stopped” (workflows are saved on this computer) with **Restart engine** and **Copy diagnostics**; navigation stays visible but dimmed and inert, the inspector is hidden. During the automatic restart the same panel reads “Restarting…”.
- **Sign-in expired during a test.** The test card pauses (▲ “A sign-in expired during the test”): nothing failed in the workflow and no automatic fix is tried; the person signs in again from the group page and tests again. (The mockup resumes by itself after sign-in; Studio does not — see TRD §7.4b.)
- **Leaving Human Edit with an unsaved change.** A small confirm: “Save the change to step N?” — **Save and leave**, **Discard**, **Keep editing** (Esc).
- **Settings** is a 800×560 popup over the current screen (left list: Account, Usage, Testing, About). Usage shows the meters with the single **AI credits** name; Testing holds the find-the-cause switch. Account also says whether saved sign-ins are locked to this Windows account; if any could not be locked, it says how many (amber) and one pop-up says so once per start. On a developer checkout, About (and a test's log) warns "Studio is running older code than this folder. Restart Studio to use your changes." The old full page is gone; `/settings` opens the popup.
- **First launch** (`/welcome`, shown when the workspace has no groups): headline, the three steps (Record it once / Answer a few questions / Test, then approve), **New workflow** and **Plan one in chat first**, and a “This computer” list — signed in, recording browser (with **Install now** when missing), local test runner. A failing check explains itself and never blocks the page.


---

## Addendum: popup decisions (outcome forks, 2026-10-24)

Three small additions to the conversation-led Build Studio (TRD §11.4):

- **Clarify "fork" question** (`ClarifyQuestionCard`, no new component): title "When “<popup>” appears, what should this workflow do?" (the line may be reworded by a model; the choices never are). Choices: each button of the popup (the one recorded is marked, a risky one says picking it here lets it run without asking), "Let the person running it choose each time", "Pause and ask me each time", "Stop the run".
- **Clarify "coverage" and "chosen values" questions** (`ClarifyQuestionCard`, no new component): *coverage* asks "Does this cover everything you wanted?" (only when the understanding check finds a clear gap between what the person said and what was recorded; "Yes, that's everything" / "No, something is missing"). *Chosen values* asks "Which of these change each run?" as a tick list of page addresses and records; the ones the person's description implies change are pre-ticked, uncertain ones are listed unticked, and the body names any clicked item that cannot yet change each run. Both come before every other question, and Test is not offered until they are answered (questions cannot be skipped; the open one is pinned above the composer, and typing your own words answers it). The workflow summary card now opens with one sentence saying what the assistant understood the task to be, and names the inputs a run will ask for.
- **Action strip and typed commands.** Every workflow screen ends with one row of buttons — one per action the lifecycle allows right now (Sign in, Start recording, Compile, Answer questions, Test it, Fix it, Approve, Open Human Edit, Publish), led by the lifecycle note. Typing the same thing ("test it", "approve", "record that again", "open the invoice workflow") does the same: harmless actions run at once; anything that records, spends a credit, sends data or approves first shows a *Confirm* card (`ConfirmActionCard`: label, one-line description, Confirm / Cancel) and nothing happens until it is pressed. Opening something shows a one-button *link* card. A question is never mistaken for a command: only a short message with a command word is even considered, and only for an action that is allowed at that stage.
- **No capture buttons (owner, 2026-12-14).** The recording card has no *Capture a value* or *Capture a table or list* button, so a new recording reads nothing back. Workflows that already read values still run and show them as before.
- **`fork_variant` card** (`ForkVariantCard`): optional "Record what happens when “<popup>” does NOT appear?" with *Record it now* / *Skip*. Recording reuses the normal recording card; finishing it posts a plain-language comparison and leaves the first recording untouched. Known issue: only one such offer is shown per compile.
- **Healing page, "Are steps coming back unconfirmed?"** (Proof of Done): below the post-step checks, up to six steps that ran but could not be confirmed (or failed) in recent runs, worst first, with the share of runs, last period's share and plain counts. Hidden when every step proves itself.
- **"How can we tell it worked?" with completion checks** (Proof of Done stage 4): beside the compiler's text checks, each step that starts work gets one pre-ticked line in everyday words ("After Upload a file, the app confirms it received it and you see “upload complete” on the screen"). Ticking agrees to it; if it is not true afterwards the run says it couldn't confirm. For a step that can't be undone this question can't be skipped or assumed, and publishing says in plain words which step is waiting on it.
- **Test card outcomes beyond pass/fail** (`TestRunCard`, Proof of Done): *Test finished — please check* (▲, `outcome: done_please_check`) lists the plain notes ("I couldn't confirm that “Rename the file” finished.") and the assistant says to look before approving; *Submitted — finishing on its own* (`submitted`); *Couldn't confirm it worked* and *Only part of it was done* (▲, a `failed`-state card whose `outcome` is `couldnt_confirm` / `partly_done`) keep the runtime's own sentences and never claim “nothing was saved”. Such a test is not stored as failed: the workflow reads *Couldn't confirm* / *Partly done* (▲) in badges and lists, its status line says to look at the result in the app and test again, and Approve stays closed. A passed card has a *What was checked* disclosure listing each step as confirmed / couldn't confirm / still working (depth is one click down, never removed).
- **Unproven pass and couldn't-run (2026-11-21).** *Test finished — please check* lists each step the run could not prove as a tick box ("Look at the app and tick each one that really happened"); *It worked — approve and send to admin* stays disabled until all are ticked, and there is no plain Approve. A test that could not run (hidden window) or whose test copy could not be built shows *The test couldn’t run* / *The test didn’t start* (▲) with *Run the test again*, says nothing is wrong with the workflow and that its last result has not changed. Steps the person answered "No, just do it" to are named on the test-inputs card ("You said to go ahead without asking on …"); the checkbox stays.
- **AI agent parts, plain wording (WF-13, 2026-11-20).** The Add step menu calls a span "AI agent does a part"; the step list titles it "The AI agent does a part on its own" (only a confirm-only question is "A person confirms before the next step"). A new one starts with an empty goal. A refused move, insert or removal that would put it right before a step that can't be undone shows one toast: "A step that can't be undone can't come straight after a part the AI agent does on its own. Put a normal step between them." The test card never asks for the agent's own answer as an input, lists each span once ("Step N of M" never passes M), says why a span ended unfinished ("The AI agent gave up on this part: …"), and with an agent part the greyed "Keep the AI helper off" box reads "The AI helper has to stay on: this workflow has N parts the AI agent does on its own." The Remove step dialog says "removes the step from the workflow".
  Round 2: Human Edit's default description of a span is the same plain title (never "Agent span — agent span goal"). Before a test, the chat says in one message when an AI agent part has no goal yet and is left out of the test, and when the workflow uses the AI agent more than 5 times (a run stops before the 6th; the failed card says so in the same words). A test ended after the person allowed the agent's step that can't be undone says "Only what you allowed was done; nothing more was sent", never "Nothing was sent".
- **Test card `waiting_fork` state** (`TestRunCard`): "A popup needs your decision: “<popup>”" with one button per choice (the recorded one labelled "what you chose when recording") and *End the test here*. Known issue: no screenshot of the popup is shown on the card yet.
- **Popup text boxes and remembered answers** (2026-12-11): the test card and both run question cards show one labelled text box per box on the popup, above the choices, and one line saying the answer is remembered. The run cards also say the answer and anything typed go to the admin; after the run: *Your popup answer was sent to your admin. If they approve it, everyone gets it.* On the website's Versions tab such a version reads *Popup answer from <name>* with one line per answer (what is pressed, what is typed), and the usual Release, Reject and Roll back buttons. Human Edit's diagnostics panel lists *Popups this workflow answers* with *Remove* on each.
- **How often** (2026-12-26): the test card and both run question cards show "Next time this shows up" with *Just once*, *Sometimes* (picked at first) and *Every time* above the popup's own choices (`OftenPicker`). The hand-over bar on the page asks the same after Done, asks once more when what was done may not be possible to undo, and has "Move this bar" for when it covers a button. While the page is the person's, the test card and the run log say "Waiting for you: do your part in the window on the right, then press Done there."
- **One card per kind of question** (2026-12-26, `CompileClarifyCards.tsx`): steps that may not be possible to undo are one card with a ticked row per step (button, then page); "How often should each of these happen?" is one card with three choices per row, and the arrow stays off until every row is answered.

---

## Addendum: App maps page (2026-10-24)

A new sidebar entry, **App maps** (`/app-maps`, `AppMapPage`), under Build Installer. It answers "what does Conxa know about this app?" from the workflows you have compiled (TRD §11.5).

- **Top strip:** one tab per app (host), each with its workflow count; the workspace id is appended only when this computer holds maps for more than one workspace. Opening the page also shares maps with teammates in the background (`sync_app_graphs`, failures ignored).
- **Graph (left):** an SVG drawn in columns by distance from the entry screen. A node is a screen — its route (`/orders/:id`) and a few title words — with an amber count badge when popups were seen after something done on it. An arrow is an action that leads to another screen, labelled “click “Upload””; an amber “N popups” pill sits on the arrow when a popup followed it. Actions that stay on a screen are listed in the side panel, not drawn. The **Highlight workflow** selector dims everything that workflow does not use. Nodes and arrows are keyboard-focusable (Enter/Space selects).
- **Details (right, below the graph on narrow windows):** a screen (title words, which workflows use it, what is done on it), an action (where it goes, how often seen, its effect, the input it is bound to, the popups that follow), or a popup (how many recordings it appeared in vs. the same step ran without it, each button with how often it was chosen, risky buttons marked). A popup panel ends with **What should runs do?** — a standing answer for that popup in this app: *Nothing set (a person is asked)*, *Always press “<button>”* (risky buttons are marked and need a tick-box “I understand it will run without asking”), *Always ask a person*, or *Stop the run*; **Save** is disabled until something changes. It applies to workflows on this app the next time they are published. A popup that real runs met but no workflow covers reads “No workflow has recorded this popup yet. Seen in N real runs.” and can still be given an answer here. Screens and actions are read-only.
- **Empty state:** “No maps yet — Compile a workflow and the app it ran on shows up here.”

## Addendum: people, approval and access screens (2026-11-28)

**Dashboard.** `/people` (replaces Team; Clerk's member manager is under "Advanced"), `/approvals`, `/usage` (by person, group, workflow, app; compile table one click deeper), group page "Who has access" and delete dialog, Settings "Access and AI limits" and "Where shared work is kept", `/connect` (confirm a computer's code), `/welcome` (invitation landing). Billing and pricing show Trial, Team, Business, Enterprise and a yearly option.

**Build Studio.** Plain blocking screens for "no Builder seat" and "access removed"; a sync line under the account button ("Syncing 3 of 12…", "Offline…"); a "Two people changed the same thing" dialog (Use mine / Keep theirs, file details behind "Details"); group labels "Waiting for approval" / "Not approved" / "Removed by your admin"; the publish button reads "Send for approval" and a rejection shows its reason.

**Approve state in the workflow chat (2026-11-30):** once approved, the next-step row under the chat shows a green, disabled **✓ Approved** button. A change or a new test run brings the orange **Approve** back. A practice demo shows the same state, but nothing is signed off and Publish is not offered.

## 15. Shell redesign: two tabs (2026-12-06)

- **Tabs.** The sidebar top is a tab control, Chat and Builder. A tab appears only if the server says the person may use it (`can_chat`, `can_build`, or roles and group permissions as a fallback). One tab means no control. With neither, a blocking screen reads "Ask your admin for access". A page in a tab the person lacks redirects to the one they have. The last tab is remembered; Ctrl N means a new chat in Chat and a new workflow in Builder.
- **Chat tab.** New chat, My workflows, My applications, Schedule, then Pinned and Chats (each row has Pin, Rename, Archive; no Delete). A chat answers in plain words and can propose a workflow with its fields filled in; only the person's Run or Schedule it button acts. The box has an attach button and an Ask for approval / Auto approve switch (Auto approve presses Run itself unless something cannot be undone); a reply with attachments offers Run for every row or Read these files. Chats made before the tabs keep opening as planning chats.
- **My applications** (`/my-applications`, 2026-12-10). The apps of the groups the person's workflows belong to. Each app row has its own **Check** (spins until answered; several run at once; tries the saved sign-in on the real site in a hidden browser; an app that cannot be confirmed reads "Could not confirm the sign-in", never "expired"; the line reads "Could not confirm the sign-in. Check again, or sign in"), its own **Sign in** (a sign-in Conxa already proved shows "Signed in" at once, with no second check, and the browser panel closes when it finishes), its state (Signed in / Sign in again / Not signed in / Not checked) and "Last checked"; each group has **Check all** at the right end of its name row. Opening the page never starts the engine; Conxa checks every app once, ~15 s after it starts. Sign in opens the browser panel beside the page (sidebar stays full width, browser narrower). A browser belongs to the page it opened on (a chat, My applications): leaving that page tucks it away, coming back shows it again; the header Browser button also returns to that page. A sign-in browser (My applications or the Build chat) has an **✕ "Close and cancel sign-in"** at the top right; it closes the browser, ends the sign-in (a chat sign-in card shows Cancelled, My applications says "Sign-in cancelled. Nothing was changed.") and frees Conxa for the next sign-in or run.
- **"Did you sign in?" card (Build chat).** One card per site (`hubspot.com`), even when the sign-in used more than one host. The message above it says the sign-in was kept and, when a card follows, asks for the answer before claiming it can be used.
- **My workflows.** A searchable list; each row has Schedule, Run from list and Run (the single-workflow page was removed on 2026-12-28). Running shows a live log in plain words in the chat, with Details under it; a popup question shows all choices equally, with Stop this run. Run opens the workflow's chat with the input card. Schedule and Run from list open the same chat with a guided conversation (§2.9a). "Auto approve" is on by default: a chat request with every required input starts by itself, except when a step cannot be undone; a file is read automatically only if the person switched it on themselves. A run started inside a chat that works needs no further press: its browser closes at once and the chat keeps a short summary written by code (name, saved files, warnings); a failed one keeps its steps and Done. Only one run at a time: another workflow's Run is disabled with a link to the open one.
- **Browser.** It slides in from the right; the page stays hidden until the slide ends and is placed once. With reduced motion it just appears. For a run the pane's close button only hides it.
- **Schedule.** List of schedules with last result (glyph and words), Remove behind a confirm, and New schedule, which opens a guided conversation with a round clock (§2.9a).
- **Builder tab.** New workflow, App maps, Search, Pinned, then group names (click one to open its group page; the arrow folds it) with their workflows. New workflow is a short chat: Name, then Group (only groups the person may build in); recording starts on the search page. The name is checked on Send (asked again if taken, offline never blocks); the name of an archived workflow can be used again. Publish and New group are gone; Approve sends the workflow to the admin.
- **Approved, not yet released (2026-12-08).** It is in the author's own list at once, with chat, run, list and schedule, as one entry; the release later replaces it in place and schedules carry on. The test card has no AI helper switch; a workflow with AI agent parts says the test uses AI credits.
- **Settings > Archived.** Archived chats and workflows with Unarchive; workflows also offer Delete for good (builders only).
- **Footer.** "Up to date · just now", a separate Sync now button, plain offline and failed lines.
- **Bell.** In the title bar; neutral count badge; a popover list, newest first, Mark all as read; opening it hides the browser like any dialog.
- **Not built yet** (waiting on the backend): sign-in checklist per group, sign-in expiry and carry-on choices, paused and unattended run rows, folder trigger, draft save status and version list, update banner.


## Shell redesign additions (2026-12-06)
Schedule page: after Run now a row says "Started. The result shows here when it ends." and refreshes every 5 s for 10 minutes; a list that is running blocks a second list with "Another list is running (…). Start this one when it finishes."; a list file's check lists empty lines left out and rows that say the same thing; the website says "No runs yet" for a workflow with no runs in the range.

Saved status and Versions popover beside the workflow title; quiet update banner (Restart and update / Later); Schedule rows with Run now and Pause/Resume; "Run when a new list arrives" on a list; Google first in each group's sign-in list; a watched run that loses its sign-in shows the hand-over bar on the page ("sign in, then click Done").

## Changes of 2026-12-13

- Run cards keep the last picture of the page; failed runs say why in one sentence, the raw reply stays behind the summary line.
- The pinned question above the composer cannot be hidden. A question asked during a test or a Chat run also waits above the message box; the thread keeps a “paused” card with the steps. A question is one plain sentence with short choices; its paragraph is empty unless it holds a fact the answer needs (`clarify.py`), and no model rewords it. Every question card has Back and a clay Continue button, no warning mark and no question number. In a run of questions a single choice moves on as soon as it is picked; the last question, or the only one, waits for Continue, and a tick-list always does. A tick-list with one value is a yes / no card (“Last time it was “X”. Will it be different next time?”). The typing box is behind “Type something else” (shown straight away when typing is the only answer); typed words are what Continue sends. Enum inputs are dropdowns. My workflows is ordered by name.
- Settings > About shows the engine version; the window opens at its last size.



**2026-12-18 additions.** Human Edit: a "This step can't be undone" box in a step's advanced part, and "Put back" buttons for left-out steps. Test card: a warning line when a passed run has one.
