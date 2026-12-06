# Cloud Dashboard Redesign — UI/UX implementation plan (Part A)

**Status:** plan, 2026-12-06. Nothing here is built.
**Implements:** `docs/Cloud-Dashboard-Redesign-Spec.md` Part A (A.1–A.12), with the owner decisions below.
**Written for:** an implementor who has only this file, the spec and the repo. Follow it in order. Do not commit or push (CLAUDE.md rule 7).
**Scope:** `conxa-cloud/frontend/` (every screen), plus one small screen in the Conxa app (`conxa-builder/electron/renderer/`) for A.11.2.

---

## 0. Fixed decisions (do not reopen)

| # | Decision | What it changes in this plan |
|---|---|---|
| D1 | **Approvals is a split page.** Left half: the add-a-person form. Right half: the people list (who has access to what; change and remove live here). Computers live only in Fleet → Computers. | §6. The spec's "two quiet lists under the form" become the right half. No device list on a person. |
| D2 | **Computer limit reached:** a new computer's sign-in is refused with a plain message; the admin gets a bell line. | Server work. UI: the Usage meter says "15 of 15 computers in use" and the bell line links to Fleet → Computers (§9, §8). |
| D3 | **In-app email + password sign-in:** one-day spike first; fallback is an email box that opens the browser sign-in. | §12.3 has both variants. Build the variant the spike result picks. |
| D4 | Spec defaults accepted: success target 95%, Trouble floor 85%, minimum 10 runs; "Not now" hides a fix card for one day; Audit stays in the sidebar; phone collected, not verified. | §3, §5, §12.1. |
| D5 | **Only the admin makes, renames and deletes groups, and only on the website, in Workflows (level 1).** No extra approval. People in the Conxa app can no longer add or rename groups, so there are no group requests to approve. | C-17; §7.1 holds every group-management action; §7.2 and Approvals only link there; no `group_waiting` card; app changes in §12.4. |
| D6 | The admin's own row in the people list: "You · Admin", first, no Remove, own groups not editable there. | §6.5 (as planned). |
| D7 | Settings → Company stays read-only, with "To change these, write to support." | §5.5 (as planned). |
| D8 | Undo after Deploy stays visible for 60 seconds, then the fix moves to Fleet → History. | §5.4 (as planned). |

## 1. Corrections to the spec found while planning

The implementor should use these, not the spec's text:

1. The Alerts switches are at **`GET/PUT /api/v1/workspace/ai/alerts`** (`backend/app/api/ai_settings_routes.py`), not `/ai-settings/alerts`. Body and answer: `{ scheduled_stop_email: boolean, share_failure_shape: boolean }`. The frontend has no client function for them yet.
2. AI settings are at `GET /workspace/ai` and `PUT /workspace/ai/{building|running}` (`src/api/productApi.ts::fetchAiSettings/saveAiSetting`).
3. Today's Fleet page lists **runtimes** (`GET /telemetry/runtimes`, revoke `POST /telemetry/runtimes/revoke`), while Settings lists **machines** (`GET /entitlements/machines`). These are two different lists of "computers". The computer limit (B.19) needs one list. The Technical plan must supply contract **C-14** (one computer list, one sign-out that also frees the place). The Computers tab is built on C-14 only.
4. The Conxa app's sign-in screen is `conxa-builder/electron/renderer/src/components/LoginOverlay.tsx`, not `SignInPane.tsx` (that one is the group sign-in browser pane).
5. There is no cloud endpoint to **create or rename a group**; today groups are made in the Conxa app. Owner decision D5 moves this to the website: contract **C-17**.
6. The old Approvals page also approves **new group names and renames** sent from the app (`fetchApprovals().groups`, `decideGroup`). With D5 there are no such requests any more, so this plan builds **no** screen for them: no dashboard card, no request banner. The app-side removal is listed in §12.4 for the Technical plan.
7. `ApiError` (`src/lib/apiBase.ts`) keeps only `message` and `requestId`. Several screens must react to a server **code** (`employee_email`, `email_is_admin`, `email_exists`, `profile_incomplete`). Task T1 adds `code` to `ApiError`, read from the body's string `detail` (`backend/app/api/errors.py` keeps the code in `detail`, the sentence in `message`).

---

## 2. Rules for every screen

Read once. Every task below assumes them.

### 2.1 Look

- Product register of `conxa-cloud/frontend/DESIGN.md` ("Product UI scale"): page title `text-base`/`text-lg` 600; section title `text-sm` 600; body `text-sm`; meta `text-[11px]` (floor). Numbers always `tabular-nums`.
- Surfaces: page `#0a0c0f` (from `AppChrome`), sidebar/panels `#0d0f12`, raised `white/[0.04]`–`white/[0.07]`. Borders `border-white/8`. No drop shadows (Glow-Not-Shadow rule). No coloured side-stripes.
- **One cyan per screen:** the single primary button (`<Button>` default variant is fine if it is already cyan; otherwise `bg-cyan-400 text-black hover:bg-cyan-300`) and the focus ring (`focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-400/70`, the house ring). Destructive buttons are never cyan: `variant="outline"` with `text-red-300 border-red-500/30`.
- Status is **icon + word + muted tone**, never colour alone. Use `src/lib/tone.ts` (`good`/`warn`/`bad`/`neutral`). Icons: lucide `CheckCircle2` (good), `AlertCircle` (warn / Needs you), `XCircle` (bad / Failing), `Circle` (neutral).
- Space separates sections; one hairline (`border-t border-white/8`) at most. One level of card (the fix card). No boxes in boxes.
- Motion: 150 ms ease for open/close and tab change; `motion-safe:` prefix on every animation; spinner only while loading. Respect `prefers-reduced-motion`.

### 2.2 States (every data block has all four)

| State | How |
|---|---|
| Loading | `Skeleton` shapes in the block's real layout (`src/components/ui/skeleton.tsx`). Never a spinner alone. |
| Empty | One plain sentence and the next step (copy given per screen). Use `EmptyState` from `src/components/product/ProductPrimitives.tsx`. |
| Error | What failed in plain words + **Retry** button calling `refetch()`. Message from `errorMessage(error)` (`src/lib/apiBase.ts`). If `error.requestId`, show "Reference: {id}" in meta text. |
| Not on plan | Existing `isUpgradeRequiredError` → existing `UpgradeRequired` UI (`src/dashboard/DashboardStates.tsx`). |

### 2.3 Words

- Plain by default. No selectors, step IDs, hashes, codes, stack traces or internal names unless a **Details** or **See what changed** layer is open.
- "Step 7" always followed by the step's own name in quotes.
- Confirm in a sentence that names the person, the workflow or group, and the number of computers. Never a browser `alert`/`confirm`.
- Never "100%", "always", "fixes itself", "guaranteed". Numbers are numbers.
- Glossary in §11. Replace old words everywhere you touch.

### 2.4 Accessibility checklist (run on every screen before calling it done)

1. Every interactive element reachable by Tab, in reading order; visible cyan focus ring.
2. Targets at least 44 px tall on touch widths (`min-h-11` on buttons and rows below `md`).
3. Text contrast at least 4.5:1 on the dark background: use `text-zinc-400` or lighter for any text a person must read; `text-zinc-500` only for meta next to a value; never `text-zinc-600` for words that carry meaning.
4. Dialogs: focus moves in, `Esc` closes, focus returns to the opener (Radix does this; do not break it).
5. Status words are text, not only colour; icons beside them are `aria-hidden`.
6. Live changes (deploy done, saved) announced with `role="status"` text.
7. Tables use real `<table>` with `<th scope="col">`; a whole-row link uses one `<Link>` in the first cell plus `onClick` row handler, not nested links.
8. Works at 1280 px, 768 px and 390 px.

### 2.5 Verification commands (every task)

```bash
cd conxa-cloud/frontend
npm run lint
npm run build
npm run dev   # then open http://localhost:3000 and do the visual check listed in the task
```

A task is done only when lint and build pass and its visual check was done at 1280, 768 and 390 px. Screens whose endpoint (C-x) is not live yet will show their **error state**; that is expected during building, but no screen is deployed before its contract is live.

After each prompt also: add a `FIX.md` entry (CLAUDE.md "Keeping docs current"), and move finished TODO items to `Done.md`.

---

## 3. API contract the Technical plan must supply

All routes under `/api/v1`, all admin-only (`require_admin`; a token with a `client_id` is refused). None of these payloads may contain a typed value, page text, label, address or file name. Times are epoch **milliseconds** unless marked. TypeScript types below go in `src/api/adminApi.ts` (T1) exactly as written; field names are the contract.

Legend: **NEW** = endpoint does not exist. **EXT** = exists, add fields. **HAVE** = exists, used as is.

```ts
// ---------- shared ----------
export type Range = '7d' | '30d' | '90d'
export type HealthWord = 'healthy' | 'slipping' | 'failing'          // per workflow
export type GroupWord = 'healthy' | 'needs_you' | 'failing'          // per group
export type Trigger = 'manual' | 'chat' | 'scheduled' | 'list'
export type FailureType =
  | 'element_moved' | 'element_renamed' | 'popup_appeared' | 'page_slow' | 'sign_in_expired'
  | 'layout_changed' | 'wrong_tab' | 'download_missing' | 'option_not_found' | 'site_problem'
```

| # | Endpoint | Kind | Answer (TS) | Used by |
|---|---|---|---|---|
| C-1 | `GET /dashboard/fleet?range=` | NEW | `{ state: 'all_good'\|'needs_you'\|'trouble'; runs: number; worked: number; needed_person: number; failed: number; previous: { runs: number; worked: number; needed_person: number; failed: number }; series: { t: number; runs: number; worked: number; needed_person: number; failed: number }[]; computers_online: number; computers_total: number; judged: boolean }` — `judged=false` when fewer than 10 runs (state then is `all_good` or `needs_you`, never `trouble` from the rate alone). Thresholds 95% / 85% / 10 runs (D4). | Dashboard band |
| C-2 | `GET /dashboard/attention` | NEW | `{ items: AttentionItem[]; counts: { fixes_waiting: number; releases_waiting: number } }` where `AttentionItem = { id: string; kind: 'ai_fix_waiting'\|'workflow_failing'\|'run_waiting'\|'release_waiting'\|'sign_in_expired'\|'wrong_action'; severity: 1\|2\|3\|4\|5; workflow: { skill_slug: string; name: string } \| null; group: { group_id: string; name: string } \| null; person: { email: string; name: string } \| null; since: number; count?: number; fix_id?: string; version?: string; run_id?: string; app_name?: string }`. Ordered most urgent first. Snoozed fixes are left out of `items` but still counted in `counts`. | Dashboard list, sidebar badges |
| C-3 | `GET /fixes?status=waiting\|history&workflow=&group=&outcome=` and `GET /fixes/{fix_id}` | NEW | `Fix = { fix_id: string; skill_slug: string; workflow_name: string; group_id: string; group_name: string; version: string; base_version: string; created_at: number; allowed_by: { email: string; name: string }; failure_run_id: string \| null; words: { what_broke: string; why: string; how_fixed: string }; steps_changed: number; computers: number; held: { worked: number; runs: number } \| null; outcome: 'waiting'\|'deployed'\|'rejected'\|'rolled_back'; decided_at: number \| null; decided_by: string \| null; can_undo: boolean; technical: { first_step: number; last_step: number; model: string; ai_source: string; failure_type: FailureType \| null; failure_step_index: number \| null } }`. List answer: `{ fixes: Fix[]; totals?: { fixes: number; held: number; rolled_back: number } }` (`totals` on `status=history`). `words.*` are built by `services/failure_words.py` (B.3); a fix with no failure record still gets safe fallback sentences. | Fix card, Fleet |
| C-4 | `POST /fixes/{fix_id}/deploy`, `POST /fixes/{fix_id}/undo`, `POST /fixes/{fix_id}/reject`, `POST /fixes/{fix_id}/snooze` | NEW (thin wrappers) | Each answers the updated `Fix`. Body `{ reason: string }` = the confirmation sentence the admin saw (stored as the audit `reason`). Deploy/undo/reject call the existing release/rollback/reject machinery (B.5). Snooze hides the card from C-2 `items` for 24 h (D4). | Fix card, Fleet |
| C-5 | `GET /groups/summary?range=` | NEW | `{ groups: { group_id: string; name: string; status: 'active'\|'deleted'; word: GroupWord; needs_you: number; workflows: number; people: number }[] }` | Workflows L1 |
| C-6 | `GET /workflows/summary?group=&range=` | NEW | `{ rows: { skill_slug: string; name: string; group_id: string; company: string; word: HealthWord; runs: number; worked: number; needed_person: number; failed: number; last_run_at: number \| null; waiting_release: string \| null; fix_waiting: string \| null; current_version: string \| null; archived: boolean; computers: number; people: number }[] }`. `company` is the key the existing tracking routes need (`/tracking/workflows/{company}/{slug}`, `/tracking/runs/...`). | Workflows L2, L3 header |
| C-7 | `GET /tracking/workflows/{company}/{slug}?range=` | EXT | Add `honest: { worked_unchanged_rate: number \| null; wrong_actions: number; time_to_fix_ms: number \| null; fix_held_rate: number \| null; by_kind: { kind: FailureType; rules: number; ai: number; person: number }[]; older_runs_unrecorded: boolean }` and `summary.needed_person: number`. Drop nothing yet (old pages are deleted in this plan). | Workflow Overview, Steps |
| C-8 | `GET /workflows/{skill_slug}/runs?range=&result=&person=&trigger=&cursor=` | NEW | `{ runs: { run_id: string; at: number; person: { email: string; name: string } \| null; computer: string \| null; trigger: Trigger; result: 'worked'\|'needed_person'\|'failed'\|'running'; stopped_at_step: { index: number; name: string } \| null; failure_type: FailureType \| null }[]; next_cursor: string \| null }`. `computer` is the computer's display name (host name), never an address. | Workflow Runs tab |
| C-9 | `GET /workflows/v2/releases?skill_slug=` | EXT | Each version row adds `origin: 'recorded'\|'edited'\|'ai_fix'`, `made_by: { email: string; name: string } \| null`, `fix_id: string \| null`. | Versions & fixes tab |
| C-10 | `GET /people?status=invited\|active` | EXT | `PersonV2 = { email: string; first_name: string; last_name: string; status: 'invited'\|'active'; is_admin: boolean; run_groups: string[]; build_groups: string[]; last_seen: number \| null; invited_at: number \| null }`. Answer `{ people: PersonV2[] }`. Without `status` both lists come back. No `seats`. | Approvals right half, Give access |
| C-11 | `POST /people` | EXT | Body `{ email: string; first_name: string; last_name: string; run_groups: string[]; build_groups: string[]; confirm_text: string }`. Server adds every build group to run groups, refuses both empty (`400 role_required`), `409 email_is_admin`, `409 email_exists`, `404 group_not_found`. Answers `PersonV2` plus `invite_sent: boolean`. | Approvals form |
| C-12 | `PATCH /people/{email}` | EXT | Body `{ run_groups: string[]; build_groups: string[]; confirm_text: string }` → `PersonV2`. `POST /people/{email}/revoke` (HAVE) = remove from company / cancel invitation; body `{ confirm_text }` added. `POST /people/{email}/reinvite` (HAVE). | Approvals right half, success screen Undo |
| C-13 | `GET /groups/{group_id}/access` and `PUT /groups/{group_id}/access/{email}` | EXT / NEW | GET answers `{ members: { email: string; name: string; role: 'run'\|'build'; last_run_at: number \| null }[] }`. PUT body `{ role: 'run'\|'build'\|'none'; confirm_text: string }` (`none` = remove from this group) → same shape as GET. | Group access sidebar |
| C-14 | `GET /computers` and `POST /computers/{computer_id}/sign-out` | NEW | `{ computers: { computer_id: string; name: string; person: { email: string; name: string } \| null; app_version: string; last_seen: number; online: boolean; status: 'active'\|'stale'\|'signed_out' }[]; used: number; limit: number \| null }`. Sign-out answers the updated row and frees a place under the limit. One list, replacing both `/telemetry/runtimes` and `/entitlements/machines` for this screen. | Fleet → Computers, Usage meter text |
| C-15 | `GET /entitlements` | EXT | `meters.computers: EntitlementMeter` added; `meters.seats` removed. | Usage & billing |
| C-16 | `GET /impact?range=` and `PUT /tracking/roi-assumptions` (HAVE) | NEW | `{ currency: string; hourly_rate: number; hours_saved: number; value_amount: number; runs_worked: number; hours_per_day: number; monthly: { month: string; hours: number; value: number }[]; by_group: { group_id: string; name: string; hours: number; value: number }[]; by_workflow: { skill_slug: string; group_id: string; name: string; minutes_by_hand: number; runs_worked: number; hours: number; value: number }[]; excluded: { skill_slug: string; group_id: string; name: string }[] }`. Only runs that worked count; a workflow with no minutes-by-hand figure is in `excluded`, not counted (A.12). | Impact |
| C-17 | `POST /groups` and `PATCH /groups/{group_id}` | NEW | POST body `{ name: string }` → `{ group_id: string; name: string }`; PATCH body `{ name: string }` (rename) → same shape. Admin only, no approval step (D5). `409 group_name_taken`, `400 group_name_required`. Delete and restore stay on the existing `DELETE /groups/{id}` and `POST /groups/{id}/restore`. A renamed group keeps its `group_id`, so access and released workflows do not move. | Workflows L1 |
| C-18 | *(removed)* | — | `POST /approvals/groups/{group_id}` and `fetchApprovals().groups` are no longer used by the website (D5). The Technical plan decides what happens to any group request still pending when this ships (see §12.4). | — |
| C-19 | `GET /me` | EXT | Adds `user.first_name`, `user.last_name`, `workspace.is_admin: boolean`, `profile: { phone: string; position: string } \| null`, `memberships: number` (companies this email belongs to). **Answers `403` with `detail: 'employee_email'` for an employee email, before any organisation check.** | Shell, Settings, gate |
| C-20 | `POST /onboarding` | NEW | Body `{ company_name: string; first_name: string; last_name: string; phone: string /* E.164 */; position: 'owner'\|'director'\|'finance_head'\|'manager'\|'it_ops'\|'other'; position_other?: string }` → `{ org_id: string; workspace_id: string }`. Repeat submit makes no second company (answers the first). `403 employee_email`. Every admin route answers `403 profile_incomplete` until this is done. | Onboarding |
| C-21 | `GET/PUT /workspace/ai/alerts` | HAVE | See §1.1. | Settings → Alerts |
| C-22 | `GET /notifications`, `POST /notifications/read` | HAVE | New notice kinds `fix_deployed`, `fix_rolled_back`, `run_waiting`, `computer_limit` (D2), each a plain sentence and a route (`computer_limit` → `/fleet?tab=computers`). | Bell |

Also used as they are today: `fetchGroups` (`/workflows/v2/groups`), `fetchSkillPackVersions`, `fetchReleaseDiff`, `fetchDeployments`, `releaseVersion`, `rollbackRelease`, `rejectVersion`, `archiveSkill`/`unarchiveSkill`, `fetchTrackingRun`, `fetchAuditEvents`, `fetchBreakdown`, `fetchCompiles`, `fetchEntitlements`, `fetchSubscription`, Cashfree functions, `fetchRoiAssumptions`/`saveRoiAssumptions`, `fetchDeleteImpact`/`deleteGroup`/`restoreGroup`, `fetchStorage`/`saveStorage`.

Removed from the frontend: `setAiFixPolicy` (B.18), `fetchDevices`/`removeDevice` (computers are in Fleet), `SeatUse`, `Perm`/`PERMS` once `GroupAdminPanel` is gone, `fetchApprovals` and `decideGroup` (D5; `rejectVersion` stays, it moves to `adminApi.ts` or stays in `accessApi.ts`).

---

## 4. File map

Paths under `conxa-cloud/frontend/`. "Move" means `git mv` is fine but not required; keep the code, change the path.

### 4.1 Create

| File | What |
|---|---|
| `src/api/adminApi.ts` | Types and client functions for C-1…C-22 (only the NEW/EXT ones; HAVE ones stay where they are). Uses `apiFetch`/`json` like `accessApi.ts`. |
| `src/lib/initials.ts` | `initials(name: string): string` — first letters of up to two words, upper case; fallback `'?'`. |
| `src/lib/ago.ts` | `ago(ms: number): string` — move the `ago` function out of `NotificationBell.tsx` unchanged; import it there and everywhere a "2 h ago" is shown. |
| `src/components/ui/popover.tsx` | shadcn-style wrapper over `radix-ui` `Popover` (Root, Trigger, Content with `bg-[#0d0f12] border-white/10 rounded-lg`, Portal). |
| `src/components/ui/dropdown-menu.tsx` | Wrapper over `radix-ui` `DropdownMenu` (Root, Trigger, Content, Item, Separator). Used for every **⋯** menu. |
| `src/components/ui/switch.tsx` | Wrapper over `radix-ui` `Switch`: 44 × 24 px track, thumb, checked track `bg-cyan-400/80`, focus ring. |
| `src/components/ui/checkbox.tsx` | Wrapper over `radix-ui` `Checkbox` (Fleet bulk select only). |
| `src/components/layout/RefreshButton.tsx` | §5.2. |
| `src/components/layout/HeaderTools.tsx` | `<RefreshButton /><NotificationBell />`. |
| `src/components/layout/AccountButton.tsx` | Sidebar footer button (§5.1). |
| `src/components/layout/TabBar.tsx` | URL-driven underline tabs: props `{ tabs: { id: string; label: string; count?: number }[]; param?: string /* default 'tab' */ }`; `role="tablist"`, each `role="tab"` `aria-selected`; arrow keys move; writes `?tab=` with `router.replace(..., { scroll: false })`. |
| `src/components/layout/Breadcrumb.tsx` | `{ items: { label: string; href?: string }[] }` → `<nav aria-label="Breadcrumb"><ol>` with `/` separators, last item `aria-current="page"`. |
| `src/components/admin/StatusWord.tsx` | `{ word: 'healthy'\|'slipping'\|'failing'\|'needs_you'\|'all_good'\|'trouble'; count?: number }` → icon + word, tone from §2.1. Words: Healthy, Slipping, Failing, Needs you (n), All good, Trouble. |
| `src/components/admin/ConfirmSheet.tsx` | Small centred dialog on `ui/dialog.tsx`: props `{ open; onOpenChange; title: string; sentence: ReactNode; confirmLabel: string; destructive?: boolean; pending?: boolean; error?: string \| null; onConfirm: () => void }`. Buttons: confirm (cyan, or red outline if `destructive`) and **Cancel**. `role="alertdialog"`. Confirm disabled while `pending`, label gets "…". Error shown under the sentence with `role="alert"`. |
| `src/components/admin/FixCard.tsx` | §5.4. |
| `src/components/admin/StatusBand.tsx` | §5.3. |
| `src/components/admin/Stepper.tsx` | `{ step: number; total: number; labels: string[] }` → "Step 2 of 3 · What they can do" + thin progress line; `aria-live="polite"`. |
| `src/components/admin/AccessSelect.tsx` | §6.3. |
| `src/workflows/GroupNameDialog.tsx` | One field "Group name"; mode `create` (button **Create group**) or `rename` (prefilled, button **Rename group**); C-17. Used only on the Workflows groups page (D5). |
| `src/settings/SettingsDialog.tsx`, `src/settings/useSettings.ts`, `src/settings/AccountTab.tsx`, `CompanyTab.tsx`, `AiTab.tsx`, `AlertsTab.tsx`, `AboutTab.tsx` | §5.5. |
| `src/approvals/accessRules.ts` | Pure functions: `withBuildInRun(run, build)`, `confirmSentence(...)`, `changeSentence(...)`. §6.4. |
| `test/accessRules.test.mjs` | Node test for `accessRules.ts`; add script `"test:access": "node --experimental-strip-types --test test/accessRules.test.mjs"` to `package.json`. |
| `src/approvals/AddPersonForm.tsx`, `src/approvals/PeopleList.tsx`, `src/approvals/EditAccessDialog.tsx` | §6. |
| `src/workflows/GroupsPage.tsx`, `src/workflows/GroupPage.tsx`, `src/workflows/GroupAccessSidebar.tsx`, `src/workflows/WorkflowPage.tsx`, `src/workflows/OverviewTab.tsx`, `RunsTab.tsx`, `StepsTab.tsx`, `VersionsTab.tsx`, `WorkflowSettingsTab.tsx`, `HonestNumbers.tsx`, `useWorkflowRow.ts` | §7. |
| `src/fleet/WaitingTab.tsx`, `src/fleet/HistoryTab.tsx`, `src/fleet/ComputersTab.tsx` | §8. |
| `src/UsageBillingPage.tsx` | §9. |
| `src/onboarding/CompanyProfileForm.tsx` | §10.1. |
| `app/(protected)/workflows/page.tsx`, `.../workflows/[group]/page.tsx`, `.../workflows/[group]/[workflow]/page.tsx`, `.../workflows/[group]/[workflow]/runs/[runId]/page.tsx` | Thin route files (pattern of today's route files: `await params`, render the page, `Suspense` with a skeleton). |
| `app/(protected)/impact/page.tsx` | Renders `ImpactPage`. |
| `app/employee-email/page.tsx` | §10.2. Outside `(protected)` so it has no sidebar. |

### 4.2 Change

| File | Change |
|---|---|
| `src/lib/apiBase.ts` | `ApiError` gets `code?: string`; `errorFromRaw` sets it from `parsed.detail` when that is a string. No other change. |
| `src/components/layout/AppChrome.tsx` | §5.1: one nav list, footer account button, Report a bug above footer, badges, mobile top bar with HeaderTools, mounts `SettingsDialog`, employee-email gate. Remove `OrganizationSwitcher`, `UserButton`, `manageNavGroup`, group labels, Terms/Privacy lines. |
| `src/components/layout/PageHeader.tsx` | Render `<HeaderTools />` (wrapped in `hidden md:flex`) instead of `AccountControls`, after `actions`. Add optional `breadcrumb?: ReactNode` rendered above the title row. |
| `src/components/layout/NotificationBell.tsx` | Import `ago` from `src/lib/ago.ts`. Nothing else. |
| `src/dashboard/DashboardShell.tsx` | Delete `TABS`, `SubNav`, the local `RefreshButton`. Export `RangePicker`. Title "Dashboard", no description sentence, `actions={<RangePicker />}`. |
| `src/dashboard/useRange.ts` | Remove the `24h` entry from `RANGES` (spec: 7/30/90). Default stays `7d`. Old `?range=24h` links fall back to 7d by the existing `VALID` check. |
| `src/dashboard/OverviewPage.tsx` | Rewrite: §5.3–5.4. |
| `src/dashboard/ImpactPage.tsx` | Rewrite: §9b. Wraps itself in `PageHeader` (it no longer sits inside `DashboardShell`). |
| `src/dashboard/RunDetailPage.tsx` | Props become `{ company; runId; groupId; skillSlug }`; breadcrumb "Workflows / {group} / {workflow} / Run of {date}"; links point at `/workflows/...`. Body unchanged. |
| `src/ApprovalsPage.tsx` | Rewrite: §6. |
| `src/FleetPage.tsx` | Becomes the three-tab shell (§8); today's `FleetTable` code moves into `src/fleet/ComputersTab.tsx` and is switched to C-14. |
| `src/UsagePage.tsx`, `src/BillingPage.tsx` | Turn into section components `UsageSection` and `BillingSection` with no `PageHeader` and no own refresh button (§9). Replace the `seats` meter with `computers`. Remove every "Builder seat(s)" text. Replace the annual raw checkbox with `Switch`. |
| `src/components/release/*` | Unchanged, reused by the Versions & fixes tab. |
| `app/(protected)/dashboard/layout.tsx` | Keep (it renders `DashboardShell`). |
| `app/onboarding/page.tsx` | Render `CompanyProfileForm` instead of Clerk `CreateOrganization`. |
| `proxy.ts` | Add `'/employee-email(.*)'` to the `isPractice` matcher list (signed in, no organisation needed). |
| `package.json` | Add the `test:access` script. |

### 4.3 Delete (only after the replacement builds; grep first that nothing imports it)

| File | Replaced by |
|---|---|
| `src/components/layout/AccountControls.tsx` | `HeaderTools` + `AccountButton` |
| `src/SettingsPage.tsx` | `src/settings/*` (move `AiForm`/`AiPanel` code into `AiTab.tsx`; drop `MachineDeviceList`, `AdminLink`, posture rows) |
| `src/PeoplePage.tsx` | Approvals |
| `src/dashboard/HealingPage.tsx` | Workflow Overview's five numbers + Fleet |
| `src/dashboard/WorkflowsPage.tsx`, `src/dashboard/WorkflowDetailPage.tsx` | `src/workflows/*` |
| `src/SkillPackagesPage.tsx`, `src/GroupPage.tsx`, `src/WorkflowReleasePage.tsx` | `src/workflows/*` (release/rollback/diff pieces reused from `components/release/`) |
| `src/components/access/GroupAdminPanel.tsx` | `GroupAccessSidebar` — **but move its `DeleteGroupDialog` into `src/workflows/GroupsPage.tsx` first** (it stays, behind each group card's ⋯ menu, D5) |
| `src/dashboard/sections/*`, `src/dashboard/narrative.ts` pieces, `src/components/viz/*` | Delete a file only if `grep -rn "<name>" src app` finds no import after the rewrite. `narrative.ts` has a test (`test/narrative.test.mjs`); if you delete functions, delete their test cases too. Keep `Sparkline`, `TrendChart`, `failureLabel`, `workflowStatus` if still used. |
| `src/api/accessApi.ts` pieces | `PERMS`, `Perm`, `SeatUse`, `fetchDevices`, `removeDevice`, `fetchGroupAccess`/`saveGroupAccess` old shapes — remove once unused. `setAiFixPolicy` in `workflowsApi.ts` — remove (B.18). |
| Routes `app/(protected)/people/page.tsx`, `team/page.tsx`, `settings/page.tsx`, `billing/page.tsx`, `packages/**`, `dashboard/healing/page.tsx`, `dashboard/impact/page.tsx`, `dashboard/workflows/**`, `dashboard/runs/**` | Replace the body with a redirect (§4.4), do not delete the file. |

### 4.4 Redirects (each old route file becomes a one-liner, `redirect()` from `next/navigation`)

| Old | New |
|---|---|
| `/people`, `/team` | `/approvals` |
| `/settings` | `/dashboard?settings=account` |
| `/billing` | `/usage#billing` |
| `/packages` | `/workflows` |
| `/packages/groups/[groupId]` | `/workflows/[groupId]` |
| `/packages/groups/[groupId]/workflows/[skillSlug]` | `/workflows/[groupId]/[skillSlug]?tab=versions` |
| `/dashboard/healing` | `/dashboard` |
| `/dashboard/impact` | `/impact` |
| `/dashboard/workflows` | `/workflows` |
| `/dashboard/workflows/[company]/[slug]` | `/workflows/-/[slug]` (the workflow page finds the real group, §7.3) |
| `/dashboard/runs/[company]/[runId]` | Client page: `fetchTrackingRun(company, runId)` → `router.replace('/workflows/-/' + workflow_id + '/runs/' + runId)`; on error `/workflows` |

Keep the query string `range` when redirecting where one exists.

---

## 5. Shell, Dashboard, Settings

### 5.1 Sidebar (`AppChrome.tsx`)

**Nav list, one group, no group label**, in this order (lucide icons):

| # | Label | href | Icon | Badge |
|---|---|---|---|---|
| 1 | Dashboard | `/dashboard` | `Home` | none |
| 2 | Workflows | `/workflows` | `PackageCheck` | `counts.releases_waiting` (C-2) |
| 3 | Approvals | `/approvals` | `UserPlus` | none |
| 4 | Fleet | `/fleet` | `Server` | `counts.fixes_waiting` |
| 5 | Impact | `/impact` | `TrendingUp` | none |
| 6 | Audit | `/audit` | `ClipboardCheck` | none |
| 7 | Usage & billing | `/usage` | `CreditCard` | none |
| — | flexible space (`mt-auto`) | | | |
| 8 | Report a bug | `/report-bug` | `Bug` | none |
| 9 | Account button (footer) | opens Settings | — | — |

- Badge: small pill right of the label, `bg-white/10 text-zinc-200 text-[11px] tabular-nums`, hidden when 0. In collapsed mode a 6 px dot on the icon. Accessible name of the link: "Workflows, 2 waiting for you". Data: one `useQuery({ queryKey: ['attention'], queryFn: fetchAttention, refetchInterval: 60_000, retry: false })`; the dashboard reuses the same key. On error, show no badge.
- Active state, hover, collapse button and the localStorage key stay exactly as today.
- **Account button** (`AccountButton.tsx`, copy of the app's `conxa-builder/.../shell/Sidebar.tsx` footer): a `<button>` the full width of the sidebar, `border-t border-white/8` above it. Round 36 px badge with `initials(name)` (`border-white/12 bg-white/[0.04] text-xs font-semibold text-cyan-300`), then two lines: name (`text-sm font-medium text-zinc-100 truncate`) and company name (`text-xs text-zinc-400 truncate`). Name = `me.user.first_name + ' ' + last_name`, else `me.user.name`, else email before `@`. Company = `me.workspace.name`. `aria-label="{name}, {company}. Open settings"`. Click → `openSettings('account')`. Collapsed sidebar: badge only, `title` attribute with the two lines.
- The header logo area keeps `ProductMark` and shows the company name with the subline "Admin" (replacing "Workspace").
- **Mobile top bar** (below `md`): menu button (opens the existing sheet with the same nav list and the account button at its bottom), `flex-1`, then `<HeaderTools />`. No org switcher, no user button.
- **Employee gate:** in `AppChrome`, `useQuery({ queryKey: queryKeys.me, queryFn: fetchMe, retry: false })`. If `error instanceof ApiError && error.code === 'employee_email'` → `router.replace('/employee-email')`. If `error.code === 'profile_incomplete'` → `router.replace('/onboarding')`. Render nothing (a blank `#0a0c0f` screen) until `me` has loaded once, so the dashboard never flashes for an employee.
- Mount `<Suspense fallback={null}><SettingsDialog /></Suspense>` once inside `AppChrome`.

### 5.2 Header tools (`HeaderTools.tsx`, `RefreshButton.tsx`)

- `PageHeader` always renders, at the far right: [page actions] [Refresh] [Bell]. Only these two tools; nothing else.
- **RefreshButton:** `variant="ghost" size="sm"`, `RefreshCw` icon + text "Refresh" (text hidden below `lg`, `aria-label="Refresh this page"` always). On click: `queryClient.invalidateQueries({ refetchType: 'active' })` (this also refreshes `['notices']` and `['attention']` because they are active). Icon spins (`motion-safe:animate-spin`) while `useIsFetching() > 0`. Beside it, `text-[11px] text-zinc-500`: "Updated just now" / "Updated 2 min ago" — newest `state.dataUpdatedAt` of `queryClient.getQueryCache().findAll({ type: 'active' })`, text from `ago()`, re-rendered every 30 s by a `setInterval` state tick. Hide the text below `md`. Wrap the text in `aria-live="polite"` only for the change to "Updated just now" (set a key so screen readers hear it after a refresh, not every 30 s).
- **Bell:** `NotificationBell` unchanged.

### 5.3 Dashboard page — Layer 1 (`OverviewPage.tsx`, `StatusBand.tsx`)

Layout: `DashboardShell` (title "Dashboard", `RangePicker` in actions), body `max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-10`.

**StatusBand** (data C-1, `queryKey: ['fleet', range]`):

```
 (icon) All good.  1,184 of 1,206 runs this week worked. 3 computers are offline.
 Runs 1,206 ~~~   Worked 1,184 ~~~   Needed a person 9 ~~~   Failed 13 ~~~
 Computers online: 12 of 15  ›
```

- First line: summary sentence style from DESIGN.md (`text-2xl sm:text-3xl`, grey `text-zinc-400`, key figures lifted to `text-zinc-50`). The first word is the state word in its tone with its icon: **All good.** (good, `CheckCircle2`), **Needs you.** (warn, `AlertCircle`), **Trouble.** (bad, `XCircle`).
- Sentence rules (code, in `StatusBand.tsx`):
  - Runs part: "{worked} of {runs} runs {rangeWord} worked." where rangeWord = "this week" (7d), "in the last 30 days", "in the last 90 days".
  - If `runs === 0`: "No runs yet {rangeWord}." and no numbers row (empty state, below).
  - If `!judged` and `runs > 0`: append "Too few runs to judge yet."
  - Offline part: `computers_total - computers_online` > 0 → "{n} computer(s) is/are offline." else nothing.
- Second line: four quiet numbers in one row (`grid grid-cols-2 sm:grid-cols-4`, hairline dividers, no boxes). Each: label `text-[11px] text-zinc-500`, value `text-xl font-semibold tabular-nums text-zinc-100`, a `Sparkline` (existing `components/viz/Sparkline.tsx`, `values = series.map(s => s.<key>)`, width 64, height 18, colour `currentColor` in `text-zinc-500`), and a meta line "up 4% on the week before" / "down 2" / "same as before" computed from `previous`. For **Failed** and **Needed a person** a rise is not called "good"; just say "up"/"down", no colour.
- Third line: link "Computers online: {online} of {total}" with `ChevronRight`, href `/fleet?tab=computers`.
- Loading: skeleton of one tall line (h-9 w-3/4) and four cells. Error: "We could not load your fleet's health." + Retry. Empty (`runs === 0`): "No runs yet {rangeWord}. When your team runs a workflow, its results appear here." + link "Open Workflows".

### 5.4 Dashboard page — Layer 2 (attention list + `FixCard.tsx`)

Heading `text-sm font-semibold`: "Needs you" + count pill. Data C-2 `items`.

- Empty: one line, no card: "(CheckCircle2) Nothing needs you right now."
- Loading: three skeleton rows h-20. Error: "We could not load what needs you." + Retry.
- Under the list, always: one quiet line `text-sm text-zinc-400`: "Want one workflow's numbers? **Open Workflows**." (link).

**Item rendering by `kind`** (all rows are calm `rounded-lg border-white/8 bg-white/[0.02] p-4`; only `ai_fix_waiting` is the full FixCard):

| kind | Sentence (code-built from fields; never page text) | Button(s) → target |
|---|---|---|
| `ai_fix_waiting` | FixCard (below), data `GET /fixes/{fix_id}` | — |
| `wrong_action` | "{workflow} did something it should not have, {count} time(s). Check it before it runs again." (bad tone) | **See what happened** → `/workflows/{g}/{wf}?tab=runs&result=failed` |
| `workflow_failing` | "{workflow} failed {count} times {rangeWord}. Nobody has fixed it yet." | **See what happened** → same as above |
| `run_waiting` | "{workflow} in {group} has waited for {person} for {duration}." | **See the run** → `/workflows/{g}/{wf}/runs/{run_id}` |
| `release_waiting` | "{person} approved {workflow} v{version}. It is waiting for you to release it." | **Release…** → opens `ReleaseDialog` in place (existing component; needs `skillSlug`, `version`, `currentStableVersion` — from C-6 row). When the version has no group (`group` is `null`), the dialog adds one select "Which group gets it?" over approved groups and sends `group_id` with the release (Technical plan T2; `409 group_required` otherwise). |
| `sign_in_expired` | "The saved sign-in for {app_name} in {group} has expired. The next run will stop until someone signs in again." | **See which** → `/workflows/{g}` |

`{duration}` uses "over an hour" / "3 hours" / "2 days". Order = server order.

**FixCard** (`FixCard.tsx`, props `{ fix: Fix; onChanged?: () => void; selectable?: boolean; selected?: boolean; onSelect?: (v: boolean) => void }`):

```
 Download GST returns                              GST Team · 2 hours ago
 ─────────────────────────────────────────────────────────────────────
 What broke     {words.what_broke}
 Why            {words.why}
 How it was     {words.how_fixed}
 fixed
 ─────────────────────────────────────────────────────────────────────
 Worked on the same step since the fix: 1 of 1 run.
 [ Deploy fix to 8 computers ]   [ See what changed ]   [ Not now ]
```

- Container: the one card of the screen, `rounded-xl border border-white/10 bg-white/[0.03] p-5`. Header: workflow name `text-sm font-semibold text-zinc-100` (a link to the workflow page), right side `text-xs text-zinc-400` "{group_name} · {ago(created_at)}".
- Three rows as a `<dl>`: `<dt>` `text-xs text-zinc-500 w-28`, `<dd>` `text-sm text-zinc-200`. Stack `dt` above `dd` below `sm`.
- "Worked on the same step since the fix: {worked} of {runs} run(s)." only if `held` is not null.
- Buttons:
  - **Deploy fix to {computers} computer(s)** (cyan, the screen's one primary; if several fix cards are on one screen, only the first is cyan, the rest outline). If `computers === 0`: label "Deploy fix" and the sentence says "No computer in {group} has signed in yet; it will go out when one does."
  - **See what changed** (ghost) → `/workflows/{group_id}/{skill_slug}?tab=versions&fix={fix_id}`.
  - **Not now** (ghost) → C-4 snooze (no confirm; it never rejects). Then the card animates out (150 ms fade) and a `sonner` toast: "Hidden for a day. It is still in Fleet → Waiting."
- Deploy flow: click → `ConfirmSheet` title "Deploy this fix?", sentence: "Send this fix to the {computers} computers in {group_name}? It goes out the next time each computer syncs, and you can undo it from Fleet." Buttons **Yes, deploy** / **Cancel**. Confirm → C-4 deploy with `reason` = the sentence text. While pending: button "Deploying…". Success: card body is replaced by `role="status"` text "(CheckCircle2) Deployed. {computers} computers will pick it up at their next sync." + **Undo** link for 60 seconds (C-4 undo, no confirm; it shows "Undone. Nothing was sent." on success). After 60 s or on leaving the page, the card is gone from the list (it now lives in Fleet → History). Invalidate `['attention']`, `['fixes']`, `['fleet']`.
- Error on deploy: keep the dialog open, show the server's message under the sentence, keep **Yes, deploy** enabled to retry.
- **Reject** is not on the card. It lives in the Versions & fixes tab behind See what changed (§7.3).
- `selectable` mode (Fleet bulk): a `Checkbox` before the title, `aria-label="Select fix for {workflow}"`.

### 5.5 Settings pop-up (`src/settings/*`)

**Open/close state lives in the URL only**: `useSettings()` in `useSettings.ts` returns `{ tab: SettingsTab | null; open(tab); close() }` where `tab` comes from `useSearchParams().get('settings')` (valid values `account|company|ai|alerts|about`, else `null`). `open(tab)` = `router.push(pathname + '?' + params-with-settings)` (so Back closes it); `close()` = `router.replace(pathname + '?' + params-without-settings)`. A tiny `zustand` store in the same file holds only `dirty: boolean` and `setDirty`.

**Dialog shape** (copy of `conxa-builder/.../shell/SettingsDialog.tsx`): `DialogContent showCloseButton={false}` `w-[800px] max-w-[calc(100%-2rem)] h-[560px] max-h-[calc(100vh-2rem)] p-0 gap-0 flex overflow-hidden bg-[#0d0f12] border-white/10`. Left `nav aria-label="Settings sections"` 200 px, `DialogTitle` "Settings", tab buttons (`aria-current="page"` on the chosen one). Right: header row with tab label and close button (`aria-label="Close settings"`), body `overflow-y-auto px-7 py-6 space-y-6`, `DialogDescription` = the tab's one-line blurb. Below `sm`: the tab list becomes a horizontal scroll row on top.

**Closing with unsaved changes:** if `dirty`, intercept `onOpenChange(false)`: show an inline bar at the top of the body (`role="alert"`): "You have changes that are not saved." **Discard** (closes, clears dirty) / **Keep editing**. No browser dialog.

Each tab fetches its own data when first shown (its `useQuery` lives in the tab component).

| Tab | Blurb | Content |
|---|---|---|
| **Account** | "You, and the company you are signed in to." | Badge with initials (44 px) + name + email + "{company} · Admin". Line `text-xs text-zinc-500`: "Signed in as {email}". If `me.memberships > 1`: row "Switch company" → Clerk `useOrganizationList({ userMemberships: true })` list of names; picking one calls `setActive({ organization })` then `window.location.assign('/dashboard')`. Otherwise the row does not exist. Button **Sign out** (outline, `LogOut` icon) → `useClerk().signOut({ redirectUrl: '/sign-in' })`. |
| **Company** | "Your company's details." | Read-only rows: Company name, Admin (first + last name), Email, Phone, Position (`me.profile`). Line: "To change these, write to support." (D7). `<details>` **Details**: Workspace slug, Workspace ID (mono, `select-all`). `<details>` **Where workflows are kept (advanced)**: render `WorkspaceAccessSettings` body unchanged. |
| **AI** | "Whose AI Conxa uses. Building and everyday running are chosen separately." | Move `AiPanel`/`AiForm` from `SettingsPage.tsx` unchanged except: the three raw checkboxes become `Switch` with the same labels; call `setDirty(true)` on any edit and `setDirty(false)` on save. Non-admin: "Your admin chooses this." (kept). |
| **Alerts** | "What Conxa tells you about." | Two `Switch` rows, each label + one-line help, saved on toggle (optimistic; on error revert and show the message): (1) "Email me when a scheduled run stops" — help "The person whose computer ran it gets the email too." (2) "Share the shape of failures with Conxa" — help "Only which kind of problem happened, never what was on the page or what anyone typed. It helps Conxa write new rules." Data C-21. |
| **About** | "What to quote when you write to support." | Version: `process.env.NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'local'`. Links: Terms (`/docs/terms`), Privacy (`/docs/privacy`). Support: email from `src/lib/contact.ts`. |

Removed for good: Computers list, Administration links, Authentication / Session verification rows, the "AI fix auto-approve" switch.

Deep links: `?settings=ai` on any page opens it on that tab. Test `/dashboard?settings=ai`, Back closes, Esc closes, focus returns to the account button.

---

## 6. Approvals (split layout, D1)

### 6.1 Page layout (`src/ApprovalsPage.tsx`)

- `PageHeader` title "Approvals", description "Bring a new person in, with exactly the access you choose."
- Body `px-4 sm:px-6 py-6`, `grid gap-8 lg:grid-cols-2 lg:gap-0 lg:divide-x lg:divide-white/8`. Left column (`lg:pr-8`): `AddPersonForm`. Right column (`lg:pl-8`): `PeopleList`. Below `lg` the form comes first, the list under it. Each column scrolls with the page (no inner scroll), the right column header is `sticky top-0` inside its column on `lg`.
- Data: `useQuery(['people'], fetchPeopleV2)` (C-10), `useQuery(queryKeys.groups, fetchGroups)` filtered to `status !== 'deleted'` and not archived.

### 6.2 Left half — the add-a-person form (`AddPersonForm.tsx`)

State: `useReducer` with `{ step: 1|2|3|'done'; first; last; email; run: string[]; build: string[]; errors: Record<string,string>; result?: PersonV2 }`. "Back" never clears fields. If any field has text and the person navigates away, a `beforeunload` handler asks (the browser's own leave prompt is the one allowed exception, because the page itself is leaving); in-app link clicks: Next's router has no blocker, so accept that limit and keep the draft in `sessionStorage` key `conxa-add-person-draft` (restored on return, cleared on success).

Header: `Stepper` "Step {n} of 3 · {Who | What they can do | Check and confirm}".

**Step 1 — Who.** Fields (existing `Input` + `Label`): First name, Last name, Email (type email, `autoComplete="off"`). Validation on **Next** and on blur: required → "Please add their first name." / "Please add their last name." / "Please add their email."; shape (`/^[^\s@]+@[^\s@]+\.[^\s@]+$/`) → "That does not look like an email address." Errors under the field, `aria-invalid`, `aria-describedby`. The "already runs its own company" rule is **not** checked here (no lookup endpoint by design, B.17); it comes back from the server at step 3 (see below). If the email matches someone in the people list, show under the field: "{Name} already has access. Change their access in the list on the right." and keep **Next** disabled. Buttons: **Next** (cyan).

**Step 2 — What they can do.** Two `AccessSelect`s side by side from `md`, stacked below: **Run workflows** and **Build workflows** (§6.3). Under each its plain line (§6.3). Hint under both when both are None: "Choose at least one group to run or build." and **Next** disabled. Buttons: **Back** (ghost), **Next** (cyan).

**Step 3 — Check and confirm.** The sentence from `confirmSentence()` (§6.4) in `text-base text-zinc-300`, names and group names lifted to `text-zinc-50 font-medium`. Buttons: **Back**, **Confirm and send invitation** (cyan). Submit → C-11 with `confirm_text` = the sentence as plain text. Server errors:
- `email_is_admin` → go to step 1, error under Email: "This email already runs its own Conxa company. Ask them to use a different email, or invite another address."
- `email_exists` → step 1, error: "This person already has access. Find them in the list on the right."
- `group_not_found` → step 2, banner: "A group you picked no longer exists. Pick again." and refetch groups.
- other → stay, `role="alert"` with the message and **Try again**.

**Done.** Calm success block (no confetti): "(CheckCircle2) Invitation sent to {first} ({email})." If `invite_sent === false`: "We added {first}, but the email could not be sent. Use Resend in the list." Buttons: **Add another person** (cyan; resets form to step 1 empty) and **Undo invitation** (outline; `ConfirmSheet` "Cancel {first}'s invitation? They will not be able to sign in." → C-12 revoke). Invalidate `['people']`.

### 6.3 `AccessSelect` (`components/admin/AccessSelect.tsx`)

Props:
```ts
{ label: 'Run workflows' | 'Build workflows'; help: string;
  groups: { group_id: string; name: string }[];
  value: string[];                     // group ids
  locked?: string[];                   // ids shown checked and not removable (Run: groups in Build)
  lockedNote?: string;                 // 'also builds'
  onChange: (ids: string[]) => void }
```
- Closed trigger (a `button`, full width, `h-11`, `rounded-lg border-white/10 bg-white/[0.03]`): shows **None** (`text-zinc-500`) when empty; else up to two names joined by ", " (`"GST Team, TDS Team"`), else "{n} groups". `ChevronDown` on the right.
- Accessible name: `"{label}, {none selected | n selected}, {groups.length} groups available"` via `aria-label`; `aria-haspopup="listbox"`, `aria-expanded`.
- Open (`Popover`, width = trigger, 150 ms fade/scale, `motion-safe`): top option **None**; then a search `Input` ("Search groups", shown only when there are more than 6 groups); then the list `role="listbox" aria-multiselectable="true"`, each `role="option" aria-selected`, a round check that fills (`Circle` / `CheckCircle2`). Picking a group clears None; picking None clears every non-locked group. Locked groups: checked, `aria-disabled="true"`, small `text-[11px] text-zinc-500` note "{lockedNote}".
- Keyboard: Enter/Space on the trigger opens; ArrowUp/ArrowDown move the active option (`aria-activedescendant`); Space toggles; Enter toggles; Home/End; Esc closes and returns focus; typing in search filters.
- No groups at all: the list shows "No groups yet." and a link **Create a group in Workflows** → `/workflows` (groups are made only there, D5). The add-person draft is kept in `sessionStorage`, so the admin can come back and carry on.
- Help lines (rendered under the trigger, `text-xs text-zinc-400`): Run: "None means no workflows on their computer and no Chat tab." Build: "None means the Builder tab stays hidden in Conxa for them."
- The parent applies `withBuildInRun()` on every Build change, and passes `locked = build` to the Run select with `lockedNote = 'also builds'`.

### 6.4 `accessRules.ts` (pure, tested)

```ts
export function withBuildInRun(run: string[], build: string[]): string[]   // union, order: run first then new build ids
export function confirmSentence(p: { first: string; last: string; email: string; run: string[]; build: string[]; names: Record<string,string> }): string
export function changeSentence(p: { first: string; before: {run: string[]; build: string[]}; after: {run: string[]; build: string[]}; names: Record<string,string> }): string
export function listNames(ids: string[], names: Record<string,string>): string  // "GST Team", "GST Team and TDS Team", "GST Team, TDS Team and VAT Team"
```
`confirmSentence` output, exactly (pieces omitted when empty):
- "{First Last} ({email}) will be able to run workflows in {run names}[ and build workflows in {build names}]."
- Then one of: "{First} will see the Chat and Builder tabs in Conxa." (both non-empty) / "{First} will see the Chat tab in Conxa, and will not see the Builder tab." (build empty).
- Then: "We will email {First} an invitation."

`changeSentence` lists only what changes: "{First} will now run workflows in {added run}." / "{First} will no longer run workflows in {removed run}. Those workflows leave their computer at the next sync." / "{First} will now build in {…}." / "{First} will no longer build in {…}; the Builder tab hides if this was their last group." Use "their" always (no gendered pronouns).

`test/accessRules.test.mjs` cases: build adds to run; None+None refused (`confirmSentence` is never called — test a helper `canSubmit(run, build)` returning false); sentence for run-only; run+build; three-name join; change sentence for removal only.

### 6.5 Right half — people list (`PeopleList.tsx`)

- Header: "People with access" + count; search `Input` ("Search by name or email"); filter segmented control **Everyone** / **Waiting to join ({n})** (`role="radiogroup"`, same look as `RangePicker`).
- Rows (a `<ul>`, each `li` is a flex row, `py-3 border-b border-white/8`): initials badge (32 px), name (`text-sm text-zinc-100`) and email (`text-xs text-zinc-400`), then two short lines `text-xs`: "Runs: {listNames(run)}" and "Builds: {listNames(build) or 'None'}", then "Last seen {ago}" or "Invited {ago}" (meta), then a **⋯** `DropdownMenu` (`aria-label="Actions for {name}"`).
- Tags: the admin's own row shows tag "You · Admin" and has no ⋯ menu. Invited rows show tag "Waiting to join".
- ⋯ for an **active** person: **Change access…** → `EditAccessDialog`; **Remove from company…** (red text) → `ConfirmSheet` destructive: "Remove {First Last} from {company}? Every workflow leaves their computer at its next sync, and they can no longer sign in. This is recorded in the audit log." Confirm **Remove** → C-12 revoke with `confirm_text`.
- ⋯ for an **invited** person: **Resend invitation** (no confirm; toast "Invitation sent again to {email}.") and **Cancel invitation…** → `ConfirmSheet` destructive "Cancel {First}'s invitation? The link in their email stops working." → C-12 revoke.
- `EditAccessDialog`: `Dialog` with the person's name as title, the two `AccessSelect`s (same rules), the `changeSentence` live preview, buttons **Save changes** (cyan, disabled when nothing changed or both None) / **Cancel**. If the change removes any group, the save button text becomes **Remove access and save** and is destructive-styled (removing access is never cyan). Submit → C-12 PATCH. On success toast "Saved. {First}'s access is updated."
- Empty (only the admin): "Only you so far. Add your first person with the form." Empty search: "No one matches “{q}”." Loading: 4 skeleton rows. Error: "We could not load your people." + Retry.

---

## 7. Workflows (three levels)

### 7.1 Level 1 — Groups (`/workflows`, `src/workflows/GroupsPage.tsx`)

- `PageHeader` title "Workflows", actions: `RangePicker`. Breadcrumb none.
- Search `Input` "Search groups". Grid `grid gap-4 sm:grid-cols-2 xl:grid-cols-3`.
- **Group card** (a `Link` to `/workflows/{group_id}`, whole card is the target, `rounded-xl border-white/8 bg-white/[0.02] p-5 hover:bg-white/[0.04]`, 2 px hover lift `motion-safe`): name `text-base font-semibold`, "{workflows} workflows · {people} people" `text-sm text-zinc-400`, `StatusWord` (`healthy` / `needs_you` with count / `failing`).
This page is the **only** place groups are created, renamed, deleted and restored (D5). No group requests exist, so there is no request banner.

- Header action **Create a group** (outline; cyan only when there are no groups yet, as the screen's one primary) → `GroupNameDialog` mode `create`. Sentence under the field: "Workflows go into a group, and you choose who can use each group." On success go to `/workflows/{group_id}`.
- Each card has a **⋯** `DropdownMenu` in its top-right corner (outside the card's link, `aria-label="Actions for {name}"`): **Rename…** → `GroupNameDialog` mode `rename` (sentence: "Everyone in {name} keeps their access, and its workflows stay where they are. Conxa shows the new name at the next sync."); **Delete group…** → the `DeleteGroupDialog` moved from `GroupAdminPanel.tsx` (unchanged: impact list, type the name to confirm); **Copy group ID**.
- Link at the bottom: "Show deleted groups ({n})" → expands a dimmed list of deleted groups here, each with **Restore group** (existing `restoreGroup`, `ConfirmSheet`: "Restore {name}? Its people and workflows come back at the next sync.").
- Data C-5. Empty: "No groups yet. Create your first group, then give people access to it." with **Create a group**. Loading: 6 card skeletons. Error + Retry.

### 7.2 Level 2 — One group (`/workflows/[group]`, `src/workflows/GroupPage.tsx`)

Layout: `PageHeader` with breadcrumb "Workflows / {group}", title = group name, description "{n} workflows · {m} people", next to title `StatusWord`, actions: `RangePicker`, a **People** button (visible below `xl` only, opens the sidebar as a right `Sheet`), and **⋯** (`DropdownMenu`: **Copy group ID**, and **Rename or delete this group** → `/workflows`, because group management lives only on level 1, D5). Deleted group opened by an old link: banner "This group was deleted. Restore it from Workflows." with a link to `/workflows`.

Body: `xl:grid xl:grid-cols-[minmax(0,1fr)_320px]`. Left = workflow list. Right = `GroupAccessSidebar` (`xl:block hidden`, `bg-white/[0.02]` soft tint, no border box, `px-5 py-6`, `xl:sticky xl:top-0 xl:h-[calc(100dvh-…)] xl:overflow-y-auto`).

**Workflow list** (C-6 `?group=`):
- Toolbar: search "Search workflows", status filter (native `<select>` styled like `Input`: All statuses / Healthy / Slipping / Failing / Waiting for release / Fix waiting).
- `<table>` columns: Workflow (name + quiet tags "Waiting for release" / "Fix waiting", `text-[11px]` pill `bg-white/[0.06]`), Status (`StatusWord`), Runs, Worked, Needed a person, Failed (the last three link to `/workflows/{g}/{wf}?tab=runs&result=worked|needed_person|failed`), Last run (`ago` or "Never"). Header cells are sort buttons (`aria-sort`). Whole row navigates to the workflow page (row `onClick` + the name cell is the real `Link`). Archived rows sort last, dimmed, tag "Archived".
- Below `md`: rows become stacked blocks (name + status on line 1, "84 runs · 79 worked · 3 failed · 2 h ago" on line 2).
- Empty: "No workflows in {group} yet. An author makes them in Conxa, in the Builder tab." Search empty: "No workflow matches “{q}”." Loading: 6 row skeletons. Error + Retry.

**`GroupAccessSidebar`** (C-13, C-10):
- Heading "Who can use {group}", "{n} people".
- Each person: initials (28 px), name, tag **Runs** or **Runs, builds**, meta "Last ran here {ago}" / "Has not run anything here yet", **⋯** menu: **Let them build here** (if role run) / **Stop them building here** (if role build), **Remove from this group…** (red).
  - Let build: `ConfirmSheet` "Let {First} build workflows in {group}? The Builder tab appears for them in Conxa." → PUT role `build`.
  - Stop building: "Stop {First} building in {group}? They can still run its workflows." → PUT role `run`.
  - Remove: destructive "{First} will lose every {group} workflow from their computer the next time it syncs. Their access to other groups does not change. This is recorded in the audit log." Buttons **Remove** / **Cancel** → PUT role `none`.
- **+ Give access** (outline, full width) → `Dialog`: a searchable list of people (C-10, active and invited) not already in this group; pick one; then radio group **Runs** / **Runs and builds** (`role="radiogroup"`, 44 px rows, help under each: "Gets this group's workflows and the Chat tab." / "Also records and edits workflows here, with the Builder tab."); live sentence "{First} will be able to run[ and build] workflows in {group}."; **Give access** (cyan) → PUT role `run` or `build` with `confirm_text`. Under the dialog list: link "Someone new? Add them in Approvals." → `/approvals`.
- Empty: "Nobody can use {group} yet." + **Give access**. Loading: 3 skeleton rows. Error + Retry.
- After every change invalidate `['group-access', groupId]`, `['people']`, `['groups-summary']`.

### 7.3 Level 3 — One workflow (`/workflows/[group]/[workflow]`, `src/workflows/WorkflowPage.tsx`)

**Finding the row:** `useWorkflowRow(groupParam, skillSlug, range)` reads C-6 (no group filter when `groupParam === '-'`), finds the row by `skill_slug`. If the row's `group_id !== groupParam`, `router.replace` to the correct `/workflows/{group_id}/{slug}` keeping the query. Not found: "We could not find this workflow. It may have been archived or moved." + link "Back to Workflows".

**Header** (`PageHeader` with breadcrumb "Workflows / {group} / {workflow}"):
- Title = workflow name; beside it a version chip `v{current_version}` (`text-[11px] border-white/10 rounded px-1.5`) and `StatusWord`.
- Subline (`text-sm text-zinc-400`): "Released to **{group}** ({people} people) · last run {ago} · {computers} computers on this version". "{group}" links to the group page.
- Primary action, one only, by situation: `waiting_release` → **Release…** (opens `ReleaseDialog` for that version); else `fix_waiting` → **Review fix** (sets `?tab=versions&fix={id}`); else none.
- **⋯** menu: **Roll back…** (`RollbackDialog`, needs the previous stable version from `fetchSkillPackVersions`), **Archive…** / **Restore** (`ArchiveSkillDialog`), **Copy workflow ID** (copies `skill_slug`, toast "Copied.").
- Range picker sits at the right end of the tab bar row.

**Tabs** (`TabBar`, `?tab=overview|runs|steps|versions|settings`, default overview; body `max-w-4xl mx-auto px-4 sm:px-6 py-8 space-y-10`; tab change fade 150 ms `motion-safe`):

| Tab | Content | Data |
|---|---|---|
| **Overview** (`OverviewTab.tsx`) | (1) Four big numbers row: Runs, Worked, Needed a person, Failed (`text-3xl font-semibold tabular-nums`, labels `text-[11px] text-zinc-500` beneath), and one quiet trend line (existing `TrendChart` or `Sparkline` of success per bucket from `series`) with a words line: "Success has been steady {rangeWord}." / "Success fell from {a}% to {b}% {rangeWord}." / "Success rose …" (rule: compare first-half vs second-half average; within 3 points = steady). (2) **Needs you**: the `FixCard` if `fix_waiting` (C-3 `GET /fixes/{id}`); else nothing (no empty heading). (3) **How it is doing**: `HonestNumbers` (below). (4) **Weakest step**: one sentence from `steps` (lowest success with ≥ 5 attempts): "Step {n}, “{label}”, is the weakest: it failed {f} of {a} times, mostly because {failureLabel(dominant_failure_code)}." Link **Open the step** → `?tab=steps&step={n}`. If none qualifies: "No step stands out." (5) **Last five runs**: compact list from C-8 (`limit` first five), each row links to the run page. | C-7, C-8, C-3 |
| **Runs** (`RunsTab.tsx`) | Filters: Result (All / Worked / Needed a person / Failed / Running), Person (from people in the rows), Trigger (All / By hand / Chat / Schedule / List). Filters live in the URL (`result`, `person`, `trigger`). Table: When (date + time), Who, Computer, How started, Result in words ("Worked", "Waited for a person", "Stopped at step 7, “Click Download”", "Running"). Row → `/workflows/{g}/{wf}/runs/{run_id}`. **Load more** button when `next_cursor`. Empty: "No runs {rangeWord}. Run it once from Conxa to see results here." Filter empty: "No runs match these filters." + **Clear filters**. | C-8 |
| **Steps** (`StepsTab.tsx`) | Ordered list: "{n}. {step_label}" + a thin bar of success rate + "fails {failures} of {attempts}" (`tabular-nums`). Weakest step highlighted (`bg-white/[0.04]` + tag "Weakest"). `?step=n` scrolls to and highlights it. Each row has a `<details>` **Details**: step number, attempts, recoveries, most common problem in words with the raw code beneath in mono meta, check pass rate. Empty: "No step data yet. It appears after the first run." | C-7 `steps` |
| **Versions & fixes** (`VersionsTab.tsx`) | Timeline newest first (`<ol>`, a hairline between items). Each version: "v{version}" + origin words ("Recorded by {name}", "Edited by {name}", "Fixed by an AI for {name}, with their OK"), date, state tag (Live / Waiting for release / Rejected / Rolled back / Earlier). An AI fix shows its three sentences (same `<dl>` as FixCard). Actions per version with `ConfirmSheet` sentences: **Release…** (`ReleaseDialog`), **Deploy fix** (C-4), **Reject…** ("Reject this fix? It will not reach any computer. {name} can make a new one." → C-4 reject; for a non-fix version use existing `rejectVersion`), **Roll back…** (`RollbackDialog`). **See what changed** (`<details>`, opens by default when `?fix=` matches): plain list "Step {n}, “{name}”: changed" built from `fetchReleaseDiff`, and inside a second `<details>` **Technical details**: existing `DiffPanel`, version numbers, AI model (`technical.model`), steps `first_step`–`last_step`. | `fetchSkillPackVersions` (C-9), `fetchReleaseDiff`, C-3, C-4 |
| **Settings** (`WorkflowSettingsTab.tsx`) | **Archive** / **Restore** (`ArchiveSkillDialog`) with one line "Archiving takes it off every computer at the next sync. Its history stays, and Restore brings it back." `<details>` **Details**: workflow ID (mono), release notes of the live version, step count, and the audit lines for this workflow (`fetchAuditEvents(50, { workflow: skill_slug })`, rendered as "{when} · {who} · {plain action}"). No AI-fix auto-approve switch (B.18). | existing |

**`HonestNumbers.tsx`** (A.7.4), five rows, each: plain label, value, a `?` button (`aria-label="What does this mean?"`) toggling a one-line definition (not a hover tooltip):

| Label | Value | `?` text |
|---|---|---|
| Worked while the website did not change | `{worked_unchanged_rate}%` or "Not measured yet" | "Of the runs where the website looked the same as when it was recorded, how many finished." |
| Wrong actions | `{wrong_actions}`; if > 0, bad tone + `XCircle` + "Check this now" | "Times a step acted on the wrong thing. This must be zero." |
| Time from "it broke" to "it was fixed" | `{time_to_fix}` ("3 h 20 min") or "No fixes yet" | "From the first failed run to the fix being deployed." |
| How often an AI fix held on the next run | `{fix_held_rate}%` or "No AI fixes yet" | "Of AI fixes that were deployed, how many worked on the next run." |
| What fixed each kind of change | small table by kind: kind in words (`failureLabel`), By rules, By an AI, Needed a person | "Always by kind of change, never one number." |

If `older_runs_unrecorded`: meta line "Older runs did not record this." Never show "100%" as a headline claim; show the number with its count ("98% (49 of 50)").

**Run page** (`/workflows/[group]/[workflow]/runs/[runId]`): `RunDetailPage` with new props (§4.2); `company` comes from the C-6 row via `useWorkflowRow`.

---

## 8. Fleet (`/fleet`, `src/FleetPage.tsx`)

`PageHeader` title "Fleet", description "Fixes waiting for you, what happened to past fixes, and your computers." `TabBar` `?tab=waiting|history|computers` (default waiting), labels **Waiting ({n})**, **History**, **Computers**.

**Waiting** (`fleet/WaitingTab.tsx`, C-3 `status=waiting`, C-2 for releases waiting):
- List of `FixCard selectable`. When one or more are ticked, a sticky bottom bar (`role="region" aria-label="Selected fixes"`): "{n} fixes selected" + **Deploy {n} fixes** (cyan) + **Clear**. Confirm: "Send these {n} fixes to their groups' computers? {list: workflow → group (k computers)}. Each goes out at that computer's next sync, and you can undo each one here." Calls C-4 deploy one by one, shows per-item result; failures listed in plain words, successes leave the list.
- Then a section "Waiting for release" with the `release_waiting` rows from C-2 (same row as the dashboard, **Release…**).
- Empty: "No fixes waiting. When a workflow breaks and someone lets an AI repair it, the fix appears here."

**History** (`fleet/HistoryTab.tsx`, C-3 `status=history`):
- Filters (URL): Workflow, Group, Outcome (All / Deployed / Rejected / Rolled back). (Spec's "auto-deployed" outcome is gone with B.18; do not build it.)
- Table: When, Workflow (link), What broke (`words.what_broke`, one line, truncated with full text in `title`), Allowed the AI (name), Decided by, Versions ("v1.3 → v1.4"), Outcome word, **Undo…** when `can_undo` (`ConfirmSheet`: "Undo the fix to {workflow}? Its computers go back to v{base_version} at their next sync." → C-4 undo).
- Under the table, plain numbers from `totals`: "{fixes} fixes {rangeWord}. {held} held on their next run. {rolled_back} were undone."
- Empty: "No fixes yet. Fixes you deploy or reject are listed here."

**Computers** (`fleet/ComputersTab.tsx`, C-14):
- Top line: "{used} of {limit} computers in use." (or "{used} computers" when unlimited). At the limit (D2): amber `AlertCircle` line "You have used all your computers. A new computer cannot sign in until you sign one out here or change your plan." + link "Change plan" → `/usage#billing`.
- Reuse today's `FleetTable` layout, re-mapped: Computer (name), Signed in (person name, email meta), Conxa version, Last seen (`ago`), Online word (`StatusWord`-style: Online / Offline / Signed out), **Sign out this computer…** (`ConfirmSheet` destructive: "Sign out {computer}? {person} will need to sign in again on it, and its place is freed for another computer." → C-14 sign-out). Keep today's status/version filters and "Load more".
- Empty: "No computers yet. When someone signs in to Conxa, their computer appears here."

---

## 9. Usage & billing (`/usage`, `src/UsageBillingPage.tsx`)

- `PageHeader` title "Usage & billing", actions: two anchor links **Usage** (`#usage`) and **Billing** (`#billing`) as ghost buttons (smooth scroll `motion-safe`).
- **This period** strip (top, no card): plan name (`displayPlanName`), "Renews {date}" (`formatDate(reset_at)` or subscription `current_period_end`), then three calm meters in a row (`md:grid-cols-3`): **AI use**, **Builds**, **Computers**, each a thin bar (`h-1.5 rounded-full bg-white/8`, fill `bg-zinc-300`, amber at ≥ 80%, red at 100%, plus a word "Almost used up" / "Used up" so colour is not alone) and a sentence: "12 of 15 computers in use." / "340 of 500 builds used." / "AI use: 62% of this period's allowance." Under the strip: "Renews {date}." Data `fetchEntitlements` (C-15).
- `<section id="usage">` "Usage": the `UsageSection` (from `UsagePage.tsx`): the switchable table (By person / By group / By workflow / By app as a `role="radiogroup"` segmented control, not four buttons), and the "What each compile used" `<details>` unchanged. Keep the line about AI agents using their own subscription.
- `<section id="billing">` "Billing": the `BillingSection` (from `BillingPage.tsx`): plan cards, add-on packs, cancel, payment operations. `METER_CONFIGS` is removed from Billing (the strip replaces it). Replace `'Custom Builder seats'` with `'Custom number of computers'`; replace the line "Only Builder seats, computers, builds and AI credits are limited. People who only run workflows are unlimited." with "Only computers, builds and AI credits are limited. Everyone in your company can be invited." Cancel subscription gets a `ConfirmSheet`: "Cancel your plan? It stays until {date}, then returns to Trial." Plan change keeps the existing Cashfree checkout (already a separate page).
- One refresh: the header Refresh covers all queries; delete Billing's own Refresh button.
- On load with `#billing`, scroll to the section after data renders.
- States: strip skeleton (3 bars); existing `BillingErrorBanner` kept for billing; usage table states as today.

## 9b. Impact (`/impact`, `src/dashboard/ImpactPage.tsx` rewritten)

- `PageHeader` title "Impact", actions `RangePicker`.
- **Hero** (`max-w-4xl mx-auto py-10`): sentence `text-xl text-zinc-400` "In the last {7 days | 30 days | 90 days} Conxa saved your team". Two hero numbers side by side (stack below `sm`): **{hours_saved} hours** / "of work done" and **{money(value_amount, currency)}** / "at {money(hourly_rate)} an hour" (`text-5xl font-semibold tabular-nums text-zinc-50`, labels `text-sm text-zinc-400`). Use Indian digit grouping for INR (`Intl.NumberFormat('en-IN')`; existing `money()` in `src/lib/format.ts` — check it uses the currency's locale; if not, pass `'en-IN'` when `currency === 'INR'`). Small line: "{runs_worked} runs worked · {hours_per_day} hours a day on average". One quiet trend line of `monthly[].hours` (`Sparkline` width 320, or `TrendChart` if it fits) with words "Saved per month".
- **Where it came from**: segmented control **By group** (default) / **By workflow**. Rows: name, a quiet bar (`bg-zinc-400/60`, width proportional to the top row), hours, money. A workflow row links to its workflow page. `excluded` list beneath, headed "Add the minutes to include these" with each workflow name and the line "These are left out of the totals until their by-hand time is known." (minutes come from the recording; the admin does not type them — say "Re-record or edit it in Conxa to add its by-hand time.").
- **How we worked this out** (always visible): "Runs that worked × the minutes the task took by hand × your hourly rate ({money(hourly_rate)}). This is an estimate from your numbers." Button **Change the numbers** → inline form with one field "Hourly rate ({currency})" + **Save** (cyan) / **Cancel** → `saveRoiAssumptions({ hourly_rate })`. `<details>` **Details**: table of by-workflow minutes by hand and the formula.
- Empty (`runs_worked === 0`): "No finished runs yet. Once your team runs a workflow, the hours saved appear here."
- Loading: two big skeleton numbers + 4 rows. Error + Retry.

---

## 10. Sign-up and sign-in (cloud website)

### 10.1 Company form (`/onboarding`, `src/onboarding/CompanyProfileForm.tsx`)

- Layout: existing `app/onboarding/layout.tsx` centring. Card `max-w-lg w-full rounded-2xl border-white/10 bg-[#0d0f12] p-8`. Conxa mark on top. `Stepper` "Step 2 of 2". Title "Tell us about your company". Line: "This takes a minute. You can't use the dashboard until it's done."
- First, `fetchMe` (`retry: false`): `employee_email` → `router.replace('/employee-email')`. Otherwise prefill email from Clerk `useUser().user.primaryEmailAddress`.
- Fields, in order, each with `Label`, `Input`, error text under it:
  1. **Company name** — required. Help: "Shown to your team in Conxa and in emails."
  2. **First name**, **Last name** — required, side by side from `sm`.
  3. **Email** — read-only (`readOnly`, `aria-readonly`), help "This is the email you sign in with."
  4. **Phone number** — native `<select aria-label="Country code">` with India +91 first, then +1, +44, +61, +65, +971, +966, +974, +49, +33, +81, +86, "Other" (Other shows a small `+___` input), then the number `Input inputMode="tel"`. Check: 6–15 digits after removing spaces and dashes ("Please check the phone number."). Not verified (D4). Sent as E.164 `+{code}{digits}`.
  5. **Position in the company** — native `<select>`: Owner or partner, Director, Finance or accounts head, Manager, IT or operations, Other. **Other** reveals a required text field "Your position".
- Button **Create my company** (cyan, full width). Pending: "Creating your company…".
- Errors under each field in plain words: "Please add your company name.", "Please add your first name.", "Please add your last name.", "Please add a phone number.", "Please choose your position.", "Please describe your position."
- Draft: on every change save to `localStorage` key `conxa-onboarding-draft:{clerkUserId}`; restore on load; clear on success.
- Submit → C-20. On success: `const { setActive } = useClerk(); await setActive({ organization: org_id }); window.location.assign('/dashboard')` (full load so `proxy.ts` sees the new `orgId`). Errors: `employee_email` → `/employee-email`; other → `role="alert"` above the button with the message and keep the form.
- Accessibility: one `<form>`, `noValidate`, on submit focus moves to the first invalid field.

### 10.2 Employee email page (`/employee-email`, `app/employee-email/page.tsx`, client component)

Centred card, no sidebar:
> **This email is already used as a Conxa employee.**
> The cloud dashboard is only for company admins. To sign in here, please use a different email address.
> [ Use a different email ]  [ Go to Conxa download ]

- **Use a different email** (cyan) → `useClerk().signOut({ redirectUrl: '/sign-in' })`.
- **Go to Conxa download** (outline) → `/docs` (where downloads live today; change if a download page exists).
- No error colour; calm neutral tone (`Info` icon, not red).

### 10.3 Sign-in and sign-up pages

`app/sign-in` and `app/sign-up` keep Clerk's components unchanged. The gate runs after sign-in (§5.1, §10.1), because the block is applied only after the person proved the email is theirs (B.17). Nothing to build here.

### 10.4 Welcome page (`/welcome`, invitation landing)

Keep. Change the signed-in text to: "You're set up. Open Conxa and sign in with this email. The workflows your admin shared with you appear on their own." Keep the "Help and downloads" link.

---

## 11. Wording glossary (apply wherever you touch text)

| Old | New |
|---|---|
| Operations | Dashboard |
| Self-healing, healed by an AI agent, tiers, Tier A/B, zero-token heals | Handled by rules / Fixed by an AI / Needed a person (only in Details: "Tier A") |
| Skill package, skill, SOP | Workflow |
| Folder | Group |
| Publish (admin) | Release |
| Approve (admin, a workflow) | Release |
| Ready for release | Waiting for release |
| People page, Team | Approvals (add) / People with access (list) |
| Builder seat(s), seats | Computers (the limit) |
| Devices, machines, runtimes | Computers |
| Revoke (a person) | Remove from company |
| Revoke (a computer) | Sign out this computer |
| Revoke invite | Cancel invitation |
| Organisation, workspace (to the admin) | Company (workspace stays only in Details) |
| Telemetry | (do not show) |
| Failure code `element_moved` etc. | `failureLabel()` words; raw code only in Details |
| Unattended | Ran on its own |
| Success rate | "{worked} of {runs} worked" (percent only as support) |

Button verbs: Deploy fix, Release…, Roll back…, Reject…, Undo, Not now, Give access, Remove…, Sign out this computer…, Confirm and send invitation, Create my company. A trailing "…" means a confirmation follows.

---

## 12. The Conxa app sign-in screen (A.11.2, `conxa-builder/electron/renderer/`)

Separate app, separate checks (`cd conxa-builder/electron && npm run dev`, `npm run lint` there). Build after the O-10 spike result (D3) and after the Technical plan exposes the backend commands.

### 12.1 Shared (both variants), `src/components/LoginOverlay.tsx` rewritten

```
            [ Conxa logo ]
        Sign in to Conxa
 Email      [ name@company.com      ]
 Password   [ ••••••••    ] (show)        <- Variant A only
            [        Sign in        ]
 ─────────────── or ───────────────
            [ G  Continue with Google ]
 Forgot password?
 New here? Your admin sends you an invitation by email.
```

- Same look as the cloud sign-in: card `max-w-sm rounded-2xl border-white/10 bg-[#0d0f12] p-8`, logo (`/conxa-icon.png` asset already used by the app, else keep `Layers`), title "Sign in to Conxa".
- **Continue with Google**: `cmd('login', { method: 'google' })` (today's browser PKCE flow). Small line while waiting: "Your browser opens for a moment, because Google does not allow its sign-in inside another app. Conxa comes back by itself." + **Cancel** (existing `cancel_login`).
- **Forgot password?** → open the cloud sign-in page in the browser (`window.conxa.openExternal(CLOUD_URL + '/sign-in')`).
- No "Create account" anywhere.
- Plain errors (map from `CmdError.code`): `wrong_password` → "That email and password do not match."; `offline` → "No internet connection. Check it and try again."; `not_invited` → "This email has not been given access to Conxa. Ask your admin to invite you." (never says whether an account exists); `access_removed` → "Your admin removed your access."; `computer_limit` (D2) → "Your company has used all its computers. Ask your admin."; other → existing `errorMessage` fallback. Errors under the button, `role="alert"`.
- **No access yet** screen (after sign-in, `run_groups` and `build_groups` both empty, from `/me`): "You do not have access yet. Ask your admin to give you access." **Check again** (re-reads `/me`) and **Sign out**. Hiding the Chat / Builder tabs from `can_chat` / `can_build` belongs to the shell spec work, not this screen.

### 12.2 Variant A — spike passed (in-app password)

Email + Password fields (password with a **Show** toggle, `aria-pressed`), **Sign in** (cyan) → `cmd('login', { method: 'password', email, password })`. The password goes from the computer straight to Clerk (Technical plan); the renderer never stores it and clears the field after the call.

### 12.3 Variant B — spike failed (fallback)

Email field only, button **Continue** → `cmd('login', { method: 'browser', login_hint: email })`: the browser opens the sign-in with the email filled in, then returns. Line under the button: "Your browser opens to finish signing in, then Conxa comes back by itself."

### 12.4 App-side changes D5 implies (for the Technical plan)

**Owner, 2026-12-06 (overrides items 1 and 5 below):** people in the Conxa app see **no group UI anywhere**: no group list, no group page, no group chip. They only sign in and add workflows; Conxa works out the sign-ins itself. Old unapproved group requests close at ship time as deleted (the admin can restore), never auto-approved. A workflow with no group gets one from the admin at release (see `release_waiting` row). Free plan keeps 7 days of run history (config), so its dashboard is not always empty.

The Conxa app must stop offering group add and rename. These are not website screens, so this plan only lists them; the Technical plan owns them.

1. **Builder tab, group list and group page** (`conxa-builder/electron/renderer/`): remove every "New group", "Add group" and "Rename group" control and its dialog. Where the empty group list offered "New group", show: "Your admin makes groups on the Conxa website. Ask them to add one and give you access." Grep the renderer for the create/rename calls and the `group_status` "Waiting for your admin's OK" wording to find every place.
2. **Python backend handlers** (`conxa-builder/python/handlers/`): remove the create-group and rename-group commands (or make them answer a plain `groups_admin_only` error, if an older renderer can still call them).
3. **Chat:** chat must no longer propose creating or renaming a group. Remove those actions from `conversation/actions.py` and the renderer mirror `lib/actions.ts` (CLAUDE.md: chat can only run actions in `lifecycle.allowed_actions`).
4. **Cloud API:** the app-facing routes that create a group or request a rename (the ones that today make a `pending` group or a `pending_name`) answer `403 groups_admin_only` with the sentence "Only your admin can add or rename groups, on the Conxa website." Add the code to `ERROR_MESSAGES` in `backend/app/api/errors.py`.
5. **Pending requests at ship time:** decide once, in the migration, what happens to groups still `pending` or with a `pending_name`. Suggestion: drop pending renames (the old name stays) and keep pending new groups as deleted (the admin can restore one from Workflows → Show deleted groups). Never approve them silently, because nothing reaches people without the admin.
6. **Sync:** a group rename made on the website reaches computers by the existing sync (`runtime/sync.js` and Studio sync), keeping `group_id`. No new path.
7. **Docs:** `docs/App-Flow.md` (author flow no longer creates groups), `docs/UI-UX-Brief.md` Build Studio §2.3/§2.3a, `docs/TRD.md` §16 (group approval removed), `docs/Backend-Schema.md` (group `status` loses `pending`), and the CLAUDE.md lines that mention group approval if any.

---

## 13. Order of work

Small tasks, in this order. Each lists what it needs from the Technical plan (contracts in §3). A task whose contract is not live can still be built and must pass lint and build; its visual check is done when the contract lands. Run §2.5 after every task.

### Phase 1 — Shell (no new data except C-2 badges and C-19 names)

| Task | Do | Needs | Verify |
|---|---|---|---|
| T1 | `apiBase.ts` `ApiError.code`; create `src/api/adminApi.ts` with every type and function from §3; `src/lib/initials.ts`, `src/lib/ago.ts` (and use it in `NotificationBell`). | — | lint, build. |
| T2 | Add `components/ui/popover.tsx`, `dropdown-menu.tsx`, `switch.tsx`, `checkbox.tsx`; `components/layout/TabBar.tsx`, `Breadcrumb.tsx`; `components/admin/StatusWord.tsx`, `ConfirmSheet.tsx`, `Stepper.tsx`. | — | build; drop each into an existing page temporarily, check keyboard + focus ring, remove. |
| T3 | `RefreshButton`, `HeaderTools`; `PageHeader` renders `HeaderTools`; delete `AccountControls.tsx`. | — | Every page shows only Refresh + Bell top right; refresh spins and "Updated just now" appears; works on Audit and Billing pages too. |
| T4 | `AppChrome`: one nav list in §5.1 order, Report a bug above footer, `AccountButton`, mobile top bar with `HeaderTools`, badges from C-2. | C-2 (badges hide on error), C-19 names (falls back to `me.user.name`/email) | 1280: order and footer; collapsed: icons + badge only; 390: sheet has same list + account button; no org switcher or avatar anywhere (`grep -rn "OrganizationSwitcher\|UserButton" src app` → only `AppChrome` gone). |
| T5 | Settings pop-up: `useSettings`, `SettingsDialog`, five tabs; move AI code; Alerts on C-21; mount in `AppChrome`; `/settings` route → redirect. Delete `SettingsPage.tsx`. | C-19 for profile rows (show "—" until live) | Account button opens it; `?settings=ai` deep link; Esc and Back close; dirty AI form asks; both alert switches save and survive reload; no raw checkbox left (`grep -rn 'type="checkbox"' src` only in files still to be rewritten). |
| T6 | Redirect routes of §4.4 that need no new page yet: `/people`, `/team` (to `/approvals`), `/billing`, `/dashboard/healing`, `/dashboard/impact`. | — | Each old URL lands on the new one. |

### Phase 2 — Usage & billing (front-end only)

| T7 | `UsageSection`, `BillingSection`, `UsageBillingPage` with strip, anchors, wording; route `/usage` renders it. Remove seats text. | C-15 (computers meter; strip shows two meters until live) | `/usage#billing` scrolls; `grep -rni "seat" src` finds nothing outside marketing pricing; cancel asks in a sentence. |

### Phase 3 — Fix cards, Dashboard, Fleet

| T8 | `FixCard` with deploy confirm, undo, not now, see what changed link. | C-3, C-4 | Storybook-free check: render on the dashboard with a live waiting fix; deploy → confirm → deployed text → Undo works; Not now hides it and the toast says so; keyboard only run-through. |
| T9 | `StatusBand`; `OverviewPage` rewrite (band + attention list + "Open Workflows" line); `DashboardShell` cleanup; `useRange` drop 24h. Delete `HealingPage.tsx` and now-unused `sections/*`/viz files (grep first). | C-1, C-2, C-3 | Three band states (force by data, or check with a backend fixture); empty fleet; each attention kind renders its sentence and button; no chart wall, no table on the page. |
| T10 | Fleet three tabs: `WaitingTab` (with bulk), `HistoryTab`, `ComputersTab` on C-14. | C-2, C-3, C-4, C-14 | Bulk deploy of two; history filters in URL; undo; sign out a computer; limit message at the limit; empty texts. |

### Phase 4 — Approvals

| T11 | `accessRules.ts` + `test/accessRules.test.mjs` + `test:access` script. | — | `npm run test:access` passes. |
| T12 | `AccessSelect` (empty state links to `/workflows`). | — | Keyboard: Tab, Enter opens, arrows, Space toggles, Esc closes and focus returns; screen reader name read as in §6.3 (check with NVDA or the browser accessibility tree); Build adds to Run with "also builds" locked; None clears. |
| T13 | `ApprovalsPage` split layout, `AddPersonForm`, `PeopleList`, `EditAccessDialog`. Delete `PeoplePage.tsx`, old approvals code, `fetchDevices`/`removeDevice`. | C-10, C-11, C-12 | 1280: form left, list right; 768/390: stacked; each step's errors; Back keeps data; email already in list blocks Next; `email_is_admin` returns to step 1 with the sentence; success screen Undo; remove/cancel/resend each confirm with a sentence. |

### Phase 5 — Workflows

| T14 | `GroupsPage` + route `/workflows`; `GroupNameDialog` (create, rename); card ⋯ menu with Rename, Delete (moved `DeleteGroupDialog`), Copy ID; deleted list with Restore; redirects `/packages`, `/dashboard/workflows`. Delete `SkillPackagesPage.tsx`. | C-5, C-17 | Cards, status words with icons, search, empty state; create → lands on the new group; rename keeps people and workflows; delete shows the impact list; restore brings it back; `grep -rn "decideGroup\|group_waiting" src` → nothing. |
| T15 | `GroupPage` (list + toolbar + sort) + route; ⋯ menu (Copy ID, link to Workflows for rename/delete); deleted-group banner; redirect `/packages/groups/[groupId]`. Delete `src/GroupPage.tsx`. | C-6 | Sort by each column (`aria-sort` changes), filter, row click, count links open Runs tab filtered, narrow layout. |
| T16 | `GroupAccessSidebar` + Give access dialog + People sheet below `xl`. Delete `GroupAdminPanel.tsx` (after T15 moved the delete dialog). | C-10, C-13 | Let build / stop building / remove each confirm with the exact sentence; give access to an existing person; sheet on 768. |
| T17 | `WorkflowPage` header, ⋯ menu, `TabBar`, `useWorkflowRow` (with `-` group resolution), routes, redirects `/packages/.../workflows/[skillSlug]` and `/dashboard/workflows/[company]/[slug]`. | C-6 | Wrong group in URL corrects itself; primary action changes with state; ⋯ actions open existing dialogs. |
| T18 | `OverviewTab` + `HonestNumbers`. | C-7, C-8, C-3 | Four numbers, words under the trend, fix card when waiting, five numbers with `?` toggles, weakest step sentence, last five runs. |
| T19 | `RunsTab`, `StepsTab`; run route `/workflows/.../runs/[runId]` with `RunDetailPage` new props; `/dashboard/runs/...` client redirect. Delete `dashboard/WorkflowsPage.tsx`, `WorkflowDetailPage.tsx`. | C-7, C-8 | Filters in URL, load more, empty texts, step highlight via `?step=`. |
| T20 | `VersionsTab`, `WorkflowSettingsTab`. Delete `WorkflowReleasePage.tsx`, `setAiFixPolicy`. | C-3, C-4, C-9 | Release / deploy / reject / roll back each confirm; `?fix=` opens See what changed; Technical details shows `DiffPanel`; no auto-approve switch anywhere (`grep -rn "auto_approve" src` → nothing). |

### Phase 6 — Impact

| T21 | `ImpactPage` rewrite, route `/impact`, sidebar item already there from T4. | C-16 | Two hero numbers in ₹ with Indian grouping; group/workflow switch; excluded list; change hourly rate saves and numbers update; empty state. |

### Phase 7 — Sign-up gate

| T22 | `CompanyProfileForm`, onboarding page; `employee-email` page; `proxy.ts` matcher; gate in `AppChrome`; `/welcome` text. | C-19, C-20 | New account → form → dashboard; reload mid-form keeps typed data; each field error; an employee email lands on the calm page and "Use a different email" signs out. |

### Phase 8 — App sign-in (after spike, D3)

| T23 | `LoginOverlay` rewrite, Variant A or B (§12). | Technical plan: `login` command methods and error codes | In the app: Google path, password (A) or browser hint (B), each error message, no-access screen. |

### Phase 9 — Polish

| T24 | Accessibility pass (§2.4) on every screen; reduced-motion check (OS setting on, nothing animates except the loading spinner); 1280/768/390 sweep; final grep: no "seat", no "Self-healing", no "Operations", no raw checkbox, no `OrganizationSwitcher`. | — | lint, build, `npm run test:access`, `npm run test:release-state`, `node --experimental-strip-types --test test/narrative.test.mjs` if `narrative.ts` remains. |
| T25 | Docs (when built): `docs/UI-UX-Brief.md` §3.2–3.10 and §4 Cloud navigation rewritten to these screens; `docs/App-Flow.md` (admin flows: fix card, approvals form, sign-up form); `conxa-cloud/frontend/DESIGN.md` "Product UI scale" mention of the dashboard summary sentence still holds — no change unless a token changed. FIX.md entry. | — | — |

---

## 14. Owner answers (2026-12-06)

All planning questions are answered; they are recorded as D5 to D8 in §0.

1. Group requests: there are none. Only the admin makes, renames and deletes groups, on the website, in Workflows (level 1). No dashboard card, no request banner (D5).
2. The admin can create a group on the website with no extra approval (D5, C-17).
3. Admin row: "You · Admin", first, no Remove, own groups not editable there (D6).
4. Settings → Company stays read-only (D7).
5. Undo after Deploy: 60 seconds (D8).

No open questions remain for the UI/UX plan.
